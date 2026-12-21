import test from 'node:test';
import assert from 'node:assert/strict';
import { parseModelJson, normalizeModelOutput } from '../src/citations.js';

const sources = [
  { n: 1, article: 'pm-ai-builder', block: 'p-30', title: 'AI 时代，产品经理不必全能', section: '正文', text: '产品经理不必把自己变成每个岗位的替补。', url: 'https://x/a.html#p-30' },
  { n: 2, article: 'ai-and-teams', block: 'p-11', title: '带AI之后', section: '正文', text: '执行的人越多，目标模糊制造的返工就越多。', url: 'https://x/b.html#p-11' },
  { n: 3, article: '854-notes-external-brain', block: 'p-7', title: '外脑', section: '入库规则', text: '拆成结构化的卡片才准入库。', url: 'https://x/c.html#p-7' },
];

test('parseModelJson strips fences and extracts JSON', () => {
  assert.deepEqual(parseModelJson('```json\n{"answer":"a"}\n```'), { answer: 'a' });
  assert.deepEqual(parseModelJson('前言 {"answer":"b"} 结束'), { answer: 'b' });
  assert.equal(parseModelJson('not json'), null);
});

test('normalize renumbers markers in first-use order and maps real sources', () => {
  const out = normalizeModelOutput(
    { answer: '甲[2]。乙[1]。丙[2][3]。', citations: [2, 1, 3], followups: ['问题一', '问题二', '问题三'] },
    sources
  );
  assert.equal(out.answer, '甲[1]。乙[2]。丙[1][3]。');
  assert.equal(out.citations.length, 3);
  assert.equal(out.citations[0].article, 'ai-and-teams');
  assert.equal(out.citations[0].block, 'p-11');
  assert.equal(out.citations[0].quote, '执行的人越多，目标模糊制造的返工就越多。');
  assert.equal(out.citations[2].block, 'p-7');
  assert.equal(out.citations[0].url, 'https://x/b.html#p-11');
  assert.deepEqual(out.followups.slice(0, 2), ['问题一', '问题二']);
});

test('normalize handles grouped markers and drops invalid markers', () => {
  const out = normalizeModelOutput({ answer: '甲[1, 2]乙[99]丙', followups: [] }, sources);
  assert.equal(out.answer, '甲[1][2]乙丙');
  assert.deepEqual(out.citations.map((c) => c.n), [1, 2]);
  assert.equal(out.citations[0].article, 'pm-ai-builder');
  assert.equal(out.citations[1].article, 'ai-and-teams');
});

test('missing/empty answer returns null', () => {
  assert.equal(normalizeModelOutput({ answer: '  ' }, sources), null);
  assert.equal(normalizeModelOutput(null, sources), null);
  assert.equal(normalizeModelOutput({ answer: '没有引用' }, sources).citations.length, 0);
});

test('unanswered questions cannot be backed by an unrelated aside or imaginary source', () => {
  const r = normalizeModelOutput({answer:'这个问题在公开文章里没有写过。只提过以往的行业[1]。'},sources);
  assert.deepEqual(r.citations,[]);
  assert.doesNotMatch(r.answer,/行业|\[/);
  assert.equal(normalizeModelOutput({answer:'找不到的资料[999]'},sources),null);
});
