// 留资 token：HMAC-SHA256 签名，放在 Authorization: Bearer 里；无状态、可过期。
function b64urlFromBytes(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlFromString(str) {
  return b64urlFromBytes(new TextEncoder().encode(str));
}

function bytesFromB64url(str) {
  const s = str.replace(/-/g, '+').replace(/_/g, '/');
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const bin = atob(s + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function hmacKey(secret) {
  return crypto.subtle.importKey('raw', new TextEncoder().encode(String(secret)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

async function sign(payload, secret) {
  const key = await hmacKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  return b64urlFromBytes(new Uint8Array(sig));
}

export async function createLeadToken(leadId, env, ttlDays = 90, nowMs = Date.now()) {
  if (!env.SESSION_SECRET) throw new Error('SESSION_SECRET not configured');
  const exp = Math.floor(nowMs / 1000) + Math.round(Number(ttlDays) * 86400);
  const payload = b64urlFromString(JSON.stringify({ lid: leadId, exp }));
  return payload + '.' + (await sign(payload, env.SESSION_SECRET));
}

export async function verifyLeadToken(token, env, nowMs = Date.now()) {
  if (!env.SESSION_SECRET || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [payload, sig] = parts;
  try {
    const key = await hmacKey(env.SESSION_SECRET);
    const ok = await crypto.subtle.verify('HMAC', key, bytesFromB64url(sig), new TextEncoder().encode(payload));
    if (!ok) return null;
    const data = JSON.parse(new TextDecoder().decode(bytesFromB64url(payload)));
    if (!data || typeof data.lid !== 'string' || typeof data.exp !== 'number') return null;
    if (data.exp * 1000 < nowMs) return null;
    return data;
  } catch (e) {
    return null;
  }
}

export function extractBearer(request) {
  const h = (request && request.headers && request.headers.get('Authorization')) || '';
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return m ? m[1].trim() : '';
}
