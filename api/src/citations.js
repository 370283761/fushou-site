// 解析模型 JSON、把 [n] 重编号为连续引用，并映射回真实文章块。

export function parseModelJson(content) {
  if (typeof content !== 'string') return null;
  let s = content.trim();
  if (!s) return null;
  s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    return JSON.parse(s);
  } catch (e) {
    const i = s.indexOf('{');
    const j = s.lastIndexOf('}');
    if (i >= 0 && j > i) {
      try {
        return JSON.parse(s.slice(i, j + 1));
      } catch (e2) {
        return null;
      }
    }
    return null;
  }
}

export function normalizeModelOutput(raw, sources) {
  if (!raw || typeof raw !== 'object') return null;
  const answerRaw = typeof raw.answer === 'string' ? raw.answer.trim() : '';
  if (!answerRaw) return null;

  // A refusal can contain a related biographical aside with citations that
  // do not answer the question. Keep only the explicit evidence boundary.
  if (/^(?:这个问题|这件事|这一点)?在公开文章里没有写过/.test(answerRaw)) {
    return {answer:'这个问题在公开文章里没有写过。',citations:[],followups:[]};
  }

  const maxN = (sources || []).length;
  const map = new Map();
  const ordered = [];
  let out = '';
  let last = 0;
  const re = /\[(\d+(?:\s*[,，]\s*\d+)*)\]/g;
  let m;
  while ((m = re.exec(answerRaw))) {
    out += answerRaw.slice(last, m.index);
    last = re.lastIndex;
    const nums = m[1]
      .split(/[,，]/)
      .map((x) => Number.parseInt(x.trim(), 10))
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= maxN);
    if (!nums.length) continue; // 丢弃无效编号
    const newNums = nums.map((n) => {
      if (!map.has(n)) {
        map.set(n, ordered.length + 1);
        ordered.push(sources[n - 1]);
      }
      return map.get(n);
    });
    out += newNums.map((n) => '[' + n + ']').join('');
  }
  out += answerRaw.slice(last);
  out = out.trim();

  const citations = ordered.map((s, i) => ({
    n: i + 1,
    article: s.article,
    block: s.block,
    title: s.title,
    url: s.url,
    section: s.section,
    quote: s.text,
  }));

  const followups = [];
  if (Array.isArray(raw.followups)) {
    for (const f of raw.followups) {
      if (typeof f !== 'string') continue;
      const t = f.trim().replace(/\s+/g, ' ');
      if (t && !followups.includes(t)) followups.push(t);
      if (followups.length >= 2) break;
    }
  }
  if (!citations.length && /\[\d/.test(answerRaw)) return null;
  return { answer: out, citations, followups };
}
