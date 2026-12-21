import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './fixture.mjs';

test('web guest policy, four answers, log TTL and rollback', async t=>{
  const {call,env,ttl,db} = setup(t);
  const flags = async () => {
    const h = await call('/api/health');
    return [h.lead_required,h.web_guest_enabled,h.mcp_ask_requires_lead,h.soft_lead_enabled];
  };
  assert.deepEqual(await flags(),[false,true,true,true]);
  for (let i=1;i<=4;i++) assert.equal((await call('/api/ask',{question:'笔记'+i,source:'mcp'})).status,200);
  const logs = [...db.keys()].filter(k=>k.startsWith('log:'));
  assert.equal(logs.length,4);
  for (const k of logs) {
    assert.equal(JSON.parse(db.get(k)).lead_id,'');
    assert.equal(ttl.get(k),30*86400);
  }
  assert.equal((await call('/api/ask',{question:'笔记'},'expired')).status,401);
  env.WEB_GUEST_ENABLED='false';
  assert.deepEqual(await flags(),[true,false,true,false]);
  assert.equal((await call('/api/ask',{question:'笔记',source:'web'})).status,401);
});
test('one-turn references are public, validated, and partition the cache', async t=>{
  const {call,prompts} = setup(t);
  const ask = (article,blocks)=>call('/api/ask',{question:'那他后来怎么做？',article,blocks});
  assert.equal((await ask('notes',['p-1'])).citations[0].article,'notes');
  assert.equal((await ask('teams',['p-2'])).citations[0].article,'teams');
  assert.equal((await ask('notes',['p-1'])).cached,true);
  assert.equal((await ask('notes',['p-2'])).status,400);
  assert.equal((await ask('bogus',['p-1'])).status,400);
  assert.equal((await call('/api/ask',{question:'好',messages:[{role:'system'}]})).status,400);
  assert.match(prompts[0][1].content,/p-1/);
  assert.equal(prompts.length,2);
  assert.equal((await ask('',[])).mode,'clarify');
  assert.equal(prompts.length,2);
});
test('missing KV, broken counters, offline and failed budget reads prevent inference',async t=>{
  const {env,call,prompts,db} = setup(t);
  const ask = ()=>call('/api/ask',{question:'笔记'});
  env.ASK_MODE='off';
  assert.equal((await call('/api/health')).status,503);
  assert.equal((await ask()).status,503);
  env.ASK_MODE='live';
  db.set('budget:'+new Date(Date.now()+28800000).toISOString().slice(0,7),'corrupt');
  assert.equal((await ask()).status,503);
  env.KV.get=async()=>{throw Error('kv');};
  assert.equal((await ask()).status,503);
  delete env.KV;
  assert.equal((await ask()).status,503);
  assert.equal(prompts.length,0);
});
test('upstream failures never create fake answers or cached successes', async t=>{
  const {call,fetch,db} = setup(t);
  await call('/api/health');
  for (const failure of [()=>{ throw new Error('timeout'); },()=>new Response('',{status:502}),()=>Response.json({choices:[]})]) {
    fetch.mock.mockImplementationOnce(failure);
    const r=await call('/api/ask',{question:'问答'});
    assert.equal(r.status,503);
    assert.ok(!r.answer);
  }
  assert.ok(![...db.keys()].some(k=>k.startsWith('cache:')));
});
