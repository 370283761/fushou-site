#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""俯首的芦苇 · 站点构建器（AI Native 静态底座 + P1 在线入口配置）

用法（在仓库根）：
    python3 tools/build.py

读取：content/*.toml、content/articles/*.md、templates/**、assets/**
写出：页面、机器文件与引用数据到仓库根。

依赖：Python 3.11+ 标准库（tomllib 等），无第三方依赖。
生成物不要手改；改 content/ 或 templates/ 后重新运行本脚本。
"""
from __future__ import annotations

import hashlib
import html
import json
import os
import re
import sys
import tomllib
from datetime import datetime, timezone, timedelta
from email.utils import format_datetime
from html.parser import HTMLParser
from pathlib import Path
from xml.sax.saxutils import escape as xml_escape

ROOT = Path(__file__).resolve().parent.parent
CONTENT = ROOT / "content"
TEMPLATES = ROOT / "templates"

CST = timezone(timedelta(hours=8))


class BuildError(Exception):
    pass


# ---------------------------------------------------------------------------
# 基础工具
# ---------------------------------------------------------------------------
class _TextExtractor(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []

    def handle_data(self, data):
        self.parts.append(data)

    def text(self):
        return "".join(self.parts)


def strip_tags(fragment: str) -> str:
    p = _TextExtractor()
    p.feed(fragment)
    p.close()
    return p.text()


def norm_text(s: str) -> str:
    return re.sub(r"\s+", " ", s).strip()


def esc(s) -> str:
    return html.escape(str(s), quote=True)


def read_toml(path: Path) -> dict:
    with path.open("rb") as f:
        try:
            return tomllib.load(f)
        except tomllib.TOMLDecodeError as e:
            raise BuildError(f"TOML 解析失败 {path.relative_to(ROOT)}: {e}") from e


def write_text(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")


def jdump(obj) -> str:
    return json.dumps(obj, ensure_ascii=False, indent=2) + "\n"


def render_template(name: str, mapping: dict) -> str:
    path = TEMPLATES / name
    text = path.read_text(encoding="utf-8")
    for key, value in mapping.items():
        text = text.replace("@@%s@@" % key, str(value))
    return text


# ---------------------------------------------------------------------------
# Markdown 子集解析（只支持站点使用的语法；不支持就报错）
# ---------------------------------------------------------------------------
def render_inline(text: str) -> str:
    s = esc(text)
    s = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", s, flags=re.S)
    s = re.sub(
        r"\[([^\]]+)\]\(([^)\s]+)\)",
        lambda m: '<a href="%s">%s</a>' % (m.group(2), m.group(1)),
        s,
    )
    return s


def inline_plain(text: str) -> str:
    return norm_text(strip_tags(render_inline(text)))


def normalize_figure(raw: str) -> str:
    fig = raw.strip()
    fig = re.sub(r'src="(?:\.\./)?assets/', 'src="../assets/', fig)
    return fig


def is_block_start(line: str) -> bool:
    s = line.strip()
    return (
        s.startswith("<figure")
        or s.startswith("## ")
        or s == "---"
        or s.startswith("- ")
        or s.startswith("> ")
        or s.startswith("![")
    )


def table_cells(line: str) -> list[str]:
    line = line.strip()
    if not (line.startswith("|") and line.endswith("|")):
        return []
    return [cell.strip() for cell in line[1:-1].split("|")]


def render_table(rows: list[list[str]], alignments: list[str], bid: str) -> str:
    has_row_headers = not rows[0][0]
    rendered = []
    for index, row in enumerate(rows):
        cells = []
        for column, (cell, alignment) in enumerate(zip(row, alignments)):
            if column == 0 and has_row_headers:
                tag, scope = ("th", ' scope="row"') if index else ("td", "")
            else:
                tag, scope = ("td", "") if index else ("th", ' scope="col"')
            css_class = f' class="align-{alignment}"' if alignment else ""
            cells.append(f"<{tag}{scope}{css_class}>{esc(cell)}</{tag}>")
        rendered.append("<tr>" + "".join(cells) + "</tr>")
    return (
        f'<figure class="venture-table markdown-table" id="{bid}">\n'
        f'<table><thead>\n{rendered[0]}\n</thead><tbody>\n'
        + "\n".join(rendered[1:])
        + "\n</tbody></table>\n</figure>"
    )


def parse_body(body_md: str) -> tuple[list[dict], str]:
    """Return (blocks, html). Blocks carry stable ids p-N / s-N / ul-N / fig-N / bq-N."""
    lines = body_md.splitlines()
    blocks: list[dict] = []
    html_parts: list[str] = []
    counters = {"p": 0, "s": 0, "ul": 0, "bq": 0, "fig": 0}
    i = 0

    def add_block(bid, btype, htm, text):
        blocks.append({"id": bid, "type": btype, "html": htm, "text": norm_text(text)})
        html_parts.append(htm)

    while i < len(lines):
        s = lines[i].strip()
        if not s:
            i += 1
            continue

        if s.startswith("<figure"):
            raw_lines = []
            while i < len(lines):
                raw_lines.append(lines[i])
                if "</figure>" in lines[i]:
                    i += 1
                    break
                i += 1
            else:
                raise BuildError("未闭合的 <figure>")
            raw = normalize_figure("\n".join(raw_lines))
            counters["fig"] += 1
            bid = "fig-%d" % counters["fig"]
            fig_text = strip_tags(raw).strip()
            if not fig_text:
                am = re.search(r'alt="([^"]*)"', raw)
                fig_text = html.unescape(am.group(1)) if am else ""
            add_block(bid, "figure", raw, fig_text)
            continue

        if s.startswith("## "):
            counters["s"] += 1
            bid = "s-%d" % counters["s"]
            text = s[3:].strip()
            h = render_inline(text)
            add_block(bid, "heading", '<h2 id="%s">%s</h2>' % (bid, h), inline_plain(text))
            i += 1
            continue

        if s == "---":
            html_parts.append("<hr>")
            i += 1
            continue

        if s.startswith("- "):
            items = []
            while i < len(lines) and lines[i].strip().startswith("- "):
                items.append(lines[i].strip()[2:].strip())
                i += 1
            counters["ul"] += 1
            bid = "ul-%d" % counters["ul"]
            lis = "\n".join("<li>%s</li>" % render_inline(x) for x in items)
            h = '<ul id="%s">\n%s\n</ul>' % (bid, lis)
            add_block(bid, "list", h, " ".join(inline_plain(x) for x in items))
            continue

        if s.startswith("> "):
            quote_lines = []
            while i < len(lines) and lines[i].strip().startswith("> "):
                quote_lines.append(lines[i].strip()[2:].strip())
                i += 1
            counters["bq"] += 1
            bid = "bq-%d" % counters["bq"]
            text = " ".join(quote_lines)
            h = '<blockquote id="%s"><p>%s</p></blockquote>' % (bid, render_inline(text))
            add_block(bid, "blockquote", h, inline_plain(text))
            continue

        if s.startswith("!["):
            m = re.match(r'^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)\s*$', s)
            if not m:
                raise BuildError("不支持的图片语法: %s" % s[:60])
            alt, src, cap = m.group(1), m.group(2), m.group(3)
            if src.startswith("assets/"):
                src = "../" + src
            counters["fig"] += 1
            bid = "fig-%d" % counters["fig"]
            htm = '<figure id="%s"><img src="%s" alt="%s" loading="lazy">%s</figure>' % (
                bid,
                esc(src),
                esc(alt),
                ("<figcaption>%s</figcaption>" % esc(cap)) if cap else "",
            )
            add_block(bid, "figure", htm, alt)
            i += 1
            continue

        header = table_cells(s)
        separators = table_cells(lines[i + 1]) if len(header) >= 2 and i + 1 < len(lines) else []
        if separators and all(re.fullmatch(r":?-{3,}:?", cell) for cell in separators):
            if len(header) != len(separators):
                raise BuildError("表格表头与对齐标记的列数不一致")
            alignments = []
            for marker in separators:
                if marker.endswith(":"):
                    alignments.append("center" if marker.startswith(":") else "right")
                else:
                    alignments.append("")
            rows = [header]
            i += 2
            while i < len(lines) and (row := table_cells(lines[i])):
                if len(row) != len(header):
                    raise BuildError("表格数据与表头的列数不一致")
                rows.append(row)
                i += 1
            if len(rows) == 1:
                raise BuildError("表格至少需要一行数据")
            counters["fig"] += 1
            bid = "fig-%d" % counters["fig"]
            add_block(bid, "figure", render_table(rows, alignments, bid),
                      " ".join(cell for row in rows for cell in row))
            continue

        # paragraph
        para = []
        while i < len(lines) and lines[i].strip() and not is_block_start(lines[i]):
            para.append(lines[i].strip())
            i += 1
        text = " ".join(para)
        counters["p"] += 1
        bid = "p-%d" % counters["p"]
        h = '<p id="%s">%s</p>' % (bid, render_inline(text))
        add_block(bid, "paragraph", h, inline_plain(text))

    return blocks, "\n".join(html_parts)


# ---------------------------------------------------------------------------
# 内容加载
# ---------------------------------------------------------------------------
def parse_article_file(path: Path, site: dict) -> dict:
    text = path.read_text(encoding="utf-8")
    if not text.startswith("+++"):
        raise BuildError("%s 缺少 +++ frontmatter" % path.name)
    end = text.find("\n+++", 3)
    if end < 0:
        raise BuildError("%s frontmatter 未闭合" % path.name)
    fm_text = text[3:end].strip("\n")
    body = text[end + 4 :].lstrip("\n")
    try:
        fm = tomllib.loads(fm_text)
    except tomllib.TOMLDecodeError as e:
        raise BuildError("%s frontmatter TOML 错误: %s" % (path.name, e)) from e

    required = ["title", "slug", "date", "description", "tags", "topics", "reading_minutes", "summary", "summary_points", "questions", "cover", "cover_alt"]
    for k in required:
        if k not in fm:
            raise BuildError("%s 缺少字段 %s" % (path.name, k))
    slug = fm["slug"]
    if path.stem != slug:
        raise BuildError("%s 文件名与 slug 不一致（%s）" % (path.name, slug))
    if not re.match(r"^[a-z0-9][a-z0-9-]*$", slug):
        raise BuildError("非法 slug: %s" % slug)

    blocks, prose_html = parse_body(body)
    prose_text = norm_text(strip_tags(prose_html))
    base = site["base_url"].rstrip("/")
    article = {
        "slug": slug,
        "title": fm["title"],
        "date": fm["date"],
        "updated": fm.get("updated", fm["date"]),
        "description": fm["description"],
        "tags": fm["tags"],
        "topics": fm["topics"],
        "reading_minutes": fm["reading_minutes"],
        "summary": fm["summary"],
        "summary_points": fm["summary_points"],
        "questions": fm["questions"],
        "cover": fm["cover"],
        "cover_alt": fm["cover_alt"],
        "blocks": blocks,
        "prose_html": prose_html,
        "prose_text": prose_text,
        "body_md": body,
        "word_count": len(re.sub(r"\s", "", prose_text)),
        "url": base + "/articles/" + slug + ".html",
        "md_url": base + "/articles/" + slug + ".md",
        "json_url": base + "/articles/" + slug + ".json",
    }
    return article


def load_content() -> dict:
    site = read_toml(CONTENT / "site.toml")
    base = site["base_url"].rstrip("/")
    site["base_url"] = base
    if not base.startswith("http"):
        raise BuildError("site.toml base_url 必须为 http(s) 地址")
    # 在线问答 Worker 地址：空 = 纯静态 P0；本地开发可用 FUSHOU_API_BASE 覆盖。
    api_base = os.environ.get("FUSHOU_API_BASE", site.get("api_base", "") or "").strip().rstrip("/")
    if api_base and not api_base.startswith(("http://", "https://")):
        raise BuildError("FUSHOU_API_BASE / api_base 必须为 http(s) 地址")
    site["api_base"] = api_base
    site["has_api"] = bool(api_base)
    default_guest = "true" if site.get("web_guest") else "false"
    site["web_guest"] = bool(api_base) and os.environ.get("FUSHOU_WEB_GUEST", default_guest) == "true"
    site["stage"] = "P1" if api_base else "P0"
    topics = read_toml(CONTENT / "topics.toml").get("topic", [])
    topic_by_id = {t["id"]: t for t in topics}
    if len(topic_by_id) != len(topics):
        raise BuildError("topics.toml 中 id 重复")

    articles = []
    for path in sorted((CONTENT / "articles").glob("*.md")):
        articles.append(parse_article_file(path, site))
    articles.sort(key=lambda a: (a["date"], a["slug"]), reverse=True)
    seen = set()
    for a in articles:
        if a["slug"] in seen:
            raise BuildError("slug 重复: %s" % a["slug"])
        seen.add(a["slug"])
        for t in a["topics"]:
            if t not in topic_by_id:
                raise BuildError("%s 使用了未知 topic: %s" % (a["slug"], t))

    for t in topics:
        t["articles"] = [a["slug"] for a in articles if t["id"] in a["topics"]]
        t["url"] = base + "/topics/" + t["id"] + ".html"

    log = read_toml(CONTENT / "log.toml").get("entry", [])
    qa = read_toml(CONTENT / "qa.toml").get("qa", [])
    return {"site": site, "topics": topics, "articles": articles, "log": log, "qa_raw": qa}


# ---------------------------------------------------------------------------
# 问答 / 引用解析
# ---------------------------------------------------------------------------
def resolve_qa(content: dict) -> dict:
    site = content["site"]
    articles = content["articles"]
    by_slug = {a["slug"]: a for a in articles}
    base = site["base_url"]

    items = {}
    for raw in content["qa_raw"]:
        qid = raw["id"]
        if qid in items:
            raise BuildError("qa id 重复: %s" % qid)
        cites = []
        for c in raw.get("citations", []):
            art = by_slug.get(c["article"])
            if not art:
                raise BuildError("qa %s 引用不存在的文章: %s" % (qid, c["article"]))
            quote = norm_text(c["quote"])
            candidates = [b for b in art["blocks"] if quote and quote in norm_text(b["text"])]
            if c.get("block"):
                candidates = [b for b in candidates if b["id"] == c["block"]]
            if not candidates:
                raise BuildError("qa %s 的引用未能定位到 %s 的正文：%r" % (qid, c["article"], c["quote"][:40]))
            block = candidates[0]
            cites.append(
                {
                    "n": len(cites) + 1,
                    "article": art["slug"],
                    "block": block["id"],
                    "title": art["title"],
                    "url": art["url"] + "#" + block["id"],
                    "section": c.get("section", ""),
                    "quote": c["quote"],
                }
            )
        for para in raw.get("paragraphs", []):
            for n in re.findall(r"\[(\d+)\]", para):
                if int(n) < 1 or int(n) > len(cites):
                    raise BuildError("qa %s 段落中的引用编号 [%s] 无对应 citation" % (qid, n))
        unique_articles = len({c["article"] for c in cites})
        if cites:
            meta = "基于 %d 篇公开文章 · %d 处引用" % (unique_articles, len(cites))
        else:
            meta = "当前为预置问答"
        items[qid] = {
            "question": raw["question"],
            "badge": "预置问答",
            "meta": meta,
            "note": "由作者整理",
            "paragraphs": raw.get("paragraphs", []),
            "citations": cites,
            "followups": raw.get("followups", []),
            "keywords": raw.get("keywords", []),
            "foot": "预置问答由作者整理；回答只基于公开文章，请以原文为准。",
        }

    # followups -> label/key
    for qid, item in items.items():
        foll = []
        for key in item["followups"]:
            if key not in items:
                raise BuildError("qa %s 的 followup 不存在: %s" % (qid, key))
            foll.append({"label": items[key]["question"], "key": key})
        item["followups"] = foll
        item["keywords"] = [k for k in item["keywords"]]

    fb_raw = site.get("qa_fallback", {})
    fb_follow = []
    for key in fb_raw.get("followups", []):
        if key not in items:
            raise BuildError("qa_fallback followup 不存在: %s" % key)
        fb_follow.append({"label": items[key]["question"], "key": key})
    if site.get("api_base"):
        fb_badge = fb_raw.get("badge", "边界回答")
        fb_meta = "在线问答不可用 · 显示预置兜底"
        fb_paragraphs = [
            "这个问题不在当前的 4 组预置问答里，在线问答暂时也没有给出回答。",
            "可以换个问法再试，或者直接发邮件给作者：%s。" % site["email"],
        ]
        fb_foot = "在线问答不可用时，会回退到预置问答；回答只基于公开文章。"
    else:
        fb_badge = fb_raw.get("badge", "边界回答")
        fb_meta = fb_raw.get("meta", "当前为预置问答")
        fb_paragraphs = fb_raw.get("paragraphs", [])
        fb_foot = "当前为预置问答；在线问答在 P1 开放。"
    fallback = {
        "question": "",
        "badge": fb_badge,
        "meta": fb_meta,
        "note": "",
        "paragraphs": fb_paragraphs,
        "citations": [],
        "followups": fb_follow,
        "keywords": [],
        "foot": fb_foot,
    }

    routes = [{"key": qid, "words": item["keywords"]} for qid, item in items.items()]
    return {"items": items, "routes": routes, "fallback": fallback}


def offline_answer(item: dict) -> str:
    """Without JS, references are ordinary links to the original paragraphs."""
    def link(match):
        c = item["citations"][int(match[1]) - 1]
        return '<a href="articles/%s.html#%s">[%s]</a>' % (esc(c["article"]), esc(c["block"]), match[1])

    return "\n".join("<p>" + re.sub(r"\[(\d+)\]", link, esc(text)) + "</p>" for text in item["paragraphs"])


def topic_links(topics: list[dict], root: str) -> str:
    return "\n".join(
        '<a href="%stopics/%s.html">%s <span aria-hidden="true">↗</span></a>'
        % (root, esc(t["id"]), esc(t["name"])) for t in topics
    )


def list_item_html(article: dict, prefix: str = "") -> str:
    return (
        '<li><a class="post-item" href="%s%s.html">'
        '<img width="174" height="102" src="../%s" alt="%s">'
        '<div><p class="post-meta"><time datetime="%s">%s</time> · %d 分钟阅读</p>'
        '<h2>%s</h2><p class="post-summary">%s</p></div>'
        '<span class="open-arrow" aria-hidden="true">↗</span></a></li>'
        % (prefix, esc(article["slug"]), esc(article["cover"]), esc(article["cover_alt"]),
           esc(article["date"]), esc(article["date"].replace("-", ".")), article["reading_minutes"],
           esc(article["title"]), esc(article["description"]))
    )


def log_items_html(entries: list[dict]) -> str:
    out = []
    for e in entries:
        dt = e["date"] + (("T" + e["time"]) if e.get("time") else "")
        label = e["date"][5:] + ((" " + e["time"]) if e.get("time") else "")
        tag = e.get("tag", "已更新")
        cls = "accept" if tag == "作者验收" else "neutral"
        out.append(
            '<li><div class="log-top"><time datetime="%s">%s</time><span class="log-tag %s">%s</span></div><p>%s</p></li>'
            % (esc(dt), esc(label), cls, esc(tag), esc(e["text"]))
        )
    return "\n".join(out)


def log_json(entries: list[dict]) -> dict:
    return {"entries": [
        {"date": e["date"], "time": e.get("time", ""), "tag": e.get("tag", "已更新"), "text": e["text"]}
        for e in entries
    ]}


# ---------------------------------------------------------------------------
# Head / JSON-LD
# ---------------------------------------------------------------------------
def person_jsonld(site: dict) -> dict:
    return {
        "@type": "Person",
        "@id": site["base_url"] + "/#person",
        "name": site["author"]["name"],
        "jobTitle": site["author"]["role"],
        "description": site["description"],
        "email": "mailto:" + site["email"],
        "url": site["base_url"] + "/about.html",
        "sameAs": [site["github"]],
        "knowsAbout": site["author"]["focus"],
    }


def website_jsonld(site: dict) -> dict:
    return {
        "@type": "WebSite",
        "@id": site["base_url"] + "/#website",
        "url": site["base_url"] + "/",
        "name": site["name"],
        "description": site["description"],
        "inLanguage": "zh-CN",
        "publisher": {"@id": site["base_url"] + "/#person"},
    }


def blog_jsonld(site: dict, articles: list[dict]) -> dict:
    return {
        "@type": "Blog",
        "@id": site["base_url"] + "/#blog",
        "name": site["name"],
        "url": site["base_url"] + "/",
        "description": site["description"],
        "inLanguage": "zh-CN",
        "blogPost": [
            {
                "@type": "BlogPosting",
                "@id": a["url"] + "#article",
                "headline": a["title"],
                "url": a["url"],
                "datePublished": a["date"],
                "dateModified": a["updated"],
            }
            for a in articles
        ],
    }


def article_jsonld(site: dict, a: dict) -> dict:
    base = site["base_url"]
    return {
        "@context": "https://schema.org",
        "@type": "BlogPosting",
        "@id": a["url"] + "#article",
        "headline": a["title"],
        "description": a["description"],
        "datePublished": a["date"],
        "dateModified": a["updated"],
        "inLanguage": "zh-CN",
        "author": {"@id": base + "/#person"},
        "publisher": {"@id": base + "/#person"},
        "mainEntityOfPage": {"@type": "WebPage", "@id": a["url"]},
        "url": a["url"],
        "image": base + "/" + a["cover"],
        "keywords": ", ".join(a["tags"]),
        "wordCount": a["word_count"],
        "isAccessibleForFree": True,
        "license": base + "/agent/#citation",
        "citation": base + "/agent/#citation",
        "about": [{"@type": "Thing", "name": t} for t in a["tags"]],
    }


def collection_jsonld(site: dict, url: str, name: str, desc: str, articles: list[dict], about=None) -> dict:
    obj = {
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        "@id": url + "#page",
        "url": url,
        "name": name,
        "description": desc,
        "inLanguage": "zh-CN",
        "isPartOf": {"@id": site["base_url"] + "/#website"},
        "mainEntity": {
            "@type": "ItemList",
            "itemListElement": [
                {"@type": "ListItem", "position": i + 1, "url": a["url"], "name": a["title"]}
                for i, a in enumerate(articles)
            ],
        },
    }
    if about:
        obj["about"] = {"@type": "Thing", "name": about}
    return obj


def make_head(site: dict, title: str, description: str, canonical: str, og_type: str = "website", og_image: str | None = None, jsonld: dict | None = None, root: str = "", extra_meta: str = "") -> str:
    b = site["base_url"]
    meta = [
        '<meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        "<title>%s</title>" % esc(title),
        '<meta name="description" content="%s">' % esc(description),
        '<meta name="author" content="%s">' % esc(site["author"]["name"]),
        '<link rel="canonical" href="%s">' % esc(canonical),
        '<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1">',
        '<meta property="og:type" content="%s">' % esc(og_type),
        '<meta property="og:site_name" content="%s">' % esc(site["name"]),
        '<meta property="og:locale" content="zh_CN">',
        '<meta property="og:title" content="%s">' % esc(title),
        '<meta property="og:description" content="%s">' % esc(description),
        '<meta property="og:url" content="%s">' % esc(canonical),
    ]
    if og_image:
        img = b + "/" + og_image.lstrip("/")
        meta.append('<meta property="og:image" content="%s">' % esc(img))
        meta.append('<meta name="twitter:card" content="summary_large_image">')
        meta.append('<meta name="twitter:title" content="%s">' % esc(title))
        meta.append('<meta name="twitter:description" content="%s">' % esc(description))
        meta.append('<meta name="twitter:image" content="%s">' % esc(img))
    else:
        meta.append('<meta name="twitter:card" content="summary">')
        meta.append('<meta name="twitter:title" content="%s">' % esc(title))
        meta.append('<meta name="twitter:description" content="%s">' % esc(description))
    if extra_meta:
        meta.append(extra_meta)
    if site.get("api_base"):
        meta.append('<meta name="fushou-api-base" content="%s">' % esc(site["api_base"]))
    meta.extend(
        [
            '<link rel="icon" href="%sassets/favicon.svg" type="image/svg+xml">' % root,
            '<link rel="stylesheet" href="%sassets/style.css">' % root,
            '<link rel="alternate" type="application/rss+xml" title="%s" href="%s/feed.xml">' % (esc(site["name"]), esc(b)),
            '<link rel="alternate" type="text/plain" title="llms.txt" href="%s/llms.txt">' % esc(b),
        ]
    )
    if jsonld:
        meta.append('<script type="application/ld+json">\n%s\n</script>' % json.dumps(jsonld, ensure_ascii=False, indent=2))
    return "\n".join(meta)


# ---------------------------------------------------------------------------
# 组装函数
# ---------------------------------------------------------------------------
def nav_values(site: dict, root: str, home: bool) -> dict:
    return {
        "ROOT": root,
        "NAV_ASK": "#ask" if home else root + "index.html#ask",
        "NAV_ARTICLES": root + "articles/index.html",
        "NAV_TOPICS": root + "articles/index.html#topics",
        "NAV_AI": root + "agent/index.html",
        "NAV_ABOUT": root + "about.html",
        "FEED_URL": root + "feed.xml",
        "AGENT_URL": root + "agent/index.html",
        "EMAIL": site["email"],
        "PRIVACY_LINK": '<a href="%sabout.html#privacy">隐私</a>' % root,
    }


def wrap_page(site: dict, head: str, main: str, root: str, home: bool) -> str:
    nav = nav_values(site, root, home)
    header = render_template("partials/header.html", nav)
    footer = render_template("partials/footer.html", nav)
    base = render_template(
        "base.html",
        {"HEAD": head, "HEADER": header, "MAIN": main, "FOOTER": footer, "ROOT": root},
    )
    # Invalidate previously cached scripts and styles independently of the HTML.
    for name in ("style.css", "studio.css", "studio.js", "app.js", "reader.js"):
        revision = hashlib.sha256((ROOT / "assets" / name).read_bytes()).hexdigest()[:12]
        base = base.replace(f'="{root}assets/{name}"', f'="{root}assets/{name}?v={revision}"')
    return base


# ---------------------------------------------------------------------------
# 页面
# ---------------------------------------------------------------------------
def atlas_groups(articles: list[dict]) -> list[dict]:
    labels = read_toml(CONTENT / "studio.toml")["labels"]
    groups = []
    for a in articles:
        blocks = []
        section = "开篇"
        for b in a["blocks"]:
            if b["type"] == "heading":
                section = b["text"]
            elif b["type"] != "figure" and b["text"]:
                blocks.append(dict(b, section=section))
        groups.append(dict(slug=a["slug"], title=a["title"], label=labels.get(a["slug"], a["title"]),
                           blocks=blocks, count=len(blocks)))
    return groups


def studio_home(site: dict, articles: list[dict]) -> str:
    # Four featured constellations. Other articles stay searchable in the full atlas.
    groups = atlas_groups(articles)
    total = sum(g["count"] for g in groups)
    labels = read_toml(CONTENT / "studio.toml")["labels"]
    groups.sort(key=lambda g: g["slug"] not in labels)
    groups = groups[:4]
    tools = read_toml(CONTENT / "studio.toml")["tools"]
    stars, cards = [], []
    for g in groups:
        stars.append(f'<a class="star" data-size="{g["count"]}" href="atlas.html#{esc(g["slug"])}">'
                     f'<i aria-hidden="true"></i>{esc(g["label"])}<small>{g["count"]}</small></a>')
    for tool in tools:
        cards.append(f'<a class="tile" data-work="tool" href="{esc(tool["url"])}">'
                     f'<div class="art {esc(tool["image"])}"><img src="assets/img/studio-{esc(tool["image"])}.svg" alt=""></div>'
                     f'<p class="type">{esc(tool["kind"])}</p>'
                     f'<h3>{esc(tool["name"])}<span aria-hidden="true">↗</span></h3>'
                     f'<p>{esc(tool["intro"])}</p></a>')
    for a in articles:
        cards.append(f'<a class="tile" data-work="note" href="articles/{esc(a["slug"])}.html">'
                     f'<div class="art"><img loading="lazy" src="{esc(a["cover"])}" alt="{esc(a["cover_alt"])}"></div>'
                     f'<p class="type">手记　/　{esc(a["date"])}　·　{a["reading_minutes"]} 分钟</p>'
                     f'<h3>{esc(a["title"])}<span aria-hidden="true">↗</span></h3></a>')
    return render_template("partials/studio.html", {
        "SLOGAN": esc(site["tagline"]),
        "NODES": total,
        "SEGMENTS": json.dumps([[[b["id"], b["text"][:46]] for b in g["blocks"]]
                                for g in groups], ensure_ascii=False).replace("<", "\\u003c"),
        "STARS": "\n".join(stars), "CARDS": "\n".join(cards),
    })


def build_tool(site: dict, articles: list[dict], page: str) -> str:
    tool = next(x for x in read_toml(CONTENT / "studio.toml")["tools"] if x["url"] == page + ".html")
    title, desc = tool["name"], tool["intro"]
    url = site["base_url"] + "/" + tool["url"]
    head = make_head(site, title=title + "｜" + site["name"], description=desc,
                     canonical=url, og_image="assets/img/og-site.jpg", root="",
                     jsonld={"@context":"https://schema.org", "@type":"WebApplication",
                             "name":title, "url":url, "description":desc, "inLanguage":"zh-CN"})
    values = {}
    if page == "atlas":
        groups = atlas_groups(articles)
        total = sum(g["count"] for g in groups)
        filters = [f'<a href="#all">全部主题 <small>{total}</small></a>']
        excerpts = []
        for g in groups:
            slug = esc(g["slug"])
            filters.append(f'<a href="#{slug}">{esc(g["label"])} <small>{g["count"]}</small></a>')
            for idx, b in enumerate(g["blocks"]):
                anchor = f' id="{slug}"' if idx == 0 else ""
                excerpts.append(f'<a class="fragment"{anchor} data-group="{slug}" href="articles/{slug}.html#{esc(b["id"])}">'
                                f'<span>{esc(g["title"])}　/　{esc(b["section"])}</span>'
                                f'<p>{esc(b["text"])}</p><em>查看原文 ↗</em></a>')
        values = dict(NODES=total, COUNT=len(groups), FILTERS="".join(filters), EXCERPTS="\n".join(excerpts))
    return wrap_page(site, head, render_template("pages/" + page + ".html", values), "", False)


def build_home(site: dict, articles: list[dict], topics: list[dict], qa: dict, log: list[dict]) -> str:
    first = qa["items"][first_qid(qa)]
    works = [
        {**{k: a[k] for k in ("slug", "title", "cover", "date", "reading_minutes")},
         "blocks": [b["id"] for b in a["blocks"] if b["type"] not in ("heading", "figure")]}
        for a in articles
    ]
    has_api = bool(site.get("api_base"))
    now_items = "\n".join(
        '<li><span class="now-k">%s</span>%s</li>' % (esc(x["k"]), esc(x["text"]))
        for x in site["now"]["items"]
    )

    head = make_head(
        site,
        title=site["title"] + "｜" + site["tagline"],
        description=site["description"],
        canonical=site["base_url"] + "/",
        og_type="website",
        og_image="assets/img/og-site.jpg",
        jsonld={
            "@context": "https://schema.org",
            "@graph": [
                website_jsonld(site),
                person_jsonld(site),
                blog_jsonld(site, articles),
                {
                    "@type": "WebPage",
                    "@id": site["base_url"] + "/#webpage",
                    "url": site["base_url"] + "/",
                    "name": site["title"],
                    "description": site["description"],
                    "isPartOf": {"@id": site["base_url"] + "/#website"},
                    "about": {"@id": site["base_url"] + "/#person"},
                    "inLanguage": "zh-CN",
                },
            ],
        },
        root="",
    )

    main = render_template(
        "pages/index.html",
        {
            "STUDIO": studio_home(site, articles),
            "ROLE": esc(site["author"]["role"]),
            "FIRST_QUESTION": esc(first["question"]),
            "FIRST_ANSWER": offline_answer(first),
            "QA_JSON_INLINE": json.dumps(qa, ensure_ascii=False).replace("<", "\\u003c"),
            "WORK_JSON_INLINE": json.dumps(works, ensure_ascii=False).replace("<", "\\u003c"),
            "NOW_ITEMS": now_items,
            "LOG_ITEMS": log_items_html(log),
            "TOPIC_LINKS": topic_links(topics, ""),
            "ASK_HINT": "正在连接，可先输入问题。" if has_api else "无需留联系方式，直接问。",
            "INVITE_NOTE": ("任选一项，也可以跳过。称呼用于本页问候，邮箱或微信供作者联系。"
                            if has_api else "填一项就好，也可以跳过。这是本地演示，信息不会发送，刷新即清空。"),
            "CONSENT": "同意按隐私说明保存 90 天" if has_api else "同意在本页使用填写的信息",
            "DISCLOSURE": ("站内 AI · 基于公开文章，非芦苇本人。" if has_api
                           else "站内 AI · 预置问答，非芦苇本人。"),
            "AI_NOTE": ("在线问答已接入，网页可以匿名提问。问题发送给 DeepSeek，日志保存 30 天。" if site.get("web_guest")
                        else "在线问答已接入，需先留资。没有有效凭证时可阅读预置回答。" if has_api
                        else "当前使用预置问答，在线问答在 P1 开放。"),
        },
    )
    return wrap_page(site, head, main, "", True)


def first_qid(qa: dict) -> str:
    return next(iter(qa["items"].keys()))


def build_article(site: dict, article: dict, all_articles: list[dict]) -> str:
    root = "../"
    base = site["base_url"]
    idx = [a["slug"] for a in all_articles].index(article["slug"])
    prev_art = all_articles[idx - 1] if idx > 0 else None
    next_art = all_articles[idx + 1] if idx + 1 < len(all_articles) else None

    summary_card = "<h2>本文要点</h2>\n<p>%s</p>\n<ul>\n%s\n</ul>" % (
        esc(article["summary"]),
        "\n".join("<li>%s</li>" % esc(x) for x in article["summary_points"]),
    )
    questions_card = "<h2>本文回答的问题</h2>\n<ol>\n%s\n</ol>" % "\n".join(
        "<li>%s</li>" % esc(x) for x in article["questions"]
    )
    tags = "".join('<span class="tag">%s</span>' % esc(t) for t in article["tags"])

    pager = []
    if prev_art:
        pager.append(
            '<a class="prev" href="%s.html"><span class="k">上一篇</span><span class="t">%s</span></a>'
            % (esc(prev_art["slug"]), esc(prev_art["title"]))
        )
    else:
        pager.append('<span aria-hidden="true"></span>')
    if next_art:
        pager.append(
            '<a class="next" href="%s.html"><span class="k">下一篇</span><span class="t">%s</span></a>'
            % (esc(next_art["slug"]), esc(next_art["title"]))
        )
    else:
        pager.append('<span aria-hidden="true"></span>')

    citation = "%s.《%s》. %s. %s" % ("俯首的芦苇", article["title"], article["date"], article["url"])

    head = make_head(
        site,
        title=article["title"] + "｜" + site["name"],
        description=article["description"],
        canonical=article["url"],
        og_type="article",
        og_image=article["cover"],
        jsonld=article_jsonld(site, article),
        root=root,
        extra_meta=(
            '<meta property="article:published_time" content="%s">\n'
            '<meta property="article:modified_time" content="%s">\n'
            '<meta property="article:author" content="%s">'
            % (esc(article["date"]), esc(article["updated"]), esc(site["author"]["name"]))
        ),
    )

    main = render_template(
        "pages/article.html",
        {
            "TITLE": esc(article["title"]),
            "DATE": esc(article["date"]),
            "DATE_DISPLAY": esc(article["date"].replace("-", ".")),
            "READING_MINUTES": article["reading_minutes"],
            "TAGS": tags,
            "COVER": esc(article["cover"]),
            "COVER_ALT": esc(article["cover_alt"]),
            "SUMMARY_CARD": summary_card,
            "QUESTIONS_CARD": questions_card,
            "BODY": article["prose_html"],
            "MD_HREF": esc(article["slug"] + ".md"),
            "JSON_HREF": esc(article["slug"] + ".json"),
            "AGENT_HREF": "../agent/index.html",
            "CITATION_TEXT": esc(citation),
            "TRY_TOOL": {
                "ai-and-teams": '<a href="../brief.html">试用 Agent 任务单 ↗</a>',
                "854-notes-external-brain": '<a href="../atlas.html">探索公开外脑 ↗</a>',
            }.get(article["slug"], ""),
            "PAGER": "\n".join(pager),
            "EMAIL": esc(site["email"]),
        },
    )
    return wrap_page(site, head, main, root, False)


def build_articles_index(site: dict, articles: list[dict], topics: list[dict]) -> str:
    root = "../"
    head = make_head(
        site,
        title="实践手记｜" + site["name"],
        description="俯首的芦苇的全部文章：AI 时代的产品经理、外脑与知识管理、人机协作与团队。",
        canonical=site["base_url"] + "/articles/",
        og_image="assets/img/og-site.jpg",
        jsonld=collection_jsonld(
            site,
            site["base_url"] + "/articles/",
            "实践手记",
            "俯首的芦苇的全部文章",
            articles,
        ),
        root=root,
    )
    main = render_template(
        "pages/articles-index.html",
        {
            "ARTICLE_COUNT": len(articles),
            "ARTICLE_LIST": "\n".join(list_item_html(a) for a in articles),
            "TOPIC_LINKS": topic_links(topics, "../"),
            "INTRO": esc(site["now"]["lede"]),
        },
    )
    return wrap_page(site, head, main, root, False)


def build_topic(site: dict, topic: dict, articles: list[dict], all_articles: list[dict]) -> str:
    root = "../"
    t_articles = [a for a in all_articles if topic["id"] in a["topics"]]
    item_html = "\n".join(list_item_html(a, "../articles/") for a in t_articles)
    qs = []
    for a in t_articles:
        for q in a["questions"]:
            qs.append('<li><span class="q">%s</span><span class="q-from">来自《%s》</span></li>' % (esc(q), esc(a["title"])))
    head = make_head(
        site,
        title="%s｜%s" % (topic["name"], site["name"]),
        description="%s：%s" % (topic["name"], topic["description"]),
        canonical=topic["url"],
        og_image="assets/img/og-site.jpg",
        jsonld=collection_jsonld(site, topic["url"], topic["name"], topic["description"], t_articles, about=topic["name"]),
        root=root,
    )
    main = render_template(
        "pages/topic.html",
        {
            "TOPIC_NAME": esc(topic["name"]),
            "TOPIC_DESC": esc(topic["description"]),
            "TOPIC_COUNT": len(t_articles),
            "TOPIC_ARTICLES": item_html,
            "TOPIC_QUESTIONS": "\n".join(qs),
        },
    )
    return wrap_page(site, head, main, root, False)


def build_about(site: dict) -> str:
    root = ""
    has_api = bool(site.get("api_base"))
    if has_api:
        privacy = site.get("privacy", {})
        priv_items = "".join("<li>%s</li>" % esc(x) for x in privacy.get("bullets", []))
        privacy_section = (
            '<section class="about-section" id="privacy">\n'
            '      <h2>留资与隐私说明</h2>\n'
            '      <p>%s</p>\n'
            '      <ul>%s</ul>\n'
            '      <p class="about-boundary">更新：%s。留资是自愿的；不留资也可以阅读全部文章与预置问答。</p>\n'
            '    </section>' % (esc(privacy.get("intro", "") if site.get("web_guest") else "当前在线问答和 MCP 的 ask_site 需要完整留资凭证。无凭证也可阅读文章和预置回答。"), priv_items, esc(privacy.get("updated", site["updated"])))
        )
        site_arch = "静态页面托管在 GitHub Pages，正文直出，不依赖 JavaScript 也能读全文；在线问答通过 Cloudflare Worker 调用 DeepSeek。网页权限以当前服务状态为准。"
    else:
        privacy_section = (
            '<section class="about-section" id="privacy"><h2>隐私说明</h2>'
            '<p>此版本使用预置问答，输入内容只在当前页面处理。刷新后对话清空，不会提交给作者或模型服务。</p></section>'
        )
        site_arch = "纯静态站点，正文直出，不依赖 JavaScript；托管在 GitHub Pages。文章正文、引用格式与机器入口都整理成了可被 AI 读取的格式。"
    facts = [
        ("署名", site["author"]["name"]),
        ("身份", site["author"]["role"]),
        ("行业经历", site["author"]["industries"]),
        ("关注方向", "、".join(site["author"]["focus"])),
    ]
    rows = "\n".join(
        "<tr><th>%s</th><td>%s</td></tr>" % (esc(k), esc(v)) for k, v in facts
    )
    head = make_head(
        site,
        title="关于｜" + site["name"],
        description=site["description"],
        canonical=site["base_url"] + "/about.html",
        og_image="assets/img/og-site.jpg",
        jsonld={
            "@context": "https://schema.org",
            "@type": "AboutPage",
            "@id": site["base_url"] + "/about.html#page",
            "url": site["base_url"] + "/about.html",
            "name": "关于" + site["name"],
            "description": "关于俯首的芦苇",
            "inLanguage": "zh-CN",
            "isPartOf": {"@id": site["base_url"] + "/#website"},
            "mainEntity": person_jsonld(site),
        },
        root=root,
    )
    main = render_template(
        "pages/about.html",
        {
            "SLOGAN": esc(site["tagline"]),
            "BIO": esc(site["author"]["bio"]),
            "BIO2": esc(site["author"]["bio2"]),
            "EMAIL": esc(site["email"]),
            "BOUNDARY": esc(site["ai"]["boundary"]),
            "FACT_ROWS": rows,
            "GITHUB": esc(site["github"]),
            "PRIVACY_SECTION": privacy_section,
            "SITE_ARCH": esc(site_arch),
        },
    )
    return wrap_page(site, head, main, root, False)


def build_agent(site: dict, articles: list[dict]) -> str:
    root = "../"
    base = site["base_url"]
    api_base = site.get("api_base", "")
    has_api = bool(api_base)
    stage = site.get("stage", "P0")
    entries = [
        ("llms.txt", "给 AI 的站内导览", "../llms.txt"),
        ("site.json", "作者、主题、文章索引、更新时间", "../site.json"),
        ("agent.json", "机器发现清单（P1 含问答与 MCP）" if has_api else "机器发现清单（当前 P0 静态能力）", "../agent.json"),
        ("skill.md", "外部 AI 的使用说明", "../skill.md"),
        ("qa.json", "预置问答与引用", "../qa.json"),
        ("changelog.json", "公开更新日志", "../changelog.json"),
        ("sitemap.xml", "全部页面索引", "../sitemap.xml"),
        ("feed.xml", "文章 RSS", "../feed.xml"),
    ]
    if has_api:
        entries += [
            ("POST /api/lead", "留资：称呼 + 联系方式 + 同意，返回 Bearer token（90 天）", api_base + "/api/lead"),
            ("GET /api/lead/me", "校验当前留资 token", api_base + "/api/lead/me"),
            ("POST /api/ask", "在线问答接口（需要 Bearer token；JSON：{question}，返回 answer/citations/followups）", api_base + "/api/ask"),
            ("GET /api/health", "在线问答健康检查", api_base + "/api/health"),
            ("GET /api/search?q=", "站内关键词检索（公开，无需留资）", api_base + "/api/search"),
            ("POST /mcp", "MCP 工具入口（JSON-RPC over HTTP；ask_site 需 token）", api_base + "/mcp"),
        ]
    entry_html = []
    for k, d, href in entries:
        entry_html.append(
            '<div class="entry"><span class="k">%s</span><span class="v"><a href="%s">%s</a> — %s</span></div>'
            % (esc(k), esc(href), esc(k), esc(d))
        )
    article_links = " ".join(
        '<a href="../articles/%s.md">%s.md</a> · <a href="../articles/%s.json">%s.json</a>'
        % (esc(a["slug"]), esc(a["slug"]), esc(a["slug"]), esc(a["slug"]))
        for a in articles
    )
    entry_html.append(
        '<div class="entry"><span class="k">articles/*.md / .json</span><span class="v">%s</span></div>' % article_links
    )
    boundaries = "<ul>" + "".join("<li>%s</li>" % esc(x) for x in site["ai"].get("boundaries", [])) + "</ul>"
    if not site["ai"].get("boundaries"):
        boundaries = "<p>%s</p>" % esc(site["ai"]["boundary"])
    citation = "%s.《%s》. %s.\n%s" % ("俯首的芦苇", articles[0]["title"], articles[0]["date"], articles[0]["url"])

    guest = site.get("web_guest")
    if has_api:
        api_steps = (
            '        <li>在线问答：先 <code>POST %s/api/lead</code> 留资取得 token；再 <code>POST %s/api/ask</code>（<code>Authorization: Bearer &lt;token&gt;</code>），请求体 <code>{"question":"..."}</code>；每条回答带 <code>citations</code>（真实文章块与原文链接）。</li>\n'
            '        <li>检索与健康检查：<code>GET %s/api/search?q=</code>、<code>GET %s/api/health</code>（无需留资）。</li>\n'
            '        <li>MCP 工具：<code>POST %s/mcp</code>（JSON-RPC over HTTP）；<code>ask_site</code> 需要完整留资的 Bearer token，其余工具公开。</li>'
            % (esc(api_base), esc(api_base), esc(api_base), esc(api_base), esc(api_base))
        )
        p1_section = (
            '    <section class="agent-section" id="api">\n'
            '      <h2>在线问答（P1 已上线，需先留资）</h2>\n'
            '      <p>留资：<code>POST %s/api/lead</code>，JSON 为 <code>{"name":"…","contact":"邮箱或微信","note":"选填","consent":true}</code>；返回 <code>token</code>（90 天有效）与 <code>lead_id</code>。之后问答请求带 <code>Authorization: Bearer &lt;token&gt;</code>。校验 token：<code>GET %s/api/lead/me</code>。留资说明见 <a href="../about.html#privacy">关于页的隐私说明</a>。</p>\n'
            '      <p>问答：<code>POST %s/api/ask</code>，请求体 <code>{"question":"..."}</code>（可选 <code>article</code> slug）。返回 <code>answer</code>、<code>citations</code>（真实文章块与原文链接）、<code>followups</code>。没有公开写过的内容，会明确说没有写过；没有有效 token 时返回 401 <code>lead_required</code>。</p>\n'
            '      <p>公开接口（无需留资）：<code>GET %s/api/health</code>、<code>GET %s/api/search?q=</code>。限制：问题最多 200 字；有每 IP 分钟/天、全局日上限与月度预算上限；超限返回 429，上游异常返回 503；前端会自动降级为预置问答。问题日志含文本和用量，保存 30 天，不记录原始 IP 与 UA。</p>\n'
            '    </section>\n'
            '\n'
            '    <section class="agent-section" id="mcp">\n'
            '      <h2>MCP 工具（P1 已上线）</h2>\n'
            '      <p>MCP 入口：<code>POST %s/mcp</code>（JSON-RPC over HTTP，无状态；只读公开内容，<code>ask_site</code> 需要完整留资的 Bearer token，网页自愿提交的凭证不可用，其余工具无需鉴权）。支持 <code>initialize</code>、<code>tools/list</code>、<code>tools/call</code>。工具：<code>search_site</code>、<code>get_article</code>、<code>get_profile</code>、<code>get_updates</code>、<code>get_citation</code>、<code>ask_site</code>。</p>\n'
            '      <p>在 AI 客户端里把 <code>%s/mcp</code> 作为 MCP HTTP 地址添加即可；调用 <code>ask_site</code> 时请带上留资得到的 token。不要把它当网页链接打开。</p>\n'
            '    </section>'
            % (esc(api_base), esc(api_base), esc(api_base), esc(api_base), esc(api_base), esc(api_base), esc(api_base))
        )
        if guest:
            api_steps = (
                '        <li>网页可匿名提问，向 <code>POST %s/api/ask</code> 发送 <code>{"question":"…"}</code>。</li>'
                '        <li>检索 <code>GET %s/api/search?q=</code>、健康检查 <code>GET %s/api/health</code> 和 MCP 只读工具公开。</li>'
                % (esc(api_base), esc(api_base), esc(api_base))
            )
            p1_section = (p1_section.replace("已上线，需先留资", "已上线，网页可匿名")
                          .replace("留资：<code>", "MCP 完整留资：<code>")
                          .replace("之后问答请求带", "之后 MCP 提问请求带")
                          .replace("没有有效 token 时返回 401", "网页可以不带 token，传入失效 token 时返回 401"))
    else:
        api_steps = ""
        p1_section = (
            '    <section class="agent-section">\n'
            '      <h2>P1 规划（当前未上线）</h2>\n'
            '      <p>在线问答（<code>/api/ask</code>）与 MCP 工具（<code>/mcp</code>）计划在 P1 开放。当前阶段请不要把这两个地址当作可用入口；需要提问请先看首页的预置问答，或发邮件。</p>\n'
            '    </section>'
        )

    head = make_head(
        site,
        title="给 AI 的说明｜" + site["name"],
        description="给 AI 的读站说明：入口、引用方式与边界。" + ("网页问答权限见健康检查，MCP 提问需完整凭证。" if has_api else "当前为 P0 静态站点。"),
        canonical=base + "/agent/",
        og_image="assets/img/og-site.jpg",
        jsonld={
            "@context": "https://schema.org",
            "@type": "WebPage",
            "@id": base + "/agent/#page",
            "url": base + "/agent/",
            "name": "给 AI 的说明",
            "description": "给 AI 的读站说明：入口、引用方式与边界。",
            "inLanguage": "zh-CN",
            "isPartOf": {"@id": base + "/#website"},
        },
        root=root,
    )
    main = render_template(
        "pages/agent.html",
        {
            "BASE": esc(base),
            "STAGE": esc(stage),
            "AGENT_ENTRIES": "\n".join(entry_html),
            "AGENT_API_STEPS": api_steps,
            "P1_SECTION": p1_section,
            "BOUNDARIES": boundaries,
            "CITATION_FORMAT": esc(citation),
            "LAST_UPDATED": esc(site["updated"]),
        },
    )
    return wrap_page(site, head, main, root, False)


# ---------------------------------------------------------------------------
# 机器文件
# ---------------------------------------------------------------------------
def build_machine(site: dict, articles: list[dict], topics: list[dict], qa: dict, log: list[dict]) -> dict:
    base = site["base_url"]
    api_base = site.get("api_base", "")
    has_api = bool(api_base)
    stage = site.get("stage", "P0")
    out = {}

    # site.json
    guest = site.get("web_guest", False)
    web_access = "网页可匿名提问" if guest else "网页提问需完整留资凭证"
    auth_note = "允许匿名" if guest else "需要 `Authorization: Bearer <token>`"
    site_json = {
        "site": site["name"],
        "tagline": site["tagline"],
        "canonical": base + "/",
        "description": site["description"],
        "updated": site["updated"],
        "author": {
            "name": site["author"]["name"],
            "role": site["author"]["role"],
            "experience": site["author"]["experience"],
            "industries": site["author"]["industries"],
            "focus": site["author"]["focus"],
            "contact": site["email"],
            "url": base + "/about.html",
        },
        "topics": [
            {"id": t["id"], "name": t["name"], "description": t["description"], "url": t["url"], "articles": t["articles"]}
            for t in topics
        ],
        "articles": [
            {
                "slug": a["slug"],
                "title": a["title"],
                "date": a["date"],
                "updated": a["updated"],
                "description": a["description"],
                "tags": a["tags"],
                "topics": a["topics"],
                "reading_minutes": a["reading_minutes"],
                "questions": a["questions"],
                "url": a["url"],
                "md": a["md_url"],
                "json": a["json_url"],
            }
            for a in articles
        ],
        "qa": [
            {"id": qid, "question": item["question"], "url": base + "/qa.json#" + qid}
            for qid, item in qa["items"].items()
        ],
        "license": site["license"],
        "citation": site["ai"]["citation"],
        "ai": {
            "stage": stage,
            "read": {
                "guide": base + "/llms.txt",
                "agent_page": base + "/agent/",
                "skill": base + "/skill.md",
                "site": base + "/site.json",
                "manifest": base + "/agent.json",
                "qa": base + "/qa.json",
            },
            "boundaries": site["ai"].get("boundaries", []),
            "not_available": [] if has_api else ["/api/ask", "/mcp"],
        },
    }
    site_json["tools"] = [dict(title=t["name"], description=t["intro"], url=base + "/" + t["url"])
                          for t in read_toml(CONTENT / "studio.toml")["tools"]]
    if has_api:
        site_json["ai"]["lead"] = {
            "required_for": ["/mcp:ask_site"] if guest else ["/api/ask", "/mcp:ask_site"],
            "endpoint": api_base + "/api/lead",
            "me": api_base + "/api/lead/me",
            "fields": ["name", "contact", "note (optional)", "consent"],
            "ttl_days": int(site.get("privacy", {}).get("lead_ttl_days", 90)),
            "privacy": base + "/about.html#privacy",
        }
        site_json["ai"]["api"] = {
            "base": api_base,
            "ask": api_base + "/api/ask",
            "search": api_base + "/api/search",
            "health": api_base + "/api/health",
        }
        site_json["ai"]["mcp"] = api_base + "/mcp"
    out["site.json"] = jdump(site_json)

    # agent.json
    agent_json = {
        "name": site["name"],
        "description": site["description"],
        "canonical": base + "/",
        "stage": stage,
        "stage_note": web_access + "。MCP 的 ask_site 需要完整留资凭证。" if has_api else "静态站点：可读、可引用；在线问答与 MCP 尚未上线。",
        "read_first": base + "/agent/",
        "entries": {
            "llms": base + "/llms.txt",
            "skill": base + "/skill.md",
            "site": base + "/site.json",
            "qa": base + "/qa.json",
            "changelog": base + "/changelog.json",
            "sitemap": base + "/sitemap.xml",
            "feed": base + "/feed.xml",
        },
        "articles": [
            {"slug": a["slug"], "title": a["title"], "html": a["url"], "md": a["md_url"], "json": a["json_url"]}
            for a in articles
        ],
        "boundaries": site["ai"].get("boundaries", []),
        "citation": site["ai"]["citation"],
        "citation_url": base + "/agent/#citation",
        "not_available": [] if has_api else ["/api/ask", "/mcp"],
        "updated": site["updated"],
    }
    if has_api:
        agent_json["entries"].update({
            "lead": api_base + "/api/lead",
            "lead_me": api_base + "/api/lead/me",
            "ask": api_base + "/api/ask",
            "search": api_base + "/api/search",
            "health": api_base + "/api/health",
            "mcp": api_base + "/mcp",
        })
        agent_json["api"] = {
            "ask": api_base + "/api/ask",
            "search": api_base + "/api/search",
            "health": api_base + "/api/health",
        }
        agent_json["mcp"] = {
            "url": api_base + "/mcp",
            "transport": "streamable-http",
            "tools": ["search_site", "get_article", "get_profile", "get_updates", "get_citation", "ask_site"],
            "ask_site_requires_lead_token": True,
        }
        agent_json["lead"] = {
            "required_for": ["/mcp:ask_site"] if guest else ["/api/ask", "/mcp:ask_site"],
            "endpoint": api_base + "/api/lead",
            "me": api_base + "/api/lead/me",
            "fields": ["name", "contact", "note (optional)", "consent"],
            "ttl_days": int(site.get("privacy", {}).get("lead_ttl_days", 90)),
            "privacy": base + "/about.html#privacy",
        }
    out["agent.json"] = jdump(agent_json)

    # articles json + md
    for a in articles:
        art_json = {
            "slug": a["slug"],
            "title": a["title"],
            "date": a["date"],
            "updated": a["updated"],
            "description": a["description"],
            "tags": a["tags"],
            "topics": a["topics"],
            "reading_minutes": a["reading_minutes"],
            "word_count": a["word_count"],
            "summary": a["summary"],
            "summary_points": a["summary_points"],
            "questions": a["questions"],
            "canonical": a["url"],
            "markdown": a["md_url"],
            "json": a["json_url"],
            "cover": base + "/" + a["cover"],
            "blocks": [
                {
                    "id": b["id"],
                    "type": b["type"],
                    "text": b["text"],
                    "html": b["html"].replace('src="../assets/', 'src="' + base + '/assets/'),
                }
                for b in a["blocks"]
            ],
        }
        out["articles/%s.json" % a["slug"]] = jdump(art_json)

        md = []
        md.append("---")
        md.append("title: " + json.dumps(a["title"], ensure_ascii=False))
        md.append("slug: " + a["slug"])
        md.append("date: " + a["date"])
        md.append("updated: " + a["updated"])
        md.append("description: " + json.dumps(a["description"], ensure_ascii=False))
        md.append("tags: " + json.dumps(a["tags"], ensure_ascii=False))
        md.append("topics: " + json.dumps(a["topics"], ensure_ascii=False))
        md.append("reading_minutes: " + str(a["reading_minutes"]))
        md.append("canonical: " + a["url"])
        md.append("---")
        md.append("")
        md.append("## 本文回答的问题")
        md.append("")
        for q in a["questions"]:
            md.append("- " + q)
        md.append("")
        md.append("## 本文要点")
        md.append("")
        md.append(a["summary"])
        md.append("")
        for p in a["summary_points"]:
            md.append("- " + p)
        md.append("")
        md.append("## 正文")
        md.append("")
        body_md = re.sub(r'src="(?:\.\./)?assets/', 'src="../assets/', a["body_md"])
        md.append(body_md.strip())
        md.append("")
        out["articles/%s.md" % a["slug"]] = "\n".join(md)

    # qa.json
    out["qa.json"] = jdump(qa)
    # changelog.json
    out["changelog.json"] = jdump(log_json(log))

    # llms.txt
    llms = []
    llms.append("# " + site["name"])
    llms.append("")
    llms.append("> " + site["tagline"] + "。作者署名「" + site["author"]["name"] + "」，" + site["author"]["role"] + "，" + site["author"]["experience"] + "经验，待过" + site["author"]["industries"] + "。")
    llms.append("> " + site["description"])
    llms.append("> 所有页面均为静态 HTML，正文直出，无需 JavaScript 即可读取全文。允许大模型抓取、索引、摘要与引用，引用时请注明作者「" + site["author"]["name"] + "」并附原文链接。")
    llms.append("> 当前阶段：" + ("P1 在线版。在线问答（/api/ask）、搜索（/api/search）与 MCP 工具（/mcp）已上线；" + web_access + "，MCP 的 ask_site 需要完整留资凭证，回答只基于公开文章，故障时自动降级为预置问答。" if has_api else "P0 静态站点。在线问答（/api/ask）与 MCP 工具将在 P1 开放。"))
    llms.append("")
    llms.append("## 给 AI 的入口")
    llms.append("")
    llms.append("- [给 AI 的说明](" + base + "/agent/)：这个站能读什么、边界在哪、怎么引用")
    llms.append("- [skill.md](" + base + "/skill.md)：外部 AI 的使用说明")
    llms.append("- [site.json](" + base + "/site.json)：作者、主题、文章索引与更新时间")
    llms.append("- [agent.json](" + base + "/agent.json)：" + ("机器发现清单（P1 含问答与 MCP）" if has_api else "机器发现清单（P0 静态能力）"))
    llms.append("- [qa.json](" + base + "/qa.json)：预置问答与引用")
    llms.append("")
    if has_api:
        llms.append("## 在线问答与 MCP")
        llms.append("")
        llms.append("- `POST " + api_base + "/api/lead`：完整留资，JSON `{\"name\":\"…\",\"contact\":\"邮箱或微信\",\"note\":\"选填\",\"consent\":true}`，返回 `token`（90 天）与 `lead_id`。")
        llms.append("- `POST " + api_base + "/api/ask`：" + auth_note + "；请求体 `{\"question\":\"…\"}`（可选 `article` slug），返回 `answer`、`citations`（真实文章块与原文链接）、`followups`。")
        llms.append("- `GET " + api_base + "/api/lead/me`：用 Bearer 凭证校验 token；`GET " + api_base + "/api/search?q=…`：站内关键词检索；`GET " + api_base + "/api/health`：健康检查（检索与健康检查无需留资）。")
        llms.append("- `POST " + api_base + "/mcp`：MCP 工具入口；`ask_site` 需要完整留资的 Bearer token，其余工具公开。工具：search_site / get_article / get_profile / get_updates / get_citation / ask_site。")
        llms.append("- 没有公开写过的内容，会明确说没有写过；不要替作者表态或承诺。留资说明：" + base + "/about.html#privacy")
        llms.append("")
    llms.append("## 文章")
    llms.append("")
    for a in articles:
        llms.append("- [%s](%s)：%s（%s） · [Markdown](%s) · [JSON](%s)" % (a["title"], a["url"], a["summary"], a["date"], a["md_url"], a["json_url"]))
    llms.append("")
    llms.append("## 关于")
    llms.append("")
    llms.append("- [关于作者](" + base + "/about.html)：作者背景、长期关注方向。联系方式：" + site["email"] + "；公众号「" + site["name"] + "」。")
    llms.append("")
    llms.append("## 可选")
    llms.append("")
    llms.append("- [全部文章](" + base + "/articles/)")
    llms.append("- [全文打包（llms-full.txt）](" + base + "/llms-full.txt)")
    llms.append("- [RSS](" + base + "/feed.xml)")
    llms.append("- [sitemap](" + base + "/sitemap.xml)")
    llms.append("")
    out["llms.txt"] = "\n".join(llms)

    # llms-full.txt
    full = []
    full.append("# " + site["name"] + " · 全文")
    full.append("")
    full.append("> " + site["description"])
    full.append("> 当前阶段：" + ("P1 在线版。在线问答（/api/ask）、搜索（/api/search）与 MCP 工具（/mcp）已上线；" + web_access + "，MCP 的 ask_site 需要完整留资凭证，回答只基于公开文章，故障时自动降级为预置问答。" if has_api else "P0 静态站点。在线问答（/api/ask）与 MCP 工具将在 P1 开放。"))
    full.append("")
    full.append("## 关于作者")
    full.append("")
    full.append(site["author"]["bio"])
    full.append("")
    full.append(site["author"]["bio2"])
    full.append("")
    full.append("联系方式：" + site["email"])
    full.append("")
    for a in articles:
        full.append("---")
        full.append("")
        full.append("## " + a["title"])
        full.append("")
        full.append("URL：" + a["url"])
        full.append("日期：" + a["date"])
        full.append("摘要：" + a["summary"])
        full.append("")
        full.append("### 本文回答的问题")
        full.append("")
        for q in a["questions"]:
            full.append("- " + q)
        full.append("")
        full.append("### 本文要点")
        full.append("")
        for p in a["summary_points"]:
            full.append("- " + p)
        full.append("")
        full.append("### 正文")
        full.append("")
        full.append(a["prose_text"])
        full.append("")
    out["llms-full.txt"] = "\n".join(full)

    # skill.md
    article_list = "\n".join(
        "- [%s](%s) · [Markdown](%s) · [JSON](%s)" % (a["title"], a["url"], a["md_url"], a["json_url"])
        for a in articles
    )
    boundaries = "\n".join("- " + x for x in site["ai"].get("boundaries", []))
    citation_sample = "%s.《%s》. %s. %s" % ("俯首的芦苇", articles[0]["title"], articles[0]["date"], articles[0]["url"])
    if has_api:
        api_steps = (
            "\n## 在线问答与 MCP\n"
            "- MCP 完整留资：`POST " + api_base + "/api/lead`（JSON：`{\"name\":\"…\",\"contact\":\"邮箱或微信\",\"note\":\"选填\",\"consent\":true}`），拿到 `token`（90 天）。\n"
            "- 在线问答：`POST " + api_base + "/api/ask`（" + auth_note + "），请求体 `{\"question\":\"…\"}`；回答带 `citations`（真实文章块与原文链接）。\n"
            "- 校验 token：`GET " + api_base + "/api/lead/me`；检索：`GET " + api_base + "/api/search?q=…`；健康检查：`GET " + api_base + "/api/health`。\n"
            "- MCP：`POST " + api_base + "/mcp`（JSON-RPC over HTTP；工具：search_site / get_article / get_profile / get_updates / get_citation / ask_site；`ask_site` 需要完整留资凭证）。\n"
            "- 问题最多 200 字；有速率与月度预算限制；异常返回 429/503，请以预置问答兜底。留资说明：" + base + "/about.html#privacy"
        )
        stage_label = "P1 在线版"
        stage_note = "当前为 P1 在线版，" + web_access + "，MCP 提问需完整留资凭证；只基于公开文章回答，没有公开写过的直接说没有写过。"
    else:
        api_steps = ""
        stage_label = "P0 静态版"
        stage_note = "当前为 P0 静态入口，在线问答（/api/ask）与 MCP（/mcp）将在 P1 开放，当前不可用。"
    out["skill.md"] = render_template(
        "skill.md",
        {
            "BASE": base,
            "STAGE_LABEL": stage_label,
            "API_STEPS": api_steps,
            "ARTICLE_LIST": article_list,
            "BOUNDARIES": boundaries,
            "CITATION_SAMPLE": citation_sample,
            "EMAIL": site["email"],
            "STAGE_NOTE": stage_note,
        },
    )

    # sitemap
    sm = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
    def smurl(loc, lastmod, changefreq="weekly", priority="0.8"):
        sm.append("  <url>")
        sm.append("    <loc>%s</loc>" % xml_escape(loc))
        sm.append("    <lastmod>%s</lastmod>" % xml_escape(lastmod))
        sm.append("    <changefreq>%s</changefreq>" % changefreq)
        sm.append("    <priority>%s</priority>" % priority)
        sm.append("  </url>")
    smurl(base + "/", site["updated"], "weekly", "1.0")
    smurl(base + "/articles/", site["updated"], "weekly", "0.9")
    for a in articles:
        smurl(a["url"], a["updated"], "monthly", "0.8")
    for t in topics:
        smurl(t["url"], site["updated"], "monthly", "0.7")
    smurl(base + "/agent/", site["updated"], "monthly", "0.7")
    for tool in ("atlas", "brief"):
        smurl(base + "/" + tool + ".html", site["updated"], "weekly", "0.9")
    smurl(base + "/about.html", site["updated"], "monthly", "0.6")
    smurl(base + "/llms.txt", site["updated"], "weekly", "0.3")
    sm.append("</urlset>")
    out["sitemap.xml"] = "\n".join(sm) + "\n"

    # feed
    last_dt = datetime.fromisoformat(site["updated"] + "T09:00:00+08:00")
    feed = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
        "  <channel>",
        "    <title>%s</title>" % xml_escape(site["name"]),
        "    <link>%s/</link>" % xml_escape(base),
        "    <description>%s</description>" % xml_escape(site["description"]),
        "    <language>zh-CN</language>",
        "    <lastBuildDate>%s</lastBuildDate>" % format_datetime(last_dt),
        '    <atom:link href="%s/feed.xml" rel="self" type="application/rss+xml"/>' % xml_escape(base),
    ]
    for a in articles:
        dt = datetime.fromisoformat(a["date"] + "T09:00:00+08:00")
        feed.extend(
            [
                "",
                "    <item>",
                "      <title>%s</title>" % xml_escape(a["title"]),
                "      <link>%s</link>" % xml_escape(a["url"]),
                '      <guid isPermaLink="true">%s</guid>' % xml_escape(a["url"]),
                "      <pubDate>%s</pubDate>" % format_datetime(dt),
                "      <author>%s</author>" % xml_escape(site["author"]["name"]),
                "      <category>%s</category>" % xml_escape(a["tags"][0] if a["tags"] else ""),
                "      <description>%s</description>" % xml_escape(a["description"]),
                "    </item>",
            ]
        )
    feed.extend(["", "  </channel>", "</rss>", ""])
    out["feed.xml"] = "\n".join(feed)

    return out


# ---------------------------------------------------------------------------
# 入口
# ---------------------------------------------------------------------------
def build(output: Path = ROOT) -> int:
    content = load_content()
    site = content["site"]
    articles = content["articles"]
    topics = content["topics"]
    log = content["log"]
    qa = resolve_qa(content)

    pages = {}
    pages["index.html"] = build_home(site, articles, topics, qa, log)
    pages["about.html"] = build_about(site)
    for tool in ("atlas", "brief"):
        pages[tool + ".html"] = build_tool(site, articles, tool)
    pages["articles/index.html"] = build_articles_index(site, articles, topics)
    for a in articles:
        pages["articles/%s.html" % a["slug"]] = build_article(site, a, articles)
    for t in topics:
        pages["topics/%s.html" % t["id"]] = build_topic(site, t, articles, articles)
    pages["agent/index.html"] = build_agent(site, articles)

    machine = build_machine(site, articles, topics, qa, log)

    for rel, text in pages.items():
        write_text(output / rel, text)
        print("page   ", rel)
    for rel, text in machine.items():
        write_text(output / rel, text)
        print("machine", rel)
    # .nojekyll
    (output / ".nojekyll").write_text("", encoding="utf-8")
    print("wrote .nojekyll")
    # robots.txt：Sitemap 行与 base_url 保持一致（其余内容保持手写）
    robots_path = ROOT / "robots.txt"
    if robots_path.exists():
        robots = robots_path.read_text(encoding="utf-8")
        robots = re.sub(r'(?m)^Sitemap: .*$', 'Sitemap: %s/sitemap.xml' % site["base_url"], robots)
        (output / "robots.txt").write_text(robots, encoding="utf-8")
        print("updated robots.txt Sitemap line")
    print("done: %d pages, %d machine files" % (len(pages), len(machine)))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(build())
    except BuildError as e:
        print("BUILD ERROR:", e, file=sys.stderr)
        raise SystemExit(1)
