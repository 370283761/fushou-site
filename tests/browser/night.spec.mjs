// Node 22+ and a local Chromium started with --remote-debugging-port=9341.
import {verifyLive} from './live.mjs';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { once } from 'node:events';

const site = new URL(process.argv[2] || 'http://127.0.0.1:8123/');
assert.ok(['localhost', '127.0.0.1'].includes(site.hostname) && site.pathname.endsWith('/'));
const html = await (await fetch(site)).text();
const notes = (await (await fetch(new URL('site.json', site))).json()).articles;
const live = process.argv.includes('--live');
const mock = process.argv.includes('--mock');
const api = html.match(/name="fushou-api-base" content="([^"]+)"/)?.[1];
assert.ok(html.includes('id="qa-data"') && (live || mock ? /^http:\/\/127\.0\.0\.1:\d+$/.test(api) : !api), 'Only test a local Worker or a static preview');
const browser = 'http://127.0.0.1:' + (process.env.CDP_PORT || 9341);
const tab = await (await fetch(browser + '/json/new?about:blank', {method:'PUT'})).json();
const ws = new WebSocket(tab.webSocketDebuggerUrl);
await once(ws, 'open');
const pending = new Map(), errors = [];
let id = 0;
ws.onmessage = ({data}) => {
  const msg = JSON.parse(data);
  if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description);
  if (msg.method === 'Network.requestWillBeSent') {
    const {url, method} = msg.params.request;
    if (api && url.startsWith(api+'/api/')) return;
    if (/^https?:/.test(url) && (!url.startsWith(site.href) || method !== 'GET')) errors.push(method + ' ' + url);
  }
  if (msg.method === 'Network.responseReceived' && msg.params.response.status >= 400)
    errors.push(msg.params.response.url);
  if (!pending.has(msg.id)) return;
  pending.get(msg.id)(msg);
  pending.delete(msg.id);
};
async function send(method, params = {}) {
  const reply = new Promise(resolve => pending.set(++id, resolve));
  ws.send(JSON.stringify({id, method, params}));
  const msg = await reply;
  if (msg.error) throw new Error(method + ': ' + msg.error.message);
  return msg.result;
}
async function run(expression) {
  const {result, exceptionDetails} = await send('Runtime.evaluate', {expression, returnByValue:true, awaitPromise:true});
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || expression);
  return result.value;
}
async function waitFor(expression) {
  for (let i = 0; i < (live?850:140); i++) {
    if (await run('Boolean(' + expression + ')')) return;
    await delay(50);
  }
  throw new Error('Timed out: ' + expression + ' at ' + await run('location.href') + ' ' + errors.join(', '));
}
const el = selector => 'document.querySelector(' + JSON.stringify(selector) + ')';
const click = selector => run(el(selector) + '.click()');
const viewport = (width,height) => send('Emulation.setDeviceMetricsOverride', {width,height,deviceScaleFactor:1,mobile:width<500});
async function open(path) {
  const url = new URL(path, site).href;
  const loaded = new Promise(resolve => {
    const listener = ({data}) => {
      if (JSON.parse(data).method === 'Page.loadEventFired') {
        ws.removeEventListener('message', listener);
        resolve();
      }
    };
    ws.addEventListener('message', listener);
  });
  const {loaderId, errorText} = await send('Page.navigate', {url});
  assert.ok(!errorText, errorText);
  if (loaderId) await loaded;
  // A background tab may suspend its animation clock indefinitely.
  await run('document.fonts.ready.then(() => document.getAnimations().filter(a => a.playState === "running" && Number.isFinite(a.effect.getComputedTiming().endTime)).forEach(a=>a.finish()))');
  await checkPage();
}
async function checkPage() {
  assert.ok(await run('document.documentElement.scrollWidth <= innerWidth'), await run('location.href + " overflow at " + innerWidth'));
  await waitFor('[...document.images].every(img => img.loading === "lazy" || img.naturalWidth > 0)');
}
async function shot(name) {
  if (!process.env.SHOT_DIR) return;
  const {data} = await send('Page.captureScreenshot', {format:'png'});
  await writeFile(process.env.SHOT_DIR + '/' + name + '.png', Buffer.from(data,'base64'));
}
const answered = n => waitFor('document.querySelectorAll(".exchange").length === ' + n + ' && document.getElementById("pending").hidden');
async function ask(text, n) {
  await run(el('#ask-input') + '.focus()');
  await send('Input.insertText', {text});
  for (const type of ['keyDown','keyUp']) await send('Input.dispatchKeyEvent', {type,key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:type==='keyDown'?'\r':''});
  await answered(n);
  await checkPage();
}
try {
  for (const name of ['Page','Runtime','Network']) await send(name+'.enable');
  await send('Page.bringToFront');
  const helpers = {open,viewport,run,ask,answered,click,shot,waitFor,send};
  if (live) await verifyLive(helpers);
  else if (mock) await (await import('./mock.mjs')).verifyMock(helpers);
  else { await verifyStudio(); await verifyStatic(); }
  assert.deepEqual(errors,[]);
} finally {
  ws.close();
  await fetch(browser + '/json/close/' + tab.id);
}

async function verifyStatic() {
  for (const [w,h] of [[1366,768],[1440,900],[320,568],[768,1024],[844,390],[390,844]]) {
    await viewport(w,h);
    await open('#ask');
    assert.ok(await run(`scrollY === 0 && !document.querySelector('.exchange') &&
      document.querySelectorAll('.prompt-btn').length === 3 && !document.querySelector('#ask-input').value &&
      document.querySelector('#ask-input').getBoundingClientRect().bottom <= innerHeight &&
      [...document.querySelectorAll('.ask-submit,.prompt-btn')].every(b=>b.offsetHeight>=44) &&
      [...document.querySelectorAll('.composer-info p, .prompt-label, .welcome-intro, .topnav a')].every(p=>parseFloat(getComputedStyle(p).fontSize)>=12)`), 'welcome ' + w);
    if ([1366,1440,390].includes(w)) {
      assert.ok(await run(el('.welcome-footer')+'.getBoundingClientRect().bottom <= innerHeight'));
      await shot('home-'+w);
    }
    console.log('PASS welcome', w, h);
  }
  await click('.ask-submit');
  await answered(0);
  await click('.prompt-btn:nth-child(2)');
  assert.ok(await run(el('.ask-submit')+'.disabled'));
  await answered(1);
  await checkPage();
  await shot('answer-390');
  await ask('带 AI 和团队，为何都返工？',2);
  await click('[data-round="1"] .cite');
  assert.match(await run(el('#source-link')+'.href'), /ai-and-teams.html#p-11$/);
  await click('[data-close]');
  await run(el('#ask-input')+'.value="未发出的草稿"');
  await run(el('.cite')+'.scrollIntoView({block:"center"});'+el('.cite')+'.focus()');
  const y = await run('scrollY');
  await click('.cite');
  assert.ok(await run(el('#source-dialog')+'.open'));
  assert.match(await run(el('#source-link')+'.href'), /854-notes-external-brain.html#ul-1$/);
  await shot('source-390');
  await click('#source-link');
  await waitFor('document.querySelector("#ul-1.located") && document.title.includes("854")');
  await checkPage();
  assert.ok(await run('document.querySelector("#ul-1").getBoundingClientRect().top >= document.querySelector(".topbar").offsetHeight && document.querySelector("#ul-1").getBoundingClientRect().top < innerHeight'));
  await shot('original-390');
  const article = await run('location.href');
  await run('history.back()');
  await answered(2);
  assert.ok(await run('document.activeElement.matches(".cite") && Math.abs(scrollY-'+y+')<2'));
  await run('history.forward()');
  await waitFor('document.querySelector("#ul-1.located")');
  await click('[data-return]');
  await answered(2);
  assert.equal(await run(el('#ask-input')+'.value'),'未发出的草稿');
  assert.doesNotMatch(await run('JSON.stringify([history.state,location.href,localStorage,sessionStorage])'), /草稿|返工|笔记/);
  await run(el('#ask-input')+'.value=""');
  await ask('最近写了什么？',3);
  assert.deepEqual(
    await run(`[...document.querySelectorAll('[data-round="2"] .exhibit-card')].map(a=>a.getAttribute("href"))`),
    notes.slice(0,2).map(a=>'articles/'+a.slug+'.html'),
  );
  assert.ok(await run('!document.querySelector("#invite").hidden'));
  await click('#invite-form button[type=submit]');
  assert.ok(await run('!document.querySelector("#invite-error").hidden'));
  await click('#skip-invite');
  await ask('产品经理',4);
  await ask('录音',5);
  assert.ok(await run(`[3,4].every(i=>document.querySelectorAll('.exchange')[i].querySelector('.cite'))`));
  await ask('彩虹有什么颜色？',6);
  assert.equal(await run('document.querySelectorAll(".exchange:last-child .answer a").length'),2);
  await click('#restart');
  await answered(0);
  await ask('你好',1);
  await ask('你是谁',2);
  await ask('你能做什么',3);
  assert.ok(await run('document.querySelector("#invite").hidden && document.querySelector("#answer").innerText.includes("AI 探索者")'));
  console.log('PASS questions, citations, history, invitation, restart');
  await click('.topnav a[href="articles/index.html"]');
  await waitFor('document.querySelector(".post-item")');
  await click('.post-item');
  await waitFor('document.querySelector(".article-page")');
  await checkPage();
  await click('.continue [data-return]');
  await answered(3);
  await open('#ask');
  await click('.prompt-btn:first-child');
  await answered(1);
  await click('.exhibit-card');
  await waitFor('document.querySelector(".article-page")');
  assert.match(await run(el('[data-return]')+'.textContent'), /刚才/);
  await click('[data-return]');
  await answered(1);
  await ask('笔记',2);
  await click('[data-round="1"] .followup');
  await answered(3);
  await run('document.querySelector("#nickname").value="测试读者"');
  await click('#agree');
  await click('#invite-form button[type=submit]');
  await ask('合作',4);
  assert.ok(await run('document.querySelector("#invite").hidden && document.querySelector("#nickname").value === ""'));
  assert.doesNotMatch(await run('JSON.stringify([history.state,location.href,localStorage,sessionStorage])'), /测试读者/);
  console.log('PASS archive and card return, follow-up, local invitation confirmation');
  await open(article);
  assert.ok(await run('document.querySelector("#ul-1:target") && !document.querySelector("#answer")'));
  await open('articles/index.html');
  const hrefs = await run('[...document.querySelectorAll(".post-item")].map(a=>a.href)');
  assert.deepEqual(hrefs, notes.map(a=>new URL('articles/'+a.slug+'.html', site).href));
  await shot('archive-390');
  await open('about.html');
  await shot('about');
  await viewport(320,568);
  for (const path of [...hrefs,'articles/index.html','topics/brain.html','topics/collab.html','topics/ai-pm.html','agent/index.html','about.html#privacy']) await open(path);
  assert.ok(await run('document.querySelector("#privacy:target") && document.querySelector(".qr-card img").naturalWidth'));
  console.log('PASS direct links, archive, all articles, topics, agent, privacy at 320px');
  await send('Emulation.setScriptExecutionDisabled',{value:true});
  for (const [path,selector] of [['#ask','noscript .offline a'],['atlas.html','.fragment'],['brief.html','noscript'],['articles/index.html','.post-item'],[hrefs[0],'.prose p'],['about.html','#privacy']]) {
    await open(path);
    const {root} = await send('DOM.getDocument');
    const {nodeId} = await send('DOM.querySelector',{nodeId:root.nodeId,selector});
    assert.ok(nodeId, selector);
  }
  assert.deepEqual(errors,[]);
  console.log('PASS no-JS reading, no external requests, no browser errors');
}

async function verifyStudio() {
  const visible = selector => run('document.querySelectorAll('+JSON.stringify(selector+':not([hidden])')+').length');
  for (const [w,h] of [[1440,900],[1366,768],[768,1024],[844,390],[320,568],[390,844]]) {
    await viewport(w,h);
    await open('');
    assert.ok(await run('document.querySelector("#ask .conversation").hidden && document.querySelector("#studio").offsetWidth > 0'));
    assert.equal(await visible('.tile'),3+notes.length);
    assert.ok(await run('[...document.querySelectorAll(".star")].every(a=>a.offsetHeight>=44 && a.getBoundingClientRect().right<=innerWidth)'));
    for (const [group,count] of [['tool',3],['note',notes.length],['all',3+notes.length]]) {
      await click('[data-type="'+group+'"]');
      assert.equal(await visible('.tile'),count);
    }
    if (w===1440 || w===390) await shot('studio-'+w);
    await open('brief.html');
    assert.ok(await run(el('#copy-brief')+'.disabled'));
    await run('const chooser=document.querySelector("#scenario");chooser.value="release";chooser.dispatchEvent(new Event("change"))');
    assert.ok(await run('!document.querySelector("#save-brief").disabled && document.querySelector("#brief-text").innerText.includes("第一次来访")'));
    await checkPage();
    await open('atlas.html');
    assert.equal(await visible('.fragment'),10);
    await click('#more-blocks');
    assert.equal(await visible('.fragment'),20);
    await click('#connections button');
    assert.ok(await run('new Set([...document.querySelectorAll(".fragment:not([hidden])")].map(a=>a.dataset.group)).size>1 && !!document.querySelector("mark")'));
    await run('const input=document.querySelector("#find");input.value="不存在的词XYZ";input.dispatchEvent(new Event("input"))');
    assert.equal(await visible('.fragment'),0);
    assert.equal(await visible('#no-match'),1);
    await click('#reset-filter');
    assert.equal(await visible('.fragment'),10);
    await checkPage();
  }
  await open('');
  await click('.nav-ask');
  await waitFor('document.querySelector("#studio").hidden');
  await click('.prompt-btn:first-child');
  await answered(1);
  await click('.topnav a:first-child');
  await waitFor('location.hash==="#works" && !document.querySelector("#studio").hidden');
  await click('.nav-ask');
  await waitFor('location.hash==="#ask" && document.querySelector("#studio").hidden');
  await answered(1);
  await open('brief.html');
  console.log('PASS studio, filters, cross-article matches, task preview at 6 sizes, chat return');
}
