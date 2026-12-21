// 俯首的芦苇 · P1 在线问答 Worker（含留资门槛）
// 路由：
//   GET  /api/health
//   POST /api/lead           留资，返回 Bearer token（90 天）
//   GET  /api/lead/me        校验 token
//   POST /api/ask            在线问答，按 Web 访客开关鉴权
//   GET  /api/search?q=      关键词检索（公开，无需留资）
//   POST /mcp                MCP 工具（ask_site 需要 token；其余只读工具公开）
//   GET  /api/admin/leads    作者查看留资（Authorization: Bearer <ADMIN_TOKEN>）
//   DELETE /api/admin/leads/<id>  删除留资
import { executeAsk, getBudgetInfo } from './ask.js';
import { loadCorpus } from './corpus.js';
import { searchSources } from './search.js';
import { handleMcp } from './mcp.js';
import { createLead, checkLeadToken, listLeads, deleteLead, policy, PRIVACY_VERSION } from './leads.js';
import { extractBearer } from './auth.js';
import { json, getClientIp, envInt } from './util.js';

function allowedOrigins(env) {
  return String(env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function corsFor(env, request, { any = false } = {}) {
  const origin = request.headers.get('Origin');
  const headers = {
    'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
    'access-control-allow-headers': 'Content-Type, Authorization',
    'access-control-max-age': '86400',
    vary: 'Origin',
  };
  if (any) {
    headers['access-control-allow-origin'] = '*';
    return headers;
  }
  if (origin && allowedOrigins(env).includes(origin)) {
    headers['access-control-allow-origin'] = origin;
  }
  return headers;
}

function originAllowed(env, request, { any = false } = {}) {
  if (any) return true;
  const origin = request.headers.get('Origin');
  if (!origin) return true; // 非浏览器 / 本机 curl / 作者 CLI
  return allowedOrigins(env).includes(origin);
}

function adminAuth(request, env) {
  if (!env.ADMIN_TOKEN) return { ok: false, status: 503, error: { code: 'not_configured', message: 'ADMIN_TOKEN 未配置' } };
  const token = extractBearer(request);
  if (!token || token !== env.ADMIN_TOKEN) return { ok: false, status: 401, error: { code: 'unauthorized', message: '未授权' } };
  return { ok: true };
}

async function parseJson(request) {
  try {
    return await request.json();
  } catch (e) {
    return null;
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const method = request.method;
    const isMcp = url.pathname === '/mcp';
    const anyOrigin = isMcp;
    const cors = corsFor(env, request, { any: anyOrigin });

    if (method === 'OPTIONS') {
      if (!originAllowed(env, request, { any: anyOrigin })) {
        return new Response(JSON.stringify({ error: { code: 'forbidden', message: 'Origin not allowed' } }), {
          status: 403,
          headers: { 'content-type': 'application/json; charset=utf-8' },
        });
      }
      return new Response(null, { status: 204, headers: cors });
    }

    if (isMcp) {
      return handleMcp(request, env);
    }

    if (!originAllowed(env, request)) {
      return json({ error: { code: 'forbidden', message: 'Origin not allowed' } }, 403);
    }

    try {
      if (url.pathname === '/api/health' && method === 'GET') {
        if (env.ASK_MODE === 'off') return json({ok:false,code:'disabled'},503,cors);
        if (!env.DEEPSEEK_API_KEY || !env.SESSION_SECRET || !env.KV) {
          return json({ ok: false, code: 'not_configured', message: '在线问答还没有配置完整' }, 503, cors);
        }
        let corpus;
        try {
          corpus = await loadCorpus(env);
        } catch (e) {
          return json({ ok: false, code: 'site_unavailable', message: '读不到站内文章' }, 503, cors);
        }
        const budget = await getBudgetInfo(env).catch(() => null);
        if (!budget) return json({ok:false,code:'quota_unavailable'},503,cors);
        return json(
          {
            ok: true,
            stage: 'p1',
            model: env.MODEL || 'deepseek-flash',
            articles: (corpus.articles || []).length,
            sources: (corpus.sources || []).length,
            updated: corpus.site?.updated || '',
            ...policy(env),
            lead_ttl_days: envInt(env, 'LEAD_TTL_DAYS', 90),
            privacy_version: PRIVACY_VERSION,
            budget,
          },
          200,
          cors
        );
      }

      if (url.pathname === '/api/lead' && method === 'POST') {
        const body = await parseJson(request);
        if (!body || typeof body !== 'object') return json({ error: { code: 'bad_request', message: '请求体必须是 JSON' } }, 400, cors);
        const r = await createLead(body, env, getClientIp(request));
        if (!r.ok) return json({ error: r.error }, r.status || 500, cors);
        return json(r.body, 200, cors);
      }

      if (url.pathname === '/api/lead/me' && method === 'GET') {
        const chk = await checkLeadToken(extractBearer(request), env);
        if (!chk.ok) return json({ error: { code: 'lead_required', message: '留资已失效，请重新留下称呼和联系方式。' } }, 401, cors);
        return json({ ok: true, name: chk.lead.name, expires_at: new Date(chk.payload.exp * 1000).toISOString() }, 200, cors);
      }

      if (url.pathname === '/api/admin/leads' && method === 'GET') {
        const auth = adminAuth(request, env);
        if (!auth.ok) return json({ error: auth.error }, auth.status, cors);
        const limit = Number.parseInt(url.searchParams.get('limit') || '100', 10) || 100;
        const leads = await listLeads(env, limit);
        return json({ ok: true, count: leads.length, leads }, 200, cors);
      }

      if (url.pathname.startsWith('/api/admin/leads/') && method === 'DELETE') {
        const auth = adminAuth(request, env);
        if (!auth.ok) return json({ error: auth.error }, auth.status, cors);
        const id = decodeURIComponent(url.pathname.slice('/api/admin/leads/'.length));
        if (!id) return json({ error: { code: 'bad_request', message: '缺少留资 id' } }, 400, cors);
        const deleted = await deleteLead(env, id);
        if (!deleted) return json({ error: { code: 'not_found', message: '留资不存在' } }, 404, cors);
        return json({ ok: true, deleted: true, id }, 200, cors);
      }

      if (url.pathname === '/api/ask' && method === 'POST') {
        const body = await parseJson(request);
        if (!body || typeof body !== 'object') return json({ error: { code: 'bad_request', message: '请求体必须是 JSON' } }, 400, cors);
        const result = await executeAsk(body, env, { ip: getClientIp(request), source: 'web', token: extractBearer(request) });
        if (!result.ok) return json({ error: result.error }, result.status || 500, cors);
        return json(result.body, 200, cors);
      }

      if (url.pathname === '/api/search' && method === 'GET') {
        const q = (url.searchParams.get('q') || '').trim();
        if (!q) return json({ error: { code: 'bad_request', message: '缺少 q 参数' } }, 400, cors);
        if ([...q].length > 100) return json({ error: { code: 'bad_request', message: 'q 太长（最多 100 字）' } }, 400, cors);
        let corpus;
        try {
          corpus = await loadCorpus(env);
        } catch (e) {
          return json({ error: { code: 'site_unavailable', message: '读不到站内文章' } }, 503, cors);
        }
        const limit = Number.parseInt(url.searchParams.get('limit') || '5', 10) || 5;
        const results = searchSources(corpus.sources, q, limit);
        return json({ query: q, results }, 200, cors);
      }

      if (url.pathname === '/' || url.pathname === '') {
        return json(
          {
            name: 'fushou-site-api',
            stage: 'p1',
            endpoints: {
              health: 'GET /api/health',
              lead: 'POST /api/lead',
              lead_me: 'GET /api/lead/me',
              ask: policy(env).lead_required ? 'POST /api/ask (full lead token)' : 'POST /api/ask (guest)',
              search: 'GET /api/search?q=',
              mcp: 'POST /mcp',
            },
          },
          200,
          cors
        );
      }
      return json({ error: { code: 'not_found', message: 'Not found' } }, 404, cors);
    } catch (e) {
      return json({ error: { code: 'internal_error', message: '服务暂时不可用，请稍后再试。' } }, 500, cors);
    }
  },
};
