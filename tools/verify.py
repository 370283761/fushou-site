#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""俯首的芦苇 · 站点静态校验（P0 / P1）

用法（在仓库根）：
    python3 tools/verify.py                 # 校验本地生成物
    python3 tools/verify.py --live          # 校验线上（按 content/site.toml 的 base_url）
    python3 tools/verify.py --live --base-url http://127.0.0.1:8123
    python3 tools/verify.py --live --api-ip 104.21.63.193   # workers.dev 被 DNS 污染时，指定 Worker 的真实 IP
    python3 tools/verify.py --live --api-ip 104.21.63.193 --api-socks 127.0.0.1:7897  # 同时走本地 SOCKS 代理

返回码：0 = 全部通过；1 = 有错误。
"""
from __future__ import annotations

import argparse
import html
import http.client
import json
import re
import socket
import ssl
import subprocess
import sys
import time
import urllib.error
import urllib.request
from urllib.parse import urlsplit
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))
import build as B  # noqa: E402

CONTENT = ROOT / "content"
ERRORS: list[str] = []
WARNS: list[str] = []


def err(msg: str) -> None:
    ERRORS.append(msg)


def warn(msg: str) -> None:
    WARNS.append(msg)


class LinkCollector(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.links: list[tuple[str, str]] = []
        self.ids: set[str] = set()
        self.imgs_without_alt = 0
        self.title = ""
        self._in_title = False
        self._jsonld: list[str] = []
        self._in_jsonld = False
        self._jsonld_buf = ""

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if "id" in a:
            self.ids.add(a["id"])
        if tag in ("a", "link") and a.get("href"):
            self.links.append((tag, a["href"]))
        if tag in ("img", "script", "source") and a.get("src"):
            self.links.append((tag, a["src"]))
        if tag == "img" and "alt" not in a:
            self.imgs_without_alt += 1
        if tag == "title":
            self._in_title = True
        if tag == "script" and a.get("type") == "application/ld+json":
            self._in_jsonld = True
            self._jsonld_buf = ""

    def handle_endtag(self, tag):
        if tag == "title":
            self._in_title = False
        if tag == "script" and self._in_jsonld:
            self._in_jsonld = False
            self._jsonld.append(self._jsonld_buf)

    def handle_data(self, data):
        if self._in_title:
            self.title += data
        if self._in_jsonld:
            self._jsonld_buf += data


def read(rel: str) -> str:
    return (ROOT / rel).read_text(encoding="utf-8")


def file_for_url(url: str, base: str) -> str | None:
    if not url.startswith(base):
        return None
    p = url[len(base):].split("?", 1)[0].split("#", 1)[0]
    if p == "" or p == "/":
        return "index.html"
    p = p.lstrip("/")
    if p.endswith("/"):
        p += "index.html"
    return p


def check_required_files() -> None:
    required = [
        "index.html", "about.html", "articles/index.html", "agent/index.html",
        "site.json", "agent.json", "qa.json", "changelog.json", "llms.txt", "llms-full.txt",
        "skill.md", "sitemap.xml", "feed.xml", "robots.txt", ".nojekyll", "README.md", "AGENTS.md",
        "content/site.toml", "content/topics.toml", "content/qa.toml", "content/log.toml",
        "tools/build.py", "tools/verify.py", "tests/fixtures/legacy-articles.json",
        "assets/style.css", "assets/app.js", "assets/reader.js", "assets/studio.js", "assets/studio.css", "atlas.html", "brief.html", "content/studio.toml", "assets/wechat-qr.png", "assets/favicon.svg",
        "assets/img/og-site.jpg",
    ]
    for slug in sorted(p.stem for p in (ROOT / "content/articles").glob("*.md")):
        required += [f"articles/{slug}.html", f"articles/{slug}.md", f"articles/{slug}.json", f"content/articles/{slug}.md"]
    for t in ("ai-pm", "brain", "collab"):
        required.append(f"topics/{t}.html")
    if (ROOT / "api").exists():
        for rel in ["api/wrangler.toml", "api/package.json", "api/src/index.js", "api/src/ask.js", "api/src/mcp.js",
                    "api/src/leads.js", "api/src/auth.js", "api/test/citations.test.mjs", "tests/golden/questions.json",
                    "tests/golden/run.py", "tests/mcp/check.py", "tests/lead/check.py", "tools/leads.py"]:
            if not (ROOT / rel).exists():
                err(f"缺少 P1 必需文件: {rel}")
    for rel in required:
        if not (ROOT / rel).exists():
            err(f"缺少必需文件: {rel}")


def check_json_and_placeholders() -> dict:
    data = {}
    for rel in ["site.json", "agent.json", "qa.json", "changelog.json"]:
        try:
            data[rel] = json.loads(read(rel))
        except Exception as e:
            err(f"JSON 解析失败 {rel}: {e}")
    skip_json_parts = {"node_modules", ".git", ".npm-cache", ".wrangler-home", ".wrangler"}
    for rel in sorted(ROOT.rglob("*.json")):
        if any(p in skip_json_parts for p in rel.parts):
            continue
        if rel.name == "legacy-articles.json":
            continue
        try:
            json.loads(rel.read_text(encoding="utf-8"))
        except Exception as e:
            err(f"JSON 解析失败 {rel.relative_to(ROOT)}: {e}")
    # placeholder scan on generated files (exclude templates and source files)
    skip_dirs = {"templates", "content", "tools", "tests", ".git", "assets", "node_modules", "api", ".npm-cache", ".wrangler-home", ".wrangler"}
    for path in ROOT.rglob("*"):
        if not path.is_file() or path.suffix not in {".html", ".json", ".md", ".txt", ".xml", ".toml"}:
            continue
        if any(p in skip_dirs for p in path.parts):
            continue
        if path.name in {"README.md", "AGENTS.md", "skill.md"}:
            # skill.md is generated; README/AGENTS are hand-written and may mention placeholders in docs
            if path.name != "skill.md":
                continue
        text = path.read_text(encoding="utf-8", errors="ignore")
        for m in re.finditer(r"@@[A-Z_]+@@|\{\{[A-Za-z0-9_]+\}\}", text):
            err(f"残留占位符 {path.relative_to(ROOT)}: {m.group(0)}")
            break
    return data


def check_paragraph_jsons() -> None:
    fixture = json.loads(read("tests/fixtures/legacy-articles.json"))
    for slug, exp in fixture.items():
        s = read(f"articles/{slug}.html")
        # summary card
        m = re.search(r'<div class="summary-card">(.*?)</div>', s, re.S)
        if not m:
            err(f"{slug}: 找不到 summary-card")
            continue
        got_sum = B.norm_text(B.strip_tags(m.group(1)))
        if got_sum != exp["summary_text"]:
            err(f"{slug}: 本文要点文本与基线不一致")
        # prose (depth-aware)
        a = s.find('<div class="prose">')
        if a < 0:
            err(f"{slug}: 找不到 prose")
            continue
        i = a + len('<div class="prose">')
        depth = 1
        pos = i
        while depth > 0:
            mm = re.search(r'<(/?)div\b[^>]*>', s[pos:])
            if not mm:
                break
            depth += -1 if mm.group(1) == "/" else 1
            pos += mm.end()
        prose = s[i:pos - len("</div>")]
        got = B.norm_text(B.strip_tags(prose))
        if got != exp["prose_text"]:
            err(f"{slug}: 正文文本与基线不一致（got {len(got)} chars / base {len(exp['prose_text'])} chars）")
        # new article page requirements
        for needle in ["本文回答的问题", "机器版", "引用本文", "id=\"citation\"", "data-copy-target", f"{slug}.md"]:
            if needle not in s:
                err(f"{slug}: 文章页缺少 {needle}")
        # title/date
        if exp["title"] not in s:
            err(f"{slug}: 文章页缺少原标题")


SITE_SKIP_PARTS = {".git", "templates", "node_modules", ".npm-cache", ".wrangler-home", ".wrangler"}


def _is_site_page(path) -> bool:
    return not any(part in SITE_SKIP_PARTS for part in path.parts)


def check_links_and_ids() -> None:
    pages = [p for p in ROOT.rglob("*.html") if _is_site_page(p)]
    for path in sorted(pages):
        rel = path.relative_to(ROOT).as_posix()
        s = path.read_text(encoding="utf-8")
        parser = LinkCollector()
        parser.feed(s)
        if not parser.title.strip():
            err(f"{rel}: 缺少 <title>")
        if '<meta name="description"' not in s:
            err(f"{rel}: 缺少 meta description")
        if '<link rel="canonical"' not in s:
            err(f"{rel}: 缺少 canonical")
        if parser.imgs_without_alt:
            err(f"{rel}: 有 {parser.imgs_without_alt} 个 img 缺 alt")
        # JSON-LD
        if not parser._jsonld:
            err(f"{rel}: 缺少 JSON-LD")
        for raw in parser._jsonld:
            try:
                json.loads(raw)
            except Exception as e:
                err(f"{rel}: JSON-LD 解析失败: {e}")
        # links
        for tag, href in parser.links:
            if href.startswith(("http://", "https://", "mailto:", "tel:", "data:", "javascript:")):
                continue
            if href == "":
                continue
            target_part, _, anchor = href.partition("#")
            target_part = target_part.split("?", 1)[0]
            if target_part == "":
                target = path
            else:
                target = (path.parent / target_part).resolve()
                try:
                    target.relative_to(ROOT)
                except ValueError:
                    err(f"{rel}: 站内链接越界 {href}")
                    continue
            if not target.exists():
                err(f"{rel}: 死链 {href} -> {target.relative_to(ROOT) if target.exists() else target}")
                continue
            if anchor:
                if target.suffix == ".html":
                    t = target.read_text(encoding="utf-8")
                    if ('id="%s"' % anchor) not in t:
                        err(f"{rel}: 锚点不存在 {href} (#{anchor})")
        # duplicate ids
        ids = re.findall(r'\bid="([^"]+)"', s)
        dups = {x for x in ids if ids.count(x) > 1}
        if dups:
            err(f"{rel}: 重复 id: {sorted(dups)}")


def check_machine(data: dict) -> None:
    site = data["site.json"]
    base = site["canonical"].rstrip("/")
    articles = site["articles"]
    expected = sorted(p.stem for p in (ROOT / "content/articles").glob("*.md"))
    if sorted(a["slug"] for a in articles) != expected:
        err("site.json: 文章清单与 content/articles 不一致")
    for a in articles:
        for key in ("url", "md", "json"):
            if not a[key].startswith(base + "/"):
                err(f"site.json: {a['slug']}.{key} 不是 base_url 绝对地址")
        for key in ("md", "json", "url"):
            rel = file_for_url(a[key], base)
            if not rel or not (ROOT / rel).exists():
                err(f"site.json: {a['slug']}.{key} 指向不存在文件 {a[key]}")
        # article json
        aj = json.loads(read(f"articles/{a['slug']}.json"))
        for field in ("title", "slug", "date", "updated", "canonical", "blocks", "summary", "questions"):
            if field not in aj:
                err(f"articles/{a['slug']}.json: 缺少 {field}")
        if not aj.get("blocks"):
            err(f"articles/{a['slug']}.json: blocks 为空")
        if aj.get("canonical") != a["url"]:
            err(f"articles/{a['slug']}.json: canonical 不一致")
        md = read(f"articles/{a['slug']}.md")
        if "## 本文回答的问题" not in md or "## 本文要点" not in md or "## 正文" not in md:
            err(f"articles/{a['slug']}.md: 缺少必要小节")
        if a["title"] not in md:
            err(f"articles/{a['slug']}.md: 缺少标题")
    # agent.json
    ag = data["agent.json"]
    site_ai = data["site.json"].get("ai", {})
    has_api = bool(site_ai.get("api"))
    api_keys = {"ask", "search", "health", "mcp", "lead", "lead_me"}
    for k, v in ag.get("entries", {}).items():
        if k in api_keys and str(v).startswith("http"):
            continue  # P1 的 API / MCP 是 Worker 地址，不要求落在静态仓库里
        rel = file_for_url(v, base)
        if not rel or not (ROOT / rel).exists():
            err(f"agent.json entries.{k} 指向不存在文件: {v}")
    if has_api:
        api_base = site_ai["api"].get("base", "")
        if not api_base:
            err("site.json: ai.api.base 不能为空")
        for k in ("ask", "search", "health"):
            if site_ai["api"].get(k) != api_base + "/api/" + k:
                err(f"site.json: ai.api.{k} 与 base 不一致")
        if site_ai.get("mcp") != api_base + "/mcp":
            err("site.json: ai.mcp 与 api base 不一致")
        if ag.get("stage") != "P1":
            err("agent.json: stage 应为 P1")
        if ag.get("not_available"):
            err("agent.json: P1 时 not_available 应为空")
        for k, suffix in [("ask", "/api/ask"), ("search", "/api/search"), ("health", "/api/health"), ("mcp", "/mcp"), ("lead", "/api/lead"), ("lead_me", "/api/lead/me")]:
            if ag.get("entries", {}).get(k) != api_base + suffix:
                err(f"agent.json: entries.{k} 应为 {api_base + suffix}")
        if (ag.get("mcp") or {}).get("url") != api_base + "/mcp":
            err("agent.json: mcp.url 与 api base 不一致")
        if (ag.get("mcp") or {}).get("ask_site_requires_lead_token") is not True:
            err("agent.json: mcp.ask_site_requires_lead_token 应为 true")
        if "在线问答（P1 已上线" not in read("agent/index.html") or "MCP 工具（P1 已上线）" not in read("agent/index.html"):
            err("agent/index.html: P1 构建缺少在线问答/MCP 已上线说明")
        # 留资门槛
        lead = site_ai.get("lead") or {}
        if lead.get("endpoint") != api_base + "/api/lead" or lead.get("me") != api_base + "/api/lead/me":
            err("site.json: ai.lead endpoint/me 与 api base 不一致")
        guest = "网页可以匿名提问" in read("index.html")
        expected = ["/mcp:ask_site"] if guest else ["/api/ask", "/mcp:ask_site"]
        for policy in (lead, ag.get("lead", {})):
            if policy.get("required_for") != expected:
                err("站点和机器入口必须与网页及 MCP 权限一致")
        if (ag.get("lead") or {}).get("endpoint") != api_base + "/api/lead":
            err("agent.json: lead.endpoint 与 api base 不一致")
        about = read("about.html")
        if 'id="privacy"' not in about or "留资与隐私说明" not in about:
            err("about.html: P1 构建缺少留资与隐私说明")
        appjs = read("assets/app.js")
        for needle in ["fushou-lead-v1", "/api/lead", "/api/lead/me", "kind:'soft'", "清除本机记录", "soft_lead_enabled", "web_guest_enabled"]:
            if needle not in appjs:
                err(f"assets/app.js: 缺少留资交互「{needle}」")
        home = read("index.html")
        if 'id="lead-status"' not in home:
            err("index.html: 缺少 lead-status")
        if not guest and "需先留资" not in home:
            err("index.html: P1 文案应说明在线问答需先留资")
        if "about.html#privacy" not in home:
            err("index.html: 留资说明入口应指向 about.html#privacy")
        if "http://127.0.0.1:8788" in read("index.html") and "fushou-api-base" not in read("index.html"):
            err("index.html: 存在本地 API 地址但缺少 meta")
        meta = re.search(r'<meta name="fushou-api-base" content="([^"]+)">', read("index.html"))
        if not meta or meta.group(1) != api_base:
            err("index.html: fushou-api-base 与 site.json 不一致")
    else:
        if ag.get("stage") != "P0":
            err("agent.json: stage 应为 P0")
        if "/api/ask" not in ag.get("not_available", []) or "/mcp" not in ag.get("not_available", []):
            err("agent.json: not_available 应包含 /api/ask 与 /mcp（P0 尚未上线）")
    # qa
    qa = data["qa.json"]
    items = qa.get("items") or {}
    if len(items) != 4:
        err(f"qa.json: 预置问答数应为 4，实际 {len(items)}")
    for qid, item in items.items():
        cites = item.get("citations") or []
        if not cites:
            err(f"qa.json {qid}: 无引用")
        for c in cites:
            art = next((a for a in articles if a["slug"] == c["article"]), None)
            if not art:
                err(f"qa.json {qid}: 引用未知文章 {c['article']}")
                continue
            aj = json.loads(read(f"articles/{art['slug']}.json"))
            blocks = {b["id"]: b for b in aj["blocks"]}
            b = blocks.get(c["block"])
            if not b:
                err(f"qa.json {qid}: 引用块不存在 {c['article']}#{c['block']}")
                continue
            if B.norm_text(c["quote"]) not in B.norm_text(b["text"]):
                err(f"qa.json {qid}: 引文不在引用块中 {c['article']}#{c['block']}")
            if not c["url"].startswith(art["url"] + "#" + c["block"]):
                err(f"qa.json {qid}: 引用 URL 不匹配 {c['url']}")
        for i, p in enumerate(item.get("paragraphs", []), 1):
            for n in re.findall(r"\[(\d+)\]", p):
                if int(n) < 1 or int(n) > len(cites):
                    err(f"qa.json {qid}: 段落 {i} 引用编号 [{n}] 无效")
    # homepage inline QA data equals qa.json
    home = read("index.html")
    m = re.search(r'<script type="application/json" id="qa-data">(.*?)</script>', home, re.S)
    if not m:
        err("index.html: 缺少内联 qa-data")
    else:
        try:
            inline = json.loads(m.group(1))
            if inline != qa:
                err("index.html: 内联 qa-data 与 qa.json 不一致")
        except Exception as e:
            err(f"index.html: 内联 qa-data 解析失败: {e}")
    # 诚实标注：P0 / P1 共用禁止项；按 stage 检查必需文案
    all_html = "\n".join(read(p.relative_to(ROOT).as_posix()) for p in ROOT.rglob("*.html") if _is_site_page(p))
    for forbidden in ["值守中", "AGENT 在线", "巡检 13/13", "0 断链"]:
        if forbidden in all_html:
            err(f"页面出现了尚未实现能力的文案: {forbidden}")
    if has_api:
        for needle in ["预置问答", "站点在线", "在线问答已接入"]:
            if needle not in home:
                err(f"index.html: 缺少 P1 阶段文案「{needle}」")
        appjs = read("assets/app.js")
        for needle in ["Agent 在线", "在线问答", "预置问答（降级）"]:
            if needle not in appjs:
                err(f"assets/app.js: 缺少 P1 交互文案「{needle}」")
        if "P1 开放" in home:
            err("index.html: P1 构建仍包含 P0 的「P1 开放」文案")
    else:
        for forbidden in ["Agent 在线"]:
            if forbidden in all_html:
                err(f"P0 页面出现了尚未实现能力的文案: {forbidden}")
        for needle in ["预置问答", "站点在线", "P1 开放"]:
            if needle not in home:
                err(f"index.html: 缺少 P0 阶段状态文案「{needle}」")


def check_llms_sitemap_feed() -> None:
    site = json.loads(read("site.json"))
    base = site["canonical"].rstrip("/")
    # sitemap
    try:
        sm = ET.fromstring(read("sitemap.xml"))
    except Exception as e:
        err(f"sitemap.xml 解析失败: {e}")
        sm = None
    if sm is not None:
        ns = {"s": "http://www.sitemaps.org/schemas/sitemap/0.9"}
        locs = [el.text or "" for el in sm.findall(".//s:loc", ns)]
        expected = [base + "/" + path for path in
                    ("", "articles/", "atlas.html", "brief.html", "agent/", "about.html", "llms.txt")]
        expected += [item["url"] for item in site["articles"] + site["topics"]]
        if sorted(locs) != sorted(expected):
            err("sitemap.xml: 站点页面、文章或主题清单不一致")
        for loc in locs:
            if not loc.startswith(base + "/"):
                err(f"sitemap.xml: 非本站地址 {loc}")
            rel = file_for_url(loc, base)
            if not rel or not (ROOT / rel).exists():
                err(f"sitemap.xml: URL 指向不存在文件 {loc}")
    # feed
    try:
        feed = ET.fromstring(read("feed.xml"))
        items = feed.findall("./channel/item")
        if [it.findtext("link") for it in items] != [a["url"] for a in site["articles"]]:
            err("feed.xml: 文章链接或排序与站点清单不一致")
        for it in items:
            link = it.findtext("link") or ""
            rel = file_for_url(link, base)
            if not rel or not (ROOT / rel).exists():
                err(f"feed.xml: 链接指向不存在文件 {link}")
    except Exception as e:
        err(f"feed.xml 解析失败: {e}")
    # robots
    robots = read("robots.txt")
    if f"Sitemap: {base}/sitemap.xml" not in robots:
        err("robots.txt: Sitemap 地址与 base_url 不一致")
    # llms links
    for f in ["llms.txt", "llms-full.txt"]:
        text = read(f)
        for m in re.finditer(r"\]\((https?://[^)\s]+)\)", text):
            url = m.group(1)
            rel = file_for_url(url, base)
            if rel is None:
                err(f"{f}: 链接不是本站地址 {url}")
            elif not (ROOT / rel).exists():
                err(f"{f}: 链接指向不存在文件 {url}")
    # index links to machine entries
    for needle in ["llms.txt", "site.json", "skill.md", "agent.json", "articles/*.md", "agent/index.html"]:
        if needle not in read("index.html"):
            err(f"index.html: 缺少机器入口 {needle}")


class _ResolvedHTTPSConnection(http.client.HTTPSConnection):
    """连指定 IP，但 TLS SNI / Host 仍用域名（用于 workers.dev 被 DNS 污染时）。"""

    def __init__(self, host: str, ip: str, **kwargs):
        super().__init__(host, **kwargs)
        self._ip = ip

    def connect(self):
        sock = socket.create_connection((self._ip, self.port or 443), self.timeout)
        self.sock = self._context.wrap_socket(sock, server_hostname=self.host)


def fetch_via_ip(url: str, ip: str, socks: str | None = None, timeout: int = 20):
    """用真实 IP 访问 Worker；本机直连 Cloudflare IP 被阻断时可用本地 SOCKS（走 curl）。"""
    if socks:
        u = urlsplit(url)
        cmd = [
            "curl", "-sS", "-m", str(timeout), "--socks5", socks,
            "--resolve", "%s:443:%s" % (u.hostname, ip),
            "-w", "\n%{http_code}\t%{content_type}", url,
        ]
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout + 15)
        if p.returncode != 0:
            raise RuntimeError((p.stderr or "curl failed").strip().splitlines()[-1][:200])
        body, meta = p.stdout.rsplit("\n", 1)
        code_s, _, ctype = meta.partition("\t")
        return int(code_s), ctype, body
    u = urlsplit(url)
    path = u.path + ("?" + u.query if u.query else "")
    ctx = ssl.create_default_context()
    conn = _ResolvedHTTPSConnection(u.hostname, ip, timeout=timeout, context=ctx)
    try:
        conn.request("GET", path, headers={"Host": u.hostname, "User-Agent": "fushou-site-verify/1.0"})
        r = conn.getresponse()
        body = r.read().decode("utf-8", "replace")
        return r.status, r.getheader("content-type", ""), body
    finally:
        conn.close()


def check_live(base_override: str | None = None, api_ip: str | None = None, api_socks: str | None = None) -> None:
    site = json.loads(read("site.json"))
    site_base = site["canonical"].rstrip("/")
    base = (base_override or site_base).rstrip("/")
    print("live base:", base)

    def remap(url: str) -> str:
        if base_override and url.startswith(site_base):
            return base + url[len(site_base):]
        return url

    def fetch(url: str) -> tuple[int, str, str]:
        # GitHub Pages / 网络偶发 TLS 超时：最多试 3 次，避免一次抖动误报。
        last = None
        for attempt in range(3):
            try:
                req = urllib.request.Request(url, headers={"User-Agent": "fushou-site-verify/1.0"})
                with urllib.request.urlopen(req, timeout=20) as r:
                    return r.status, r.headers.get("content-type", ""), r.read().decode("utf-8", "replace")
            except Exception as e:  # noqa: BLE001
                last = e
                if attempt < 2:
                    time.sleep(1.0 + attempt)
        raise last

    def ensure_md(url: str) -> None:
        try:
            code, ctype, body = fetch(url)
        except Exception as e:
            err(f"线上获取失败 {url}: {e}")
            return
        if code != 200:
            err(f"线上状态 {code}: {url}")
            return
        if "html" in ctype.lower():
            err(f"线上 .md 被当成 HTML 返回: {url} ({ctype})")
        if not body.strip():
            err(f"线上 .md 内容为空: {url}")

    def check(url: str, expect_type: str | None = None) -> str | None:
        try:
            code, ctype, body = fetch(url)
        except Exception as e:
            err(f"线上获取失败 {url}: {e}")
            return None
        if code != 200:
            err(f"线上状态 {code}: {url}")
            return None
        if expect_type and expect_type not in ctype:
            err(f"线上 Content-Type 异常 {url}: {ctype}")
        return body

    sm_body = check(base + "/sitemap.xml", "xml")
    urls = []
    if sm_body:
        try:
            sm = ET.fromstring(sm_body)
            ns = {"s": "http://www.sitemaps.org/schemas/sitemap/0.9"}
            urls = [el.text or "" for el in sm.findall(".//s:loc", ns)]
        except Exception as e:
            err(f"线上 sitemap 解析失败: {e}")
    for u in urls:
        ct = None if re.search(r"\.(txt|json|xml|md)$", u) else "text/html"
        check(remap(u), ct)
    for rel, ct in [
        ("site.json", "json"), ("agent.json", "json"), ("qa.json", "json"), ("changelog.json", "json"),
        ("llms.txt", "text/plain"), ("llms-full.txt", "text/plain"), ("skill.md", None),
        ("feed.xml", "xml"), ("robots.txt", "text/plain"),
    ]:
        body = check(base + "/" + rel, ct)
        if body and rel.endswith(".json"):
            try:
                json.loads(body)
            except Exception as e:
                err(f"线上 JSON 解析失败 {rel}: {e}")
    for a in site["articles"]:
        check(remap(a["url"]), "text/html")
        ensure_md(remap(a["md"]))
        check(remap(a["json"]), "json")
    check(base + "/agent/", "text/html")
    # P1：检查线上 Worker 健康接口（若已配置 api_base）
    api = (site.get("ai") or {}).get("api") or {}
    if api.get("health"):
        try:
            if api_ip:
                code, ctype, body = fetch_via_ip(api["health"], api_ip, api_socks)
            else:
                code, ctype, body = fetch(api["health"])
            if code != 200:
                err(f"线上 API health 状态 {code}: {api['health']}")
            else:
                data = json.loads(body)
                if not data.get("ok"):
                    err(f"线上 API health 返回 ok!=true: {body[:120]}")
                else:
                    print("live api: OK", api["health"])
        except Exception as e:
            err(f"线上 API health 获取失败 {api.get('health')}: {e}")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--live", action="store_true", help="校验线上地址")
    ap.add_argument("--base-url", default=None, help="覆盖线上校验的 base（例如 http://127.0.0.1:8123）")
    ap.add_argument("--api-ip", default=None, help="Worker 的真实 IP（workers.dev DNS 被污染时用于 /api/health 校验）")
    ap.add_argument("--api-socks", default=None, help="本地 SOCKS 代理 host:port（配合 --api-ip；本机直连 Cloudflare 被阻断时用）")
    args = ap.parse_args()

    if not args.live or args.base_url:
        check_required_files()
        data = check_json_and_placeholders()
        if not ERRORS:
            check_paragraph_jsons()
            check_links_and_ids()
            if "site.json" in data and "qa.json" in data and "agent.json" in data:
                try:
                    check_machine(data)
                except Exception as e:
                    err(f"machine 校验异常: {e}")
            check_llms_sitemap_feed()
    if args.live or args.base_url:
        check_live(args.base_url, args.api_ip, args.api_socks)

    for w in WARNS:
        print("WARN:", w)
    if ERRORS:
        print("FAIL (%d errors)" % len(ERRORS))
        for e in ERRORS:
            print(" -", e)
        return 1
    print("OK: all static checks passed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
