import test from 'node:test';
import assert from 'node:assert/strict';
import { searchSources } from '../src/search.js';

const sources = [
  { n: 1, article: 'a', block: 'p-1', title: 'AI 时代的产品经理', section: '正文', text: '产品经理不必把自己变成每个岗位的替补。', url: 'u1' },
  { n: 2, article: 'b', block: 'p-2', title: '带AI之后', section: '一、先对齐目标', text: '执行的人越多，目标模糊制造的返工就越多。', url: 'u2' },
  { n: 3, article: 'c', block: 'p-3', title: '外脑', section: '入库规则', text: '拆成结构化的卡片才准入库。', url: 'u3' },
];

test('finds Chinese keywords and ranks title matches higher', () => {
  const r = searchSources(sources, '产品经理', 3);
  assert.equal(r.length, 1);
  assert.equal(r[0].article, 'a');
  assert.equal(r[0].block, 'p-1');
  assert.ok(r[0].excerpt.includes('产品经理'));
  assert.ok(r[0].score > 0);
});

test('returns multiple hits for repeated keywords and respects limit', () => {
  const many = sources.concat([
    { n: 4, article: 'd', block: 'p-4', title: '目标', section: '边界的成本', text: '目标模糊带来的返工；目标清晰减少返工。', url: 'u4' },
  ]);
  const r = searchSources(many, '目标 返工', 10);
  assert.ok(r.length >= 2);
  assert.ok(r.every((x) => x.score > 0));
  assert.ok(searchSources(many, '目标', 1).length === 1);
});

test('empty query returns empty; zero scores filtered', () => {
  assert.deepEqual(searchSources(sources, '', 5), []);
  assert.deepEqual(searchSources(sources, 'zzzznomatch', 5), []);
});
