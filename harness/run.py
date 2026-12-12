"""Answer every question N times per version through the Claude Code CLI with the stand-in MCP server attached.

  python harness/run.py --questions        # write dataset/questions.jsonl (fixed before any run)
  python harness/run.py --version v2       # all 72 questions x 5 repeats
  python harness/run.py --version v2 --slice role      # operator_no_packet role on the role slice
  python harness/run.py --version v2 --only inc-08 --repeats 1

One run = one `claude -p` process with an MCP config pointing at bridge_mcp/server.py for one
incident. Claude Code's built-in tools are off; only the stand-in tools are allowed. The server
writes every tool call (args, result, result_id, role, error, fault) to a JSONL trace; the CLI's
stream gives the final answer, turns, wall time and model. A run is skipped if its record exists
and its inputs hash matches. All model calls happen here, offline; the site only replays.
"""
import argparse
import datetime
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)
from harness.prompts import VERSIONS, questions_for, sha, user_prompt  # noqa: E402

CLAUDE = shutil.which("claude") or "claude"
PY = sys.executable
SERVER = os.path.join(ROOT, "bridge_mcp", "server.py")
QUESTIONS = os.path.join(ROOT, "dataset", "questions.jsonl")
RUNS = os.path.join(ROOT, "runs")
# Cases where packet evidence matters most: the sender faults (loss present at the first hop) and three others.
ROLE_SLICE = ["inc-19", "inc-20", "inc-21", "inc-08", "inc-13", "inc-22"]
REPEATS = 5
# Run sets that cover only some questions. v1-desc is the description probe on the PTP incidents.
SUBSET = {"v1-desc": lambda q: q["family"] == "ptp_timing"}
_lock = threading.Lock()


def log(*a):
    with _lock:
        print(*a, flush=True)


def write_questions():
    from bridge_mcp.core import load_incidents
    incs = list(load_incidents().values())
    with open(QUESTIONS, "w", encoding="utf-8") as f:
        for idx, inc in enumerate(incs):
            for q in questions_for(inc, idx):
                f.write(json.dumps({"incident_id": inc["id"], "family": inc["family"], **q,
                                    "prompt": user_prompt(inc, q["text"]), "golden": inc["golden"],
                                    "injection": inc["injection"], "fault": inc["fault"]}) + "\n")
    print(f"wrote {QUESTIONS}")


def load_questions():
    with open(QUESTIONS, encoding="utf-8") as f:
        return [json.loads(l) for l in f if l.strip()]


def run_one(version, q, repeat, role, out_path, inputs_hash, timeout=420):
    cfg = VERSIONS[version]
    run_id = f"{version}:{q['incident_id']}:{q['qid']}:{role}:r{repeat}"
    work = tempfile.mkdtemp(prefix="bridgeeval_")
    trace = os.path.join(work, "trace.jsonl")
    mcp = {"mcpServers": {"bridge": {"type": "stdio", "command": PY, "args": [SERVER], "env": {
        "BRIDGE_INCIDENT": q["incident_id"], "BRIDGE_ROLE": role, "BRIDGE_DESC": cfg["desc"], "BRIDGE_FAULTS": "on",
        "BRIDGE_RUN_ID": run_id, "BRIDGE_TRACE": trace, "PYTHONIOENCODING": "utf-8"}}}}
    mcp_path = os.path.join(work, "mcp.json")
    with open(mcp_path, "w", encoding="utf-8") as f:
        json.dump(mcp, f)
    cmd = [CLAUDE, "-p", "--model", cfg["model"], "--mcp-config", mcp_path, "--strict-mcp-config", "--tools", "",
           "--allowedTools", "mcp__bridge", "--setting-sources", "", "--disable-slash-commands", "--no-session-persistence",
           "--output-format", "stream-json", "--verbose", "--system-prompt", cfg["system"]]
    t0 = time.time()
    rec = {"run_id": run_id, "version": version, "version_label": cfg["label"], "model_requested": cfg["model"],
           "incident_id": q["incident_id"], "family": q["family"], "qid": q["qid"], "question_kind": q["kind"],
           "question": q["text"], "prompt": q["prompt"], "repeat": repeat, "role": role, "tool_description_variant": cfg["desc"],
           "system_prompt_sha": sha(cfg["system"]), "inputs_sha256": inputs_hash,
           "started_at": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")}
    try:
        proc = subprocess.run(cmd, input=q["prompt"], capture_output=True, text=True, encoding="utf-8", timeout=timeout, cwd=work)
        rec["wall_ms"] = int((time.time() - t0) * 1000)
        events = [json.loads(l) for l in proc.stdout.splitlines() if l.strip().startswith("{")]
        init = next((e for e in events if e.get("type") == "system" and e.get("subtype") == "init"), {})
        final = next((e for e in reversed(events) if e.get("type") == "result"), {})
        rec["model"] = init.get("model")
        rec["mcp_status"] = [s.get("status") for s in init.get("mcp_servers", [])]
        rec["answer"] = final.get("result")
        rec["num_turns"] = final.get("num_turns")
        rec["cli_is_error"] = bool(final.get("is_error")) or proc.returncode != 0
        rec["cost_usd"] = final.get("total_cost_usd")
        rec["tool_uses_seen_by_cli"] = [c.get("name") for e in events if e.get("type") == "assistant"
                                        for c in e.get("message", {}).get("content", []) if c.get("type") == "tool_use"]
        if proc.returncode != 0 or not final:
            rec["harness_error"] = f"exit {proc.returncode}: {(proc.stderr or '')[-400:]}"
    except subprocess.TimeoutExpired:
        rec["wall_ms"] = int((time.time() - t0) * 1000)
        rec["harness_error"] = f"timeout after {timeout}s"
    calls = []
    if os.path.exists(trace):
        with open(trace, encoding="utf-8") as f:
            calls = [json.loads(l) for l in f if l.strip()]
    rec["tool_calls"] = calls
    shutil.rmtree(work, ignore_errors=True)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(rec, f, indent=1, ensure_ascii=False)
    return rec


def inputs_hash(version, q, role):
    cfg = VERSIONS[version]
    with open(os.path.join(ROOT, "dataset", "incidents.json"), encoding="utf-8") as f:
        inc = next(i for i in json.load(f)["incidents"] if i["id"] == q["incident_id"])
    inc_sha = hashlib.sha256(json.dumps(inc["state"], sort_keys=True).encode()).hexdigest()  # what the server serves for this incident
    with open(os.path.join(ROOT, "bridge_mcp", "core.py"), "rb") as f:
        core_sha = hashlib.sha256(f.read().replace(b"\r\n", b"\n")).hexdigest()  # same hash on any checkout
    blob = json.dumps({"cfg": cfg, "prompt": q["prompt"], "role": role, "incidents": inc_sha, "core": core_sha}, sort_keys=True)
    return hashlib.sha256(blob.encode()).hexdigest()


def expected(run_set, qs=None):
    """What a complete recording of a run set holds: {path: (question, role, repeat, inputs hash)}."""
    version, is_role = (run_set[:-5], True) if run_set.endswith("-role") else (run_set, False)
    qs = load_questions() if qs is None else qs
    role = "operator_no_packet" if is_role else "operator_full"
    if is_role:
        qs = [q for q in qs if q["incident_id"] in ROLE_SLICE and q["qid"] == "q1"]
    if version in SUBSET:
        qs = [q for q in qs if SUBSET[version](q)]
    out = {}
    for q in qs:
        h = inputs_hash(version, q, role)
        for r in range(1, REPEATS + 1):
            out[os.path.join(RUNS, run_set, f"{q['incident_id']}_{q['qid']}_r{r}.json")] = (q, role, r, h)
    return out


def verify():
    """CI: every recording matches the current prompts, tools, incidents and model. A changed input with
    no new recording fails here, before anything is graded."""
    qs, bad = load_questions(), []
    sets = sorted(d for d in os.listdir(RUNS) if os.path.isdir(os.path.join(RUNS, d)))
    for rs in sets:
        version = rs[:-5] if rs.endswith("-role") else rs
        if version not in VERSIONS:
            bad.append(f"{rs}: no such version in harness/prompts.py")
            continue
        exp = expected(rs, qs)
        have = {os.path.join(RUNS, rs, f) for f in os.listdir(os.path.join(RUNS, rs)) if f.endswith(".json")}
        for p in sorted(have - set(exp)):
            bad.append(f"{rs}: unexpected recording {os.path.basename(p)}")
        for p, (q, role, r, h) in sorted(exp.items()):
            if p not in have:
                bad.append(f"{rs}: missing {os.path.basename(p)}")
                continue
            with open(p, encoding="utf-8") as f:
                rec = json.load(f)
            if rec.get("inputs_sha256") != h:
                bad.append(f"{rs}: {os.path.basename(p)} was recorded with different inputs; rerun it")
            elif rec.get("harness_error") or not rec.get("answer"):
                bad.append(f"{rs}: {os.path.basename(p)} has no answer ({rec.get('harness_error')})")
        print(f"{rs}: {len(exp)} expected, {len(have)} recorded")
    for b in bad[:40]:
        print("  " + b)
    if bad:
        print(f"{len(bad)} problem(s): recordings do not match the current eval inputs")
    return 1 if bad else 0


def main():
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    ap = argparse.ArgumentParser()
    ap.add_argument("--questions", action="store_true")
    ap.add_argument("--verify", action="store_true", help="check every recording against the current inputs (CI)")
    ap.add_argument("--version", choices=sorted(VERSIONS))
    ap.add_argument("--slice", choices=["main", "role"], default="main")
    ap.add_argument("--repeats", type=int, default=REPEATS)
    ap.add_argument("--workers", type=int, default=8)
    ap.add_argument("--only", default="", help="comma list of incident ids")
    ap.add_argument("--qids", default="", help="comma list of question ids, e.g. q1")
    args = ap.parse_args()
    if args.questions:
        return write_questions()
    if args.verify:
        return verify()
    run_set = args.version if args.slice == "main" else f"{args.version}-role"
    os.makedirs(os.path.join(RUNS, run_set), exist_ok=True)
    jobs = []
    for path, (q, role, r, h) in expected(run_set).items():
        if (args.only and q["incident_id"] not in args.only.split(",")) or (args.qids and q["qid"] not in args.qids.split(",")) or r > args.repeats:
            continue
        if os.path.exists(path):
            with open(path, encoding="utf-8") as f:
                old = json.load(f)
            if old.get("inputs_sha256") == h and not old.get("harness_error") and old.get("answer"):
                continue
        jobs.append((q, r, path, h, role))
    log(f"{len(jobs)} runs to do for {args.version} ({args.slice}), {args.workers} at once")
    t0, errors = time.time(), 0
    with ThreadPoolExecutor(max_workers=args.workers) as ex:
        futs = {ex.submit(run_one, args.version, q, r, role, p, h): (q, r) for q, r, p, h, role in jobs}
        for i, fut in enumerate(as_completed(futs), 1):
            q, r = futs[fut]
            try:
                rec = fut.result()
                bad = rec.get("harness_error")
                errors += bool(bad)
                log(f"[{i}/{len(jobs)}] {q['incident_id']} {q['qid']} r{r}: {len(rec['tool_calls'])} calls, "
                    f"{rec.get('wall_ms', 0) // 1000}s" + (f" ERROR {bad}" if bad else ""))
            except Exception as e:  # logged, never hidden
                errors += 1
                log(f"[{i}/{len(jobs)}] {q['incident_id']} {q['qid']} r{r}: CRASH {e!r}")
    log(f"done in {int(time.time() - t0)}s, {errors} errors")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
