# AGENTS.md · 维护「俯首的芦苇」站点

这是一份给**维护这个站点的 AI / 开发者**的契约。请先读完再动手。

## 先记住

- 站点仓库是 **public**。这里的一切（`content/`、`tests/`、`api/`、`docs/`）都可能被公开访问；不要把外脑私密笔记、访客问题原文、API Key、未发表草稿写进仓库。
- **生成物不要手改**：`index.html`、`about.html`、`articles/*.html|md|json`、`topics/*.html`、`agent/index.html`、`site.json`、`agent.json`、`qa.json`、`changelog.json`、`llms.txt`、`llms-full.txt`、`skill.md`、`sitemap.xml`、`feed.xml` 都由 `tools/build.py` 生成。
- 改内容改 `content/`，改版式改 `templates/` 或 `assets/`，然后重跑构建与校验。
- 当前是 **P0 静态阶段**：没有在线模型、没有 `/api/ask`、没有 MCP、没有自动巡检。不要在产品文案里写「值守中」「Agent 在线」「自动巡检」等未实现能力；`/agent/` 与 `agent.json` 只能如实列出静态入口。
- 发布到 `main`（会触发 GitHub Pages 发布）与对外回复必须由作者确认。

## 目录

```
content/                 内容源（唯一真源）
  site.toml              站点/作者/联系/base_url/AI 边界/Now/预置问答兜底
  topics.toml            3 个主题
  articles/*.md          4 篇文章：TOML frontmatter + 受限 Markdown 正文
  qa.toml                4 组预置问答 + 引用
  log.toml               首页更新日志（真实历史）
templates/               页面模板（base / partials / pages / skill.md）
tools/
  build.py               构建：内容 → 页面 + 机器文件
  verify.py              静态校验 + 线上校验（--live）
tests/                   单元测试 + 遗留正文基线
assets/                  样式、脚本、图片、二维码、favicon
articles/                生成的文章页 + 机器版 .md/.json
topics/                  生成的主题页
agent/index.html         生成的「给 AI 的说明」
```

## 日常命令（在仓库根）

```bash
python3 tools/build.py                  # 生成页面与机器文件
python3 -m unittest discover -s tests -v
python3 tools/verify.py                 # 本地静态校验
./serve.sh                              # 本地预览 http://127.0.0.1:8123
python3 tools/verify.py --live          # 部署后线上校验
```

需要 Python 3.11+（使用标准库 `tomllib`），无第三方依赖。

## 文章格式

文件：`content/articles/<slug>.md`；slug 必须等于文件名，且为小写字母/数字/连字符（例如 `pm-ai-builder`）。

```toml
+++
title = "标题"
slug = "pm-ai-builder"
date = "2026-12-10"
updated = "2026-12-10"
description = "用于 meta description / RSS 的描述"
tags = ["标签一", "标签二"]
topics = ["ai-pm"]           # 必须存在于 content/topics.toml
reading_minutes = 8
summary = "本文要点段落"
summary_points = ["要点一", "要点二"]
questions = ["本文回答的问题一", "问题二"]
cover = "assets/img/xxx.jpg"
cover_alt = "封面图 alt"
+++
正文从 frontmatter 后开始，按受限 Markdown 编写。
```

- 正文支持：`##` 小标题、`---` 分隔线、段落、`**加粗**`、`[文本](链接)`、`- ` 无序列表、`> ` 引用、`![alt](path)`、原始 HTML `<figure>...</figure>`。**不支持的语法要报错，不要静默丢弃**；当前不支持完整 Markdown（表格、代码块等未实现）。
- 段落/小节自动获得稳定 id：`p-1`、`p-2`…、`s-1`…、`ul-1`…、`fig-1`…。引用与 `qa.toml` 依赖这些 id；如果调整了段落顺序，要同步检查 `qa.toml` 的引用（校验会失败并指出哪条）。
- 图片放 `assets/img/`，正文内用 `src="assets/img/..."`（构建会为文章页改写为 `../assets/img/...`；机器版用相对路径）。
- **现有 4 篇文章的正文和「本文要点」文本不得改**；`verify.py` 会与 `tests/fixtures/legacy-articles.json` 基线对比。

### 新增一篇文章

1. 复制 `content/articles/pm-ai-builder.md` 为 `content/articles/<slug>.md`，改元数据与正文。
2. 在 `content/topics.toml` 中选主题（或先加主题）。
3. 在 `content/log.toml` 记一条发布日志（`tag = "作者验收"`）。
4. 如需要，更新 `content/site.toml` 的 `updated`。
5. 跑 `python3 tools/build.py`、单测、`python3 tools/verify.py`、本地预览。
6. 文章会出现在首页、全部文章、对应主题页、sitemap、feed、llms 与机器版中：这些全部由构建生成，不要手改。
7. 合入 `main` 后等 Pages 发布，再跑 `python3 tools/verify.py --live`。

## 预置问答与引用

`content/qa.toml` 里每个 `[[qa]]`：

- `question`、`keywords`（用于输入框匹配，大小写不敏感）、`followups`（其他 qa 的 id，构建时换成问题文案）；
- `paragraphs` 字符串数组；正文中的 `[1]`、`[2]` 是引用编号，构建时变成可点击引用芯片；
- `citations`：每条 `{ article = "<slug>", section = "显示用的小节名", quote = "原文片段" }`；
  - `quote` 必须能在该文章某一块正文里**原样找到**（空白归一化后）；不写 `block` 时构建器自动定位并写入输出；写了 `block` 则必须匹配。
  - 如果引文定位不到、编号越界或 followup 不存在，构建直接失败。
- 引用会生成 `qa.json`（同时内联进首页用于无 JS 首条展示与前端切换）。`/agent/` 和 `site.json` 也引用这些数据。
- 新增/修改问答后必须重跑校验；不要只改生成的 `qa.json`。

## 机器文件（P0 实际提供）

| 文件 | 用途 |
|---|---|
| `llms.txt` / `llms-full.txt` | 给 AI 的导览 / 全文 |
| `site.json` | 站点总索引：作者、主题、文章、问答、边界 |
| `agent.json` | 机器发现清单（P0 静态能力；`not_available` 列出 `/api/ask`、`/mcp`） |
| `skill.md` | 外部 AI 的使用说明 |
| `articles/<slug>.md` / `.json` | 每篇的 Markdown / 结构化块与元数据 |
| `qa.json` | 预置问答与已解析引用 |
| `changelog.json` | 公开更新日志 |
| `sitemap.xml` / `feed.xml` / `robots.txt` | 站点索引、RSS、抓取规则 |

P1 计划新增 `/api/ask`、`/mcp` 与真实模型问答；在 P1 上线前，**不要**把它们写进可用入口清单或 `agent.json` 的 `entries`。

## 设计要点

- 视觉基线：纸感编辑 + 值班台（暖纸底、墨色、宋体标题、砖红强调、等宽标签）；暗色只用于机器/日志区域。样式在 `assets/style.css`。
- 首页状态行 P0 写「站点在线」；问答面板写「预置问答 · 由作者整理」；不要出现「值守中 / Agent 在线」。
- 无 JS 时：文章正文、主题、首页首条预置问答、AI 入口与关于必须仍可读。
- 写 HTML 时保持语义与可访问性（alt、aria-label、44px 触控目标、键盘可达、`prefers-reduced-motion`）；不要引入外部字体/CDN/追踪脚本。
- `base_url` 是唯一的站点根：canonical、OG、JSON-LD、sitemap、feed、llms、site.json、agent.json、skill.md 都由它生成。改域名用 `python3 set-domain.py https://新域名`，不要手改各文件。
- 新增/改样式后检查 1440、390、320 宽度无横向溢出。

## 发布与回滚

- 默认流程：改内容/模板 → 构建 + 单测 + 校验 → 本地预览/截图 → 提交 → 作者确认 → 合并到 `main` → Pages 自动发布 → `verify.py --live`。
- 回滚：`git revert <commit>` 后推送；或恢复 `main` 到上一版本（`tests/fixtures/legacy-articles.json` 可帮助核对正文）。
- 不要直接 `push --force` 到 `main`；不要删除历史文章页面除非确认所有内部链接与引用都已更新。

## 一页速查（出问题先看这里）

- 构建失败：看 `BUILD ERROR` 的 qa/citation/slug/TOML 提示；不要绕过。
- `verify.py` 报正文不一致：检查你改的是不是 `content/articles/*.md` 的正文；现有 4 篇正文应保持不变。
- 线上 404：确认 `.nojekyll` 存在、文件名大小写正确、刚推送后等 1–2 分钟；再跑 `verify.py --live`。
- 机器版 `.md` 被当成 HTML：确认 `.nojekyll` 生效；若仍不行，检查 Pages 设置或改用 `.txt` 镜像（需同步更新 `site.json` 等）。
- 需要改 AI 边界/引用政策：改 `content/site.toml` 的 `[ai]` 与相关模板，不要只改某一个生成文件。
