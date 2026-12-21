// Progressive navigation only when a conversation exists. Ordinary links
// still work from direct article visits, without JS, or on a failed fetch.
(() => {
  'use strict';
  const chat = document.querySelector('#ask .conversation');
  if (!chat || !/^https?:$/.test(location.protocol)) return;
  // The persistent document head must resolve assets from the initial URL.
  for (const link of document.querySelectorAll('link[rel=icon],link[rel=stylesheet]')) {
    link.href = new URL(link.getAttribute('href'), location.href).href;
  }
  const base = new URL('./', location.href);
  const selectors = ['.topbar', '#main', '.site-footer', 'link[rel=canonical]'];
  const parts = doc => selectors.map(selector => doc.querySelector(selector));
  const home = { nodes: parts(document), title: document.title };
  const pages = new Map();
  const positions = new Map();
  let current = home;
  let entry = 0, sequence = 0, navigation = 0;
  const routeKey = 'nightReader';
  const isHome = url => url.pathname === base.pathname || url.pathname === base.pathname + 'index.html';

  async function readPage(url) {
    if (isHome(url)) return home;
    if (pages.has(url.pathname)) return pages.get(url.pathname);
    const response = await fetch(url, {mode:'same-origin'});
    if (!response.ok || response.redirected) throw new Error('Page unavailable');
    const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
    const nodes = parts(doc);
    if (nodes.some(node => !node)) throw new Error('Not a site page');
    const page = {nodes, title:doc.title};
    pages.set(url.pathname, page);
    return page;
  }

  async function navigate(url, {link, previous, fromChat}) {
    const serial = ++navigation;
    const position = {y:scrollY, focus:link || document.activeElement};
    let page;
    try {
      page = await readPage(url);
    } catch {
      if (serial === navigation) location.assign(url);
      return;
    }
    if (serial !== navigation) return;
    positions.set(entry, position);
    if (link) {
      if (current === home) {
        history.replaceState({[routeKey]:entry}, '', location.href);
        history.scrollRestoration = 'manual';
        if (!chat.hidden) home.position = position;
      }
      entry = ++sequence;
      history.pushState({[routeKey]:entry, fromChat}, '', url);
    } else {
      entry = previous;
    }
    if (page !== current) {
      current.nodes.forEach((node, i) => node.replaceWith(page.nodes[i]));
      document.title = page.title;
      current = page;
    }
    for (const back of document.querySelectorAll('[data-return]')) {
      if (back.closest('.continue')) back.textContent = '回到对话 →';
      else back.textContent = fromChat ? '← 回到刚才的对话' : '← 回到对话';
    }
    document.querySelector('.located')?.classList.remove('located');
    if (page === home) window.dispatchEvent(new Event('studio:navigate'));
    const target = document.getElementById(url.hash.slice(1));
    if (target?.closest('.prose')) target.classList.add('located');
    const saved = !link ? positions.get(entry) : page === home && url.hash === '#ask' && home.position;
    if (saved) {
      window.scrollTo(0,saved.y);
      if (saved.focus?.isConnected) saved.focus.focus({preventScroll:true});
    } else {
      page.nodes[1].focus({preventScroll:true});
      if (target && target.id !== 'ask') {
        target.scrollIntoView({block:'start'});
      } else window.scrollTo(0,0);
    }
  }

  document.addEventListener('click', event => {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey ||
        event.altKey || event.shiftKey || chat.classList.contains('is-empty')) return;
    const link = event.target.closest('a[href]');
    if (!link || link.target || link.hasAttribute('download')) return;
    const url = new URL(link.href);
    if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname) || url.search) return;
    const path = url.pathname.slice(base.pathname.length);
    if (!isHome(url) && !/^(about|articles\/[\w-]+|topics\/[\w-]+|agent\/index)\.html$/.test(path)) return;
    if (url.pathname === location.pathname && url.hash === '#main') return;
    event.preventDefault();
    const dialog = link.closest('dialog');
    if (dialog) dialog.close();
    if (current === home && isHome(url) && url.hash === '#ask' && !chat.hidden) {
      document.querySelector('#ask-input').focus();
      return;
    }
    navigate(url, {link:dialog ? document.activeElement : link, fromChat:!!link.closest('#answer, #source-dialog')});
  });
  window.addEventListener('popstate', event => {
    if (!event.state || !(routeKey in event.state)) {
      if (current === home) window.dispatchEvent(new Event('studio:navigate'));
      if (current !== home) location.reload();
      return;
    }
    navigate(new URL(location.href), {previous:event.state[routeKey], fromChat:event.state.fromChat});
  });
})();
