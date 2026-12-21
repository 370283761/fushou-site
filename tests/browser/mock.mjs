import assert from 'node:assert/strict';

// Simulate only the API in a dedicated local test tab. Normal assets and pages load as usual.
function install() {
  const real = window.fetch;
  const ok = data=>Response.json({ok:true,...data});
  const error = (status,code)=>Response.json({error:{code}},{status});
  const state=window.scenario={asks:[],leads:[],offline:false,failLead:false};
  window.fetch=async (url,init={})=>{
    const {pathname}=new URL(url,location.href);
    if (!pathname.startsWith('/api/')) return real(url,init);
    if (pathname==='/api/health') return state.offline ? error(503,'disabled') :
      ok({web_guest_enabled:true,soft_lead_enabled:true,lead_required:false});
    if (pathname==='/api/lead/me') return ok({name:'读者'});
    const body=JSON.parse(init.body);
    if (pathname==='/api/lead') {
      state.leads.push(body);
      return state.failLead ? error(503,'busy') : ok({token:'mock',name:body.name});
    }
    state.asks.push(body);
    if (state.expire && init.headers.authorization) return error(401,'lead_required');
    if (state.failure) return error(...state.failure);
    if (state.timeout) throw new DOMException('Timed out','AbortError');
    if (state.hold) await new Promise(resolve=>state.release=resolve);
    return ok({answer:'模拟回答 <i>文本</i>[1]',followups:[],citations:state.citations || [{
      article:'ai-and-teams',block:'p-11',title:'带团队',quote:'节选',url:'https://invalid.test/',
    }]});
  };
}

export async function verifyMock({open,viewport,run,ask,answered,click,waitFor,send}) {
  await send('Page.addScriptToEvaluateOnNewDocument',{source:'('+install.toString()+')()'});
  await viewport(390,844);
  async function start() {
    await open('about.html');
    await open('#ask');
    await waitFor('document.querySelector("#ask-mode-label").textContent==="在线问答"');
  }
  async function third() {
    await ask('你好',1); await ask('最近写了什么？',2); await ask('带团队',3);
  }
  const submit=()=>click('#invite-form [type=submit]');
  const hidden=()=>run('document.querySelector("#invite").hidden');
  const key='fushou-lead-v1';
  await start();
  await third();
  assert.equal(await hidden(),false);
  await submit();
  await run('document.querySelector("#contact").value="sample@example.test"');
  await submit();
  assert.equal(await run('scenario.leads.length'),0);
  await click('#agree');
  await run('scenario.failLead=true');
  await submit();
  await waitFor('!document.querySelector("#invite-error").hidden');
  assert.equal(await run('document.querySelector("#contact").value'),'sample@example.test');
  await ask('那他后来怎么做？',4);
  assert.equal(await hidden(),true);
  assert.deepEqual(await run('scenario.asks.at(-1).blocks'),['p-11']);
  assert.doesNotMatch(await run('JSON.stringify([scenario.asks,sessionStorage,localStorage])'),/sample@example/);
  await ask('外脑是什么？',5);
  assert.deepEqual(await run('scenario.asks.at(-1)'),{question:'外脑是什么？'});
  assert.equal(await run('document.querySelector(".answer i")'),null);
  await click('.cite');
  assert.match(await run('document.querySelector("#source-link").href'),/articles\/ai-and-teams.html#p-11$/);
  for (const field of ['nickname','contact']) {
    await start(); await third();
    await run(`document.querySelector("#${field}").value="example@test.invalid"`);
    await click('#agree'); await submit();
    await waitFor('document.querySelector("#lead-clear")');
    assert.equal(await run('scenario.leads[0].kind'),'soft');
    assert.deepEqual(await run(`Object.keys(JSON.parse(localStorage.getItem('${key}'))).sort()`),['name','token']);
    if (field==='contact') assert.doesNotMatch(await run('JSON.stringify(localStorage)'),/example@test/);
    await start(); await third();
    assert.equal(await hidden(),true);
    if (field==='nickname') await click('#lead-clear');
    else {
      await run('scenario.expire=true');
      await ask('笔记',4);
      assert.equal(await run('scenario.asks.length'),3);
    }
    assert.equal(await run(`localStorage.getItem('${key}')`),null);
  }
  console.log('PASS consent, skip on fourth, failed submission, single field, storage, verified and expired visitor');
  await start();
  await ask('你好',1); await ask('你是谁',2);
  await run('scenario.failure=[502,"proxy_upstream"]');
  await ask('笔记',3);
  assert.equal(await hidden(),true);
  assert.ok(await run('document.querySelector(".ask-error").innerText.includes("保留")'));
  await run('scenario.failure=null');
  await click('[data-retry]');
  await answered(3);
  assert.equal(await hidden(),false);
  await click('#skip-invite');
  let n=3;
  for(const [code,word] of [['rate_limited','一分钟'],['daily_limit','个人'],['daily_busy','全站'],['monthly_cap','本月'],['budget_exhausted','预算']]){
    await run(`scenario.failure=[429,'${code}']`);
    await ask('外脑',++n);
    assert.ok((await run('document.querySelector(".exchange:last-child .ask-error").innerText')).includes(word));
  }
  await run('scenario.failure=null;scenario.offline=true;scenario.timeout=true');
  await ask('笔记',++n);
  await ask('团队',++n);
  await run('scenario.timeout=false;scenario.offline=false;scenario.hold=true');
  await click('#restart');
  await run('document.querySelector(".prompt-btn:nth-child(2)").click();document.querySelector(".prompt-btn:nth-child(2)").click()');
  await waitFor('scenario.release');
  const before=await run('scenario.asks.length');
  await click('#restart');
  await run('scenario.release();scenario.hold=false');
  await ask('那他后来怎么做？',1);
  assert.equal(await run('scenario.asks.length'),before+1);
  assert.equal(await run('scenario.asks.at(-1).article'),undefined);
  await click('#restart');
  await run(`scenario.citations=[
    {article:'ai-and-teams',block:'p-11',title:'团队',quote:'节选'},
    ...['p-7','p-8','p-24','p-25','p-9'].map(block=>({article:'854-notes-external-brain',block,title:'笔记',quote:'节选'}))
  ]`);
  await ask('芦苇怎么用 AI 记笔记？',1);
  await run('scenario.citations=[scenario.citations[0],scenario.citations[1],scenario.citations[1]]');
  await ask('那他后来怎么做？',2);
  assert.deepEqual(await run('scenario.asks.at(-1)'),{
    question:'那他后来怎么做？',article:'854-notes-external-brain',blocks:['p-7','p-8','p-24','p-25']
  });
  await ask('然后呢？',3);
  assert.deepEqual(await run('scenario.asks.at(-1)'),{question:'然后呢？'});
  console.log('PASS multi-source context, four-block cap, ambiguous follow-up');
  console.log('PASS retries, throttling, service offline, abandoned request, fresh context');
}
