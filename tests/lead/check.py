#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""校验网页权限、留资、MCP 和作者删除。
用法：python3 tests/lead/check.py [--api http://127.0.0.1:8788]
本地会从 api/.dev.vars 读取 ADMIN_TOKEN；线上请用环境变量 ADMIN_TOKEN 或 --admin-token。
"""
import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def load_dev_vars():
    out = {}
    p = ROOT / "api" / ".dev.vars"
    if p.exists():
        for line in p.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            out[k.strip()] = v.strip()
    return out


def call(api, method, path, body=None, token=None, timeout=90):
    data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
    headers = {"accept": "application/json", "user-agent": "fushou-lead-check/1.0"}
    if body is not None:
        headers["content-type"] = "application/json"
    if token:
        headers["authorization"] = "Bearer " + token
    req = urllib.request.Request(api.rstrip("/") + path, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read().decode("utf-8", "replace")
            return r.status, (json.loads(raw) if raw.strip() else {})
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", "replace")
        try:
            return e.code, json.loads(raw)
        except Exception:
            return e.code, {"raw": raw[:300]}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--api", default="http://127.0.0.1:8788")
    ap.add_argument("--admin-token", default=os.environ.get("ADMIN_TOKEN", ""))
    ap.add_argument("--guest", action="store_true", help="Expect Web guests and optional invitations")
    args = ap.parse_args()
    api = args.api
    admin = args.admin_token or load_dev_vars().get("ADMIN_TOKEN", "")
    ok = True
    created = []

    def report(name, cond, detail=""):
        nonlocal ok
        ok = ok and bool(cond)
        print(("PASS" if cond else "FAIL") + "  " + name + (("  " + json.dumps(detail, ensure_ascii=False)[:220]) if detail and not cond else ""))

    try:
        st, h = call(api, "GET", "/api/health")
        report("Web 与 MCP 权限", st == 200 and h.get("lead_required") == (not args.guest)
               and h.get("web_guest_enabled") == args.guest and h.get("mcp_ask_requires_lead") is True, h)
        st, r = call(api, "POST", "/api/ask", {"question": "AI 时代，产品经理要往哪走？"})
        if args.guest:
            report("网页匿名提问", st == 200 and bool(r.get("answer")))
            report("邀请开关", h.get("soft_lead_enabled") is True)
            for field in ({"name":"称呼测试"},{"contact":"soft@example.invalid"}):
                st, data = call(api,"POST","/api/lead",dict(field,kind="soft",consent=True))
                if data.get("lead_id"):
                    created.append(data["lead_id"])
                report("网页单字段提交", st == 200 and bool(data.get("token")))
                st, me = call(api,"GET","/api/lead/me",token=data.get("token",""))
                report("凭证不回显联系方式", st == 200 and "contact" not in me)
                st, tool = call(api,"POST","/mcp",{"jsonrpc":"2.0","method":"tools/call","id":1,
                    "params":{"name":"ask_site","arguments":{"question":"笔记"}}},token=data.get("token",""))
                report("自愿提交不能获得 MCP 提问权限", st == 200 and tool["result"]["isError"])
        else:
            report("无 token 的 /api/ask 返回 401 lead_required", st == 401 and (r.get("error") or {}).get("code") == "lead_required")

        st, r = call(api, "POST", "/api/lead", {"name": "无同意测试", "contact": "no-consent@example.com", "consent": False})
        report("未勾选同意不能留资", st == 400 and (r.get("error") or {}).get("code") == "invalid_lead", {"status": st, "body": r})

        st, r = call(api, "POST", "/api/lead", {"name": "无效联系方式", "contact": "x", "consent": True})
        report("联系方式过短不能留资", st == 400 and (r.get("error") or {}).get("code") == "invalid_lead", {"status": st, "body": r})

        st, r = call(api, "GET", "/api/search?q=%E5%A4%96%E8%84%91&limit=1")
        report("检索不需要留资", st == 200 and len(r.get("results", [])) >= 1, {"status": st})

        contact = "lead-check-%d@example.com" % int(time.time())
        st, r = call(api, "POST", "/api/lead", {"name": "留资测试用户", "contact": contact, "note": "自动测试，可删除", "consent": True})
        token = r.get("token") or ""
        lead_id = r.get("lead_id") or ""
        if lead_id:
            created.append(lead_id)
        report("留资成功并返回 token", st == 200 and bool(token) and bool(lead_id) and r.get("name") == "留资测试用户", {"status": st, "body": {k: (v if k != "token" else "***") for k, v in r.items()}})

        st, r = call(api, "GET", "/api/lead/me", token=token)
        report("/api/lead/me 校验 token", st == 200 and r.get("name") == "留资测试用户", {"status": st, "body": r})

        st, r = call(api, "POST", "/api/ask", {"question": "AI 时代，产品经理要往哪走？"}, token=token)
        report("带 token 可正常问答", st == 200 and bool(r.get("answer")) and len(r.get("citations", [])) >= 1, {"status": st, "error": r.get("error"), "answer": (r.get("answer") or "")[:80]})

        st, r = call(api, "GET", "/api/admin/leads")
        report("作者接口无 token 返回 401", st in (401, 503), {"status": st})
        if admin:
            st, r = call(api, "GET", "/api/admin/leads", token=admin)
            leads = r.get("leads") or []
            mine = [x for x in leads if x.get("id") == lead_id]
            report("作者可查看留资", st == 200 and len(mine) == 1 and mine[0].get("contact") == contact, {"status": st, "count": len(leads)})
            st, r = call(api, "DELETE", "/api/admin/leads/" + lead_id, token=admin)
            report("作者可删除留资", st == 200 and r.get("deleted") is True, {"status": st, "body": r})
            if lead_id in created:
                created.remove(lead_id)
            st, r = call(api, "GET", "/api/admin/leads", token=admin)
            mine = [x for x in (r.get("leads") or []) if x.get("id") == lead_id]
            report("删除后列表不再出现", st == 200 and len(mine) == 0, {"status": st})
        else:
            print("SKIP  未提供 ADMIN_TOKEN，跳过作者接口检查")
            st, r = call(api, "DELETE", "/api/admin/leads/" + lead_id)
            report("无 admin token 不能删除", st in (401, 503), {"status": st})

        if admin:
            st, r = call(api, "GET", "/api/lead/me", token=token)
            report("删除留资后 token 失效", st == 401, {"status": st, "body": r})
            st, r = call(api, "POST", "/api/ask", {"question": "AI 时代，产品经理要往哪走？"}, token=token)
            report("撤销的凭证被拒绝", st == 401 and (r.get("error") or {}).get("code") == "lead_required", {"status": st, "body": r})
    finally:
        # 清理仍在的测试留资
        if admin:
            for lid in created:
                try:
                    call(api, "DELETE", "/api/admin/leads/" + lid, token=admin)
                except Exception:
                    pass
    print("\nLEAD:", "OK" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
