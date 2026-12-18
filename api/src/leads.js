// 留资：最少必要信息（称呼、联系方式、选填想聊什么、同意）+ 90 天 TTL。
// 不保存 IP / UA；限流计数只用 IP 的哈希。
import { createLeadToken, verifyLeadToken } from './auth.js';
import { hashIp, checkLeadGuards } from './store.js';
import { envInt } from './util.js';

export const PRIVACY_VERSION = '2026-12-18-v1';

function cleanText(value, max) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, max + 1);
}

export function validateLead(input) {
  const src = input && typeof input === 'object' ? input : {};
  const errors = [];
  const name = cleanText(src.name, 40);
  const contact = cleanText(src.contact, 100);
  const note = cleanText(src.note, 200);
  if (!name) errors.push('请填写称呼。');
  else if ([...name].length > 40) errors.push('称呼最多 40 个字。');
  if (!contact) errors.push('请填写邮箱或微信号。');
  else if ([...contact].length < 3 || [...contact].length > 100) errors.push('联系方式需要 3–100 个字符。');
  if (src.consent !== true) errors.push('需要勾选同意《留资与隐私说明》。');
  if ([...note].length > 200) errors.push('想聊什么最多 200 个字。');
  return { ok: errors.length === 0, errors, clean: { name, contact, note } };
}

export async function checkLeadToken(token, env) {
  if (!env.KV) return { ok: false, reason: 'unavailable' };
  const payload = await verifyLeadToken(token, env);
  if (!payload) return { ok: false, reason: 'invalid' };
  const raw = await env.KV.get('lead:data:' + payload.lid);
  if (!raw) return { ok: false, reason: 'expired' };
  try {
    const lead = JSON.parse(raw);
    return { ok: true, lead, payload };
  } catch (e) {
    return { ok: false, reason: 'invalid' };
  }
}

export async function createLead(input, env, ip = 'unknown') {
  if (!env.KV || !env.SESSION_SECRET) {
    return { ok: false, status: 503, error: { code: 'not_configured', message: '留资功能还没有配置好，请稍后再试。' } };
  }
  const v = validateLead(input);
  if (!v.ok) return { ok: false, status: 400, error: { code: 'invalid_lead', message: v.errors[0], fields: v.errors } };

  const ipHash = await hashIp(ip, env);
  const guard = await checkLeadGuards(env, ipHash);
  if (!guard.ok) return { ok: false, status: guard.status || 429, error: { code: guard.code || 'rate_limited', message: guard.message || '稍后再试。' } };

  const now = new Date();
  const id = crypto.randomUUID();
  const lead = {
    id,
    name: v.clean.name,
    contact: v.clean.contact,
    note: v.clean.note,
    consent_at: now.toISOString(),
    created_at: now.toISOString(),
    privacy_version: PRIVACY_VERSION,
    source: 'web',
  };
  const leadTtl = envInt(env, 'LEAD_TTL_DAYS', 90) * 86400;
  const tokenTtl = envInt(env, 'TOKEN_TTL_DAYS', 90);
  await env.KV.put('lead:data:' + id, JSON.stringify(lead), { expirationTtl: leadTtl });
  const token = await createLeadToken(id, env, tokenTtl);
  return {
    ok: true,
    status: 200,
    body: { ok: true, lead_id: id, name: lead.name, token, expires_in_days: tokenTtl, privacy_version: PRIVACY_VERSION },
  };
}

export async function listLeads(env, limit = 100) {
  if (!env.KV) return [];
  const max = Math.min(Math.max(Number(limit) || 100, 1), 500);
  const keys = [];
  let cursor;
  for (let page = 0; page < 5; page++) {
    const r = await env.KV.list({ prefix: 'lead:data:', cursor, limit: 1000 });
    keys.push(...(r.keys || []));
    cursor = r.list_complete ? undefined : r.cursor;
    if (!cursor) break;
  }
  const leads = [];
  for (const k of keys) {
    const raw = await env.KV.get(k.name);
    if (!raw) continue;
    try {
      leads.push(JSON.parse(raw));
    } catch (e) {}
  }
  leads.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  return leads.slice(0, max);
}

export async function deleteLead(env, id) {
  if (!env.KV) return false;
  const key = 'lead:data:' + String(id || '');
  const existing = await env.KV.get(key);
  if (!existing) return false;
  await env.KV.delete(key);
  return true;
}
