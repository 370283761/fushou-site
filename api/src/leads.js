// 留资：最少必要信息（称呼、联系方式、选填想聊什么、同意）+ 90 天 TTL。
// 不保存 IP / UA；限流计数只用 IP 的哈希。
import { createLeadToken, verifyLeadToken } from './auth.js';
import { hashIp, checkLeadGuards } from './store.js';
import { envInt } from './util.js';

export const PRIVACY_VERSION = '2026-12-21-v2';

export function policy(env) {
  const guest = env.WEB_GUEST_ENABLED === 'true';
  return {
    lead_required: !guest, web_guest_enabled: guest, mcp_ask_requires_lead: true,
    soft_lead_enabled: guest && env.SOFT_LEAD_ENABLED === 'true',
  };
}

export function validateLead(input) {
  const {kind='full', consent, ...fields} = input || {};
  const errors = [];
  if (!['soft','full'].includes(kind)) errors.push('不支持的提交类型。');
  function clean(key,limit,label) {
    const value = fields[key] ?? '';
    if (typeof value !== 'string') { errors.push(label+'格式不正确。'); return ''; }
    const text = value.trim().replace(/\s+/g, ' ');
    if ([...text].length > limit) errors.push(label+'最多 '+limit+' 个字。');
    return text;
  }
  const name = clean('name',40,'称呼');
  const contact = clean('contact',100,'联系方式');
  const note = clean('note',200,'想聊什么');
  if (kind === 'soft') {
    if (!name && !contact) errors.push('请填写称呼或联系方式。');
    if (note) errors.push('此表单仅接受称呼和联系方式。');
  } else {
    if (!name) errors.push('请填写称呼。');
    if (!contact) errors.push('请填写邮箱或微信号。');
  }
  if (contact && [...contact].length < 3) errors.push('联系方式至少需要 3 个字符。');
  if (consent !== true) errors.push('需要勾选同意《留资与隐私说明》。');
  return {ok: !errors.length, errors, clean:{kind,name,contact,note}};
}

export async function checkLeadToken(token, env) {
  if (!env.KV) return { ok: false, reason: 'unavailable' };
  const payload = await verifyLeadToken(token, env);
  if (!payload) return { ok: false, reason: 'invalid' };
  const raw = await env.KV.get('lead:data:' + payload.lid);
  if (!raw) return { ok: false, reason: 'expired' };
  try {
    const lead = JSON.parse(raw);
    if (lead?.id !== payload.lid) return {ok:false, reason:'invalid'};
    return { ok: true, lead, payload };
  } catch (e) {
    return { ok: false, reason: 'invalid' };
  }
}

export async function createLead(input, env, ip = 'unknown') {
  if (!env.KV || !env.SESSION_SECRET) {
    return { ok: false, status: 503, error: { code: 'not_configured', message: '留资功能还没有配置好，请稍后再试。' } };
  }
  if (input?.kind === 'soft' && !policy(env).soft_lead_enabled) {
    return {ok:false,status:403,error:{code:'soft_disabled',message:'邀请暂未开放，可以继续提问。'}};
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
    kind: v.clean.kind,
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
