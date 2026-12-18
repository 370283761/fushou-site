import test from 'node:test';
import assert from 'node:assert/strict';
import { createLeadToken, verifyLeadToken } from '../src/auth.js';

const env = { SESSION_SECRET: 'unit-test-secret-please-change' };

test('create and verify lead token', async () => {
  const token = await createLeadToken('lead-123', env, 90);
  assert.match(token, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  const p = await verifyLeadToken(token, env);
  assert.equal(p.lid, 'lead-123');
  assert.ok(p.exp > Math.floor(Date.now() / 1000));
});

test('tampered token rejected', async () => {
  const token = await createLeadToken('lead-123', env, 90);
  const [p, sig] = token.split('.');
  assert.equal(await verifyLeadToken(p + '.x' + sig.slice(1), env), null);
  assert.equal(await verifyLeadToken(token + 'x', env), null);
  const other = { SESSION_SECRET: 'another-secret' };
  assert.equal(await verifyLeadToken(token, other), null);
});

test('expired token rejected', async () => {
  const t0 = Date.now() - 100 * 86400 * 1000;
  const token = await createLeadToken('lead-123', env, 90, t0);
  assert.equal(await verifyLeadToken(token, env), null);
});

test('missing secret / malformed token rejected', async () => {
  const token = await createLeadToken('lead-123', env, 90);
  assert.equal(await verifyLeadToken(token, {}), null);
  assert.equal(await verifyLeadToken('not-a-token', env), null);
  assert.equal(await verifyLeadToken('', env), null);
});
