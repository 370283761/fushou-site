# AGENTS.md · 维护「俯首的芦苇」站点

这是一份给**维护这个站点的 AI / 开发者**的契约。请先读完再动手。

## 先记住

- 站点仓库是 **public**。这里的一切（`content/`、`tests/`、`api/`、`docs/`）都可能被公开访问；不要把外脑私密笔记、**访客留资/问题原文**、API Key、`SESSION_SECRET`、`ADMIN_TOKEN`、`.dev.vars`、未发表草稿写进仓库。
- **生成物不要手改**：`index.html`、`about.html`、`articles/*.html|md|json`、`topics/*.html`、`agent/index.html`、`site.json`、`agent.json`、`qa.json`、`changelog.json`、`llms.txt`、`llms-full.txt`、`skill.md`、`sitemap.xml`、`feed.xml` 都由 `tools/build.py` 生成。
- 改内容改 `content/`，改版式改 `templates/` 或 `assets/`，然后重跑构建与校验。
- 当前是 **P1 已上线（2026-12-18）**：Worker `https://fushou-site-api.fushou.workers.dev`；对外入口 `https://fushou-site-api.pages.dev`（Pages 透明代理，`api/pages-proxy/_worker.js`）；`content/site.toml` 的 `api_base` 指向 Pages 入口。`api_base` 置空时构建 P0；本地用 `FUSHOU_API_BASE` 指向本地 Worker 运行 P1。P1 有 `/api/ask`、`/api/search`、`/mcp`、留资门槛、限流/预算/日志；没有自动巡检、自动发布、Cron（P2）。
- **留资门槛**：只有真实模型问答（网页 `/api/ask`、MCP 的 `ask_site`）需要 Bearer token；token 来自 `POST /api/lead`。文章、预置问答、`/api/search`、MCP 只读工具不需要。没有 token / token 失效时服务端必须返回 401 `lead_required`，前端显示留资表单。
- **诚实标注**：P1 页面可以写「Agent 在线 / 在线问答」，但 API 异常时必须降级并显示「预置问答（降级）」；不要写「值守中」「自动巡检」「自动发布」等未实现能力。P0 页面不要出现「Agent 在线」。
- 发布到 `main`（会触发 GitHub Pages 发布）、部署 Worker、对外回复必须由作者确认。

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
  leads.py               作者查看/删除留资（admin 接口）
api/                     P1 Worker（Cloudflare Workers + KV）
  wrangler.toml          变量与 KV 绑定；部署前填真实 KV id
  src/                   index/ask/leads/auth/corpus/prompt/citations/search/mcp/store
  test/                  API 单元测试（node --test）
  .dev.vars              本地密钥（已忽略，不要提交）
tests/
  test_build.py          构建器单元测试
  fixtures/              现有 4 篇正文/要点基线
  golden/                20 题黄金集（真实模型）
  mcp/check.py           MCP 协议与工具检查
  lead/check.py          留资门槛与作者接口检查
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
python3 tools/verify.py --live          # 部署后线上校验（P1 会顺带检查 Worker health）

# P1 本地（细节见 api/README.md）
FUSHOU_API_BASE=http://127.0.0.1:8788 python3 tools/build.py
python3 tests/lead/check.py
python3 tests/golden/run.py
python3 tests/mcp/check.py
(cd api && node --test test/*.test.mjs)
python3 tools/leads.py list
```

P0 需要 Python 3.11+（标准库 `tomllib`）；P1 还需要 Node 22.19+ 与 Wrangler 4（`api/package.json`）。本机若 `node` 指向 Electron 包装器，Wrangler 需用真实 Node（`/Users/depp/.nvm/versions/node/v24.12.0/bin/node`）并设置 `XDG_CONFIG_HOME`/`XDG_CACHE_HOME` 到可写目录（本仓库用 `api/.wrangler-home`，已忽略）。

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

## 机器文件（P0 / P1）

| 文件 | 用途 |
|---|---|
| `llms.txt` / `llms-full.txt` | 给 AI 的导览 / 全文 |
| `site.json` | 站点总索引：作者、主题、文章、问答、边界 |
| `agent.json` | 机器发现清单；P0 的 `not_available` 列出 `/api/ask`、`/mcp`；P1 增加 `lead`、`api`、`mcp` 与 entries |
| `skill.md` | 外部 AI 的使用说明 |
| `articles/<slug>.md` / `.json` | 每篇的 Markdown / 结构化块与元数据 |
| `qa.json` | 预置问答与已解析引用 |
| `changelog.json` | 公开更新日志 |
| `sitemap.xml` / `feed.xml` / `robots.txt` | 站点索引、RSS、抓取规则 |

P1 在 `api_base` 非空时生成：`/api/health`、`/api/lead`、`/api/lead/me`、`/api/ask`、`/api/search`、`/mcp`，并写入 `site.json`/`agent.json`/`llms.txt`/`skill.md`/`/agent/`。P0 构建（`api_base=""`）不会写入这些可用入口。

## P1 留资与隐私（改这块前先读）

- 最小必要字段：`name`（称呼，1–40 字）、`contact`（邮箱或微信，3–100 字符）、`note`（选填，≤200 字）、`consent: true`。不要擅自加身份证、公司、位置等字段；需要加字段先问作者。
- 留资：`POST /api/lead` → `{token, lead_id, name, expires_in_days}`。token 是 HMAC-SHA256 签名的 `{lid, exp}`，放 `Authorization: Bearer`；90 天 TTL；服务端问答时检查 `lead:data:<id>` 是否仍存在，作者删除后立即失效。
- 存储：`lead:data:<id>`，90 天 TTL；**不存原始 IP/UA**；限流只用 `hashIp(ip + IP_SALT)` 计数。问题日志 `log:<ts>:<id>`，30 天 TTL，只存问题文本、outcome、引用数量、token 用量、费用估算与 `lead_id`；不存回答全文与联系方式。
- 模型：只发送问题文本与公开文章片段；**称呼与联系方式绝不发送给 DeepSeek**。
- 作者接口：`GET /api/admin/leads`、`DELETE /api/admin/leads/<id>`，需要 `ADMIN_TOKEN`；`tools/leads.py list/delete` 是给作者的入口。不要把 `ADMIN_TOKEN`、留资列表或导出的 CSV 提交到仓库；也不要放进公开页面/日志。
- 隐私说明在 `content/site.toml` 的 `[privacy]`，渲染到 `about.html#privacy`；首页留资表单链接到那里。改字段/保留期时必须同步更新隐私说明、`verify.py` 与 `api/README.md`。
- `.dev.vars` 里本地会有 `DEEPSEEK_API_KEY`、`SESSION_SECRET`、`ADMIN_TOKEN`；已在 `.gitignore`。**绝对不要** `git add -f` 它，也不要把真实值写进 `wrangler.toml`/README/测试输出。

## 设计要点

- 视觉基线：纸感编辑 + 值班台（暖纸底、墨色、宋体标题、砖红强调、等宽标签）；暗色只用于机器/日志区域。样式在 `assets/style.css`。
- 首页状态行：P0 写「站点在线」；P1 健康检查通过后由 JS 切为「Agent 在线」；API 异常时降为「站点在线」+「预置问答（降级）」。不要出现「值守中 / 自动巡检 / 自动发布」。
- 留资 UI：未留资点预置问题或提交自定义问题时，先显示留资表单（称呼、邮箱或微信、选填想聊什么、同意）；提交成功后自动继续原问题；「先看预置问答」可只读静态答案；「清除本机留资」只清 localStorage，服务器记录可发邮件/作者后台删除。
- 无 JS 时：文章正文、主题、首页首条预置问答、AI 入口与关于必须仍可读；P1 页面无 JS 时保持「站点在线 / 预置问答」，不显示留资状态。
- 写 HTML 时保持语义与可访问性（alt、aria-label、44px 触控目标、键盘可达、`prefers-reduced-motion`）；不要引入外部字体/CDN/追踪脚本。
- `base_url` 是唯一的站点根：canonical、OG、JSON-LD、sitemap、feed、llms、site.json、agent.json、skill.md 都由它生成。改域名用 `python3 set-domain.py https://新域名`，不要手改各文件。
- 新增/改样式后检查 1440、390、320 宽度无横向溢出。

## 发布与回滚

- 默认流程：改内容/模板 → 构建 + 单测 + 校验 → 本地预览/截图 → 提交 → 作者确认 → 合并到 `main` → Pages 自动发布 → `verify.py --live`。
- P1 上线（已完成，2026-12-18）：Worker/KV/Secret 已按 `api/README.md` 部署；`api_base` 已指向 Worker；线上验收用 `verify.py --live --api-ip <真实IP>`（workers.dev 在本机 DNS 被污染）、黄金集、MCP 检查与 `tools/leads.py list`。以后重部署同样先 Worker 后站点；**未部署 Worker 前不要把 `api_base` 改成线上地址。**
- 回滚：`git revert <commit>` 后推送；或恢复 `main` 到上一版本（`tests/fixtures/legacy-articles.json` 可帮助核对正文）。
- 不要直接 `push --force` 到 `main`；不要删除历史文章页面除非确认所有内部链接与引用都已更新。

## 一页速查（出问题先看这里）

- 构建失败：看 `BUILD ERROR` 的 qa/citation/slug/TOML 提示；不要绕过。
- `verify.py` 报正文不一致：检查你改的是不是 `content/articles/*.md` 的正文；现有 4 篇正文应保持不变。
- 线上 404：确认 `.nojekyll` 存在、文件名大小写正确、刚推送后等 1–2 分钟；再跑 `verify.py --live`。
- 机器版 `.md` 被当成 HTML：确认 `.nojekyll` 生效；若仍不行，检查 Pages 设置或改用 `.txt` 镜像（需同步更新 `site.json` 等）。
- 需要改 AI 边界/引用政策：改 `content/site.toml` 的 `[ai]` 与相关模板，不要只改某一个生成文件。
- 线上验收：`no_proxy=370283761.github.io,*.github.io,fushou-site-api.pages.dev python3 tools/verify.py --live`；作者留资：`python3 tools/leads.py list --api https://fushou-site-api.pages.dev`。`workers.dev` 源站在本机仍可能 DNS 污染/直连失败，这是已知网络问题，不代表 Worker 挂了；Pages 代理 `pages-proxy/_worker.js` 只做透明转发，鉴权/留资/限流/CORS/预算仍在 Worker。
- 页面能开但问答一直「留资后提问」：检查 `api/health` 的 `lead_required`、`/api/lead` 是否 200、`.dev.vars` 的 `SESSION_SECRET` 是否已设置、浏览器是否拦截了 8788；本地 8788/8123 两个服务都要在。
- 留资后 `401 lead_required`：token 过期、留资被作者删除，或 Worker 重启后 `SESSION_SECRET` 变了；重填即可。
- 作者看不到留资：确认请求带 `Authorization: Bearer <ADMIN_TOKEN>`、`ADMIN_TOKEN` 在 Worker 侧与本地 `api/.dev.vars` 一致；本地用 `python3 tools/leads.py list`。
