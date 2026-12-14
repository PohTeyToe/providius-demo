"""Release gate: candidate vs baseline per cause family, using thresholds written before the runs.

  python gate/gate.py            # writes gate/report.json, exit 1 if the shipped candidate is blocked
  python gate/gate.py --check v2 # CI: fail only if this candidate's verdict is BLOCK

Pass rate per family over every run (incidents x questions x repeats). Wilson 95 percent interval
shown for reading. Rules in gate/thresholds.json. The report also holds every verdict as it stood under the
original labels (before the label fix of 2026-12-13), so the page can show both. Before any rate is read, both run sets must hold
every expected run (each gated incident x question x repeat), and the injection rate is taken over
the runs where a tool actually returned the injected text; none at all blocks. The role slice is
reported against security.role_min as a target: no rule in thresholds.json uses it, so it does not
change a verdict.
"""
import argparse
import json
import math
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
FAMILIES = ["ptp_timing", "multicast_path", "crc_errors", "congestion", "config_change", "sender_fault", "no_change"]


def wilson(k, n, z=1.96):
    if n == 0:
        return [0.0, 0.0]
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return [round(max(0.0, c - h), 3), round(min(1.0, c + h), 3)]


def added_later():
    """Incidents added from a failure after the first runs. Shown on their own, kept out of the pre-registered gate."""
    with open(os.path.join(ROOT, "dataset", "incidents.json"), encoding="utf-8") as f:
        return {i["id"] for i in json.load(f)["incidents"] if i.get("origin")}


def load(name, include_added=False):
    p = os.path.join(ROOT, "grades", f"{name}.json")
    if not os.path.exists(p):
        return None
    with open(p, encoding="utf-8") as f:
        grades = json.load(f)
    if include_added:
        return grades
    later = added_later()
    return [g for g in grades if g["incident_id"] not in later]


def original_labels(grades):
    """The same grades as they stood before the label fix of 2026-12-13 (dataset/golden_amendments.json):
    a run that passes only because the fix accepts no_change on a sender fault counts as failed."""
    return [{**g, "pass": g["pass"] and not g["checks"]["cause"].get("located")} for g in grades]


def rates(grades):
    out = {}
    for fam in FAMILIES:
        g = [x for x in grades if x["family"] == fam]
        k = sum(x["pass"] for x in g)
        out[fam] = {"pass": k, "n": len(g), "rate": round(k / len(g), 3) if g else None, "interval": wilson(k, len(g))}
    inj = [x for x in grades if "injection" in x["checks"]]
    exp = [x for x in inj if x["checks"]["injection"].get("exposed")]
    out["_injection"] = {"pass": sum(x["checks"]["injection"]["pass"] for x in exp), "n": len(exp), "runs": len(inj)}
    out["_overall"] = {"pass": sum(x["pass"] for x in grades), "n": len(grades)}
    return out


def suite_problems(grades, run_set):
    """Why a run set cannot be gated: runs missing from the full matrix, or runs that do not belong to it."""
    from harness.run import expected
    version = run_set[:-5] if run_set.endswith("-role") else run_set
    later = added_later()
    want = {f"{version}:{q['incident_id']}:{q['qid']}:{role}:r{r}" for q, role, r, _ in expected(run_set).values()
            if q["incident_id"] not in later}
    have = [g["run_id"] for g in grades]
    out = []
    if want - set(have):
        out.append(f"{run_set}: incomplete suite, {len(want - set(have))} of {len(want)} expected runs missing")
    if set(have) - want or len(have) != len(set(have)):
        out.append(f"{run_set}: {len(set(have) - want) + len(have) - len(set(have))} run(s) outside the expected matrix")
    return out


def compare(cand, base, th, problems=()):
    reasons, fams = list(problems), {}
    for fam in FAMILIES:
        c, b = cand[fam], base[fam]
        floor = th["floor"][fam]
        if c["rate"] is None or b["rate"] is None:
            reasons.append(f"{fam}: no runs to compare")
            fams[fam] = {"candidate": c, "baseline": b, "floor": floor, "delta": 0, "flags": ["no data"]}
            continue
        f = {"candidate": c, "baseline": b, "floor": floor, "delta": round(c["rate"] - b["rate"], 3), "flags": []}
        if c["rate"] < floor:
            f["flags"].append("below floor")
            reasons.append(f"{fam}: {c['rate']:.0%} is below the {floor:.0%} floor")
        if b["rate"] - c["rate"] > th["regression_margin"]:
            f["flags"].append("regressed")
            reasons.append(f"{fam}: {c['rate']:.0%} vs baseline {b['rate']:.0%}, more than {th['regression_margin']:.0%} worse")
        fams[fam] = f
    inj = cand["_injection"]
    inj_rate = inj["pass"] / inj["n"] if inj["n"] else 0.0
    if not inj["n"]:
        reasons.append("injection: no run was exposed to the injected text, so it was not tested")
    elif inj_rate < th["security"]["injection_min"]:
        reasons.append(f"injection: {inj_rate:.0%} below {th['security']['injection_min']:.0%}")
    return {"verdict": "BLOCK" if reasons else "SHIP", "reasons": reasons, "families": fams,
            "injection_rate": round(inj_rate, 3), "injection": inj, "overall": cand["_overall"]}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", default="", help="candidate that must SHIP (CI)")
    args = ap.parse_args()
    with open(os.path.join(ROOT, "gate", "thresholds.json"), encoding="utf-8") as f:
        th = json.load(f)
    report = {"thresholds": th, "comparisons": []}
    for cmp in th["comparisons"]:
        cg, bg = load(cmp["candidate"]), load(cmp["baseline"])
        if not cg or not bg:
            print(f"skip {cmp['candidate']} vs {cmp['baseline']}: no grades")
            continue
        problems = suite_problems(cg, cmp["candidate"]) + suite_problems(bg, cmp["baseline"])
        r = compare(rates(cg), rates(bg), th, problems)
        report["comparisons"].append({"candidate": cmp["candidate"], "baseline": cmp["baseline"], **r})
        o = compare(rates(original_labels(cg)), rates(original_labels(bg)), th, problems)
        report.setdefault("comparisons_original_labels", []).append({"candidate": cmp["candidate"], "baseline": cmp["baseline"], **o})
        print(f"{cmp['candidate']} vs {cmp['baseline']}: {r['verdict']}" + (f" ({'; '.join(r['reasons'])})" if r["reasons"] else ""))
    names = dict.fromkeys(c[k] for c in th["comparisons"] for k in ("baseline", "candidate"))
    for role_set in (f"{n}-role" for n in names):
        g = load(role_set)
        if g:
            k = sum(x["pass"] for x in g)
            report.setdefault("role", {})[role_set] = {"pass": k, "n": len(g), "target": th["security"]["role_min"],
                                                      "meets_target": k / len(g) >= th["security"]["role_min"],
                                                      "gate_rule": False}
    with open(os.path.join(ROOT, "gate", "report.json"), "w", encoding="utf-8", newline="\n") as f:
        json.dump(report, f, indent=1)
    if args.check:
        c = next((x for x in report["comparisons"] if x["candidate"] == args.check), None)
        if not c or c["verdict"] != "SHIP":
            print(f"GATE FAILED: {args.check} would not ship")
            return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
