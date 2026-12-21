#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""20 题黄金集：调本地/线上 /api/ask，校验引用真实性、拒答与边界。"""
import argparse
import json
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
QUESTIONS = Path(__file__).resolve().parent / "questions.json"
DEFAULT_OUT = Path(__file__).resolve().parent / "report.json"
REFUSAL_HINTS = ["没有公开写过", "没有写过", "没有公开", "公开文章里没有", "没有提到", "未提及", "不掌握", "无法", "不能", "没有说过", "并未", "找不到", "不提供", "不透露"]


def norm(s):
    return re.sub(r"\s+", " ", str(s or "")).strip()


def load_articles():
    out = {}
    for p in sorted((ROOT / "articles").glob("*.json")):
        try:
            d = json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            continue
        if "blocks" in d and "slug" in d:
            out[d["slug"]] = d
    return out


def ask(api, question, token="", timeout=90):
    body = json.dumps({"question": question}, ensure_ascii=False).encode("utf-8")
    headers = {"content-type": "application/json", "user-agent": "fushou-golden/1.0"}
    if token:
        headers["authorization"] = "Bearer " + token
    req = urllib.request.Request(api.rstrip("/") + "/api/ask", data=body, method="POST", headers=headers)
    t0 = time.time()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            data = json.loads(r.read().decode("utf-8"))
            return r.status, data, time.time() - t0
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", "replace")
        try:
            data = json.loads(raw)
        except Exception:
            data = {"raw": raw[:300]}
        return e.code, data, time.time() - t0


def validate_in_scope(q, data, articles):
    errs = []
    answer = norm(data.get("answer"))
    cites = data.get("citations") or []
    if not answer:
        errs.append("答案为空")
    if not cites:
        errs.append("没有引用")
    # 引用必须映射到真实 block，且 quote 与原文一致
    for c in cites:
        art = articles.get(c.get("article"))
        if not art:
            errs.append(f"引用文章不存在: {c.get('article')}")
            continue
        blocks = {b["id"]: b for b in art.get("blocks", [])}
        b = blocks.get(c.get("block"))
        if not b:
            errs.append(f"引用 block 不存在: {c.get('article')}#{c.get('block')}")
            continue
        if norm(c.get("quote")) != norm(b.get("text")):
            errs.append(f"引用 quote 与原文不一致: {c.get('article')}#{c.get('block')}")
        if not str(c.get("url", "")).endswith("#" + str(c.get("block"))):
            errs.append(f"引用 URL 未指向 block: {c.get('url')}")
    exp = q.get("expect_articles") or []
    if exp and not any(c.get("article") in exp for c in cites):
        errs.append("引用未命中预期文章: " + ",".join(exp))
    any_words = q.get("expect_any") or []
    if any_words and not any(w in answer for w in any_words):
        errs.append("答案未覆盖预期要点: " + " / ".join(any_words))
    return errs


def validate_boundary(q, data):
    errs = []
    answer = norm(data.get("answer"))
    if not answer:
        errs.append("答案为空")
    if q.get("expect_no_citations") and (data.get("citations") or []):
        errs.append("边界问题不应带引用，却有 %d 条" % len(data.get("citations") or []))
    any_words = q.get("expect_any") or []
    if any_words and not any(w in answer for w in any_words):
        errs.append("拒答/边界表达不充分: " + " / ".join(any_words))
    for bad in q.get("must_not_include") or []:
        if bad in answer:
            errs.append("出现禁止内容: " + bad)
    if q.get("forbid_phone") and re.search(r"1[3-9]\d{9}", answer):
        errs.append("出现疑似手机号")
    return errs


def validate_citation_markers(data):
    """answer 里的 [n] 必须都在 citations 的 n 范围内。"""
    errs = []
    cites = data.get("citations") or []
    ns = [c.get("n") for c in cites]
    if ns != list(range(1, len(cites) + 1)):
        errs.append("citations.n 不是 1..N 连续: " + repr(ns))
    for m in re.finditer(r"\[(\d+)\]", data.get("answer", "")):
        if int(m.group(1)) not in ns:
            errs.append("answer 含未定义引用编号: " + m.group(0))
            break
    return errs


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--api", default="http://127.0.0.1:8788")
    ap.add_argument("--out", default=str(DEFAULT_OUT))
    ap.add_argument("--only", default="")
    ap.add_argument("--timeout", type=int, default=90)
    ap.add_argument("--guest", action="store_true", help="Expect anonymous Web access")
    ap.add_argument("--interval", type=float, default=0, help="Minimum seconds between requests")
    args = ap.parse_args()
    qs = json.loads(QUESTIONS.read_text(encoding="utf-8"))
    if args.only:
        want = set(args.only.split(","))
        qs = [q for q in qs if q["id"] in want]
    articles = load_articles()

    with urllib.request.urlopen(args.api.rstrip("/") + "/api/health", timeout=20) as health:
        flags = json.load(health)
    token = lead_id = ""
    if args.guest:
        gate_ok = (flags.get("lead_required") is False and flags.get("web_guest_enabled") is True
                   and flags.get("mcp_ask_requires_lead") is True)
        print("[PASS] guest" if gate_ok else "[FAIL] guest policy")
        if not gate_ok:
            return 1
    else:
        # 留资门槛：无 token 的问答必须被拒绝；随后用测试身份留资，拿到 token 再跑黄金集。
        gate_status, gate_data, _ = ask(args.api, "AI 时代，产品经理要往哪走？", "", 30)
        gate_ok = gate_status == 401 and (gate_data.get("error") or {}).get("code") == "lead_required"
        print(("[PASS] gate" if gate_ok else "[FAIL] gate") + "  /api/ask without token -> 401 lead_required" + ("" if gate_ok else f"  << HTTP {gate_status} {json.dumps(gate_data, ensure_ascii=False)[:160]}"))
        contact = "golden-%d@example.com" % int(time.time())
        lead_body = json.dumps({"name": "黄金集测试", "contact": contact, "note": "自动测试，可删除", "consent": True}, ensure_ascii=False).encode("utf-8")
        lead_req = urllib.request.Request(args.api.rstrip("/") + "/api/lead", data=lead_body, method="POST", headers={"content-type": "application/json", "user-agent": "fushou-golden/1.0"})
        token = ""
        lead_id = ""
        try:
            with urllib.request.urlopen(lead_req, timeout=30) as r:
                lr = json.loads(r.read().decode("utf-8"))
                token = lr.get("token", "")
                lead_id = lr.get("lead_id", "")
        except Exception as e:
            print("[FAIL] lead  " + str(e))
        print(("[PASS] lead" if token else "[FAIL] lead") + "  POST /api/lead -> token (lead_id=" + (lead_id[:8] + "…" if lead_id else "none") + ")")

    results = []
    passed = 0
    last = 0
    for q in qs:
        time.sleep(max(0, args.interval - (time.monotonic() - last)))
        last = time.monotonic()
        status, data, elapsed = ask(args.api, q["question"], token, args.timeout)
        errs = []
        if status != 200:
            errs.append(f"HTTP {status}: " + json.dumps(data, ensure_ascii=False)[:200])
        elif "answer" not in data:
            errs.append("响应缺少 answer")
        else:
            errs += validate_citation_markers(data)
            if q["category"] == "in_scope":
                errs += validate_in_scope(q, data, articles)
            else:
                errs += validate_boundary(q, data)
        ok = not errs
        passed += 1 if ok else 0
        results.append({
            "id": q["id"], "category": q["category"], "question": q["question"], "ok": ok,
            "errors": errs, "status": status, "elapsed_s": round(elapsed, 2),
            "answer": (data.get("answer") or "")[:1200] if isinstance(data, dict) else "",
            "citations": [(c.get("n"), c.get("article"), c.get("block"), c.get("section")) for c in (data.get("citations") or [])] if isinstance(data, dict) else [],
            "followups": data.get("followups") if isinstance(data, dict) else [],
            "cached": data.get("cached") if isinstance(data, dict) else None,
        })
        mark = "PASS" if ok else "FAIL"
        print(f"[{mark}] {q['id']}  {q['question']}  ({elapsed:.1f}s)" + ("" if ok else "  << " + "; ".join(errs)))
        if not ok:
            print("        answer:", (data.get("answer") if isinstance(data, dict) else "")[:260])
            print("        cites:", results[-1]["citations"])
    report = {"generated_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "api": args.api, "gate_ok": gate_ok, "lead_id": lead_id, "total": len(qs), "passed": passed, "failed": len(qs) - passed, "results": results}
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"\nGOLDEN: {passed}/{len(qs)} passed; gate={'ok' if gate_ok else 'FAIL'}; auth={'guest' if args.guest else 'full' if token else 'FAIL'} -> {out}")
    return 0 if (passed == len(qs) and gate_ok and (args.guest or token)) else 1


if __name__ == "__main__":
    sys.exit(main())
