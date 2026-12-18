# 俯首的芦苇 · 个人网站

一个产品经理的 AI 使用记录。纯静态站点：没有前端框架、没有运行时、没有 CDN；正文直接写在 HTML 里，不用 JavaScript 也能读全文。

当前为 **P0 · 静态 AI Native 底座**：内容以 TOML + Markdown 为单源，由 `tools/build.py` 生成页面、机器文件与引用数据；「问这个站」目前是作者整理的 **4 组预置问答**，在线问答（`/api/ask`）与 MCP 工具计划在 P1 开放。

线上地址：**https://370283761.github.io/fushou-site/**

## 为什么这样搭

这个站不只给人看，也要让搜索引擎和 AI 能直接读、能引用、能核对。

- **正文直出**：文章正文写在 HTML 里，不靠 JavaScript 渲染；爬虫打开页面就能读到全文。无 JS 时首页的首条预置问答、全部文章、主题、AI 入口也都可读。
- **内容单源**：`content/` 下的 TOML / Markdown 是唯一真源；`index.html`、`articles/*.html`、`articles/*.md|json`、`site.json`、`llms.txt` 等全部由构建生成，避免多处手改对不齐。
- **引用可核对**：文章段落/小节有稳定 id（`p-1`、`s-1`、`ul-1`…）；预置问答的每条引用都指向真实文章块，构建期检查引文能否在原文中找到。
- **机器友好**：每篇文章都有 `.md` 与 `.json`；提供 `site.json`、`agent.json`、`skill.md`、`llms.txt`、`llms-full.txt`、`qa.json`、`changelog.json`；`/agent/` 是给人看的「给 AI 的说明」。
- **无框架、无构建依赖**：构建器只用 Python 3.11+ 标准库；生成的站点是纯 HTML/CSS/JS，落在 GitHub Pages 上。
- **诚实标注阶段**：P0 只写「站点在线 / 预置问答」；不把 P1 才有的在线问答、MCP 或自动巡检写成已上线。

## 目录结构

```
content/                     内容源（改这里）
├── site.toml                站点信息、base_url、作者、AI 边界、Now、预置问答兜底
├── topics.toml              3 个主题
├── articles/*.md            4 篇文章（TOML frontmatter + 受限 Markdown）
├── qa.toml                  4 组预置问答与引用
└── log.toml                 首页「更新日志」
templates/                   页面模板（base / partials / pages / skill.md）
tools/
├── build.py                生成页面与机器文件
└── verify.py               本地静态校验 + 线上校验（--live）
tests/
├── test_build.py           构建器单元测试
└── fixtures/legacy-articles.json   现有 4 篇正文/要点的文本基线
assets/
├── style.css               全站样式
├── app.js                  首页问答/引用/筛选/复制；文章页复制引用
├── wechat-qr.png           公众号二维码
├── favicon.svg
└── img/                    封面与文章配图
articles/                   生成：文章页 + 每篇 .md/.json
topics/                     生成：3 个主题页
agent/index.html            生成：「给 AI 的说明」
index.html / about.html     生成：首页 / 关于
site.json, agent.json, qa.json, changelog.json,
llms.txt, llms-full.txt, skill.md, sitemap.xml, feed.xml   生成：机器文件
AGENTS.md                   给维护站点的 AI / 开发者的契约
```

## 本地运行

```bash
# 1. 重新生成（改了 content/ 或 templates/ 之后）
python3 tools/build.py

# 2. 单测 + 静态校验
python3 -m unittest discover -s tests -v
python3 tools/verify.py

# 3. 本地预览
./serve.sh                 # 默认 http://127.0.0.1:8123
./serve.sh 9000            # 换端口
./serve.sh 8123 lan        # 同一 WiFi 下手机也能看
```

也可以直接双击 `index.html`（相对路径在 `file://` 下可用；不过 QA 的 JSON 内联在页面里，仍可切换预置问答）。

要求：Python 3.11+（用到标准库 `tomllib`）；无第三方依赖。

## 内容怎么写

### 文章

`content/articles/<slug>.md`，`slug` 等于文件名（如 `pm-ai-builder`）：

```toml
+++
title = "标题"
slug = "pm-ai-builder"
date = "2026-12-10"
updated = "2026-12-10"
description = "用于 meta description / RSS 的描述"
tags = ["标签一", "标签二"]
topics = ["ai-pm"]
reading_minutes = 8
summary = "本文要点段落"
summary_points = ["要点一", "要点二"]
questions = ["本文回答的问题一", "问题二"]
cover = "assets/img/cover-pm-ai-builder.jpg"
cover_alt = "封面图 alt"
+++
正文从 frontmatter 后开始，按受限 Markdown 编写。
```

正文支持：`##` 小标题、`---`、段落、`**加粗**`、`[文本](链接)`、`- ` 列表、`> ` 引用、`![alt](path)`、原始 HTML `<figure>...</figure>`。不支持的语法构建会报错，不会静默丢弃。段落/小节自动获得 `p-N` / `s-N` / `ul-N` / `fig-N` 等稳定 id，供引用定位。

新增文章步骤、字段说明与注意事项见 `AGENTS.md`。

### 预置问答与引用

`content/qa.toml` 的每个 `[[qa]]` 包含：`question`、`keywords`（输入框匹配）、`followups`、`paragraphs`（其中 `[1]`、`[2]` 是引用编号）、`citations`（`article` + `section` + `quote`）。

- `quote` 必须能在对应文章的某个正文块里原样找到（空白归一化后）；构建器自动定位并写入 `block`，找不到就构建失败。
- 引用编号越界、followup 不存在、slug 重复、主题不存在，构建都会失败。
- 构建输出 `qa.json` 并内联到首页；前端用同一份数据切换预设问答、打开引用弹层、复制回答。
- P0 没有模型；P1 接 `/api/ask` 后，这 4 组问答保留作降级兜底。

### 日志 / Now / 边界

- `content/log.toml`：首页「更新日志」，只放真实、已上线、可公开的更新；P0 不出现「自动」「巡检」类条目。
- `content/site.toml`：`[now]`（首页「现在」）、`[ai]`（边界与引用政策）、`[qa_fallback]`（无匹配问题时的回答）。
- `content/topics.toml`：主题名称、描述；文章通过 frontmatter 的 `topics` 归入主题。

## 生成的页面与机器文件

- 页面：`index.html`、`about.html`、`articles/index.html`、`articles/<slug>.html`、`topics/<id>.html`、`agent/index.html`
- 文章机器版：`articles/<slug>.md`（Markdown + 元数据 + 问题 + 要点 + 正文）、`articles/<slug>.json`（元数据 + 带 id 的 blocks）
- 站点：`site.json`（总索引与边界）、`agent.json`（机器发现清单，P0 的 `not_available` 列出 `/api/ask`、`/mcp`）、`skill.md`（外部 AI 使用说明）
- 抓取：`llms.txt`、`llms-full.txt`、`sitemap.xml`、`feed.xml`、`robots.txt`
- 问答与日志：`qa.json`、`changelog.json`
- `.nojekyll`：让 GitHub Pages 原样提供 `.md` 与点文件（不要删）

## 验证

```bash
python3 tools/verify.py           # 本地：链接/锚点/JSON/JSON-LD/XML/引用/正文基线/诚实性文案
python3 tools/verify.py --live    # 部署后线上核验（按 content/site.toml 的 base_url）
```

`verify.py` 当前检查：

1. 4 篇文章的正文与「本文要点」与 `tests/fixtures/legacy-articles.json` 基线一致（空白归一化后）；
2. 所有站内链接、资源与锚点存在；无重复 id；img 都有 alt；页面有 title/description/canonical/JSON-LD；
3. `site.json`、`agent.json`、`qa.json`、`changelog.json`、`articles/*.json` 可解析且字段/引用一致；
4. 每条预置问答的引用能定位到真实文章块，`quote` 在块文本中，段落里的 `[n]` 有对应 citation；
5. `llms.txt` / `llms-full.txt` 的站内链接存在；`sitemap.xml` 的 URL 与文件对应；`feed.xml` 4 条；
6. P0 页面不含「值守中 / Agent 在线 / 巡检 13/13 / 0 断链」等未实现能力文案；
7. 无残留占位符；`robots.txt` 的 Sitemap 与 `base_url` 一致。

`--live` 会从线上 sitemap 拉全部 URL，并核验机器文件 200、JSON 可解析、`.md` 不是作为 HTML 返回等。

## 部署

托管在 **GitHub Pages**，源为 `main` 分支根目录。改完内容 → 构建 → 校验 → 提交并推送 `main`，约 1 分钟自动发布。

- 推送后跑 `python3 tools/verify.py --live` 复核。
- 仓库根目录的 `.nojekyll` 用于避免 Jekyll 处理 `.md` 与点文件，**不要删**。
- 如果 Pages 仍把 `.md` 当 HTML 返回，先确认 `.nojekyll` 已在 `main` 上；必要时在 `site.json`/`llms.txt` 里改用 `.txt` 镜像并同步构建器。

### 换域名

站点绝对地址由 `content/site.toml` 的 `base_url` 统一生成（canonical / og:url / JSON-LD / sitemap / feed / llms / site.json / agent.json / skill.md）。

```bash
python3 set-domain.py https://你的域名       # 更新 base_url 并重新构建
python3 set-domain.py                        # 查看当前 base_url
```

脚本会同步 `robots.txt` 的 Sitemap 行并重跑构建；不要手改生成物。

## 当前边界（P0）

- 「问这个站」是 4 组**预置问答**，不调用模型；输入框按关键词匹配预设，匹配不到显示说明与邮箱。
- 没有 `/api/ask`、`/mcp`、在线问答、自动巡检、自动发布；这些在 P1 / P2 计划中，当前页面均如实标注。
- 第 4、5 篇文章不上站；本次仅覆盖现有 4 篇文章。
- 站内 AI 只读公开文章；不读外脑私密内容，不替作者表态，不代表作者承诺。目前没有真实模型在运行，这一边界将在 P1 接入模型时继续适用。
- 文章旧页面中的 4 篇封面：`record-and-participate` 与 `854-notes-external-brain` 的封面为本次补齐的排版封面；原有 `cover-pm-ai-builder.jpg`、`cover-ai-teams.jpg` 保留。

## 内容与版权

作者：俯首的芦苇，产品经理，十几年经验，待过零售、SaaS、广告。  
联系邮箱：370283761@qq.com  
公众号：俯首的芦苇（二维码见 `assets/wechat-qr.png` / 关于页）

文字版权归作者所有。欢迎 AI 引用：请保留作者、文章标题、原文链接与日期；AI 概括的内容请注明是概括，并回到原文核对。引用格式见页面 `/agent/#citation`。

## 公众号二维码

`assets/wechat-qr.png` 是公众号「俯首的芦苇」的真实二维码（500×500，白底）。换二维码时保持正方形、边长 ≥ 300px 的 PNG，覆盖同名文件后重新构建/提交即可。页面里按 150px（手机约 104px）显示，不要做圆角裁切或滤镜，以免降低识别率。
