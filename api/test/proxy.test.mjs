import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import proxy from '../pages-proxy/_worker.js';
import { setup } from './fixture.mjs';

test('Pages proxy forwards CORS, body, credentials, query, status and rate limits', async t=>{
  const {env,request,fetch} = setup(t);
  env.PER_IP_PER_MIN='1';
  const forward = async (url,init) => {
    assert.equal(new URL(url).hostname,'fushou-site-api.fushou.workers.dev');
    return worker.fetch(new Request(url,{...init,duplex:'half'}),env);
  };
  const call = (...args) => {
    fetch.mock.mockImplementationOnce(forward);
    return proxy.fetch(request(...args));
  };
  const preflight=await call('/api/ask',null,null,'OPTIONS');
  assert.equal(preflight.status,204);
  assert.equal(preflight.headers.get('access-control-allow-origin'),env.SITE_ORIGIN);
  assert.ok((await (await call('/api/health')).json()).web_guest_enabled);
  assert.equal((await call('/api/search?q=notes')).status,200);
  const {token}=await (await call('/api/lead',{kind:'soft',name:'甲',consent:true})).json();
  assert.ok(token);
  assert.equal((await call('/api/lead/me',null,token)).status,200);
  assert.equal((await call('/api/ask',{question:'笔记'},'bad')).status,401);
  assert.equal((await call('/api/ask',{question:'笔记'},token)).status,200);
  assert.equal((await call('/api/ask',{question:'团队'})).status,429);
  fetch.mock.mockImplementationOnce(()=>{throw Error('offline');});
  assert.equal((await proxy.fetch(request('/api/health'))).status,502);
});
