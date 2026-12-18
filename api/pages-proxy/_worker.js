// Cloudflare Pages（Advanced mode）入口：把 fushou-site-api.pages.dev 的请求原样转给 Worker。
// 目的：workers.dev 在部分国内网络存在 DNS 污染/连接重置；pages.dev 可直连。
// 这里只做透明代理；鉴权、留资、限流、CORS、预算全部仍由 Worker 执行。
const WORKER_ORIGIN = 'https://fushou-site-api.fushou.workers.dev';

export default {
  async fetch(request) {
    const incoming = new URL(request.url);
    const target = WORKER_ORIGIN + incoming.pathname + incoming.search;
    const headers = new Headers(request.headers);
    headers.delete('host');
    const method = request.method;
    const init = { method, headers, redirect: 'manual' };
    if (method !== 'GET' && method !== 'HEAD') init.body = request.body;
    try {
      const resp = await fetch(target, init);
      const outHeaders = new Headers(resp.headers);
      outHeaders.delete('host');
      return new Response(resp.body, { status: resp.status, statusText: resp.statusText, headers: outHeaders });
    } catch (e) {
      return new Response(JSON.stringify({ error: { code: 'proxy_upstream', message: '在线问答暂时不可用，已切换为预置问答。' } }), {
        status: 502,
        headers: { 'content-type': 'application/json; charset=utf-8' },
      });
    }
  },
};
