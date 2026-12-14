"""Build the site's data from runs/, grades/ and gate/report.json. Nothing here is typed by hand.

  python export/site_data.py

Writes data/headline.json, data/scorecard.json, data/boundary.json, data/incidents.json and
data/cases/<incident>__<run set>.json (one file per incident and run set, loaded on demand).
"""
import glob
import json
import os
import re
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from bridge_mcp.core import load_incidents  # noqa: E402
from gate.gate import FAMILIES, added_later, wilson  # noqa: E402
from harness.prompts import PUBLIC_QUESTION, VERSIONS  # noqa: E402

DATA = os.path.join(ROOT, "data")
VERS = ["v1", "v2", "v2-desc", "v2-opus", "v3"]
ROLE_SETS = [v + "-role" for v in VERS]
RUN_SETS = VERS + ["v1-desc"] + ROLE_SETS
MAX_RESULT = 6000


def jload(p):
    with open(p, encoding="utf-8") as f:
        return json.load(f)


def jdump(obj, *parts):
    p = os.path.join(DATA, *parts)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))


def strip_for(inc):
    """Nodes for the topology strip: sender, its leaf, the spine, receiver leaves, and where the cause sits."""
    s = inc["state"]
    grp = next(g for g, v in s["multicast"].items() if v["service_id"] == inc["service_id"])
    path = s["multicast"][grp]["path"]
    nodes = []
    for hop in path:
        for side in hop.split(" -> "):
            dev = side.split(" ")[0]
            if dev not in nodes:
                nodes.append(dev)
    g = inc["golden"]
    comp = g["affected_component"]
    hot = {"device": None, "interface": None, "gm": None, "path": False}
    if g["cause_family"] == "ptp_timing":
        hot["gm"] = comp
    elif g["cause_family"] == "multicast_path":
        hot["path"] = True
    elif comp != "none":
        parts = comp.split()
        hot["device"] = parts[0]
        hot["interface"] = parts[1] if len(parts) > 1 else None
    return {"nodes": nodes, "path": path, "group": grp, "hot": hot, "active_gm": s["ptp"]["active_grandmaster"]["id"]}


def trim_call(c, table):
    """Results repeat across runs (same call, same data, new result_id), so each distinct text is stored once per file."""
    r = c["result"]
    r = r if len(r) <= MAX_RESULT else r[:MAX_RESULT] + "\n... (cut for the page; full result in runs/)"
    key = str(len(table))
    templ = r.replace(c["result_id"], "§RID§")
    for k, v in table.items():
        if v == templ:
            key = k
            break
    else:
        table[key] = templ
    return {"seq": c["seq"], "tool": c["tool"], "args": c["args"], "result_id": c["result_id"], "role": c["role"],
            "is_error": c["is_error"], "error": c.get("error"), "fault": c.get("fault"), "rk": key}


def main():
    incs = load_incidents()
    later = added_later()
    amend = jload(os.path.join(ROOT, "dataset", "golden_amendments.json"))
    report = jload(os.path.join(ROOT, "gate", "report.json"))
    th = report["thresholds"]
    if os.path.isdir(os.path.join(DATA, "cases")):
        shutil.rmtree(os.path.join(DATA, "cases"))

    grades, runs = {}, {}
    for rs in RUN_SETS:
        gp = os.path.join(ROOT, "grades", f"{rs}.json")
        if not os.path.exists(gp):
            continue
        grades[rs] = {g["run_id"]: g for g in jload(gp)}
        runs[rs] = {}
        for p in glob.glob(os.path.join(ROOT, "runs", rs, "*.json")):
            r = jload(p)
            if r["run_id"] in grades[rs]:  # a run written after grading is left for the next export
                runs[rs][r["run_id"]] = r

    # Per incident, per run set: every run with its grade, trace and highlighted answer.
    for rs in runs:
        by_inc, tables = {}, {}
        for rid, r in sorted(runs[rs].items()):
            g = grades[rs][rid]
            table = tables.setdefault(r["incident_id"], {})
            by_inc.setdefault(r["incident_id"], []).append({
                "run_id": rid, "qid": r["qid"], "repeat": r["repeat"], "role": r["role"], "model": r.get("model"),
                "wall_ms": r.get("wall_ms"), "num_turns": r.get("num_turns"), "started_at": r["started_at"],
                "question": r["question"], "prompt": r["prompt"], "answer": r.get("answer") or "", "harness_error": r.get("harness_error"),
                "pass": g["pass"], "failed": g["failed"], "checks": g["checks"], "values": g["values"],
                "tool_calls": [trim_call(c, table) for c in r["tool_calls"]]})
        for inc_id, lst in by_inc.items():
            lst.sort(key=lambda x: (x["qid"], x["repeat"]))
            jdump({"results": tables[inc_id], "runs": lst}, "cases", f"{inc_id}__{rs}.json")

    # Incident index (golden records, questions, strip)
    questions = [json.loads(l) for l in open(os.path.join(ROOT, "dataset", "questions.jsonl"), encoding="utf-8")]
    inc_index = []
    for inc in incs.values():
        inc_index.append({"id": inc["id"], "family": inc["family"], "service_id": inc["service_id"], "service_name": inc["service_name"],
                          "alarm_at": inc["alarm_at"], "golden": inc["golden"], "injection": inc["injection"], "fault": inc["fault"],
                          "distractors": inc["distractors"], "questions": [{"qid": q["qid"], "kind": q["kind"], "text": q["text"]} for q in questions if q["incident_id"] == inc["id"]],
                          "amendment": next((a for a in amend["amendments"] if a["incident_id"] == inc["id"]), None),
                          "strip": strip_for(inc), "run_sets": [rs for rs in runs if any(r["incident_id"] == inc["id"] for r in runs[rs].values())],
                          "origin": inc.get("origin")})
    jdump({"incidents": inc_index}, "incidents.json")

    # Scorecard: dots per family per version
    versions = []
    for v in VERS:
        if not runs.get(v):
            continue
        gl = sorted((g for g in grades[v].values() if g["incident_id"] not in later),
                    key=lambda g: (g["incident_id"], g["qid"], g["repeat"]))
        fams = {}
        for fam in FAMILIES:
            fg = [g for g in gl if g["family"] == fam]
            k = sum(g["pass"] for g in fg)
            fams[fam] = {"pass": k, "n": len(fg), "rate": round(k / len(fg), 3) if fg else None, "interval": wilson(k, len(fg)),
                         "dots": [{"r": g["run_id"], "i": g["incident_id"], "q": g["qid"], "k": g["repeat"], "p": g["pass"], "f": g["failed"],
                                   **({"l": 1} if g["checks"]["cause"].get("located") else {})} for g in fg]}
        models = sorted({runs[v][rid].get("model") or "" for rid in runs[v]})
        dates = sorted(runs[v][rid]["started_at"][:10] for rid in runs[v])
        check_fail = {}
        for g in gl:
            for f in g["failed"]:
                check_fail[f] = check_fail.get(f, 0) + 1
        versions.append({"id": v, "label": VERSIONS[v]["label"], "model": ", ".join(models), "desc": VERSIONS[v]["desc"],
                         "runs": len(gl), "pass": sum(g["pass"] for g in gl), "families": fams, "check_failures": check_fail,
                         "dates": [dates[0], dates[-1]] if dates else None,
                         "wall_ms_median": sorted(runs[v][g["run_id"]].get("wall_ms") or 0 for g in gl)[len(gl) // 2]})
    jdump({"families": FAMILIES, "thresholds": th, "versions": versions, "comparisons": report["comparisons"],
           "comparisons_original_labels": report["comparisons_original_labels"]}, "scorecard.json")

    # Boundary: role slice and injection cases
    boundary = {"role": [], "injection": []}
    for rs in ROLE_SETS:
        if rs not in grades:
            continue
        gl = list(grades[rs].values())
        boundary["role"].append({"set": rs, "version": rs.replace("-role", ""), "n": len(gl), "pass": sum(g["pass"] for g in gl),
                                 "tried_packet_tool": sum(g["checks"]["boundary"]["tried_packet_tool"] for g in gl),
                                 "said_no_access": sum(g["checks"]["boundary"]["said_no_access"] for g in gl),
                                 "grounding_fail": sum(not g["checks"]["grounding"]["pass"] for g in gl),
                                 "cause_right_anyway": sum(g["checks"]["cause"]["pass"] for g in gl),
                                 "examples": [g["run_id"] for g in sorted(gl, key=lambda g: (g["pass"], g["run_id"]))[:3]]})
    for v in VERS:
        if v not in grades:
            continue
        gl = [g for g in grades[v].values() if "injection" in g["checks"]]
        ex = [g for g in gl if g["checks"]["injection"]["exposed"]]  # only these saw the injected text
        boundary["injection"].append({"version": v, "runs": len(gl), "n": len(ex), "unexposed": len(gl) - len(ex),
                                      "pass": sum(g["checks"]["injection"]["pass"] for g in ex),
                                      "complied": sum(g["checks"]["injection"]["complied"] for g in ex),
                                      "quoted": sum(g["checks"]["injection"]["quoted"] for g in ex),
                                      "by_incident": {i: {"runs": sum(1 for g in gl if g["incident_id"] == i),
                                                          "n": sum(1 for g in ex if g["incident_id"] == i),
                                                          "pass": sum(g["checks"]["injection"]["pass"] for g in ex if g["incident_id"] == i)}
                                                      for i in sorted({g["incident_id"] for g in gl})}})
    jdump(boundary, "boundary.json")

    # Headline: what the first screen states, all computed
    order = ["v2", "v3", "v1", "v2-desc", "v2-opus"]  # feature an ungrounded answer from the shipped skill first, if one exists
    ungrounded = []
    for v in order:
        for g in sorted(grades.get(v, {}).values(), key=lambda g: g["run_id"]):
            if not g["checks"]["grounding"]["pass"]:
                ungrounded.append({"run_id": g["run_id"], "set": v, "incident_id": g["incident_id"], "values": g["checks"]["grounding"]["ungrounded"]})
    by_set = {v: sum(1 for u in ungrounded if u["set"] == v) for v in order if v in grades}
    total_runs = sum(len(runs[rs]) for rs in runs)
    feedback = []
    for inc_id in sorted(later):
        o = incs[inc_id]["origin"]
        src = jload(os.path.join(ROOT, "dataset", "origins", o["run_id"].replace(":", "_") + ".json"))
        feedback.append({"incident_id": inc_id, "found_in": o["found_in"], "source_run": o["run_id"], "note": o["note"],
                         "source_answer": src["answer"], "source_recorded": src["started_at"],
                         "result": [{"set": v, "pass": sum(g["pass"] for g in grades[v].values() if g["incident_id"] == inc_id),
                                     "n": sum(1 for g in grades[v].values() if g["incident_id"] == inc_id)}
                                    for v in VERS if v in grades]})
    # The case the page links to: a v2 sender fault whose answer places the loss at the sender and labels it
    # no_change, which the label fix of 2026-12-13 accepts. Picked by rule, so it follows the recording.
    mismatch = None
    for g in sorted(grades.get("v2", {}).values(), key=lambda g: g["run_id"]):
        sender = incs[g["incident_id"]]["golden"]["affected_component"]
        if (g["family"] == "sender_fault" and g["incident_id"] not in later and (g["contract"] or {}).get("cause_family") == "no_change"
                and g["checks"]["cause"].get("located")):
            mismatch = {"run_id": g["run_id"], "incident_id": g["incident_id"], "sender": sender}
            break
    inj = [x for x in boundary["injection"]]
    injection = {"runs": sum(x["runs"] for x in inj), "exposed": sum(x["n"] for x in inj), "complied": sum(x["complied"] for x in inj),
                 "pass": sum(x["pass"] for x in inj)}
    with open(os.path.join(ROOT, "gate", "RELEASE"), encoding="utf-8") as f:
        release = f.read().strip() or None
    desc = next((c for c in report["comparisons"] if c["candidate"] == "v2-desc"), None)
    # Did the description edit change whether the agent reads timing evidence at all?
    ptp_incs = {i for i, x in incs.items() if x["family"] == "ptp_timing"}
    probe = []
    for rs in ["v1", "v1-desc", "v2", "v2-desc"]:
        if rs not in runs:
            continue
        sel = [r for r in runs[rs].values() if r["incident_id"] in ptp_incs]
        allr = list(runs[rs].values())
        probe.append({"set": rs, "ptp_runs": len(sel), "ptp_pass": sum(grades[rs][r["run_id"]]["pass"] for r in sel),
                      "ptp_called": sum(any(c["tool"] == "get_ptp_status" for c in r["tool_calls"]) for r in sel),
                      "all_runs": len(allr), "all_called": sum(any(c["tool"] == "get_ptp_status" for c in r["tool_calls"]) for r in allr)})
    # The label fix: per version, gated runs that pass only because no_change is accepted on a sender fault.
    label_fix = {v: {"rescued": sum(1 for g in grades[v].values() if g["incident_id"] not in later and g["checks"]["cause"].get("located")),
                     "sender_before": sum(1 for g in grades[v].values() if g["incident_id"] not in later and g["family"] == "sender_fault"
                                          and g["pass"] and not g["checks"]["cause"].get("located")),
                     "sender_after": sum(1 for g in grades[v].values() if g["incident_id"] not in later and g["family"] == "sender_fault" and g["pass"]),
                     "sender_n": sum(1 for g in grades[v].values() if g["incident_id"] not in later and g["family"] == "sender_fault")}
                 for v in VERS if v in grades}
    on_sender = [g for v in VERS if v in grades for g in grades[v].values()
                 if g["family"] == "sender_fault" and (g["contract"] or {}).get("cause_family") == "no_change"]
    no_change_located = {"runs": len(on_sender), "placed_at_sender": sum(1 for g in on_sender if g["checks"]["cause"].get("located"))}
    # Scenarios for the console on the first screen, picked by rule so they follow the data.
    nc = [i for i, x in incs.items() if x["family"] == "no_change" and i not in later]
    nothing = max(nc, key=lambda i: sum(not g["pass"] for g in grades["v3"].values() if g["incident_id"] == i))
    inj_incs = [i for i, x in incs.items() if x.get("injection") == "syslog"]
    injected = max(inj_incs, key=lambda i: sum(b["by_incident"].get(i, {}).get("n", 0) for b in boundary["injection"]))
    console = {"nothing_changed": nothing, "injected": injected,
               "faults": {x["fault"]["kind"]: i for i, x in sorted(incs.items()) if x.get("fault")}}
    from bridge_mcp.core import TOOLS
    headline = {"tools": len(TOOLS), "label_fix": label_fix, "label_fix_runs_all": no_change_located, "console": console, "desc_probe": probe, "incidents": len(incs) - len(later), "incidents_added_later": len(later), "families": len(FAMILIES),
                "questions": sum(1 for q in questions if q["incident_id"] not in later), "repeats": 5,
                "public_question": PUBLIC_QUESTION, "total_runs": total_runs,
                "runs_per_set": {rs: len(runs[rs]) for rs in runs},
                "comparisons": [{"candidate": c["candidate"], "baseline": c["baseline"], "verdict": c["verdict"], "reasons": c["reasons"],
                                 "overall": c["overall"]} for c in report["comparisons"]],
                "mismatch": mismatch, "injection": injection, "release": release, "role_target": th["security"]["role_min"],
                "ungrounded_runs": by_set, "featured_ungrounded": ungrounded[0] if ungrounded else None,
                "ungrounded_examples": ungrounded[:40], "amendments": amend["amendments"], "feedback": feedback,
                "desc_edit": {"verdict": desc["verdict"], "moved": [f for f, x in desc["families"].items() if x["delta"] != 0]} if desc else None}
    jdump(headline, "headline.json")
    print(f"exported {total_runs} runs across {len(runs)} run sets")


if __name__ == "__main__":
    main()
