import test from 'node:test';
import assert from 'node:assert/strict';
import { computeCostUsd, checkGuards, hashIp, recordUsage, getBudgetInfo } from '../src/store.js';

class FakeKV {
  constructor() { this.m = new Map(); }
  async get(k) { return this.m.has(k) ? this.m.get(k) : null; }
  async put(k, v) { this.m.set(k, String(v)); }
}

const env = {
  KV: new FakeKV(),
  IP_SALT: 'test',
  PER_IP_PER_MIN: '2',
  PER_IP_PER_DAY: '5',
  GLOBAL_DAILY_CAP: '10',
  MONTHLY_REQUEST_CAP: '20',
  MONTHLY_BUDGET_CNY: '10',
  USD_CNY: '7.2',
  PRICE_INPUT_MISS_USD_PER_M: '0.30',
  PRICE_INPUT_HIT_USD_PER_M: '0.006',
  PRICE_OUTPUT_USD_PER_M: '1.20',
};

test('computeCostUsd uses cache hit/miss/output prices', () => {
  const cost = computeCostUsd({ prompt_tokens: 2000, prompt_cache_hit_tokens: 1000, prompt_cache_miss_tokens: 1000, completion_tokens: 500 }, env);
  const expected = (1000 * 0.30 + 1000 * 0.006 + 500 * 1.20) / 1e6;
  assert.ok(Math.abs(cost - expected) < 1e-12);
});

test('checkGuards enforces per-minute limit and budget', async () => {
  const e = { ...env, KV: new FakeKV() };
  const ip = await hashIp('1.2.3.4', e);
  const now = new Date('2026-12-18T02:00:00Z');
  assert.equal((await checkGuards(e, ip, now)).ok, true);
  assert.equal((await checkGuards(e, ip, now)).ok, true);
  const third = await checkGuards(e, ip, now);
  assert.equal(third.ok, false);
  assert.equal(third.code, 'rate_limited');

  const e2 = { ...env, KV: new FakeKV() };
  const ip2 = await hashIp('5.6.7.8', e2);
  const month = '2026-12';
  await e2.KV.put('budget:' + month, '2'); // 2 USD > 10/7.2
  const blocked = await checkGuards(e2, ip2, now);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'budget_exhausted');
});

test('recordUsage updates budget and monthly requests; getBudgetInfo reads them', async () => {
  const e = { ...env, KV: new FakeKV() };
  const now = new Date('2026-12-18T02:00:00Z');
  await recordUsage(e, 0.01, now);
  await recordUsage(e, 0.02, now);
  const info = await getBudgetInfo(e, now);
  assert.equal(info.requests, 2);
  assert.ok(Math.abs(info.spentCny - 0.03 * 7.2) < 1e-9);
  assert.equal(info.budgetCny, 10);
});

test('daily, global, monthly limits are distinct and missing KV fails closed', async ()=>{
  const date=new Date('2026-12-18T02:00:00Z');
  for (const [key,code] of [['rl:d:abc:2026-12-18','daily_limit'],['rl:g:2026-12-18','daily_busy'],['rl:r:2026-12','monthly_cap']]) {
    const KV=new FakeKV();
    await KV.put(key,1000);
    assert.equal((await checkGuards({KV},'abc',date)).code,code);
  }
  assert.equal((await checkGuards({},'abc',date)).status,503);
});
