import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSystemPrompt, buildUserPrompt } from '../src/prompt.js';

const sources = [
  { n: 1, article: 'pm-ai-builder', block: 'p-1', title: '标题一', section: '正文', text: '内容一' },
  { n: 2, article: 'ai-and-teams', block: 's-1', title: '标题二', section: '一、先对齐', text: '内容二' },
];
const corpus = { articles: [{ slug: 'pm-ai-builder', title: '标题一' }] };

test('system prompt contains rules, sources and citation format', () => {
  const s = buildSystemPrompt(sources);
  assert.match(s, /公开知识助手/);
  assert.match(s, /只使用 <公开文章片段>/);
  assert.match(s, /\[1\] 《标题一》· 正文（pm-ai-builder#p-1）\n内容一/);
  assert.match(s, /\[2\] 《标题二》· 一、先对齐（ai-and-teams#s-1）\n内容二/);
  assert.match(s, /不要输出 JSON 以外的任何文字/);
  assert.match(s, /370283761@qq\.com/);
});

test('user prompt includes question and optional article context', () => {
  assert.match(buildUserPrompt('问题 A', '', corpus), /^问题：问题 A/);
  assert.match(buildUserPrompt('问题 B', 'pm-ai-builder', corpus), /正在阅读：《标题一》/);
  assert.doesNotMatch(buildUserPrompt('问题 C', 'unknown', corpus), /正在阅读/);
});
