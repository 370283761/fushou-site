/* ============================================================
   俯首的芦苇 · 站点交互（P1）
   - 首页：预置问答兜底 + 在线问答（配置了 api_base 时）
   - 引用弹层、复制、对话历史
   - 无 api_base 时退化为 P0 纯静态行为
   ============================================================ */
(function () {
  'use strict';

  var qaEl = document.getElementById('qa-data');
  var qa = null;
  if (qaEl) {
    try { qa = JSON.parse(qaEl.textContent); } catch (e) { qa = null; }
  }

  var apiMeta = document.querySelector('meta[name="fushou-api-base"]');
  var apiBase = apiMeta && apiMeta.getAttribute('content') ? apiMeta.getAttribute('content').replace(/\/+$/, '') : '';
  var hasApi = !!apiBase;
  var apiReady = false;
  let guest = false, softEnabled = false, verified = false;
  var LEAD_KEY = 'fushou-lead-v1';
  let generation = 0, answerCount = 0, activeRequest, initialCheck, leadRequest;

  function readLead() {
    try {
      var raw = window.localStorage.getItem(LEAD_KEY);
      if (!raw) return null;
      var d = JSON.parse(raw);
      return d && d.token ? { token: d.token, name: d.name || '' } : null;
    } catch (e) { return null; }
  }
  var lead = hasApi ? readLead() : null;

  var answerEl = document.getElementById('answer');
  var form = document.getElementById('ask-form');
  var input = document.getElementById('ask-input');
  var submitBtn = form ? form.querySelector('.ask-submit') : null;
  const chat = document.querySelector('#ask .conversation');
  const workData = document.getElementById('work-data');
  const works = workData ? JSON.parse(workData.textContent) : [];
  const pending = document.getElementById('pending');
  const welcome = document.getElementById('welcome');
  const invite = document.getElementById('invite');
  const restart = document.getElementById('restart');
  const rounds = [];
  const visit = { invitation: 'pending' };
  let questionText = '';
  var toastEl = document.getElementById('toast');
  var toastTimer = null;

  var loading = false;
  var routes = (qa && qa.routes) || [];

  var labelStatus = document.getElementById('status-label');
  var labelMode = document.getElementById('ask-mode-label');

  var labelHint = document.getElementById('ask-hint');
  var leadStatusEl = document.getElementById('lead-status');

  const HINT_READY = '可以直接问，别填写私人信息。';
  const HINT_DOWN = '在线问答暂不可用，可看预置回答。';
  const staticHint = labelHint?.textContent;

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function routeQuestion(text) {
    var t = String(text || '').toLowerCase();
    for (var i = 0; i < routes.length; i++) {
      var words = routes[i].words || [];
      for (var j = 0; j < words.length; j++) {
        if (t.indexOf(String(words[j]).toLowerCase()) !== -1) return routes[i].key;
      }
    }
    return null;
  }

  function paragraphHTML(raw, cites) {
    var out = '';
    var buf = '';
    var last = 0;
    var re = /\[(\d+)\]/g;
    var m;
    while ((m = re.exec(raw))) {
      buf += raw.slice(last, m.index);
      last = re.lastIndex;
      var idx = Number(m[1]);
      var cite = cites[idx - 1];
      if (!cite) {
        // 没有对应引用时，不渲染假引用按钮
        continue;
      }
      var label = '查看引用 ' + idx + '：' + cite.title;
      var cut = Math.min(buf.length, 5);
      var head = buf.slice(0, buf.length - cut);
      var tail = buf.slice(buf.length - cut);
      buf = '';
      out += esc(head);
      out += '<span class="cite-group">' + esc(tail);
      out += '<button class="cite" type="button" data-cite="' + (idx - 1) + '" aria-label="' + esc(label) + '">' + idx + '</button>';
      out += '</span>';
    }
    out += esc(buf + raw.slice(last));
    return '<p>' + out + '</p>';
  }

  function buildAnswerHTML(state) {
    if (!state) return '';
    var cites = state.citations || [];
    var paras = (state.paragraphs || []).map(function (p) {
      return paragraphHTML(p, cites);
    }).join('');

    const slugs = state.works || [...new Set(cites.map(c => c.article))];
    const cards = slugs.map(slug => works.find(w => w.slug === slug)).filter(Boolean).map(w =>
      `<a class="exhibit-card" href="articles/${esc(w.slug)}.html">
         <span class="exhibit-thumb"><img src="${esc(w.cover)}" alt=""></span>
         <span class="exhibit-card-body"><span class="exhibit-meta">${esc(w.date)} · ${w.reading_minutes} 分钟阅读</span>
         <span class="exhibit-title">${esc(w.title)}</span></span>
         <span class="exhibit-open">阅读全文 ↗</span>
       </a>`
    ).join('');
    const followups = (state.followups || []).map(item =>
      `<button type="button" class="followup" data-ask="${esc(item.question || item.label)}">${esc(item.label)} →</button>`
    ).join('');
    const links = state.tools ? '<p><a href="atlas.html">探索公开外脑</a>　<a href="brief.html">写任务单</a></p>' : state.guide || state.key === 'fallback'
      ? '<p><a href="articles/index.html">实践手记</a>　<a href="about.html">关于芦苇</a></p>' : '';
    return `<div class="who"><span class="who-mark" aria-hidden="true">芦</span> ${esc(state.badge)}</div>
      ${state.problem ? '<div class="ask-error" role="status">'+esc(state.problem)+' <button type="button" data-retry>重试</button></div>' : ''}
      <div class="answer">${paras}${links}</div>
      ${cards ? '<div class="exhibit-cards">' + cards + '</div>' : ''}
      ${state.plain ? '<div class="answer-actions"><button type="button" data-copy-answer>复制回答' +
        (cites.length ? '与出处' : '') + '</button></div>' : ''}
      ${followups ? '<div class="followups">' + followups + '</div>' : ''}`;
  }

  function plainStatic(key) {
    var a = (qa && qa.items && qa.items[key]) || (qa && qa.fallback);
    if (!a) return '';
    var body = (a.paragraphs || []).map(function (p) {
      return p.replace(/\[(\d+)\]/g, '').replace(/\s+/g, ' ').trim();
    }).join('\n\n');
    if (!a.citations || !a.citations.length) {
      return body + '\n\n—— ' + (hasApi ? '当前为预置问答；在线问答暂时不可用。' : '当前为预置问答；在线问答在 P1 开放。');
    }
    var cites = a.citations.map(function (c, i) {
      return '[' + (i + 1) + '] 俯首的芦苇《' + c.title + '》· ' + c.section + ' · ' + c.url;
    }).join('\n');
    return body + '\n\n引用来源：\n' + cites + '\n\n以上回答由作者整理自公开文章，请以原文为准。';
  }

  function plainLive(data) {
    var cites = data.citations || [];
    var body = String(data.answer || '').split(/\n+/).map(function (p) {
      return p.replace(/\[(\d+)\]/g, '').replace(/\s+/g, ' ').trim();
    }).filter(Boolean).join('\n\n');
    if (!cites.length) return body + '\n\n—— 以上为 AI 边界回答；回答只基于公开文章，请以原文为准。';
    var refs = cites.map(function (c, i) {
      return '[' + (i + 1) + '] 俯首的芦苇《' + c.title + '》· ' + c.section + ' · ' + c.url;
    }).join('\n');
    return body + '\n\n引用来源：\n' + refs + '\n\n以上回答由 AI 基于公开文章生成，请以原文为准。';
  }

  function stateFromStatic(key) {
    var a = (qa && qa.items && qa.items[key]) || (qa && qa.fallback);
    if (!a) return null;
    if (a === qa.fallback && !hasApi) {
      const text = '暂时没有匹配的预置回答。你可以换个问法，也可以直接去实践手记找文章。';
      return {key:'fallback', badge:a.badge, paragraphs:[text], followups:a.followups, plain:text};
    }
    return {
      key: (qa && qa.items && qa.items[key]) ? key : 'fallback',
      badge: a.badge,
      meta: a.meta,
      note: a.note,
      paragraphs: a.paragraphs || [],
      citations: a.citations || [],
      followups: (a.followups || []).map(function (f) { return { label: f.label, key: f.key }; }),
      foot: a.foot,
      plain: plainStatic(key)
    };
  }

  function stateFromLive(data) {
    var cites = data.citations || [];
    const badge = data.mode === 'clarify' ? '需要补充' :
      !cites.length ? '公开内容边界' : data.cached ? '在线回答 · 缓存' : '在线回答 · DeepSeek';
    var paras = String(data.answer || '').split(/\n+/).map(function (p) { return p.trim(); }).filter(Boolean);
    return {
      key: null,
      badge: badge,
      guide: !cites.length,
      paragraphs: paras,
      citations: cites,
      followups: (data.followups || []).map(function (q) { return { label: q, question: q }; }),
      foot: 'AI 回答基于公开文章生成，可能出错；请以原文为准。',
      plain: plainLive(data)
    };
  }

  function beginChat() {
    chat.classList.remove('is-empty');
    welcome.hidden = true;
    input.placeholder = '继续提问…';
  }

  function maybeInvite() {
    if (answerCount >= 3 && visit.invitation === 'pending' && (!hasApi || softEnabled) && !verified) {
      visit.invitation = 'shown';
      invite.hidden = false;
      labelHint.textContent = '不填也可以继续问。';
    }
  }

  function renderState(state, retryRow = null) {
    beginChat();
    setLoading(false);
    const row = retryRow || document.createElement('div');
    if (!retryRow) {
      row.className = 'exchange';
      row.dataset.round = rounds.length;
      answerEl.append(row);
    }
    rounds[row.dataset.round] = state;
    row.innerHTML = `<div class="turn user"><span class="who">你</span><p>${esc(questionText)}</p></div>
      <div class="turn ai">${buildAnswerHTML(state)}</div>`;
    if (!state.problem && state.key !== 'fallback') {
      answerCount++;
      maybeInvite();
    }
    if (row.isConnected) {
      if (document.activeElement === document.body) input.focus({preventScroll:true});
      row.scrollIntoView({block:'start'});
    }
  }

  function saveLeadStorage(data) {
    lead = data;
    try { window.localStorage.setItem(LEAD_KEY, JSON.stringify({ token: data.token, name: data.name || '' })); } catch (e) {}
    renderLeadStatus();
  }

  function clearLeadLocal() {
    lead = null;
    try { window.localStorage.removeItem(LEAD_KEY); } catch (e) {}
    renderLeadStatus();
  }

  function renderLeadStatus() {
    if (!leadStatusEl) return;
    leadStatusEl.hidden = !verified || !lead;
    leadStatusEl.replaceChildren();
    if (leadStatusEl.hidden) return;
    const clear = document.createElement('button');
    clear.id = 'lead-clear';
    clear.type = 'button';
    clear.className = 'link-btn';
    clear.textContent = '清除本机记录';
    leadStatusEl.append(lead.name ? lead.name + '，欢迎回来。' : '已保存本机凭证。', clear);
  }

  function setLoading(show) {
    loading = show;
    submitBtn.disabled = show;
    answerEl.setAttribute('aria-busy', String(show));
    pending.hidden = !show;
    if (show) {
      beginChat();
      pending.textContent = questionText + (hasApi ? ' · 正在查找公开文章…' : ' · 正在查找预置回答…');
      pending.scrollIntoView({block:'start'});
    } else pending.replaceChildren();
  }

  function finishInvitation(choice) {
    visit.invitation = choice;
    invite.hidden = true;
    invite.querySelector('form').reset();
    invite.querySelector('[role=alert]').hidden = true;
    updateHint();
    if (input.isConnected) input.focus({preventScroll:true});
  }

  function updateHint() {
    if (!invite.hidden) return;
    labelHint.textContent = !hasApi ? staticHint : !apiReady ? HINT_DOWN :
      verified && lead?.name ? lead.name + '，还想问什么？' : HINT_READY;
  }

  async function request(path, {body, token, controller = new AbortController(), timeout = 6000} = {}) {
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const headers = {};
      if (body) headers['content-type'] = 'application/json';
      if (token) headers.authorization = 'Bearer ' + token;
      const res = await fetch(apiBase+path, {
        method:body?'POST':'GET', headers, body:body && JSON.stringify(body),
        cache:'no-store', signal:controller.signal,
      });
      return {status:res.status, data:await res.json().catch(()=>({}))};
    } catch {
      return {status:0, data:{error:{code:controller.signal.aborted?'timeout':'network'}}};
    } finally { clearTimeout(timer); }
  }

  function forgetLead() {
    verified = false;
    clearLeadLocal();
    updateHint();
  }

  async function connect() {
    const {status,data} = await request('/api/health');
    guest = status === 200 && data?.ok && data.lead_required === false && data.web_guest_enabled === true;
    softEnabled = guest && data.soft_lead_enabled === true;
    if (lead && data?.ok && !verified) {
      const old = lead;
      const check = await request('/api/lead/me',{token:old.token});
      if (old === lead) {
        if (check.status === 401) forgetLead();
        if (check.status === 200 && check.data?.ok) {
          verified = true;
          visit.invitation = 'known';
          saveLeadStorage({token:old.token,name:check.data.name});
        }
      }
    }
    apiReady = Boolean(status === 200 && data?.ok && (guest || verified));
    labelMode.textContent = apiReady ? '在线问答' : '预置问答（降级）';
    labelStatus.textContent = apiReady ? 'Agent 在线' : '站点在线';
    maybeInvite();
    updateHint();
  }

  function askBody(question) {
    const body = {question};
    // Only carry public source IDs for a dependent question, never prior text.
    const previous = rounds.at(-1);
    if (!previous || previous.problem || !previous.citations?.length ||
        !/^(那|然后|接着|后来|具体|再|继续|他|这|它|为什么|如何|怎么|能否举例|举个例子)/.test(question) ||
        /笔记|外脑|团队|管理|产品经理|录音|会议|知识库|天气|股价|另一个|换个话题/.test(question)) return body;
    // A secondary reference need not erase a clear primary topic. Count each
    // paragraph once. Without a strict majority, leave the question unscoped.
    const byArticle = new Map();
    let total = 0;
    for (const {article,block} of previous.citations) {
      if (!byArticle.has(article)) byArticle.set(article,new Set());
      const blocks = byArticle.get(article);
      if (!blocks.has(block)) {
        blocks.add(block);
        total++;
      }
    }
    for (const [article,blocks] of byArticle) {
      if (blocks.size * 2 <= total) continue;
      body.article = article;
      body.blocks = [...blocks].slice(0,4);
      break;
    }
    return body;
  }

  function failureText(status,code) {
    if (status === 429) return ({
      rate_limited:'问题发得有点快，请稍等一分钟。',
      daily_limit:'今天的个人提问次数已用完。',
      daily_busy:'今天全站的问答次数已用完。',
      monthly_cap:'本月的问答次数已达上限。',
      budget_exhausted:'本月的模型预算已用完。',
    })[code] || '当前提问次数受限，请稍后再试。';
    if (code === 'timeout' || code === 'upstream_timeout') return '本次回答超时，问题已保留。';
    if (status === 401) return '当前未开放访客问答，可先阅读预置回答。';
    return '本次在线回答未完成，问题已保留。';
  }

  function degraded(body, problem) {
    const key = routeQuestion(body.question);
    const state = key ? stateFromStatic(key) : {paragraphs:[],guide:true};
    return {...state, badge:key?'预置回答 · 非本次生成':'在线问答未完成', problem, retry:body};
  }

  function validAnswer(data) {
    return typeof data?.answer === 'string' && data.answer.trim() &&
      Array.isArray(data.citations) && data.citations.every(c=>
        works.some(w=>w.slug===c?.article && w.blocks.includes(c.block)) &&
        typeof c.quote === 'string' && typeof c.title === 'string') &&
      Array.isArray(data.followups) && data.followups.every(f=>typeof f === 'string');
  }

  async function online(body, row) {
    const seq = generation;
    setLoading(true);
    if (initialCheck) await initialCheck;
    else if (!apiReady) await connect();
    if (seq !== generation) return;
    let result = {status:0,data:{}};
    if (apiReady) {
      const controller = activeRequest = new AbortController();
      const send = token => request('/api/ask',{body,token,controller,timeout:35000});
      const token = verified && lead?.token;
      result = await send(token);
      if (seq !== generation) return;
      if (result.status === 401 && token && result.data?.error?.code === 'lead_required') {
        if (lead?.token === token) forgetLead();
        if (guest) result = await send();
      }
      if (seq !== generation) return;
      activeRequest = null;
    }
    const {status,data} = result;
    if (status === 200 && validAnswer(data)) {
      labelMode.textContent = '在线问答';
      renderState(stateFromLive(data),row);
    } else {
      if (status !== 429) apiReady = false;
      if (!apiReady) labelStatus.textContent = '站点在线';
      labelMode.textContent = '预置问答（降级）';
      updateHint();
      renderState(degraded(body,failureText(status,data?.error?.code)),row);
    }
  }

  function siteAnswer(question) {
    const guide = {badge:'站内信息', guide:true};
    if (/什么作品|哪些作品|最近的作品|作品档案|看看?作品|公开外脑|任务单|有什么工具/.test(question)) {
      return {...guide, tools:true, paragraphs:['可以用公开外脑查原文，用 Agent 任务单写清目标和验收方法。你现在用的夜航问答也是芦苇的作品。']};
    }
    if (/最近写|最新文章|推荐文章/.test(question)) {
      return {...guide, paragraphs:['芦苇最近写了这两篇文章。'], works:works.slice(0,2).map(w=>w.slug)};
    }
    if (/你是谁|芦苇是谁|谁的网站|这是谁|关于芦苇|约稿|合作|邮箱|联系方式|联系芦苇/.test(question)) {
      return {...guide, paragraphs:['我是站内 AI。这个网站的作者是' + document.querySelector('.welcome-intro').textContent,
        '想联系他，可以去关于页找到公开邮箱。']};
    }
    if (/^(你好|您好|在吗|嗨|hello|hi|你能做什么|能问什么|怎么用|帮助)[！？!?.。 ]*$/i.test(question)) {
      return {...guide, paragraphs:['你好。你可以问芦苇怎么整理笔记、带团队，也可以问“最近写了什么？”']};
    }
    return null;
  }

  function askFree(question, retryRow = null) {
    const q = question.trim();
    if (loading) return;
    if (!q) { input.focus(); showToast('先输入一个问题'); return; }
    if (!invite.hidden && !leadRequest && !retryRow) finishInvitation('skipped');
    toastEl?.classList.remove('is-visible');
    questionText = q;
    if (!retryRow) input.value = '';
    const info = siteAnswer(q);
    if (info) { renderState(info); return; }
    if (hasApi) {
      const body = retryRow ? rounds[retryRow.dataset.round].retry : askBody(q);
      return online(body,retryRow);
    }
    setLoading(true);
    const seq = generation;
    window.setTimeout(() => {
      if (seq === generation) renderState(stateFromStatic(routeQuestion(q) || 'fallback'));
    },260);
  }

  function showToast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add('is-visible');
    if (toastTimer) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () {
      toastEl.classList.remove('is-visible');
    }, 2600);
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).then(function () { return true; }).catch(function () { return fallbackCopy(text); });
    }
    return Promise.resolve(fallbackCopy(text));
  }

  function fallbackCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return !!ok;
    } catch (e) {
      return false;
    }
  }

  /* ---------- 引用弹层 ---------- */
  var sourceDialog = document.getElementById('source-dialog');
  function openSource(activeState, idx) {
    if (!activeState || !sourceDialog) return;
    var c = activeState.citations ? activeState.citations[idx] : null;
    if (!c) return;
    document.getElementById('source-kicker').textContent = '引用来源 [' + (idx + 1) + ']';
    document.getElementById('source-title').textContent = c.title;
    document.getElementById('source-section').textContent = '小节：' + c.section;
    document.getElementById('source-quote').textContent = c.quote;
    var link = document.getElementById('source-link');
    if (!works.some(w => w.slug === c.article) || !/^[a-z]+-\d+$/.test(c.block)) return;
    link.href = 'articles/' + c.article + '.html#' + c.block;
    if (sourceDialog.open) sourceDialog.close();
    sourceDialog.showModal();
  }

  if (chat) {
    chat.hidden = !['#ask','#/ask'].includes(location.hash);

    const inviteForm = document.getElementById('invite-form');
    const error = document.getElementById('invite-error');
    const skip = document.getElementById('skip-invite');
    const confirm = inviteForm.querySelector('[type=submit]');
    skip.onclick = () => finishInvitation('skipped');
    inviteForm.oninput = () => { error.hidden = true; };
    inviteForm.onsubmit = async event => {
      event.preventDefault();
      if (leadRequest || invite.hidden) return;
      const name = inviteForm.querySelector('#nickname');
      const contact = inviteForm.querySelector('#contact');
      const consent = inviteForm.querySelector('#agree');
      function fail(text, field) {
        error.textContent = text;
        error.hidden = false;
        field?.focus();
      }
      if (!name.value.trim() && !contact.value.trim()) return fail('请填写称呼或联系方式，或选择跳过。',name);
      if (contact.value.trim() && [...contact.value.trim()].length < 3) return fail('请填写有效的邮箱或微信号。',contact);
      if (!consent.checked) return fail('请勾选同意，或选择跳过。',consent);
      if (!hasApi) {
        finishInvitation('submitted');
        return showToast('演示完成，信息未发送。');
      }
      if (!softEnabled) return fail('邀请暂未开放，可以直接继续聊。');
      const body = {kind:'soft',name:name.value.trim(),contact:contact.value.trim(),consent:true};
      const controller = leadRequest = new AbortController();
      confirm.disabled = skip.disabled = true;
      const {status,data} = await request('/api/lead',{body,controller,timeout:10000});
      leadRequest = null;
      confirm.disabled = skip.disabled = false;
      if (status !== 200 || !data?.ok || !data.token) {
        if (!invite.hidden) fail(status === 429 ? '提交次数已达上限，可以跳过继续问。' : '提交未确认，填写内容已保留。可以重试或跳过。');
        return;
      }
      verified = true;
      saveLeadStorage(data);
      finishInvitation('submitted');
      showToast('谢谢，已收到。');
    };
    restart.onclick = () => {
      generation++;
      activeRequest?.abort();
      setLoading(false);
      if (!invite.hidden) finishInvitation('skipped');
      answerCount = 0;
      rounds.length = 0;

      questionText = '';
      pending.hidden = true;
      pending.replaceChildren();
      answerEl.replaceChildren();
      input.value = '';
      input.placeholder = '输入你的问题…';
      welcome.hidden = false;
      chat.classList.add('is-empty');
      updateHint();
      window.scrollTo(0,0);
      input.focus({preventScroll:true});
    };
    form.onsubmit = event => { event.preventDefault(); askFree(input.value); };
    chat.addEventListener('click', event => {
      const btn = event.target.closest('button');
      if (!btn) return;
      if (btn.dataset.prompt || btn.dataset.ask) return askFree(btn.dataset.prompt || btn.dataset.ask);
      const row = btn.closest('.exchange');
      if (!row) return;
      const state = rounds[row.dataset.round];
      if (btn.hasAttribute('data-retry') && state.retry) return askFree(state.retry.question, row);
      if (btn.hasAttribute('data-cite')) openSource(state, Number(btn.dataset.cite));
      if (btn.hasAttribute('data-copy-answer')) {
        copyText(state.plain).then(ok => showToast(ok ? '已复制回答' : '复制失败，请手动选择文本'));
      }
    });
  }

  document.addEventListener('click', event => {
    const btn = event.target.closest('[data-copy-target]');
    const target = btn && document.getElementById(btn.dataset.copyTarget);
    if (target) copyText(target.textContent.trim()).then(ok => showToast(ok ? '已复制引用' : '复制失败，请手动选择文本'));
  });

  /* ---------- 弹层关闭 ---------- */
  Array.prototype.slice.call(document.querySelectorAll('dialog')).forEach(function (dialog) {
    dialog.addEventListener('click', function (e) {
      if (e.target === dialog) dialog.close();
    });
  });
  Array.prototype.slice.call(document.querySelectorAll('[data-close]')).forEach(function (btn) {
    btn.addEventListener('click', function () {
      var d = btn.closest('dialog');
      if (d) d.close();
    });
  });

  leadStatusEl?.addEventListener('click', event => {
    if (!event.target.closest('#lead-clear')) return;
    forgetLead();
    if (!guest) apiReady = false;
    showToast('本机记录已清除，删除服务端记录请联系作者。');
  });
  if (chat && hasApi) {
    let started = false;
    const onOpen = () => {
      if (started || chat.hidden) return;
      started = true;
      initialCheck = connect().finally(() => { initialCheck = null; });
    };
    onOpen();
    window.addEventListener('hashchange', onOpen);
    window.addEventListener('studio:navigate', onOpen);
  }
})();
