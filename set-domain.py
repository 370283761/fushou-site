#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
设置站点域名：更新 content/site.toml 的 base_url，并重新构建全站。

用法：
    python3 set-domain.py https://example.com      # 更新并重建
    python3 set-domain.py                          # 查看当前 base_url

所有绝对地址（canonical / og:url / JSON-LD / sitemap / feed / llms / site.json /
agent.json / skill.md）由构建器从 base_url 生成；robots.txt 的 Sitemap 行由构建器同步。
不要手改生成物。
"""
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SITE_TOML = ROOT / "content" / "site.toml"


def current_base() -> str:
    text = SITE_TOML.read_text(encoding="utf-8")
    m = re.search(r'(?m)^base_url\s*=\s*"([^"]+)"', text)
    if not m:
        sys.exit("content/site.toml 里找不到 base_url")
    return m.group(1)


def normalize(url: str) -> str:
    url = url.strip().rstrip("/")
    if not url.startswith(("http://", "https://")):
        url = "https://" + url
    if not re.match(r"^https?://[a-zA-Z0-9.\-]+(:\d+)?(/[a-zA-Z0-9._\-/]*)?$", url):
        sys.exit("地址格式不对：%s（示例：https://example.com 或 https://user.github.io/repo）" % url)
    return url


def main() -> int:
    cur = current_base()
    print("当前 base_url：", cur)
    if len(sys.argv) < 2:
        print("更新域名：  python3 set-domain.py https://your-domain.com")
        return 0
    new = normalize(sys.argv[1])
    if new == cur:
        print("已经是这个地址，无需替换。")
        return 0
    text = SITE_TOML.read_text(encoding="utf-8")
    new_text, n = re.subn(r'(?m)^base_url\s*=\s*"[^"]+"', 'base_url = "%s"' % new, text, count=1)
    if n != 1:
        sys.exit("替换 base_url 失败")
    SITE_TOML.write_text(new_text, encoding="utf-8")
    print("base_url 已更新为：", new)
    print("重新构建中……")
    r = subprocess.run([sys.executable, str(ROOT / "tools" / "build.py")], cwd=str(ROOT))
    if r.returncode != 0:
        print("构建失败；请检查 content/site.toml。")
        return r.returncode
    print("完成。请运行：python3 tools/verify.py")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
