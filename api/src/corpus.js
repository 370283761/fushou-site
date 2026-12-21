// 从公开静态站读取 site.json 与文章 JSON，转换成带编号的来源列表。
import { timeoutFetch } from './util.js';

const CACHE_TTL_MS = 5 * 60 * 1000;
let cache = null;

export function resetCorpusCache() {
  cache = null;
}

export async function loadCorpus(env, { force = false } = {}) {
  const origin = String(env.SITE_ORIGIN || '').replace(/\/$/, '');
  if (!origin) throw new Error('SITE_ORIGIN not configured');
  const now = Date.now();
  if (!force && cache && cache.origin === origin && now - cache.at < CACHE_TTL_MS) return cache.corpus;

  const siteRes = await timeoutFetch(origin + '/site.json', {}, 8000);
  if (!siteRes.ok) throw new Error('site.json ' + siteRes.status);
  const site = await siteRes.json();

  const articles = await Promise.all(
    (site.articles || []).map(async (a) => {
      const r = await timeoutFetch(origin + '/articles/' + a.slug + '.json', {}, 8000);
      if (!r.ok) throw new Error('article ' + a.slug + ' ' + r.status);
      return r.json();
    })
  );

  const sources = [];
  let n = 0;
  for (const art of articles) {
    let section = '正文';
    for (const block of art.blocks || []) {
      if (block.type === 'heading') {
        section = block.text || '正文';
        continue;
      }
      if (block.type === 'figure' || !block.text) continue;
      n += 1;
      sources.push({
        n,
        article: art.slug,
        block: block.id,
        title: art.title,
        section,
        text: block.text,
        url: (art.canonical || '') + '#' + block.id,
      });
    }
  }
  const corpus = { site, articles, sources };
  cache = { origin, at: now, corpus };
  return corpus;
}

export function findArticle(corpus, slug) {
  return (corpus.articles || []).find((a) => a.slug === slug) || null;
}

// Only identifiers that resolve to this public corpus enter the prompt.
export function resolveContext(input, corpus) {
  const { article = '', blocks = [] } = input;
  if (typeof article !== 'string' || (article && !findArticle(corpus,article)) ||
      !Array.isArray(blocks) || blocks.length > 4) return null;
  const refs = [];
  for (const id of new Set(blocks)) {
    const ref = corpus.sources.find(s => s.article === article && s.block === id);
    if (!ref) return null;
    refs.push(ref);
  }
  return {article, refs};
}
