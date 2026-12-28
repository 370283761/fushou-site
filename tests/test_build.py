# -*- coding: utf-8 -*-
import copy
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))
import build as B  # noqa: E402


class BuildContentTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.content = B.load_content()
        cls.site = cls.content["site"]
        cls.articles = cls.content["articles"]
        cls.by_slug = {a["slug"]: a for a in cls.articles}
        cls.qa = B.resolve_qa(cls.content)
        cls.fixture = json.loads((ROOT / "tests" / "fixtures" / "legacy-articles.json").read_text(encoding="utf-8"))

    def test_articles_and_order(self):
        self.assertEqual(
            [a["slug"] for a in self.articles],
            ["ai-efficiency-then-what", "programmer-startup-mindset", "pm-ai-builder", "ai-and-teams",
             "record-and-participate", "854-notes-external-brain"],
        )
        self.assertEqual(len(self.content["topics"]), 3)
        self.assertEqual(len(self.qa["items"]), 4)

    def test_plain_markdown_table_preserves_structure_and_escapes_cells(self):
        blocks, html = B.parse_body(
            "甲 | 乙是段落。\n\n"
            "| 甲 | 乙 |\n下一行没有对齐标记。\n\n"
            "| | <前&后> | 之后 |\n"
            "|---|---:|---:|\n"
            "| 服务成本 | 8000 元 | 3000 元 |\n\n"
            "结束。"
        )
        self.assertEqual([b["id"] for b in blocks], ["p-1", "p-2", "fig-1", "p-3"])
        self.assertIn("甲 | 乙是段落。", html)
        self.assertIn("| 甲 | 乙 | 下一行没有对齐标记。", html)
        self.assertIn('<thead>\n<tr><td></td><th scope="col" class="align-right">'
                      '&lt;前&amp;后&gt;</th><th scope="col" class="align-right">之后</th></tr>', html)
        self.assertIn('<tbody>\n<tr><th scope="row">服务成本</th><td class="align-right">'
                      '8000 元</td><td class="align-right">3000 元</td></tr>', html)
        self.assertEqual(blocks[2]["text"], "<前&后> 之后 服务成本 8000 元 3000 元")

    def test_markdown_table_rejects_mismatched_row_width(self):
        with self.assertRaisesRegex(B.BuildError, "表格数据与表头的列数不一致"):
            B.parse_body("| 甲 | 乙 |\n|---|---:|\n| 数据 |")

    def test_access_policy_and_machine_files(self):
        for guest in (True, False):
            site = dict(self.site, api_base="http://127.0.0.1:8788", stage="P1", has_api=True, web_guest=guest)
            files = B.build_machine(site, self.articles, self.content["topics"], self.qa, self.content["log"])
            policy = ["/mcp:ask_site"] if guest else ["/api/ask", "/mcp:ask_site"]
            agent = json.loads(files["agent.json"])
            self.assertEqual(agent["lead"]["required_for"], policy)
            self.assertEqual(json.loads(files["site.json"])["ai"]["lead"]["required_for"], policy)
            self.assertTrue(agent["mcp"]["ask_site_requires_lead_token"])
            self.assertEqual("网页可以匿名提问" in B.build_about(site), guest)
            self.assertEqual("允许匿名" in files["skill.md"], guest)
            self.assertEqual("网页可匿名" in B.build_agent(site,self.articles), guest)

    def test_studio_sources(self):
        home = B.studio_home(self.site, self.articles)
        atlas = B.build_tool(self.site, self.articles, "atlas")
        self.assertIn(self.site["tagline"] + "。", home)
        self.assertIn(self.site["tagline"] + "。", B.build_about(self.site))
        self.assertEqual(home.count('data-work="tool"'), 3)
        self.assertEqual(home.count('data-work="note"'), len(self.articles))
        groups = B.atlas_groups(self.articles)
        total = sum(g["count"] for g in groups)
        self.assertEqual(atlas.count('class="fragment"'), total)
        self.assertIn(f"{total} 个段落", home)
        self.assertEqual(home.count('class="star"'), 4)
        labels = B.read_toml(B.CONTENT / "studio.toml")["labels"]
        for group in sorted(groups, key=lambda g: g["slug"] not in labels)[:4]:
            self.assertIn(f'html#{group["slug"]}"', home)
        for group in groups:
            self.assertIn(f'articles/{group["slug"]}.html"', home)
            for block in group["blocks"]:
                link = f'href="articles/{group["slug"]}.html#{block["id"]}"'
                self.assertEqual(atlas.count(link), 1)
        unsafe = copy.deepcopy(self.articles)
        first = next(b for b in unsafe[0]["blocks"] if b["type"] == "paragraph")
        first["text"] = "</script><b>"
        self.assertNotIn("</script><b>", B.studio_home(self.site, unsafe))

    def test_night_welcome(self):
        page = B.build_home(self.site, self.articles, self.content["topics"], self.qa, self.content["log"])
        self.assertEqual(page.count('class="prompt-btn"'), 3)
        self.assertIn('<h1>在。想问什么？</h1>', page)
        self.assertIn('id="answer" aria-live="polite"></div>', page)
        self.assertLess(page.index('id="ask-input"'), page.index('class="prompt-btn"'))
        self.assertIn('<noscript>', page)
        self.assertIn('href="articles/index.html"', page)
        self.assertNotIn('id="hero-title"', page)
        self.assertIn('href="about.html#privacy"', page)

    def test_identity_and_privacy_in_both_modes(self):
        self.assertEqual(self.site["author"]["role"], "AI 探索者")
        for api in ("", "http://127.0.0.1:8788"):
            page = B.build_about(dict(self.site, api_base=api))
            self.assertIn('id="privacy"', page)
            self.assertIn("产品总监", page)
            self.assertIn("mailto:" + self.site["email"], page)
            self.assertIn("wechat-qr.png", page)

    def test_real_works_and_relative_navigation(self):
        archive = B.build_articles_index(self.site, self.articles, self.content["topics"])
        self.assertIn("<h1>实践手记</h1>", archive)
        positions = []
        for article in self.articles:
            positions.append(archive.index('href="' + article["slug"] + '.html"'))
            page = B.build_article(self.site, article, self.articles)
            self.assertIn('src="../' + article["cover"] + '"', page)
            self.assertIn('href="../index.html#ask"', page)
            self.assertIn('href="../articles/index.html"', page)
            self.assertIn('href="' + article["slug"] + '.md"', page)
        self.assertEqual(positions, sorted(positions))

    def test_article_prose_matches_legacy_baseline(self):
        for slug, exp in self.fixture.items():
            with self.subTest(slug=slug):
                self.assertEqual(self.by_slug[slug]["prose_text"], exp["prose_text"])
                self.assertEqual(self.by_slug[slug]["title"], exp["title"])
                self.assertEqual(self.by_slug[slug]["date"], exp["date"])

    def test_summary_card_rendering_matches_baseline(self):
        for slug, exp in self.fixture.items():
            a = self.by_slug[slug]
            html = "<h2>本文要点</h2>\n<p>%s</p>\n<ul>\n%s\n</ul>" % (
                B.esc(a["summary"]),
                "\n".join("<li>%s</li>" % B.esc(x) for x in a["summary_points"]),
            )
            self.assertEqual(B.norm_text(B.strip_tags(html)), exp["summary_text"], slug)

    def test_block_ids_are_unique_and_stable(self):
        for a in self.articles:
            ids = [b["id"] for b in a["blocks"]]
            self.assertEqual(len(ids), len(set(ids)), a["slug"])
            for i, b in enumerate(a["blocks"]):
                self.assertRegex(b["id"], r"^(p|s|ul|bq|fig)-\d+$")
                self.assertTrue(b["text"])
        # 854 有一组列表和 6 个 H2；pm 有一张 figure
        self.assertTrue(any(b["id"] == "ul-1" for b in self.by_slug["854-notes-external-brain"]["blocks"]))
        self.assertTrue(any(b["id"] == "fig-1" for b in self.by_slug["pm-ai-builder"]["blocks"]))

    def test_qa_citations_resolve_to_real_blocks(self):
        for qid, item in self.qa["items"].items():
            with self.subTest(qid=qid):
                self.assertEqual(item["badge"], "预置问答")
                self.assertTrue(item["citations"], "should have citations")
                for c in item["citations"]:
                    art = self.by_slug[c["article"]]
                    blocks = {b["id"]: b for b in art["blocks"]}
                    self.assertIn(c["block"], blocks)
                    self.assertIn(B.norm_text(c["quote"]), B.norm_text(blocks[c["block"]]["text"]))
                    self.assertTrue(c["url"].startswith(art["url"] + "#" + c["block"]))
                for p in item["paragraphs"]:
                    for n in __import__("re").findall(r"\[(\d+)\]", p):
                        self.assertTrue(1 <= int(n) <= len(item["citations"]))
                for f in item["followups"]:
                    self.assertIn(f["key"], self.qa["items"])

    def test_fallback_is_honest_for_stage(self):
        fb = self.qa["fallback"]
        self.assertEqual(fb["citations"], [])
        text = " ".join(fb["paragraphs"])
        self.assertIn(self.site["email"], text)
        if self.site.get("api_base"):
            # P1：在线问答不可用时的预置兜底
            self.assertIn("在线问答暂时也没有给出回答", text)
            self.assertIn("回退到预置问答", fb["foot"])
        else:
            # P0：还没有在线问答
            self.assertIn("P1", text)
            self.assertIn("P1 开放", fb["foot"])

    def test_bad_citation_fails_build(self):
        bad = copy.deepcopy(self.content)
        bad["qa_raw"] = [{
            "id": "qx", "question": "x", "keywords": [],
            "paragraphs": ["测试[1]"],
            "citations": [{"article": "pm-ai-builder", "section": "x", "quote": "这句话在文章里不存在"}],
        }]
        with self.assertRaises(B.BuildError):
            B.resolve_qa(bad)

    def test_bad_followup_fails_build(self):
        bad = copy.deepcopy(self.content)
        bad["qa_raw"] = [{
            "id": "qx", "question": "x", "keywords": [],
            "paragraphs": ["测试"],
            "followups": ["no-such-key"],
            "citations": [],
        }]
        with self.assertRaises(B.BuildError):
            B.resolve_qa(bad)


class MarkdownParserTests(unittest.TestCase):
    def test_block_types_and_ids(self):
        md = "## 标题\n\n第一段 **加粗** 内容。\n\n---\n\n- 甲\n- 乙\n\n> 引用句\n\n![alt 文本](assets/img/a.jpg \"说明\")\n"
        blocks, html = B.parse_body(md)
        self.assertEqual([b["id"] for b in blocks], ["s-1", "p-1", "ul-1", "bq-1", "fig-1"])
        self.assertIn('<h2 id="s-1">标题</h2>', html)
        self.assertIn("<strong>加粗</strong>", html)
        self.assertIn("<hr>", html)
        self.assertIn('<ul id="ul-1">', html)
        self.assertIn("<li>甲</li>", html)
        self.assertIn("<blockquote", html)
        self.assertIn('src="../assets/img/a.jpg"', html)

    def test_inline_escaping_and_links(self):
        self.assertEqual(B.render_inline("a < b & **粗** [链](https://e.com)"), 'a &lt; b &amp; <strong>粗</strong> <a href="https://e.com">链</a>')
        self.assertEqual(B.inline_plain("a < b & **粗**"), "a < b & 粗")

    def test_figure_path_normalized(self):
        self.assertEqual(B.normalize_figure('<figure><img src="../assets/img/x.jpg"></figure>'), '<figure><img src="../assets/img/x.jpg"></figure>')
        self.assertEqual(B.normalize_figure('<figure><img src="assets/img/x.jpg"></figure>'), '<figure><img src="../assets/img/x.jpg"></figure>')

    def test_unknown_image_syntax_raises(self):
        with self.assertRaises(B.BuildError):
            B.parse_body("![alt](bad syntax here)\n")


if __name__ == "__main__":
    unittest.main()
