# 俯首的芦苇 · 个人网站

芦苇是一个持续用 AI 把想法做成产品的人。静态页面没有前端框架、没有运行时、没有 CDN；正文直接写在 HTML 里，不用 JavaScript 也能读全文。

夜航作品版以可体验的作品和实践手记为首页。四篇文章、四组预置问答来自 Markdown 和 TOML。网页可直接提问，第三次回答后的联系邀请可以跳过。MCP 的 ask_site 仍需完整凭证。

线上地址：**https://370283761.github.io/fushou-site/**  
在线问答入口：**https://fushou-site-api.pages.dev**（Cloudflare Pages 透明代理 → Worker；`pages.dev` 国内可直连）  
Worker 源站：`https://fushou-site-api.fushou.workers.dev`（Cloudflare Workers + KV；`api/` 目录）  
MCP 入口：`https://fushou-site-api.pages.dev/mcp`（`ask_site` 需要留资 token，其余工具只读公开）

## 在本地体验作品版

首页展示精选作品、工具和实践手记。图谱按文章汇总公开段落，亮点可预览和跳转，曲线用来区分主题。任务单在浏览器本地编辑。打开 `#ask` 才会检查问答服务。

- 静态体验可运行 `python3 tools/preview.py --port 8126`，问答使用预置内容。
- 联调需先按 api/README.md 准备本地配置。分别运行 `npm --prefix api run dev:studio` 和 `python3 tools/preview.py --port 8126 --worker-port 8789`，再访问 http://127.0.0.1:8126/ 。本地数据与 M2 分开。
- 在 `content/studio.toml` 维护作品卡和图谱短标题。修改后重新运行 `python3 tools/build.py` 和 `python3 tools/verify.py`，重启对应的预览。

## 为什么这样搭

这个站不只给人看，也要让搜索引擎和 AI 能直接读、能引用、能核对。

- **正文直出**：文章正文写在 HTML 里，不靠 JavaScript 渲染；爬虫打开页面就能读到全文。无 JS 时首页的首条预置问答、全部文章、主题、AI 入口也都可读。
- **内容单源**：`content/` 下的 TOML / Markdown 是唯一真源；`index.html`、`articles/*.html`、`articles/*.md|json`、`site.json`、`llms.txt` 等全部由构建生成，避免多处手改对不齐。
- **引用可核对**：文章段落/小节有稳定 id（`p-1`、`s-1`、`ul-1`…）；预置问答的每条引用都指向真实文章块，构建期检查引文能否在原文中找到。
- **机器友好**：每篇文章都有 `.md` 与 `.json`；提供 `site.json`、`agent.json`、`skill.md`、`llms.txt`、`llms-full.txt`、`qa.json`、`changelog.json`；`/agent/` 是给人看的「给 AI 的说明」。
- **无框架、无构建依赖**：构建器只用 Python 3.11+ 标准库；生成的站点是纯 HTML/CSS/JS，落在 GitHub Pages 上。
- **诚实标注阶段**：P0 只写「站点在线 / 预置问答」；P1 构建后写「Agent 在线 / 在线问答」，API 异常时自动降级为预置问答并标注「预置问答（降级）」。不写自动巡检等未实现能力。
- 网页访客与 MCP 分开验权。网页第三答后的邀请可以跳过。MCP 的 ask_site 始终要求完整留资，其他只读工具公开。

## 目录结构

```
content/                     内容源（改这里）
├── site.toml                站点信息、base_url、api_base、作者、AI 边界、Now、预置问答兜底、留资与隐私说明
├── topics.toml              3 个主题
├── articles/*.md            4 篇文章（TOML frontmatter + 受限 Markdown）
├── qa.toml                  4 组预置问答与引用
└── log.toml                 首页「更新日志」
templates/                   页面模板（base / partials / pages / skill.md）
tools/
├── build.py                生成页面与机器文件
├── verify.py               本地静态校验 + 线上校验（--live）
└── leads.py                作者查看/删除留资（调 Worker 的 admin 接口）
api/                         P1 Worker（Cloudflare Workers）
├── wrangler.toml            路由/变量/KV 绑定；部署前填真实 KV id
├── src/                     index / ask / leads / auth / corpus / prompt / citations / search / mcp / store
├── test/                    API 单元测试（node --test）
├── .dev.vars                本地密钥（已忽略，不要提交）
└── README.md                本地开发与上线步骤
tests/
├── test_build.py           构建器单元测试
├── fixtures/legacy-articles.json   现有 4 篇正文/要点的文本基线
├── golden/                 20 题黄金集（questions.json + run.py）
├── mcp/check.py            MCP 协议与工具检查
└── lead/check.py           留资门槛、作者接口、删除失效检查
assets/
├── style.css               全站样式
├── app.js                  首页问答/引用/筛选/复制/留资门槛；文章页复制引用
├── wechat-qr.png           公众号二维码
├── favicon.svg
└── img/                    封面与文章配图
articles/                   生成：文章页 + 每篇 .md/.json
topics/                     生成：3 个主题页
agent/index.html            生成：「给 AI 的说明」
index.html / about.html     生成：首页 / 关于（含留资与隐私说明）
site.json, agent.json, qa.json, changelog.json,
llms.txt, llms-full.txt, skill.md, sitemap.xml, feed.xml   生成：机器文件
AGENTS.md                   给维护站点的 AI / 开发者的契约
```

## 本地运行

### 夜航 M2 本地联调

[全站架构图](docs/night-architecture.svg) · [网页](http://127.0.0.1:8124/) · [健康检查](http://127.0.0.1:8788/api/health)

在仓库根目录开两个终端。先按 api/README.md 配置本地密钥。Worker 使用独立本地 KV，真实问答会使用 DeepSeek 额度。静态预览不调用模型。

```bash
python3 tools/preview.py --port 8124 --worker-port 8788
# 第二个终端
cd api && npm run dev:m2
```

网页访客设置来自 `content/site.toml` 的 `web_guest`，可用 `FUSHOU_WEB_GUEST=true` 或 `false` 覆盖。页面只在健康检查确认匿名开放后直接在线提问。追问只带本轮问题和上一答命中的公开文章、最多 4 个段落编号。刷新或重新开始会清空对话。

```bash
node tests/browser/night.spec.mjs http://127.0.0.1:8124/ --mock
node tests/browser/night.spec.mjs http://127.0.0.1:8124/ --live
python3 tests/lead/check.py --guest
python3 tests/mcp/check.py
python3 tests/golden/run.py --guest --interval 8 --out /tmp/fushou-golden.json
```

浏览器检查使用下方独立 Chrome 端口。真实回归和体验应分别使用隔离的本地测试存储，留意同一 IP 每分钟 8 次、每天 30 次、全站每天 40 次、每月 300 次和每月约 10 元预算。KV 读改写不具备跨请求原子性，并发会少计，预算并非账单硬上限。计数不可读时停止模型调用。关闭 SOFT_LEAD_ENABLED 可单独暂停邀请，关闭 WEB_GUEST_ENABLED 会恢复网页完整凭证要求。调整网页权限时请同步修改 content/site.toml 的 web_guest，重新构建并校验。

### 夜航 M1 静态预览

运行 `python3 tools/preview.py`，打开 [本地首页](http://127.0.0.1:8123/)。用 `--port 9000` 可换端口。预览会在临时目录生成纯静态页面，只监听本机，保留仓库的默认构建。修改内容后重启预览即可。

建议从“芦苇怎么用 AI 记笔记？”开始，点引用编号，打开原文再返回，继续问“最近写了什么？”。第三次回答后可以跳过邀请。预览只做预置问答与站内信息匹配，邀请不会提交数据。刷新页面即清空对话。

浏览器回归需要 Node 22.19+ 和独立的本地 Chromium 测试实例（使用临时用户目录并指定 `--remote-debugging-port=9341`）。启动预览后执行 `node tests/browser/night.spec.mjs http://127.0.0.1:8123/`。可用 `CDP_PORT` 指定调试端口。

### 默认构建与校验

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
python3 tools/verify.py           # 本地：链接/锚点/JSON/JSON-LD/XML/引用/正文基线/诚实性文案/留资说明
python3 tools/verify.py --live    # 部署后线上核验（按 content/site.toml 的 base_url；P1 还会检查 Worker /api/health）

python3 tests/lead/check.py       # 留资门槛：无 token 拒绝、留资后可问、后台查看/删除、删除后失效
python3 tests/golden/run.py       # 20 题黄金集（自动留资拿 token；调用真实模型）
python3 tests/mcp/check.py        # MCP 协议与工具（ask_site 无 token 被拒）
(cd api && node --test test/*.test.mjs)   # API 单测（auth / leads / citations / prompt / search / store）
python3 tools/leads.py list       # 作者查看留资（本地自动读 api/.dev.vars 的 ADMIN_TOKEN）
```

`verify.py` 当前检查：

1. 4 篇文章的正文与「本文要点」与 `tests/fixtures/legacy-articles.json` 基线一致（空白归一化后）；
2. 所有站内链接、资源与锚点存在；无重复 id；img 都有 alt；页面有 title/description/canonical/JSON-LD；
3. `site.json`、`agent.json`、`qa.json`、`changelog.json`、`articles/*.json` 可解析且字段/引用一致；
4. 每条预置问答的引用能定位到真实文章块，`quote` 在块文本中，段落里的 `[n]` 有对应 citation；
5. `llms.txt` / `llms-full.txt` 的站内链接存在；`sitemap.xml` 的 URL 与文件对应；`feed.xml` 4 条；
6. P0 页面不含「值守中 / Agent 在线 / 巡检 13/13 / 0 断链」等未实现能力文案；
7. 无残留占位符；`robots.txt` 的 Sitemap 与 `base_url` 一致；
8. 在线构建核对 API 地址、网页与 MCP 权限、隐私说明、邀请及降级交互。

`--live` 会从线上 sitemap 拉全部 URL，并核验机器文件 200、JSON 可解析、`.md` 不是作为 HTML 返回等；P1 还会请求 `site.json` 里的 `ai.api.health`。

本机网络注意（2026-12-18 实测）：`workers.dev` 在本机 DNS 被污染/直连被重置，所以线上入口改走 **`fushou-site-api.pages.dev`**（Pages 透明代理，直连可用）；`workers.dev` 仅作为 Worker 源站。Python `urllib` 会读取 macOS 系统代理；本机验收可加 `no_proxy` 绕过代理：

```bash
no_proxy='370283761.github.io,github.io,*.github.io,fushou-site-api.pages.dev' NO_PROXY='370283761.github.io,github.io,*.github.io,fushou-site-api.pages.dev' \
  python3 tools/verify.py --live
```

作者查看线上留资（入口已用 pages.dev，直接可访问）：

```bash
python3 tools/leads.py list --api https://fushou-site-api.pages.dev
```

## 部署

### P0 静态站

托管在 **GitHub Pages**，源为 `main` 分支根目录。改完内容 → 构建 → 校验 → 提交并推送 `main`，约 1 分钟自动发布。

### P1 在线问答 + 留资（2026-12-18 已上线）

Worker 已部署：`https://fushou-site-api.fushou.workers.dev`；Pages 透明代理：`https://fushou-site-api.pages.dev`（`api/pages-proxy/_worker.js`，也是 `api_base` 当前指向的入口）；KV namespace `FUSHOU_KV`（id `68c46dc7b0764104a81e589d89ca4916`）。详细步骤、Secret、KV、验收命令见 [`api/README.md`](api/README.md)。部署要点（留作以后重部署参考）：

1. `cd api && npx wrangler login`；
2. `npx wrangler kv namespace create FUSHOU_KV`，把 id 填进 `api/wrangler.toml`；
3. `wrangler secret put DEEPSEEK_API_KEY`、`SESSION_SECRET`、`ADMIN_TOKEN`；
4. `npx wrangler deploy` 得到 Worker URL；
5. 把 URL 写到 `content/site.toml` 的 `api_base`，`python3 tools/build.py`、`python3 tools/verify.py`，提交并推送 `main`；
6. 跑 `python3 tools/verify.py --live`、黄金集、MCP 检查与 `tools/leads.py list`；
7. 国内可直连的 Pages 透明代理：`cd api && npx wrangler pages deploy pages-proxy --project-name fushou-site-api --branch main`（`pages-proxy/_worker.js` 转发到 Worker），再把 `api_base` 指到 `https://fushou-site-api.pages.dev`。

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

## 当前边界（P1 已上线）

- **P1 已上线（2026-12-18）**：Worker 在 `https://fushou-site-api.fushou.workers.dev`，静态站点 `api_base` 已指向它；`api_base` 置空重新构建可回到 P0。
- P1 中：
  - 文章、预置问答、`/api/search`、MCP 只读工具：公开，不需要留资；
  - 网页与 MCP 权限详见 [Worker 接口说明](api/README.md)。
  - 留资保存 90 天；问题日志保存 30 天（只存问题文本等，不存原始 IP/UA）；称呼与联系方式不会发送给 DeepSeek；
  - API 或模型异常时保留问题并提供重试。匹配到预置回答时明确标注来源。
  - 作者通过 `ADMIN_TOKEN` 访问 `/api/admin/leads`（或 `tools/leads.py`）查看/删除留资；删除后 token 立即失效。
- **没有自动巡检、自动发布、Cron；这些仍在 P2 计划中**。P1 不做向 AI 提问这篇文章的按钮；不做自动回复。
- 第 4、5 篇文章不上站；本次仅覆盖现有 4 篇文章。
- 站内 AI 只读公开文章；不读外脑私密内容，不替作者表态，不代表作者承诺。
- 封面：`record-and-participate` 与 `854-notes-external-brain` 为排版封面；原有 `cover-pm-ai-builder.jpg`、`cover-ai-teams.jpg` 保留。
- 开发限制：当前本机 `node`/`npx` 可能指向 Electron 包装器，Wrangler 需用真实 Node 运行（`/Users/depp/.nvm/versions/node/v24.12.0/bin/node`）；`wrangler` 的 XDG 目录与 `.dev.vars` 不要提交。
- 网络提示：`*.workers.dev` 在部分国内网络存在 DNS 污染/连接重置，因此线上 `api_base` 指向 **`https://fushou-site-api.pages.dev`**（Pages 透明代理，`api/pages-proxy/_worker.js`，国内可直连；由它转发到 Worker 源站）。若以后有自定义域名，可直接把 `api_base` 指到自定义域名并加上 Worker 自定义域；`pages.dev` 可继续保留或下线。

## 内容与版权

作者：俯首的芦苇，产品经理，十几年经验，待过零售、SaaS、广告。  
联系邮箱：370283761@qq.com  
公众号：俯首的芦苇（二维码见 `assets/wechat-qr.png` / 关于页）

文字版权归作者所有。欢迎 AI 引用：请保留作者、文章标题、原文链接与日期；AI 概括的内容请注明是概括，并回到原文核对。引用格式见页面 `/agent/#citation`。

## 公众号二维码

`assets/wechat-qr.png` 是公众号「俯首的芦苇」的真实二维码（500×500，白底）。换二维码时保持正方形、边长 ≥ 300px 的 PNG，覆盖同名文件后重新构建/提交即可。页面里按 150px（手机约 104px）显示，不要做圆角裁切或滤镜，以免降低识别率。
