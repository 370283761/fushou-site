#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""作者查看/删除留资（需要 Worker 的 ADMIN_TOKEN）。

用法：
  # 本地（自动从 api/.dev.vars 读 ADMIN_TOKEN；默认 http://127.0.0.1:8788）
  python3 tools/leads.py list
  python3 tools/leads.py delete <lead_id>

  # 线上（不要把 token 写进仓库；用环境变量）
  ADMIN_TOKEN=... python3 tools/leads.py list --api https://fushou-site-api.xxx.workers.dev

  python3 tools/leads.py list --json
"""
import argparse
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def dev_vars():
    out = {}
    p = ROOT / "api" / ".dev.vars"
    if p.exists():
        for line in p.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                out[k.strip()] = v.strip()
    return out


def call(api, method, path, token):
    headers = {"accept": "application/json", "authorization": "Bearer " + token}
    req = urllib.request.Request(api.rstrip("/") + path, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            raw = r.read().decode("utf-8", "replace")
            return r.status, (json.loads(raw) if raw.strip() else {})
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", "replace")
        try:
            return e.code, json.loads(raw)
        except Exception:
            return e.code, {"raw": raw[:300]}


def main():
    ap = argparse.ArgumentParser(description="查看/删除「俯首的芦苇」在线问答的留资（作者用）")
    ap.add_argument("--api", default="http://127.0.0.1:8788")
    ap.add_argument("--token", default=os.environ.get("ADMIN_TOKEN", ""))
    sub = ap.add_subparsers(dest="cmd", required=True)
    p_list = sub.add_parser("list", help="列出留资")
    p_list.add_argument("--limit", type=int, default=100)
    p_list.add_argument("--json", action="store_true", help="输出 JSON")
    p_del = sub.add_parser("delete", help="按 id 删除留资（立即令 token 失效）")
    p_del.add_argument("id")
    args = ap.parse_args()
    token = args.token or dev_vars().get("ADMIN_TOKEN", "")
    if not token:
        print("缺少 ADMIN_TOKEN：设置环境变量 ADMIN_TOKEN=... 或本地 api/.dev.vars", file=sys.stderr)
        return 2

    if args.cmd == "list":
        status, data = call(args.api, "GET", "/api/admin/leads?limit=%d" % args.limit, token)
        if status != 200:
            print("请求失败 HTTP %s：%s" % (status, data.get("error") or data), file=sys.stderr)
            return 1
        leads = data.get("leads") or []
        if args.json:
            print(json.dumps(leads, ensure_ascii=False, indent=2))
            return 0
        if not leads:
            print("还没有留资。")
            return 0
        print("共 %d 条（最多显示 %d）" % (data.get("count", len(leads)), args.limit))
        for x in leads:
            print("-" * 64)
            print("id:       ", x.get("id"))
            print("时间:     ", x.get("created_at"))
            print("称呼:     ", x.get("name"))
            print("联系方式: ", x.get("contact"))
            print("想聊什么: ", x.get("note") or "（未填）")
            print("同意时间: ", x.get("consent_at"), "隐私版本:", x.get("privacy_version", ""))
        return 0

    if args.cmd == "delete":
        status, data = call(args.api, "DELETE", "/api/admin/leads/" + urllib.parse.quote(args.id, safe=""), token)
        if status != 200:
            print("删除失败 HTTP %s：%s" % (status, data.get("error") or data), file=sys.stderr)
            return 1
        print("已删除留资 %s；对应 token 立即失效。" % args.id)
        return 0
    return 2


if __name__ == "__main__":
    sys.exit(main())
