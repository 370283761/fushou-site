// KV 工具：限流、预算、缓存与问题日志（不记录 IP / UA）。
import { cstDate, cstMonth, envInt, envFloat, sha256Hex } from './util.js';

const TTL = {
  minute: 120,
  day: 2 * 24 * 3600,
  month: 40 * 24 * 3600,
  cache: 7 * 24 * 3600,
  log: 30 * 24 * 3600,
};

export async function hashIp(ip, env) {
  return sha256Hex('ip|' + (ip || 'unknown') + '|' + (env.IP_SALT || 'fushou-site'));
}


export async function checkLeadGuards(env, ipHash, now = new Date()) {
  if (!env.KV) return unavailable;
  const hour = Math.floor(now.getTime() / 3600000);
  const hourKey = `leadrl:h:${ipHash}:${hour}`;
  const dayKey = `leadrl:d:${ipHash}:${cstDate(now)}`;
  const globalKey = `leadrl:g:${cstDate(now)}`;
  const [h, d, g] = await Promise.all([env.KV.get(hourKey), env.KV.get(dayKey), env.KV.get(globalKey)]);
  const limits = {
    hour: envInt(env, 'LEAD_PER_IP_PER_HOUR', 5),
    day: envInt(env, 'LEAD_PER_IP_PER_DAY', 20),
    global: envInt(env, 'LEAD_GLOBAL_DAILY_CAP', 50),
  };
  if ((Number(h) || 0) >= limits.hour) return { ok: false, status: 429, code: 'lead_rate_limited', message: '留资提交得有点频繁，稍后再试。' };
  if ((Number(d) || 0) >= limits.day) return { ok: false, status: 429, code: 'lead_daily_limit', message: '今天提交的次数有点多，明天再试。' };
  if ((Number(g) || 0) >= limits.global) return { ok: false, status: 429, code: 'lead_daily_busy', message: '今天留资比较忙，稍后再试。' };
  await Promise.all([
    env.KV.put(hourKey, String((Number(h) || 0) + 1), { expirationTtl: 7200 }),
    env.KV.put(dayKey, String((Number(d) || 0) + 1), { expirationTtl: TTL.day }),
    env.KV.put(globalKey, String((Number(g) || 0) + 1), { expirationTtl: TTL.day }),
  ]);
  return { ok: true };
}

const unavailable = {ok:false,status:503,code:'quota_unavailable',message:'暂时无法核验问答额度。'};
const validCounter = v => v === null || (typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) && Number(v) >= 0);

export async function checkGuards(env, ipHash, now = new Date()) {
  try {
    return await reserveRequest(env, ipHash, now);
  } catch {
    return unavailable;
  }
}

async function reserveRequest(env, ipHash, now) {
  if (!env.KV) return unavailable;
  const kv = env.KV;
  const minuteKey = `rl:m:${ipHash}:${Math.floor(now.getTime() / 60000)}`;
  const dayKey = `rl:d:${ipHash}:${cstDate(now)}`;
  const globalKey = `rl:g:${cstDate(now)}`;
  const monthKey = `rl:r:${cstMonth(now)}`;
  const budgetKey = `budget:${cstMonth(now)}`;
  const [m, d, g, mr, spent] = await Promise.all([
    kv.get(minuteKey),
    kv.get(dayKey),
    kv.get(globalKey),
    kv.get(monthKey),
    kv.get(budgetKey),
  ]);
  const limits = {
    min: envInt(env, 'PER_IP_PER_MIN', 8),
    day: envInt(env, 'PER_IP_PER_DAY', 30),
    global: envInt(env, 'GLOBAL_DAILY_CAP', 40),
    month: envInt(env, 'MONTHLY_REQUEST_CAP', 300),
  };
  if (![m,d,g,mr,spent].every(validCounter)) return unavailable;
  const spentUsd = Number(spent) || 0;
  const budgetCny = envFloat(env, 'MONTHLY_BUDGET_CNY', 10);
  const usdCny = envFloat(env, 'USD_CNY', 7.2);
  const budgetUsd = budgetCny / usdCny;

  if (spentUsd >= budgetUsd) {
    return { ok: false, status: 429, code: 'budget_exhausted', message: '本月的问答额度已用完，先看看预置问答吧。' };
  }
  if ((Number(mr) || 0) >= limits.month) {
    return { ok: false, status: 429, code: 'monthly_cap', message: '本月问答次数已达上限，先看看预置问答吧。' };
  }
  if ((Number(m) || 0) >= limits.min) {
    return { ok: false, status: 429, code: 'rate_limited', message: '问得有点快，稍等一分钟再试。' };
  }
  if ((Number(d) || 0) >= limits.day) {
    return { ok: false, status: 429, code: 'daily_limit', message: '今天的问题有点多，明天再来问吧。' };
  }
  if ((Number(g) || 0) >= limits.global) {
    return { ok: false, status: 429, code: 'daily_busy', message: '今天站内问答比较忙，先看看预置问答吧。' };
  }
  await Promise.all([
    kv.put(minuteKey, String((Number(m) || 0) + 1), { expirationTtl: TTL.minute }),
    kv.put(dayKey, String((Number(d) || 0) + 1), { expirationTtl: TTL.day }),
    kv.put(globalKey, String((Number(g) || 0) + 1), { expirationTtl: TTL.day }),
  ]);
  return { ok: true };
}

export function computeCostUsd(usage, env) {
  const u = usage || {};
  const prompt = Number(u.prompt_tokens) || 0;
  const hit = Number(u.prompt_cache_hit_tokens ?? (u.prompt_tokens_details && u.prompt_tokens_details.cached_tokens)) || 0;
  const miss = Number(u.prompt_cache_miss_tokens ?? Math.max(0, prompt - hit)) || 0;
  const out = Number(u.completion_tokens) || 0;
  const pMiss = envFloat(env, 'PRICE_INPUT_MISS_USD_PER_M', 0.30);
  const pHit = envFloat(env, 'PRICE_INPUT_HIT_USD_PER_M', 0.006);
  const pOut = envFloat(env, 'PRICE_OUTPUT_USD_PER_M', 1.20);
  return (miss * pMiss + hit * pHit + out * pOut) / 1e6;
}

export async function recordUsage(env, costUsd, now = new Date()) {
  if (!env.KV) return;
  const month = cstMonth(now);
  const budgetKey = `budget:${month}`;
  const reqKey = `rl:r:${month}`;
  const [spent, count] = await Promise.all([env.KV.get(budgetKey), env.KV.get(reqKey)]);
  if (![spent,count].every(validCounter)) throw Error('Invalid budget');
  const newSpent = (Number(spent) || 0) + (Number(costUsd) || 0);
  await Promise.all([
    env.KV.put(budgetKey, String(newSpent), { expirationTtl: TTL.month }),
    env.KV.put(reqKey, String((Number(count) || 0) + 1), { expirationTtl: TTL.month }),
  ]);
}

export async function getBudgetInfo(env, now = new Date()) {
  const month = cstMonth(now);
  if (!env.KV) throw Error('Missing KV');
  const [spent, count] = await Promise.all([env.KV.get(`budget:${month}`), env.KV.get(`rl:r:${month}`)]);
  if (![spent,count].every(validCounter)) throw Error('Invalid budget');
  const budgetCny = envFloat(env, 'MONTHLY_BUDGET_CNY', 10);
  const usdCny = envFloat(env, 'USD_CNY', 7.2);
  return {
    month,
    spentCny: (Number(spent) || 0) * usdCny,
    budgetCny,
    requests: Number(count) || 0,
    requestCap: envInt(env, 'MONTHLY_REQUEST_CAP', 300),
  };
}

export async function getCachedAnswer(env, key) {
  if (!env.KV) return null;
  const v = await env.KV.get(key);
  if (!v) return null;
  try {
    return JSON.parse(v);
  } catch (e) {
    return null;
  }
}

export async function putCachedAnswer(env, key, payload) {
  if (!env.KV) return;
  await env.KV.put(key, JSON.stringify(payload), { expirationTtl: TTL.cache });
}

export async function logAsk(env, entry) {
  if (!env.KV) return;
  const id = crypto.randomUUID();
  const key = `log:${Date.now()}:${id}`;
  const clean = {
    ts: new Date().toISOString(),
    question: String(entry.question || '').slice(0, 200),
    q_hash: entry.q_hash || (await sha256Hex(String(entry.question || ''))),
    article: entry.article || '',
    outcome: entry.outcome || 'unknown',
    citations_count: entry.citations_count || 0,
    latency_ms: entry.latency_ms || 0,
    prompt_tokens: entry.prompt_tokens || 0,
    completion_tokens: entry.completion_tokens || 0,
    cost_usd: entry.cost_usd || 0,
    model: entry.model || '',
    source: entry.source || 'web',
    lead_id: entry.lead_id || '',
  };
  try {
    await env.KV.put(key, JSON.stringify(clean), { expirationTtl: TTL.log });
  } catch (e) {
    // 日志失败不影响回答
  }
}
