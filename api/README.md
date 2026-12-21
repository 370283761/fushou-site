# fushou-site-api · P1 在线问答 Worker

「俯首的芦苇」的在线问答 / 检索 / MCP 后端，跑在 **Cloudflare Workers**，用 **KV** 存留资、限流计数、缓存与问题日志。静态页面仍托管在 GitHub Pages。

**当前状态：已上线。** 对外入口：`https://fushou-site-api.pages.dev`（Cloudflare Pages 透明代理，国内可直连）；Worker 源站：`https://fushou-site-api.fushou.workers.dev`（2026-12-18 部署）。站点 `content/site.toml` 的 `api_base` 指向 Pages 入口。页面在 `api_base` 为空时保持 P0 静态行为；本地用 `FUSHOU_API_BASE` 指向 `http://127.0.0.1:8788` 运行 P1。

> 部署记录：KV namespace `FUSHOU_KV` id `68c46dc7b0764104a81e589d89ca4916`；Worker 名 `fushou-site-api`；workers.dev 子域 `fushou`；Secret 已通过 `wrangler secret put` 设置；Pages 项目 `fushou-site-api`（`pages-proxy/_worker.js` 透明转发到 Worker）。
>
> **为什么有 Pages 入口**：2026-12-18 实测本机（及部分国内网络）`*.workers.dev` 被 DNS 污染/直连重置，而 `*.pages.dev` 解析正常、可直连。Pages Function 只做透明代理；鉴权、留资、限流、CORS、预算、日志仍全部在 Worker 执行。自定义域名仍是更长期的方案。

## 接口

| 方法 | 路径 | 留资 | 说明 |
|---|---|---|---|
| GET | `/api/health` | 否 | 健康检查；返回 `lead_required`、预算用量、语料来源数 |
| POST | `/api/lead` | — | 旧版完整留资或自愿邀请，返回 90 天 Bearer 凭证 |
| GET | `/api/lead/me` | Bearer | 校验 token，返回称呼与到期时间 |
| POST | `/api/ask` | 按网页开关 | `{question, article?, blocks?}`，最多 4 个同一公开文章的段落 ID |
| GET | `/api/search?q=` | 否 | 站内关键词检索（不调用模型） |
| POST | `/mcp` | 视工具 | MCP（Streamable HTTP / JSON-RPC）：`search_site`、`get_article`、`get_profile`、`get_updates`、`get_citation`、`ask_site`；只有 `ask_site` 需要 Bearer token |
| GET | `/api/admin/leads` | `ADMIN_TOKEN` | 作者查看留资（`Authorization: Bearer <ADMIN_TOKEN>`） |
| DELETE | `/api/admin/leads/<id>` | `ADMIN_TOKEN` | 删除留资；对应 token 立即失效 |

**入口权限**由 Worker 路由决定。开启 WEB_GUEST_ENABLED 后网页可以匿名问答，提供的凭证必须有效。MCP 的 ask_site 始终要求完整留资。邀请凭证即使填写两项也不能用于 MCP。旧记录仍按完整字段识别。健康接口中的 lead_required 表示网页政策，另有 web_guest_enabled、soft_lead_enabled 和 mcp_ask_requires_lead。

## 留资与隐私

- 完整留资要求称呼（1–40 字）、联系方式（3–100 字符），备注选填（最多 200 字）。自愿提交传 `kind: "soft"`，称呼、联系方式至少填一项。均需 `consent: true`。
- 存 KV：`lead:data:<id>`，90 天 TTL；含称呼、联系方式、想聊什么、同意时间、隐私版本；**不存 IP / UA**。
- token：HMAC-SHA256 签名（`SESSION_SECRET`），payload 只有 `{lid, exp}`，90 天有效；服务端问答时还会检查 lead 是否仍存在，所以作者删除留资后 token 立即失效。
- 问答日志：`log:<ts>:<id>`，30 天 TTL；只含问题文本、是否命中引用、token 数量、费用估算、`lead_id`；不存 IP / UA。
- 作者接口：`GET /api/admin/leads` 查看，`DELETE /api/admin/leads/<id>` 删除；本地用 `tools/leads.py`。
- 模型只收到问题文本与公开文章；称呼和联系方式不会发送给 DeepSeek。

## 本地开发

需要 Node 22.19+（Wrangler 4 要求）。本机如果 `node` 被其他 Electron 包装器占用，请显式用真实 Node（例如 `/Users/depp/.nvm/versions/node/v24.12.0/bin/node`）。

```bash
# 以下命令都在仓库根执行（除非注明）
# 0) 安装依赖
(cd api && npm install)

# 1) 准备本地密钥（api/.dev.vars 已被 .gitignore 忽略，不要提交）
cat > api/.dev.vars <<'VAR'
DEEPSEEK_API_KEY=<DeepSeek Key>
SESSION_SECRET=<openssl rand -hex 32>
ADMIN_TOKEN=<openssl rand -base64 24>
SITE_ORIGIN=http://127.0.0.1:8123
ALLOWED_ORIGINS=http://127.0.0.1:8123
# 本地测试放宽限流；线上默认值在 wrangler.toml
PER_IP_PER_MIN=100
PER_IP_PER_DAY=1000
GLOBAL_DAILY_CAP=1000
MONTHLY_REQUEST_CAP=1000
LEAD_PER_IP_PER_HOUR=1000
LEAD_PER_IP_PER_DAY=1000
LEAD_GLOBAL_DAILY_CAP=10000
VAR

# 2) 起两个本地服务（两个终端）
# 终端 A：静态站（仓库根）
python3 -m http.server 8123 --bind 127.0.0.1
# 终端 B：Worker
(cd api && npx wrangler dev --port 8788 --ip 127.0.0.1)

# 3) 构建 P1 本地页面（仓库根；不会改 content/site.toml 的 api_base）
FUSHOU_API_BASE=http://127.0.0.1:8788 python3 tools/build.py

# 4) 测
python3 tests/lead/check.py                 # 留资门槛 / 作者接口 / 删除失效
python3 tests/golden/run.py                 # 20 题黄金集（自动留资拿 token）
python3 tests/mcp/check.py                  # MCP 协议与工具（ask_site 无 token 被拒）
(cd api && node --test test/*.test.mjs)     # API 单测
python3 tools/leads.py list                 # 看留资（自动读 .dev.vars 的 ADMIN_TOKEN）
```

本地 `wrangler dev` 的 KV 状态在 `api/.wrangler/state`（已被忽略）；`.dev.vars` 只在本地生效，**不要**把真实 Key 放进 `wrangler.toml` 或仓库。

## 上线（作者确认后）

1. **登录**：`cd api && npx wrangler login`（浏览器点授权）。账号需有 Workers 权限。
2. **建 KV**：`npx wrangler kv namespace create FUSHOU_KV`，把返回的 `id` 填进 `api/wrangler.toml` 的 `[[kv_namespaces]]`（`id` 与 `preview_id` 都替换；或删掉 `preview_id`）。
3. **设 Secret**（不要写进仓库）：
   ```bash
   npx wrangler secret put DEEPSEEK_API_KEY
   npx wrangler secret put SESSION_SECRET
   npx wrangler secret put ADMIN_TOKEN
   ```
4. **部署**：`npx wrangler deploy`，记下 `https://fushou-site-api.<你的子域>.workers.dev`。
4b. **（国内可直连入口）部署 Pages 透明代理**：`npx wrangler pages deploy pages-proxy --project-name fushou-site-api --branch main`；入口为 `https://fushou-site-api.pages.dev`。若改了 Worker 域名，要同步改 `pages-proxy/_worker.js` 顶部的 `WORKER_ORIGIN` 并重新部署 Pages。
5. **回填站点**：把对外 URL（推荐 Pages 入口；只部署 Worker 时用 workers.dev）写到 `content/site.toml` 的 `api_base`，然后：
   ```bash
   python3 tools/build.py
   python3 tools/verify.py
   git add -A && git commit -m "上线 P1：在线问答与留资门槛" && git push
   ```
6. **线上验收**：
   ```bash
   python3 tools/verify.py --live
   python3 tests/golden/run.py --api https://fushou-site-api.pages.dev
   python3 tests/mcp/check.py --mcp https://fushou-site-api.pages.dev/mcp
   python3 tools/leads.py list --api https://fushou-site-api.pages.dev
   ```
   CORS 已允许 `ALLOWED_ORIGINS=https://370283761.github.io`；Worker 从 `SITE_ORIGIN=https://370283761.github.io/fushou-site` 读取语料（缓存 5 分钟）。
   本地如果 `workers.dev` 被 DNS 污染、而 `pages.dev` 可直连：验收用 Pages 入口即可；`api_base` 实际指向 Pages。注意 `tests/golden/run.py`、`tests/mcp/check.py` 默认 `--api` 是本地 8788，线上要显式传 `--api`/`--mcp`（Python 在本机可能走系统代理；可用 `no_proxy` 或 `curl` 冒烟）。

## 配置一览（`wrangler.toml`）

| 变量 | 默认 | 说明 |
|---|---|---|
| `SITE_ORIGIN` | GitHub Pages | Worker 拉 site.json / 文章 JSON 的地址 |
| `ALLOWED_ORIGINS` | `https://370283761.github.io` | 浏览器 CORS 白名单（逗号分隔） |
| `WEB_GUEST_ENABLED` / `SOFT_LEAD_ENABLED` | true / true | 网页匿名与自愿提交，后者仅在前者开启时生效 |
| `MODEL` | `deepseek-flash` | DeepSeek 模型 |
| `MAX_TOKENS` | 1400 | 回答最多 token（含思考）；太小会出现空回答 |
| `UPSTREAM_TIMEOUT_MS` | 30000 | 上游超时 |
| `PER_IP_PER_MIN` / `PER_IP_PER_DAY` / `GLOBAL_DAILY_CAP` | 8 / 30 / 40 | 问答限流 |
| `MONTHLY_REQUEST_CAP` | 300 | 月度问答次数上限 |
| `MONTHLY_BUDGET_CNY` | 10 | 月度预算（估算，按 peak 价保守计） |
| `LEAD_TTL_DAYS` / `TOKEN_TTL_DAYS` | 90 / 90 | 留资与 token 的保存期 |
| `LEAD_PER_IP_PER_HOUR` / `LEAD_PER_IP_PER_DAY` / `LEAD_GLOBAL_DAILY_CAP` | 5 / 20 / 50 | 留资频率限制 |

预算按 DeepSeek 官方价格估算：Flash 的输入 cache miss $0.30 / 1M、cache hit $0.006 / 1M、输出 $1.20 / 1M（peak 价），`USD_CNY=7.2`。数字在 `wrangler.toml` 可调；当前 1 次问答约 ¥0.02，300 次/月约 ¥6，加上重试余量在 ¥10 内。

## MCP 用法

把 `https://<worker>/mcp` 作为 MCP HTTP 地址；无状态，不需要 session。`initialize` → `tools/list` → `tools/call`。`ask_site` 需要先 `POST /api/lead` 拿 token，然后所有 MCP 请求带 `Authorization: Bearer <token>`；`search_site` / `get_article` / `get_profile` / `get_updates` / `get_citation` 无需 token。

## 国内访问 / 自定义域名

- **当前方案**：`api_base = https://fushou-site-api.pages.dev`。`api/pages-proxy/_worker.js` 是 Pages Advanced Mode Worker，把请求原样转给 `https://fushou-site-api.fushou.workers.dev`；请求头（含 `Origin`、`Authorization`）与响应头（含 CORS）都透传。`*.pages.dev` 在本机可直连，`*.workers.dev` 不行。
- 部署 Pages：`cd api && npx wrangler pages deploy pages-proxy --project-name fushou-site-api --branch main`。
- **长期方案**：如果以后有自定义域名（如 `ask.example.com`），接入 Cloudflare DNS 后给 Worker 加 Custom Domain（`wrangler.toml` 的 `routes = [{ pattern = "ask.example.com", custom_domain = true }]` 或 Dashboard → Workers → Settings → Domains & Routes），然后把 `api_base` 改成自定义域名并重建站点；Pages 入口可继续保留或下线。当前 Cloudflare 账号下没有 zone，所以暂时只能用 pages.dev。
- 验证 Pages 入口健康：`curl https://fushou-site-api.pages.dev/api/health`；`tools/leads.py list --api https://fushou-site-api.pages.dev`。

## 文件

- `pages-proxy/_worker.js` Pages 透明代理（对外入口）
- `src/index.js` 路由、CORS、管理接口
- `src/ask.js` 问答主流程（限流、缓存、DeepSeek、引用、日志）
- `src/leads.js` 留资校验收取/列表/删除；`src/auth.js` token 签名
- `src/corpus.js` 拉取公开语料；`src/search.js` 关键词检索；`src/prompt.js` 提示词；`src/citations.js` 引用重编号
- `src/mcp.js` MCP JSON-RPC；`src/store.js` KV 计数/预算/缓存/日志
- `test/*.test.mjs` 单元测试
