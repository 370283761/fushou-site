/* ============================================================
   俯首的芦苇 · 站点交互（P0）
   - 首页：预置问答、引用弹层、主题筛选、复制
   - 文章页：复制引用
   没有接真实模型/后端；在线问答在 P1 开放。
   ============================================================ */
(function () {
  'use strict';

  var qaEl = document.getElementById('qa-data');
  var qa = null;
  if (qaEl) {
    try { qa = JSON.parse(qaEl.textContent); } catch (e) { qa = null; }
  }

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

  function paragraphHTML(raw, key, cites) {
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
      var label = cite ? '查看引用 ' + idx + '：' + cite.title : '查看引用 ' + idx;
      var cut = Math.min(buf.length, 5);
      var head = buf.slice(0, buf.length - cut);
      var tail = buf.slice(buf.length - cut);
      buf = '';
      out += esc(head);
      out += '<span class="cite-group">' + esc(tail);
      out += '<button class="cite" type="button" data-qa="' + esc(key) + '" data-cite="' + (idx - 1) + '" aria-label="' + esc(label) + '">' + idx + '</button>';
      out += '</span>';
    }
    out += esc(buf + raw.slice(last));
    return '<p>' + out + '</p>';
  }

  function buildAnswerHTML(key) {
    var a = (qa && qa.items && qa.items[key]) || (qa && qa.fallback);
    if (!a) return '';
    var cites = a.citations || [];
    var paras = (a.paragraphs || []).map(function (p) {
      return paragraphHTML(p, key, cites);
    }).join('');

    var sources = '';
    if (cites.length) {
      var rows = cites.map(function (c, i) {
        return '<button class="source" type="button" data-qa="' + esc(key) + '" data-cite="' + i + '" aria-label="' + esc('查看引用 ' + (i + 1) + '：' + c.title + '，' + c.section) + '">' +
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
    if (a.followups && a.followups.length) {
      var f = a.followups.map(function (item) {
        return '<button class="followup" type="button" data-follow="' + esc(item.key) + '">' + esc(item.label) + '</button>';
      }).join('');
      followups = '<div class="followups"><span class="followup-label">接着问</span>' + f + '</div>';
    }

    var meta = '<div class="answer-meta"><span class="badge badge-demo">' + esc(a.badge) + '</span><span>' + esc(a.meta) + '</span>' +
      (a.note ? '<span>· ' + esc(a.note) + '</span>' : '') + '</div>';

    return meta +
      '<div class="answer-text">' + paras + '</div>' +
      sources +
      '<div class="answer-actions">' +
        '<button class="btn btn-primary btn-small" type="button" id="copy-answer" data-qa="' + esc(key) + '">复制这段（含引用）</button>' +
        '<button class="btn btn-ghost btn-small" type="button" id="again-ask">继续问</button>' +
      '</div>' +
      followups +
      '<p class="answer-foot">' + esc(a.foot || '预置问答由作者整理；回答只基于公开文章，请以原文为准。') + '</p>';
  }

  function renderAnswer(key) {
    if (!answerEl || !qa) return;
    if (!qa.items || !qa.items[key]) key = 'fallback';
    answerEl.innerHTML = buildAnswerHTML(key);
    answerEl.setAttribute('aria-busy', 'false');
  }

  function startAsk(key) {
    if (!answerEl || !qa) return;
    if (askTimer) window.clearTimeout(askTimer);
    var resolved = key && qa.items && qa.items[key] ? key : 'fallback';
    loading = true;
    if (submitBtn) submitBtn.disabled = true;
    answerEl.setAttribute('aria-busy', 'true');
    answerEl.innerHTML = '<div class="loading" role="status"><span class="spinner" aria-hidden="true"></span><span>正在查找预置问答…</span></div>';
    askTimer = window.setTimeout(function () {
      loading = false;
      if (submitBtn) submitBtn.disabled = false;
      renderAnswer(resolved);
    }, 260);
  }

  function askByKey(key) {
    if (!qa || !qa.items || !qa.items[key]) key = 'fallback';
    var a = qa.items && qa.items[key];
    if (key !== 'fallback' && input && a && a.question) input.value = a.question;
    setActiveChip(key === 'fallback' ? null : key);
    startAsk(key);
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
    startAsk(key || 'fallback');
  }

  function showToast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add('is-visible');
    if (toastTimer) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () {
      toastEl.classList.remove('is-visible');
    }, 2400);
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

  function plainAnswer(key) {
    var a = (qa && qa.items && qa.items[key]) || (qa && qa.fallback);
    if (!a) return '';
    var body = (a.paragraphs || []).map(function (p) {
      return p.replace(/\[(\d+)\]/g, '').replace(/\s+/g, ' ').trim();
    }).join('\n\n');
    if (!a.citations || !a.citations.length) return body + '\n\n—— 当前为预置问答；在线问答在 P1 开放。';
    var cites = a.citations.map(function (c, i) {
      return '[' + (i + 1) + '] 俯首的芦苇《' + c.title + '》· ' + c.section + ' · ' + c.url;
    }).join('\n');
    return body + '\n\n引用来源：\n' + cites + '\n\n以上回答由作者整理自公开文章，请以原文为准。';
  }

  /* ---------- 引用弹层 ---------- */
  var sourceDialog = document.getElementById('source-dialog');
  function openSource(key, idx) {
    if (!qa || !sourceDialog) return;
    var a = (qa.items && qa.items[key]) || qa.fallback;
    var c = a && a.citations ? a.citations[idx] : null;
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
      if (citeBtn && citeBtn.getAttribute('data-qa')) {
        openSource(citeBtn.getAttribute('data-qa'), Number(citeBtn.getAttribute('data-cite')));
        return;
      }
      var follow = e.target.closest ? e.target.closest('[data-follow]') : null;
      if (follow) {
        askByKey(follow.getAttribute('data-follow'));
        return;
      }
      var copyBtn = e.target.closest ? e.target.closest('#copy-answer') : null;
      if (copyBtn) {
        var key = copyBtn.getAttribute('data-qa') || 'fallback';
        copyText(plainAnswer(key)).then(function (ok) {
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
      if (key && qa && qa.items && qa.items[key]) {
        if (input) input.value = qa.items[key].question;
        setActiveChip(key);
        startAsk(key);
      }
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
})();
