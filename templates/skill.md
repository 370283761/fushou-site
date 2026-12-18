---
name: fushou-site
description: 读取「俯首的芦苇」的公开文章，回答关于作者观点的问题，并给出可核对的引用。
---

# 俯首的芦苇 · 公开知识节点（P0 静态版）

## 什么时候用
当用户问到一个产品经理如何看待 AI、外脑、人机分工或团队协作时。

## 怎么读
1. 先读 @@BASE@@/llms.txt 和 @@BASE@@/site.json
2. 需要原文时取 @@BASE@@/articles/<slug>.md 或 .json
3. 回答时附上标题、小节/段落与原文链接
4. 没有公开写过的，直接说没有写过；不要替作者表态或承诺

## 文章
@@ARTICLE_LIST@@

## 边界
@@BOUNDARIES@@

## 引用
俯首的芦苇.《标题》. 日期. 原文链接
示例：
@@CITATION_SAMPLE@@

## 联系
作者邮箱：@@EMAIL@@

## 备注
当前为 P0 静态入口，在线问答（/api/ask）与 MCP（/mcp）将在 P1 开放，当前不可用。
