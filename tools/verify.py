#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""俯首的芦苇 · 站点静态校验（P0）

用法（在仓库根）：
    python3 tools/verify.py                 # 校验本地生成物
    python3 tools/verify.py --live          # 校验线上（按 content/site.toml 的 base_url）
    python3 tools/verify.py --live --base-url http://127.0.0.1:8123

返回码：0 = 全部通过；1 = 有错误。
"""
from __future__ import annotations

import argparse
import html
import json
import re
import sys
import urllib.error
import urllib.request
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
        "assets/style.css", "assets/app.js", "assets/wechat-qr.png", "assets/favicon.svg",
        "assets/img/og-site.jpg",
    ]
    for slug in ("pm-ai-builder", "ai-and-teams", "record-and-participate", "854-notes-external-brain"):
        required += [f"articles/{slug}.html", f"articles/{slug}.md", f"articles/{slug}.json", f"content/articles/{slug}.md"]
    for t in ("ai-pm", "brain", "collab"):
        required.append(f"topics/{t}.html")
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
    for rel in sorted(ROOT.rglob("*.json")):
        if ".git" in rel.parts:
            continue
        if rel.name == "legacy-articles.json":
            continue
        try:
            json.loads(rel.read_text(encoding="utf-8"))
        except Exception as e:
            err(f"JSON 解析失败 {rel.relative_to(ROOT)}: {e}")
    # placeholder scan on generated files (exclude templates and source files)
    skip_dirs = {"templates", "content", "tools", "tests", ".git", "assets", "node_modules"}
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


def check_links_and_ids() -> None:
    pages = [p for p in ROOT.rglob("*.html") if ".git" not in p.parts and "templates" not in p.parts]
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
    if len(articles) != 4:
        err(f"site.json: 文章数应为 4，实际 {len(articles)}")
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
    for k, v in ag.get("entries", {}).items():
        rel = file_for_url(v, base)
        if not rel or not (ROOT / rel).exists():
            err(f"agent.json entries.{k} 指向不存在文件: {v}")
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
    # P0 honesty copy
    all_html = "\n".join(read(p.relative_to(ROOT).as_posix()) for p in ROOT.rglob("*.html") if ".git" not in p.parts and "templates" not in p.parts)
    for forbidden in ["值守中", "AGENT 在线", "Agent 在线", "巡检 13/13", "0 断链"]:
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
        if len(locs) != 12:
            err(f"sitemap.xml: URL 数应为 12（首页+文章列表+4篇+3主题+agent+about+llms），实际 {len(locs)}")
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
        if len(items) != 4:
            err(f"feed.xml: item 数应为 4，实际 {len(items)}")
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


def check_live(base_override: str | None = None) -> None:
    site = json.loads(read("site.json"))
    site_base = site["canonical"].rstrip("/")
    base = (base_override or site_base).rstrip("/")
    print("live base:", base)

    def remap(url: str) -> str:
        if base_override and url.startswith(site_base):
            return base + url[len(site_base):]
        return url

    def fetch(url: str) -> tuple[int, str, str]:
        req = urllib.request.Request(url, headers={"User-Agent": "fushou-site-verify/1.0"})
        with urllib.request.urlopen(req, timeout=20) as r:
            return r.status, r.headers.get("content-type", ""), r.read().decode("utf-8", "replace")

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


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--live", action="store_true", help="校验线上地址")
    ap.add_argument("--base-url", default=None, help="覆盖线上校验的 base（例如 http://127.0.0.1:8123）")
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
        check_live(args.base_url)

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
