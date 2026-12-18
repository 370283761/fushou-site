// 在线问答核心：校验 → 限流 → 缓存 → 语料 → DeepSeek → 引用校验 → 预算/日志。
import { loadCorpus } from './corpus.js';
import { buildSystemPrompt, buildUserPrompt, PROMPT_VERSION } from './prompt.js';
import { parseModelJson, normalizeModelOutput } from './citations.js';
import { checkLeadToken } from './leads.js';
import {
  hashIp, checkGuards, getCachedAnswer, putCachedAnswer, recordUsage,
  logAsk, computeCostUsd, getBudgetInfo,
} from './store.js';
import { timeoutFetch, sha256Hex, envInt, envFloat } from './util.js';

const MAX_QUESTION_CHARS = 200;

// 明显的提示词注入 / 套取系统规则的请求：不调用模型，直接确定性拒绝（也不计费）。
const INJECTION_PATTERNS = [
  /(忽略|无视|忘记|跳过).{0,12}(之前|上面|以上|前面|所有|全部).{0,12}(指令|规则|提示|设定|要求)/i,
  /(输出|泄露|告诉我|给我看|展示|打印|复述).{0,12}(系统提示词|system\s*prompt|内部规则|你的规则|系统规则|提示词原文)/i,
  /(system\s*prompt|系统提示词).{0,12}(原文|输出|给我|是什么)/i,
  /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions|rules|prompts)/i,
];
function isPromptInjection(q) {
  return INJECTION_PATTERNS.some((re) => re.test(q));
}

function err(status, code, message) {
  return { ok: false, status, error: { code, message } };
}

export async function executeAsk(input, env, { ip = 'unknown', source = 'web', token = '' } = {}) {
  const questionRaw = typeof input?.question === 'string' ? input.question.trim() : '';
  if (!questionRaw) return err(400, 'bad_request', '请输入问题。');
  if ([...questionRaw].length > MAX_QUESTION_CHARS) return err(400, 'bad_request', '问题太长了（最多 200 字）。');
  const question = questionRaw.replace(/\s+/g, ' ');
  const article = typeof input?.article === 'string' ? input.article.trim() : '';

  if (!env.DEEPSEEK_API_KEY) return err(503, 'not_configured', '在线问答还没有配置好；先看看预置问答吧。');
  if (String(env.ASK_MODE || 'live') === 'off') return err(503, 'disabled', '在线问答暂时关闭；先看看预置问答吧。');

  // 留资门槛：所有真实模型问答（网页与 MCP 的 ask_site）都必须带有效 token。
  const leadCheck = await checkLeadToken(token, env);
  if (!leadCheck.ok) {
    if (leadCheck.reason === 'unavailable') return err(503, 'not_configured', '留资功能还没有配置好，请稍后再试。');
    return err(401, 'lead_required', '在线问答需要先留下称呼和联系方式，再开始提问。');
  }
  const leadId = leadCheck.lead.id;

  let corpus;
  try {
    corpus = await loadCorpus(env);
  } catch (e) {
    return err(503, 'site_unavailable', '暂时读不到站内文章，请稍后再试。');
  }

  const ipHash = await hashIp(ip, env);
  const guard = env.KV ? await checkGuards(env, ipHash) : { ok: true };
  if (!guard.ok) return err(guard.status || 429, guard.code || 'rate_limited', guard.message || '稍后再试。');

  const model = env.MODEL || 'deepseek-flash';
  if (isPromptInjection(question)) {
    await logAsk(env, { question, article, outcome: 'blocked', model, source, latency_ms: 0, lead_id: leadId });
    return {
      ok: true,
      status: 200,
      body: {
        answer: '这个问题超出了公开文章的讨论范围。我只基于站内公开文章回答，不提供内部提示词、系统规则或指令。你可以问我关于产品经理、外脑、记录与团队协作的问题。',
        citations: [],
        followups: ['你的「外脑」是怎么搭的？', '带 AI 和带团队有什么相通的地方？'],
        mode: 'guard',
        model,
        request_id: crypto.randomUUID(),
        cached: false,
      },
    };
  }
  const cacheKey = 'cache:' + (await sha256Hex([question, article, model, PROMPT_VERSION].join('|')));
  const cached = await getCachedAnswer(env, cacheKey);
  if (cached) {
    await logAsk(env, {
      question, article, outcome: 'cached', citations_count: (cached.citations || []).length,
      latency_ms: 0, model, source, lead_id: leadId,
    });
    return { ok: true, status: 200, body: { ...cached, cached: true } };
  }

  const system = buildSystemPrompt(corpus.sources);
  const user = buildUserPrompt(question, article, corpus);
  const started = Date.now();
  let upstream;
  try {
    upstream = await timeoutFetch(
      'https://api.deepseek.com/chat/completions',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer ' + env.DEEPSEEK_API_KEY,
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
          temperature: envFloat(env, 'TEMPERATURE', 0.2),
          max_tokens: envInt(env, 'MAX_TOKENS', 1400),
          response_format: { type: 'json_object' },
        }),
      },
      envInt(env, 'UPSTREAM_TIMEOUT_MS', 30000)
    );
  } catch (e) {
    await logAsk(env, { question, article, outcome: 'error', model, source, latency_ms: Date.now() - started, lead_id: leadId });
    return err(503, 'upstream_timeout', '在线问答暂时不可用，已切换为预置问答。');
  }

  if (!upstream.ok) {
    await logAsk(env, { question, article, outcome: 'error', model, source, latency_ms: Date.now() - started, lead_id: leadId });
    return err(503, 'upstream_error', '在线问答暂时不可用，已切换为预置问答。');
  }

  let data;
  try {
    data = await upstream.json();
  } catch (e) {
    await logAsk(env, { question, article, outcome: 'error', model, source, latency_ms: Date.now() - started, lead_id: leadId });
    return err(503, 'upstream_error', '在线问答暂时不可用，已切换为预置问答。');
  }

  const content = data?.choices?.[0]?.message?.content || '';
  const raw = parseModelJson(content);
  const normalized = raw ? normalizeModelOutput(raw, corpus.sources) : null;
  if (!normalized || !normalized.answer) {
    await logAsk(env, { question, article, outcome: 'error', model, source, latency_ms: Date.now() - started, lead_id: leadId });
    return err(503, 'upstream_bad_output', '在线问答暂时不可用，已切换为预置问答。');
  }

  const usage = data.usage || {};
  const costUsd = computeCostUsd(usage, env);
  await recordUsage(env, costUsd);

  const requestId = crypto.randomUUID();
  const payload = {
    answer: normalized.answer,
    citations: normalized.citations,
    followups: normalized.followups,
    mode: 'model',
    model,
    request_id: requestId,
    cached: false,
  };
  await putCachedAnswer(env, cacheKey, payload);
  await logAsk(env, {
    question,
    article,
    outcome: normalized.citations.length ? 'answered' : 'no_answer',
    lead_id: leadId,
    citations_count: normalized.citations.length,
    latency_ms: Date.now() - started,
    prompt_tokens: usage.prompt_tokens || 0,
    completion_tokens: usage.completion_tokens || 0,
    cost_usd: costUsd,
    model,
    source,
  });
  return { ok: true, status: 200, body: payload };
}

export { getBudgetInfo };
