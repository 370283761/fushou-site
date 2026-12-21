import assert from 'node:assert/strict';

export async function verifyLive({open,viewport,run,ask,answered,click,shot,waitFor}) {
  await viewport(1440,900);
  await open('#ask');
  await waitFor('document.querySelector("#ask-mode-label").textContent==="在线问答"');
  await shot('home');
  await click('.prompt-btn:first-child');
  await answered(1);
  await ask('芦苇怎么用 AI 记笔记？',2);
  const check = async slug => {
    const text=await run('document.querySelector(".exchange:last-child .turn.ai").innerText');
    console.log(text.slice(0,115));
    assert.ok(await run(`document.querySelector('.exchange:last-child a[href="articles/${slug}.html"]') != null`));
    assert.ok(await run('!!document.querySelector(".exchange:last-child .cite") && !document.querySelector(".ask-error")'));
  };
  await check('854-notes-external-brain');
  await shot('notes');
  await ask('那他后来怎么做？',3);
  await check('854-notes-external-brain');
  assert.equal(await run('document.querySelector("#invite").hidden'),false);
  await run('document.querySelector("#invite").scrollIntoView({block:"center"})');
  await shot('invite');
  await click('.exchange:last-child .cite');
  await click('#source-link');
  await waitFor('document.querySelector(".located")');
  await run('history.back()');
  await answered(3);
  await click('#skip-invite');
  await ask('带 AI 和团队，为何都返工？',4);
  await check('ai-and-teams');
  await viewport(390,844);
  await ask('那他后来怎么做？',5);
  await check('ai-and-teams');
  await shot('teams-mobile');
  await click('#restart');
  await ask('你好',1);
  await ask('你是谁',2);
  await ask('你能做什么',3);
  assert.equal(await run('document.querySelector("#invite").hidden'),true);
  console.log('PASS live guest, contextual citations, skip, fourth question, topic change, restart');
}
