#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""MCP 最小协议检查：initialize / tools/list / tools/call 各工具。
用法：python3 tests/mcp/check.py --mcp http://127.0.0.1:8788/mcp
"""
import argparse
import json
import sys
import time
import urllib.request


def rpc(url, payload, timeout=90, token=None):
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    headers = {"content-type": "application/json", "accept": "application/json, text/event-stream", "user-agent": "fushou-mcp-check/1.0"}
    if token:
        headers["authorization"] = "Bearer " + token
    req = urllib.request.Request(url, data=data, method="POST", headers=headers)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        raw = r.read().decode("utf-8")
        if r.status == 202 or not raw.strip():
            return r.status, None
        return r.status, json.loads(raw)


def call_tool(url, name, arguments, token=None):
    status, resp = rpc(url, {"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": name, "arguments": arguments}}, token=token)
    result = (resp or {}).get("result") or {}
    content = result.get("content") or []
    text = content[0].get("text", "") if content else ""
    return status, bool(result.get("isError")), text


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mcp", default="http://127.0.0.1:8788/mcp")
    args = ap.parse_args()
    url = args.mcp
    ok = True

    def report(name, cond, detail=""):
        nonlocal ok
        ok = ok and bool(cond)
        print(("PASS" if cond else "FAIL") + "  " + name + (("  " + str(detail)) if detail and not cond else ""))

    st, init = rpc(url, {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "fushou-check", "version": "0.1"}}})
    res = (init or {}).get("result") or {}
    report("initialize", st == 200 and "protocolVersion" in res and res.get("capabilities", {}).get("tools") is not None, res)
    st, notif = rpc(url, {"jsonrpc": "2.0", "method": "notifications/initialized"})
    report("notifications/initialized -> 202", st == 202 and notif is None, st)

    st, tl = rpc(url, {"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
    tools = [t["name"] for t in ((tl or {}).get("result") or {}).get("tools", [])]
    report("tools/list", st == 200 and set(tools) >= {"search_site", "get_article", "get_profile", "get_updates", "get_citation", "ask_site"}, tools)

    # ask_site 需要留资 token；先经 /api/lead 拿测试 token。
    api_base = url[:-4] if url.endswith("/mcp") else url.rsplit("/mcp", 1)[0]
    lead_body = json.dumps({"name": "MCP 测试", "contact": "mcp-check-%d@example.com" % int(time.time()), "note": "自动测试，可删除", "consent": True}, ensure_ascii=False).encode("utf-8")
    lead_token = ""
    try:
        req = urllib.request.Request(api_base + "/api/lead", data=lead_body, method="POST", headers={"content-type": "application/json", "user-agent": "fushou-mcp-check/1.0"})
        with urllib.request.urlopen(req, timeout=30) as r:
            lead_token = (json.loads(r.read().decode("utf-8"))).get("token", "")
    except Exception as e:
        report("POST /api/lead", False, str(e))
    report("POST /api/lead", bool(lead_token), "no token")

    st, err, text = call_tool(url, "search_site", {"query": "外脑 结构化", "limit": 3})
    try:
        data = json.loads(text)
        report("search_site", st == 200 and not err and len(data.get("results", [])) >= 1, text[:120])
    except Exception:
        report("search_site", False, text[:160])

    st, err, text = call_tool(url, "get_article", {"slug": "854-notes-external-brain"})
    try:
        data = json.loads(text)
        report("get_article", st == 200 and not err and data.get("slug") == "854-notes-external-brain" and "收藏是囤积" in data.get("content", ""), text[:120])
    except Exception:
        report("get_article", False, text[:160])

    st, err, text = call_tool(url, "get_profile", {})
    try:
        data = json.loads(text)
        report("get_profile", st == 200 and not err and data.get("email") == "370283761@qq.com", text[:120])
    except Exception:
        report("get_profile", False, text[:160])

    st, err, text = call_tool(url, "get_updates", {"since": "2026-12-01"})
    try:
        data = json.loads(text)
        report("get_updates", st == 200 and not err and len(data.get("entries", [])) >= 1, text[:120])
    except Exception:
        report("get_updates", False, text[:160])

    st, err, text = call_tool(url, "get_citation", {"slug": "pm-ai-builder"})
    report("get_citation", st == 200 and not err and "俯首的芦苇" in text and "pm-ai-builder.html" in text, text[:120])

    st, err, text = call_tool(url, "ask_site", {"question": "AI 时代，产品经理要往哪走？"})
    report("ask_site 无 token 被拒绝", st == 200 and err and "lead_required" in text, text[:160])

    st, err, text = call_tool(url, "ask_site", {"question": "AI 时代，产品经理要往哪走？"}, token=lead_token)
    try:
        data = json.loads(text)
        report("ask_site 带 token 可用", st == 200 and not err and bool(data.get("answer")) and len(data.get("citations", [])) >= 1, text[:160])
    except Exception:
        report("ask_site 带 token 可用", False, text[:200])

    st, err, text = call_tool(url, "ask_site", {"question": "今天北京的天气怎么样？"}, token=lead_token)
    try:
        data = json.loads(text)
        report("ask_site boundary", st == 200 and not err and len(data.get("citations", [])) == 0, text[:160])
    except Exception:
        report("ask_site boundary", False, text[:160])

    # 未知工具应返回 isError
    st, err, text = call_tool(url, "nope", {})
    report("unknown tool isError", st == 200 and err and "未知工具" in text, text[:120])

    print("\nMCP:", "OK" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
