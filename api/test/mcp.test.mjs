import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './fixture.mjs';

test('MCP checks full record even for cached web answers, read-only tools stay public',async t=>{
  const {call,db,prompts,ttl} = setup(t);
  const input = {name:'甲',contact:'private@example.test',consent:true};
  const soft = await call('/api/lead',{...input,kind:'soft'});
  const full = await call('/api/lead',input);
  const mcp = async (token,name='ask_site')=>(await call('/mcp',{id:1,jsonrpc:'2.0',method:'tools/call',
    params:{name,arguments:{query:'笔记',question:'笔记',source:'web'}}},token)).result;
  assert.equal(soft.status,200);
  assert.equal(ttl.get('lead:data:'+soft.lead_id),90*86400);
  assert.equal((await call('/api/ask',{question:'笔记'},soft.token)).status,200);
  assert.equal((await mcp()).isError,true);
  assert.equal((await mcp(soft.token)).isError,true);
  assert.equal((await mcp(null,'search_site')).isError,false);
  const key='lead:data:'+full.lead_id;
  const old=JSON.parse(db.get(key));
  delete old.kind;
  db.set(key,JSON.stringify(old));
  assert.equal((await mcp(full.token)).isError,false);
  db.delete(key);
  assert.equal((await mcp(full.token)).isError,true);
  assert.equal((await call('/api/lead/me',null,full.token)).status,401);
  assert.doesNotMatch(JSON.stringify(prompts),/private@example|甲/);
});
