// 最小可用的 MCP 服务（Streamable HTTP / JSON-RPC，只读公开内容）。
import { loadCorpus } from './corpus.js';
import { searchSources } from './search.js';
import { executeAsk } from './ask.js';
import { timeoutFetch, getClientIp } from './util.js';
import { extractBearer } from './auth.js';

const PROTOCOL_FALLBACK = '2025-06-18';

const TOOLS = [
  {
    name: 'search_site',
    description: '在「俯首的芦苇」公开文章中按关键词检索，返回相关段落、出处与链接。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '检索关键词或问题' },
        limit: { type: 'integer', minimum: 1, maximum: 10, description: '返回条数，默认 5' },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_article',
    description: '读取一篇文章的元数据与正文纯文本。slug 可从 site.json 或 search_site 获得。',
    inputSchema: {
      type: 'object',
      properties: { slug: { type: 'string', description: '文章 slug，例如 pm-ai-builder' } },
      required: ['slug'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_profile',
    description: '读取作者简介、关注方向、联系方式与回答边界。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_updates',
    description: '读取站点公开的更新日志；可选 since（YYYY-MM-DD）只返回该日期之后的条目。',
    inputSchema: {
      type: 'object',
      properties: { since: { type: 'string', description: '可选，YYYY-MM-DD' } },
      additionalProperties: false,
    },
  },
  {
    name: 'get_citation',
    description: '返回某篇文章的标准引用文本（作者、标题、日期、原文链接）。',
    inputSchema: {
      type: 'object',
      properties: { slug: { type: 'string', description: '文章 slug' } },
      required: ['slug'],
      additionalProperties: false,
    },
  },
  {
    name: 'ask_site',
    description: '向站内公开知识助手提问；只基于公开文章回答，每条回答带可核对的引用。需要先通过 POST /api/lead 提交称呼、联系方式和同意取得完整凭证（网页自愿邀请的凭证不可用），并在请求头带 Authorization: Bearer <token>；不提供 token 时返回错误。',
    inputSchema: {
      type: 'object',
      properties: { question: { type: 'string', description: '问题，最多 200 字' } },
      required: ['question'],
      additionalProperties: false,
    },
  },
];

function rpcResult(id, result) {
  return { jsonrpc: '2.0', id, result };
}
function rpcError(id, code, message) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

function articleText(art) {
  const lines = [];
  for (const b of art.blocks || []) {
    if (b.type === 'heading') lines.push('## ' + b.text);
    else if (b.type === 'figure') continue;
    else lines.push(b.text);
  }
  return lines.join('\n\n');
}

async function getUpdates(env, since) {
  const origin = String(env.SITE_ORIGIN || '').replace(/\/$/, '');
  const res = await timeoutFetch(origin + '/changelog.json', {}, 8000);
  if (!res.ok) throw new Error('changelog ' + res.status);
  const data = await res.json();
  let entries = data.entries || [];
  if (since) entries = entries.filter((e) => String(e.date || '') >= String(since));
  return { entries };
}

async function callTool(name, args, request, env) {
  const input = args && typeof args === 'object' ? args : {};
  if (name === 'ask_site') {
    const q = typeof input.question === 'string' ? input.question : '';
    const r = await executeAsk({ question: q }, env, { ip: getClientIp(request), source: 'mcp', token: extractBearer(request) });
    if (!r.ok) {
      return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: r.error }) }] };
    }
    return {
      isError: false,
      content: [
        {
          type: 'text',
          text: JSON.stringify({ answer: r.body.answer, citations: r.body.citations, followups: r.body.followups }, null, 2),
        },
      ],
    };
  }

  const corpus = await loadCorpus(env);
  if (name === 'search_site') {
    const q = typeof input.query === 'string' ? input.query.trim() : '';
    if (!q) return { isError: true, content: [{ type: 'text', text: 'query 不能为空' }] };
    const results = searchSources(corpus.sources, q, input.limit || 5);
    return { isError: false, content: [{ type: 'text', text: JSON.stringify({ query: q, results }, null, 2) }] };
  }
  if (name === 'get_article') {
    const slug = typeof input.slug === 'string' ? input.slug.trim() : '';
    const art = (corpus.articles || []).find((a) => a.slug === slug);
    if (!art) return { isError: true, content: [{ type: 'text', text: '没有找到文章：' + slug }] };
    return {
      isError: false,
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              slug: art.slug,
              title: art.title,
              date: art.date,
              updated: art.updated,
              description: art.description,
              tags: art.tags,
              questions: art.questions,
              canonical: art.canonical,
              content: articleText(art),
            },
            null,
            2
          ),
        },
      ],
    };
  }
  if (name === 'get_profile') {
    const site = corpus.site;
    return {
      isError: false,
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              name: site.author?.name,
              role: site.author?.role,
              focus: site.author?.focus,
              email: site.author?.contact || site.email,
              boundary: site.ai?.boundary,
              boundaries: site.ai?.boundaries || [],
              citation: site.citation,
            },
            null,
            2
          ),
        },
      ],
    };
  }
  if (name === 'get_updates') {
    const result = await getUpdates(env, typeof input.since === 'string' ? input.since : '');
    return { isError: false, content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
  }
  if (name === 'get_citation') {
    const slug = typeof input.slug === 'string' ? input.slug.trim() : '';
    const art = (corpus.articles || []).find((a) => a.slug === slug);
    if (!art) return { isError: true, content: [{ type: 'text', text: '没有找到文章：' + slug }] };
    const text = '俯首的芦苇.《' + art.title + '》. ' + art.date + '. ' + art.canonical;
    return { isError: false, content: [{ type: 'text', text }] };
  }
  return { isError: true, content: [{ type: 'text', text: '未知工具：' + name }] };
}

async function handleMessage(msg, request, env) {
  if (!msg || typeof msg !== 'object' || typeof msg.method !== 'string') {
    return msg && 'id' in msg ? rpcError(msg.id, -32600, 'Invalid Request') : null;
  }
  const { id, method, params } = msg;
  if (method.startsWith('notifications/')) return null;
  try {
    if (method === 'initialize') {
      return rpcResult(id, {
        protocolVersion: (params && params.protocolVersion) || PROTOCOL_FALLBACK,
        capabilities: { tools: {} },
        serverInfo: { name: 'fushou-site-api', version: '1.0.0' },
      });
    }
    if (method === 'ping') return rpcResult(id, {});
    if (method === 'tools/list') return rpcResult(id, { tools: TOOLS });
    if (method === 'tools/call') {
      const name = params?.name;
      const args = params?.arguments || {};
      if (typeof name !== 'string') return rpcError(id, -32602, '缺少工具名称');
      const result = await callTool(name, args, request, env);
      return rpcResult(id, result);
    }
    return rpcError(id, -32601, 'Method not found: ' + method);
  } catch (e) {
    return rpcError(id, -32603, 'Internal error: ' + (e && e.message ? e.message : 'unknown'));
  }
}

export async function handleMcp(request, env) {
  const headers = { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*' };
  if (request.method !== 'POST') {
    return new Response(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed' } }), {
      status: 405,
      headers: { ...headers, allow: 'POST' },
    });
  }
  let msg;
  try {
    msg = await request.json();
  } catch (e) {
    return new Response(JSON.stringify(rpcError(null, -32700, 'Parse error')), { status: 400, headers });
  }
  if (Array.isArray(msg)) {
    const responses = [];
    for (const item of msg) {
      const r = await handleMessage(item, request, env);
      if (r) responses.push(r);
    }
    if (!responses.length) return new Response(null, { status: 202, headers });
    return new Response(JSON.stringify(responses), { status: 200, headers });
  }
  const r = await handleMessage(msg, request, env);
  if (!r) return new Response(null, { status: 202, headers });
  return new Response(JSON.stringify(r), { status: 200, headers });
}
