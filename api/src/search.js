// 关键词检索（中文字符二元组 + 英文/数字词），不调用模型。
function norm(s) {
  return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function tokensOf(query) {
  const q = norm(query);
  const set = new Set();
  for (const run of q.match(/[\u4e00-\u9fff]+/g) || []) {
    if (run.length === 1) set.add(run);
    for (let i = 0; i < run.length - 1; i++) set.add(run.slice(i, i + 2));
  }
  for (const w of q.match(/[a-z0-9][a-z0-9_-]+/g) || []) set.add(w);
  return { tokens: [...set], phrase: q };
}

export function searchSources(sources, query, limit = 5) {
  const { tokens, phrase } = tokensOf(query);
  if (!tokens.length) return [];
  const max = Math.min(Math.max(Number(limit) || 5, 1), 10);
  const results = [];
  for (const s of sources) {
    const title = norm(s.title);
    const section = norm(s.section);
    const text = norm(s.text);
    const hay = title + ' ' + section + ' ' + text;
    let score = 0;
    for (const t of tokens) {
      const inTitle = title.split(t).length - 1;
      const inSection = section.split(t).length - 1;
      const inText = text.split(t).length - 1;
      score += inTitle * 4 + inSection * 2 + inText;
    }
    if (phrase.length >= 2 && hay.includes(phrase)) score += 8;
    if (score <= 0) continue;
    let idx = text.indexOf(phrase);
    if (idx < 0) idx = 0;
    const start = Math.max(0, idx - 60);
    const excerpt = (start > 0 ? '…' : '') + s.text.slice(start, start + 180) + (s.text.length > start + 180 ? '…' : '');
    results.push({
      article: s.article,
      block: s.block,
      title: s.title,
      section: s.section,
      excerpt,
      url: s.url,
      score,
    });
  }
  results.sort((a, b) => b.score - a.score || a.article.localeCompare(b.article));
  return results.slice(0, max);
}
