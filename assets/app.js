/* ============================================================
   俯首的芦苇 · 站点交互（P1）
   - 首页：预置问答兜底 + 在线问答（配置了 api_base 时）
   - 引用弹层、复制、主题筛选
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
  var leadRequired = false;
  var LEAD_KEY = 'fushou-lead-v1';
  var pendingAsk = null;

  function readLead() {
    try {
      var raw = window.localStorage.getItem(LEAD_KEY);
      if (!raw) return null;
      var d = JSON.parse(raw);
      return d && d.token ? { token: d.token, name: d.name || '' } : null;
    } catch (e) { return null; }
  }
  var lead = readLead();

  var answerEl = document.getElementById('answer');
  var form = document.getElementById('ask-form');
  var input = document.getElementById('ask-input');
  var submitBtn = form ? form.querySelector('.ask-submit') : null;
  var chips = Array.prototype.slice.call(document.querySelectorAll('.chip[data-q]'));
  var toastEl = document.getElementById('toast');
  var toastTimer = null;
  var askTimer = null;
  var loading = false;
  var routes = (qa && qa.routes) || [];
  var activeState = null;

  var labelStatus = document.getElementById('status-label');
  var labelMode = document.getElementById('ask-mode-label');
  var labelNote = document.getElementById('ask-note-label');
  var labelHint = document.getElementById('ask-hint');
  var leadStatusEl = document.getElementById('lead-status');

  var HINT_READY = '在线问答已接入：点上面的问题或输入你想问的；首次提问会请你留下称呼和联系方式（仅用于回复与交流）。服务不可用时会自动降级到预置问答。';
  var HINT_DOWN = '在线问答暂时不可用，当前显示预置问答；稍后刷新页面再试。';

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

  function setActiveChip(key) {
    chips.forEach(function (c) {
      c.classList.toggle('is-active', c.getAttribute('data-q') === key);
    });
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

    var sources = '';
    if (cites.length) {
      var rows = cites.map(function (c, i) {
        return '<button class="source" type="button" data-cite="' + i + '" aria-label="' + esc('查看引用 ' + (i + 1) + '：' + c.title + '，' + c.section) + '">' +
          '<span class="source-idx">[' + (i + 1) + ']</span>' +
          '<span class="source-main">' +
            '<span class="source-title">' + esc(c.title) + '</span>' +
            '<span class="source-section">' + esc(c.section) + '</span>' +
          '</span>' +
          '<span class="source-go" aria-hidden="true">↗</span>' +
        '</button>';
      }).join('');
      sources = '<div class="answer-sources"><span class="src-label">依据</span>' + rows + '</div>';
    }

    var followups = '';
    if (state.followups && state.followups.length) {
      var f = state.followups.map(function (item) {
        if (item.key) return '<button class="followup" type="button" data-follow="' + esc(item.key) + '">' + esc(item.label) + '</button>';
        return '<button class="followup" type="button" data-ask="' + esc(item.question || item.label) + '">' + esc(item.label) + '</button>';
      }).join('');
      followups = '<div class="followups"><span class="followup-label">接着问</span>' + f + '</div>';
    }

    var meta = '<div class="answer-meta"><span class="badge badge-demo">' + esc(state.badge) + '</span><span>' + esc(state.meta) + '</span>' +
      (state.note ? '<span>· ' + esc(state.note) + '</span>' : '') + '</div>';

    return meta +
      '<div class="answer-text">' + paras + '</div>' +
      sources +
      '<div class="answer-actions">' +
        '<button class="btn btn-primary btn-small" type="button" id="copy-answer">复制这段（含引用）</button>' +
        '<button class="btn btn-ghost btn-small" type="button" id="again-ask">继续问</button>' +
      '</div>' +
      followups +
      '<p class="answer-foot">' + esc(state.foot || '回答只基于公开文章，请以原文为准。') + '</p>';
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
    var arts = {};
    cites.forEach(function (c) { arts[c.article] = 1; });
    var badge, meta, note;
    if (cites.length) {
      badge = 'AI 回答';
      meta = '基于 ' + Object.keys(arts).length + ' 篇公开文章 · ' + cites.length + ' 处引用';
      note = '由 DeepSeek 生成';
    } else {
      badge = '边界回答';
      meta = '当前为在线问答';
      note = '没有找到公开出处';
    }
    var paras = String(data.answer || '').split(/\n+/).map(function (p) { return p.trim(); }).filter(Boolean);
    return {
      key: null,
      badge: badge,
      meta: meta,
      note: note,
      paragraphs: paras,
      citations: cites,
      followups: (data.followups || []).map(function (q) { return { label: q, question: q }; }),
      foot: 'AI 回答基于公开文章生成，可能出错；请以原文为准。',
      plain: plainLive(data)
    };
  }

  function renderState(state) {
    if (!answerEl || !state) return;
    activeState = state;
    answerEl.innerHTML = buildAnswerHTML(state);
    answerEl.setAttribute('aria-busy', 'false');
  }

  function renderAnswer(key) {
    if (!answerEl || !qa) return;
    if (!qa.items || !qa.items[key]) key = 'fallback';
    renderState(stateFromStatic(key));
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
    if (!hasApi || !lead || !lead.token) {
      leadStatusEl.hidden = true;
      leadStatusEl.innerHTML = '';
      return;
    }
    leadStatusEl.hidden = false;
    leadStatusEl.innerHTML = '已留资：' + esc(lead.name || '读者') + '（仅本机保存） · <button class="link-btn" type="button" id="lead-clear">清除本机留资</button>';
  }

  function markPreset() {
    if (!hasApi) return;
    if (labelMode) labelMode.textContent = '预置问答';
    if (labelNote) labelNote.textContent = '预置问答 · 由作者整理';
  }

  function declineState() {
    return {
      key: null,
      badge: '未开始',
      meta: '在线问答需要先留资',
      note: '',
      paragraphs: [
        '还没有留下称呼和联系方式，在线问答没有开始。',
        '不想留资的话，可以先点上面的预置问题；想继续聊天时再点一次提问就好。'
      ],
      citations: [],
      followups: [],
      foot: '留资只用于回复与交流；详见关于页的隐私说明。',
      plain: '还没有留资，在线问答没有开始。'
    };
  }

  function leadGateHTML(question) {
    return '<div class="lead-gate" id="lead-gate">' +
      '<div class="answer-meta"><span class="badge badge-demo">留资后提问</span><span>在线问答需要先留下称呼和联系方式</span></div>' +
      '<p class="lead-note">为了知道是谁在问、也方便后续交流，在线问答前需要留资。信息只用于作者回复与交流，不会公开展示、不用于训练、不提供给第三方；保存 90 天，可随时发邮件要求删除。</p>' +
      (question ? '<p class="lead-q">你的问题：<strong>' + esc(question) + '</strong></p>' : '') +
      '<form class="lead-form" id="lead-form" novalidate>' +
        '<div class="lead-field"><label for="lead-name">怎么称呼你 <span class="req">*</span></label><input id="lead-name" name="name" type="text" maxlength="40" autocomplete="name" placeholder="例如：小王" required></div>' +
        '<div class="lead-field"><label for="lead-contact">邮箱或微信 <span class="req">*</span></label><input id="lead-contact" name="contact" type="text" maxlength="100" placeholder="方便作者回复你" required></div>' +
        '<div class="lead-field"><label for="lead-note">想聊什么 / 你的身份 <span class="opt">选填</span></label><input id="lead-note" name="note" type="text" maxlength="200" placeholder="例如：也在做 AI 产品"></div>' +
        '<label class="lead-consent"><input type="checkbox" id="lead-consent" name="consent"><span>我已阅读并同意 <a href="about.html#privacy" target="_blank" rel="noopener">《留资与隐私说明》</a>，同意作者为回复与交流保存以上信息。</span></label>' +
        '<p class="lead-error" id="lead-error" role="alert" hidden></p>' +
        '<div class="lead-actions"><button class="btn btn-primary btn-small" type="submit" id="lead-submit">留资并继续</button><button class="btn btn-ghost btn-small" type="button" id="lead-cancel">先看预置问答</button></div>' +
      '</form>' +
    '</div>';
  }

  function showLeadGate(question, fallbackKey) {
    if (!answerEl) return;
    setLoading(false);
    pendingAsk = { question: question || '', fallbackKey: fallbackKey || 'fallback' };
    activeState = null;
    answerEl.innerHTML = leadGateHTML(question);
    answerEl.setAttribute('aria-busy', 'false');
    if (labelMode) labelMode.textContent = '留资后提问';
    if (labelNote) labelNote.textContent = '在线问答 · 先留联系方式';
    var leadForm = document.getElementById('lead-form');
    if (leadForm) {
      leadForm.addEventListener('submit', function (e) {
        e.preventDefault();
        submitLeadForm();
      });
    }
    var cancelBtn = document.getElementById('lead-cancel');
    if (cancelBtn) {
      cancelBtn.addEventListener('click', function () {
        var p = pendingAsk || { fallbackKey: 'fallback' };
        pendingAsk = null;
        var key = p.fallbackKey && qa && qa.items && qa.items[p.fallbackKey] ? p.fallbackKey : null;
        if (key) {
          renderAnswer(key);
          setActiveChip(key);
        } else {
          renderState(declineState());
          setActiveChip(null);
        }
        markPreset();
      });
    }
    var nameInput = document.getElementById('lead-name');
    if (nameInput) nameInput.focus();
  }

  function submitLeadForm() {
    var errEl = document.getElementById('lead-error');
    function fail(msg) {
      if (errEl) { errEl.textContent = msg; errEl.hidden = false; }
    }
    var nameEl = document.getElementById('lead-name');
    var contactEl = document.getElementById('lead-contact');
    var noteEl = document.getElementById('lead-note');
    var consentEl = document.getElementById('lead-consent');
    var name = nameEl ? nameEl.value.trim() : '';
    var contact = contactEl ? contactEl.value.trim() : '';
    var note = noteEl ? noteEl.value.trim() : '';
    var consent = !!(consentEl && consentEl.checked);
    if (!name) { fail('请填写称呼。'); if (nameEl) nameEl.focus(); return; }
    if (!contact) { fail('请填写邮箱或微信号。'); if (contactEl) contactEl.focus(); return; }
    if (!consent) { fail('需要勾选同意《留资与隐私说明》。'); return; }
    var btn = document.getElementById('lead-submit');
    if (btn) btn.disabled = true;
    if (errEl) errEl.hidden = true;
    fetch(apiBase + '/api/lead', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: name, contact: contact, note: note, consent: true })
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) { return { res: res, data: data }; });
    }).then(function (r) {
      if (r.res.ok && r.data && r.data.token) {
        saveLeadStorage({ token: r.data.token, name: r.data.name || name });
        var pending = pendingAsk || { question: (input && input.value.trim()) || '', fallbackKey: (routeQuestion(input && input.value) || 'fallback') };
        pendingAsk = null;
        if (pending && pending.question) {
          startLiveAsk(pending.question, pending.fallbackKey);
        } else {
          renderAnswer('fallback');
          markPreset();
        }
      } else {
        if (btn) btn.disabled = false;
        fail((r.data && r.data.error && r.data.error.message) || '留资提交失败，请稍后再试。');
      }
    }).catch(function () {
      if (btn) btn.disabled = false;
      fail('留资提交失败，请检查网络后再试。');
    });
  }

  function applyApiHealth(ok) {
    if (!hasApi) return;
    if (labelStatus) labelStatus.textContent = ok ? 'Agent 在线' : '站点在线';
    if (labelMode) labelMode.textContent = ok ? '在线问答' : '预置问答（降级）';
    if (labelHint) labelHint.textContent = ok ? HINT_READY : HINT_DOWN;
    if (!ok && labelNote) labelNote.textContent = '预置问答 · 由作者整理';
  }

  function markLive() {
    if (labelMode) labelMode.textContent = 'AI 回答';
    if (labelNote) labelNote.textContent = 'AI 回答 · 基于公开文章';
  }

  function markStaticFallback() {
    if (!hasApi) return;
    if (labelMode) labelMode.textContent = '预置问答（降级）';
    if (labelNote) labelNote.textContent = '预置问答 · 由作者整理';
  }

  function setLoading(show, text) {
    loading = show;
    if (submitBtn) submitBtn.disabled = show;
    if (!answerEl) return;
    if (show) {
      answerEl.setAttribute('aria-busy', 'true');
      answerEl.innerHTML = '<div class="loading" role="status"><span class="spinner" aria-hidden="true"></span><span>' + esc(text || '正在查找预置问答…') + '</span></div>';
    }
  }

  function startAsk(key) {
    if (!answerEl || !qa) return;
    if (askTimer) window.clearTimeout(askTimer);
    var resolved = key && qa.items && qa.items[key] ? key : 'fallback';
    setLoading(true, '正在查找预置问答…');
    askTimer = window.setTimeout(function () {
      setLoading(false);
      renderAnswer(resolved);
      if (hasApi) markStaticFallback();
    }, 260);
  }

  function fallbackToStatic(key, msg) {
    apiReady = false;
    setLoading(false);
    var resolved = key && qa && qa.items && qa.items[key] ? key : (routeQuestion(key || '') || 'fallback');
    if (hasApi) applyApiHealth(false);
    renderAnswer(resolved);
    markStaticFallback();
    if (msg) showToast(msg);
  }

  function startLiveAsk(question, fallbackKey) {
    if (!answerEl || !qa || !hasApi || loading) return;
    if (leadRequired && (!lead || !lead.token)) {
      showLeadGate(question, fallbackKey);
      return;
    }
    if (askTimer) window.clearTimeout(askTimer);
    setLoading(true, '正在读公开文章并组织回答…');
    var controller = new AbortController();
    var timer = window.setTimeout(function () { controller.abort(); }, 30000);
    var headers = { 'content-type': 'application/json' };
    if (lead && lead.token) headers['authorization'] = 'Bearer ' + lead.token;
    fetch(apiBase + '/api/ask', {
      method: 'POST',
      headers: headers,
      body: JSON.stringify({ question: question }),
      signal: controller.signal
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        return { res: res, data: data };
      });
    }).then(function (r) {
      window.clearTimeout(timer);
      if (r.res.ok && r.data && r.data.answer) {
        setLoading(false);
        apiReady = true;
        renderState(stateFromLive(r.data));
        markLive();
      } else if (r.res.status === 401) {
        setLoading(false);
        clearLeadLocal();
        showLeadGate(question, fallbackKey);
        showToast('留资已失效，请重新留下称呼和联系方式');
      } else {
        var msg = (r.data && r.data.error && r.data.error.message) || '在线问答暂时不可用，已切回预置问答';
        fallbackToStatic(fallbackKey, msg);
      }
    }).catch(function () {
      window.clearTimeout(timer);
      fallbackToStatic(fallbackKey, '在线问答暂时不可用，已切回预置问答');
    });
  }

  function askFree(question) {
    var q = String(question || '').trim();
    if (!q) return;
    var key = routeQuestion(q);
    setActiveChip(null);
    if (hasApi && apiReady) startLiveAsk(q, key || 'fallback');
    else startAsk(key || 'fallback');
  }

  function askByKey(key) {
    if (!qa || !qa.items || !qa.items[key]) key = 'fallback';
    var a = qa.items && qa.items[key];
    if (key !== 'fallback' && input && a && a.question) input.value = a.question;
    setActiveChip(key === 'fallback' ? null : key);
    if (hasApi && apiReady && key !== 'fallback' && a && a.question) {
      startLiveAsk(a.question, key);
    } else {
      startAsk(key);
    }
  }

  function submitCustom() {
    var q = input ? input.value.trim() : '';
    if (!q) {
      showToast('先输入一个问题');
      if (input) input.focus();
      return;
    }
    var key = routeQuestion(q);
    setActiveChip(null);
    if (hasApi && apiReady) startLiveAsk(q, key || 'fallback');
    else startAsk(key || 'fallback');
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
  function openSource(idx) {
    if (!activeState || !sourceDialog) return;
    var c = activeState.citations ? activeState.citations[idx] : null;
    if (!c) return;
    document.getElementById('source-kicker').textContent = '引用来源 [' + (idx + 1) + ']';
    document.getElementById('source-title').textContent = c.title;
    document.getElementById('source-section').textContent = '小节：' + c.section;
    document.getElementById('source-quote').textContent = c.quote;
    var link = document.getElementById('source-link');
    link.setAttribute('href', c.url);
    if (sourceDialog.open) sourceDialog.close();
    sourceDialog.showModal();
  }

  if (answerEl) {
    answerEl.addEventListener('click', function (e) {
      var citeBtn = e.target.closest ? e.target.closest('[data-cite]') : null;
      if (citeBtn) {
        openSource(Number(citeBtn.getAttribute('data-cite')));
        return;
      }
      var follow = e.target.closest ? e.target.closest('[data-follow]') : null;
      if (follow) {
        if (loading) return;
        askByKey(follow.getAttribute('data-follow'));
        return;
      }
      var askBtn = e.target.closest ? e.target.closest('[data-ask]') : null;
      if (askBtn) {
        if (loading) return;
        askFree(askBtn.getAttribute('data-ask'));
        return;
      }
      var copyBtn = e.target.closest ? e.target.closest('#copy-answer') : null;
      if (copyBtn) {
        var text = activeState ? activeState.plain : '';
        copyText(text).then(function (ok) {
          showToast(ok ? '已复制回答与引用来源' : '复制失败，请手动选择文本');
        });
        return;
      }
      var again = e.target.closest ? e.target.closest('#again-ask') : null;
      if (again) {
        if (input) {
          input.value = '';
          input.focus();
        }
        showToast('输入你的下一个问题');
      }
    });
  }

  if (form) {
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (loading) return;
      submitCustom();
    });
  }

  chips.forEach(function (chip) {
    chip.addEventListener('click', function () {
      if (loading) return;
      var key = chip.getAttribute('data-q');
      if (key && qa && qa.items && qa.items[key]) askByKey(key);
    });
  });

  /* ---------- 主题筛选 ---------- */
  var filterable = Array.prototype.slice.call(document.querySelectorAll('[data-topics]'));
  var filterNote = document.getElementById('filter-note');
  var filterLabel = document.getElementById('filter-label');
  var filterClear = document.getElementById('filter-clear');
  var articleNote = document.getElementById('article-note');

  function applyFilter(topic, name) {
    var count = 0;
    filterable.forEach(function (el) {
      var topics = (el.getAttribute('data-topics') || '').split(/\s+/);
      var match = !topic || topics.indexOf(topic) !== -1;
      el.hidden = !match;
      if (match) count++;
    });
    if (filterNote && filterLabel) {
      if (topic) {
        filterLabel.textContent = name || topic;
        filterNote.hidden = false;
      } else {
        filterNote.hidden = true;
      }
    }
    if (articleNote) {
      articleNote.textContent = topic ? (count + ' 篇 · 已筛选') : '4 篇 · 每篇都能被 AI 引用';
    }
  }

  Array.prototype.slice.call(document.querySelectorAll('.topic[data-topic]')).forEach(function (link) {
    link.addEventListener('click', function () {
      applyFilter(link.getAttribute('data-topic'), link.getAttribute('data-topic-name'));
    });
  });

  if (filterClear) {
    filterClear.addEventListener('click', function () { applyFilter(null); });
  }

  /* ---------- 复制（提示词 / 文章引用） ---------- */
  Array.prototype.slice.call(document.querySelectorAll('[data-copy-target]')).forEach(function (btn) {
    btn.addEventListener('click', function () {
      var target = document.getElementById(btn.getAttribute('data-copy-target'));
      if (!target) return;
      copyText(target.textContent.trim()).then(function (ok) {
        showToast(ok ? '已复制引用' : '复制失败，请手动选择文本');
      });
    });
  });

  var copyPrompt = document.getElementById('copy-prompt');
  if (copyPrompt) {
    copyPrompt.addEventListener('click', function () {
      var el = document.getElementById('ai-prompt');
      if (!el) return;
      copyText(el.textContent.trim()).then(function (ok) {
        showToast(ok ? '已复制给 AI 的提示词' : '复制失败，请手动选择文本');
      });
    });
  }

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

  /* ---------- 初始状态 ---------- */
  if (answerEl && qa && qa.items) {
    var firstKey = null;
    chips.some(function (c) { if (c.getAttribute('data-q')) { firstKey = c.getAttribute('data-q'); return true; } return false; });
    if (!firstKey) firstKey = Object.keys(qa.items)[0];
    if (firstKey) renderAnswer(firstKey);
  }

  /* ---------- 在线问答健康检查 ---------- */
  function checkApi() {
    if (!hasApi) return;
    var controller = new AbortController();
    var timer = window.setTimeout(function () { controller.abort(); }, 5000);
    fetch(apiBase + '/api/health', { method: 'GET', signal: controller.signal })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          return { res: res, data: data };
        });
      })
      .then(function (r) {
        window.clearTimeout(timer);
        var ok = !!(r.res.ok && r.data && r.data.ok);
        apiReady = ok;
        leadRequired = !!(ok && r.data && r.data.lead_required !== false);
        applyApiHealth(ok);
        if (ok) verifyLead();
      })
      .catch(function () {
        window.clearTimeout(timer);
        apiReady = false;
        applyApiHealth(false);
      });
  }

  function verifyLead() {
    if (!hasApi || !lead || !lead.token) return;
    var controller = new AbortController();
    var timer = window.setTimeout(function () { controller.abort(); }, 5000);
    fetch(apiBase + '/api/lead/me', {
      method: 'GET',
      headers: { authorization: 'Bearer ' + lead.token },
      signal: controller.signal
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) { return { res: res, data: data }; });
    }).then(function (r) {
      window.clearTimeout(timer);
      if (r.res.ok && r.data && r.data.ok) {
        if (r.data.name && r.data.name !== lead.name) saveLeadStorage({ token: lead.token, name: r.data.name });
        else renderLeadStatus();
      } else if (r.res.status === 401) {
        clearLeadLocal();
      }
    }).catch(function () { window.clearTimeout(timer); });
  }

  if (leadStatusEl) {
    leadStatusEl.addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('#lead-clear') : null;
      if (!btn) return;
      clearLeadLocal();
      showToast('已清除本机留资；服务器记录可发邮件要求删除');
    });
  }
  renderLeadStatus();
  checkApi();
})();
