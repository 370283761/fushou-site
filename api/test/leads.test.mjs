import test from 'node:test';
import assert from 'node:assert/strict';
import { validateLead, createLead, checkLeadToken, listLeads, deleteLead } from '../src/leads.js';

class FakeKV {
  constructor() { this.m = new Map(); }
  async get(k) { return this.m.has(k) ? this.m.get(k) : null; }
  async put(k, v) { this.m.set(k, String(v)); }
  async delete(k) { this.m.delete(k); }
  async list({ prefix } = {}) {
    return { keys: [...this.m.keys()].filter((k) => !prefix || k.startsWith(prefix)).map((name) => ({ name })), list_complete: true };
  }
}

const env = () => ({
  KV: new FakeKV(),
  SESSION_SECRET: 'unit-test-secret-please-change',
  IP_SALT: 'test',
  LEAD_PER_IP_PER_HOUR: '5',
  LEAD_PER_IP_PER_DAY: '20',
  LEAD_GLOBAL_DAILY_CAP: '50',
  LEAD_TTL_DAYS: '90',
  TOKEN_TTL_DAYS: '90',
});

const valid = { name: '测试用户', contact: 'test@example.com', note: '想聊聊', consent: true };

test('validateLead requires name, contact and consent; limits lengths', () => {
  assert.equal(validateLead(valid).ok, true);
  assert.equal(validateLead({ ...valid, name: '  ' }).ok, false);
  assert.equal(validateLead({ ...valid, contact: 'x' }).ok, false);
  assert.equal(validateLead({ ...valid, consent: false }).ok, false);
  assert.equal(validateLead({ ...valid, name: 'a'.repeat(41) }).ok, false);
  assert.equal(validateLead({ ...valid, note: 'a'.repeat(201) }).ok, false);
  const v = validateLead({ ...valid, name: '  小  王  ', note: '' });
  assert.equal(v.clean.name, '小 王');
  assert.equal(v.clean.note, '');
});

test('createLead stores minimal lead and returns valid token; no IP in record', async () => {
  const e = env();
  const r = await createLead(valid, e, '1.2.3.4');
  assert.equal(r.ok, true);
  assert.equal(r.body.name, '测试用户');
  assert.ok(r.body.token);
  assert.ok(r.body.lead_id);
  assert.equal(r.body.expires_in_days, 90);
  const stored = JSON.parse(await e.KV.get('lead:data:' + r.body.lead_id));
  assert.equal(stored.contact, 'test@example.com');
  assert.equal(stored.note, '想聊聊');
  assert.ok(stored.consent_at);
  assert.equal(stored.source, 'web');
  assert.equal(JSON.stringify(stored).includes('1.2.3.4'), false);
  const chk = await checkLeadToken(r.body.token, e);
  assert.equal(chk.ok, true);
  assert.equal(chk.lead.name, '测试用户');
});

test('createLead rejects missing consent / invalid input', async () => {
  const e = env();
  const r = await createLead({ ...valid, consent: false }, e, '1.2.3.4');
  assert.equal(r.ok, false);
  assert.equal(r.status, 400);
  assert.equal(r.error.code, 'invalid_lead');
  assert.equal((await listLeads(e)).length, 0);
});

test('checkLeadToken rejects deleted lead and malformed tokens', async () => {
  const e = env();
  const r = await createLead(valid, e, '1.2.3.4');
  assert.equal((await checkLeadToken('bogus.token', e)).ok, false);
  assert.equal(await deleteLead(e, r.body.lead_id), true);
  const chk = await checkLeadToken(r.body.token, e);
  assert.equal(chk.ok, false);
  assert.equal(chk.reason, 'expired');
  assert.equal(await deleteLead(e, r.body.lead_id), false);
});

test('lead creation is rate-limited per IP hash', async () => {
  const e = env();
  e.LEAD_PER_IP_PER_HOUR = '1';
  const a = await createLead(valid, e, '9.9.9.9');
  const b = await createLead({ ...valid, contact: 'other@example.com' }, e, '9.9.9.9');
  assert.equal(a.ok, true);
  assert.equal(b.ok, false);
  assert.equal(b.status, 429);
  assert.equal(b.error.code, 'lead_rate_limited');
});

test('listLeads returns stored leads sorted newest first', async () => {
  const e = env();
  await createLead({ ...valid, name: '甲', contact: 'a@example.com' }, e, '1.1.1.1');
  await createLead({ ...valid, name: '乙', contact: 'b@example.com' }, e, '1.1.1.2');
  const leads = await listLeads(e);
  assert.equal(leads.length, 2);
  assert.ok(leads[0].created_at >= leads[1].created_at);
});

test('soft requires opt-in and at least one bounded field, never weakens legacy checks',async ()=>{
  const e=env();
  const soft={kind:'soft',consent:true};
  assert.equal((await createLead({...soft,name:'A'},e)).ok,false);
  e.WEB_GUEST_ENABLED=e.SOFT_LEAD_ENABLED='true';
  for (const patch of [{name:'甲'},{contact:'abc@example.org'}]) {
    const r=await createLead({...soft,...patch},e);
    assert.equal(r.ok,true);
    assert.equal((await checkLeadToken(r.body.token,e)).lead.kind,'soft');
    assert.equal('contact' in r.body,false);
  }
  for (const patch of [{name:' '},{name:'乙',consent:false},{contact:'a'.repeat(101)},{name:'😀'.repeat(41)},{name:{}},{kind:'other',...valid}])
    assert.equal((await createLead({...soft,...patch},e)).status,400);
  assert.equal((await createLead({name:'甲',consent:true},e)).status,400);
});
