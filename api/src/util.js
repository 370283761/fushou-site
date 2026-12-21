export function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...extraHeaders },
  });
}

export async function sha256Hex(text) {
  const data = new TextEncoder().encode(String(text));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function timeoutFetch(url, options = {}, ms = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function cstDate(date = new Date()) {
  const shifted = new Date(date.getTime() + 8 * 3600 * 1000);
  return shifted.toISOString().slice(0, 10);
}

export function cstMonth(date = new Date()) {
  return cstDate(date).slice(0, 7);
}

export function envInt(env, name, fallback) {
  const v = Number.parseInt(env[name], 10);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

export function envFloat(env, name, fallback) {
  const v = Number.parseFloat(env[name]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

export function getClientIp(request) {
  const ip = request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For');
  return ip ? ip.split(',')[0].trim() : 'unknown';
}
