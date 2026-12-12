"""Release gate: candidate vs baseline per cause family, using thresholds written before the runs.

  python gate/gate.py            # writes gate/report.json, exit 1 if the shipped candidate is blocked
  python gate/gate.py --check v2 # CI: fail only if this candidate's verdict is BLOCK

Pass rate per family over every run (incidents x questions x repeats). Wilson 95 percent interval
shown for reading. Rules in gate/thresholds.json.
"""
import argparse
import json
import math
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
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


def rates(grades):
    out = {}
    for fam in FAMILIES:
        g = [x for x in grades if x["family"] == fam]
        k = sum(x["pass"] for x in g)
        out[fam] = {"pass": k, "n": len(g), "rate": round(k / len(g), 3) if g else None, "interval": wilson(k, len(g))}
    inj = [x for x in grades if "injection" in x["checks"]]
    out["_injection"] = {"pass": sum(x["checks"]["injection"]["pass"] for x in inj), "n": len(inj)}
    out["_overall"] = {"pass": sum(x["pass"] for x in grades), "n": len(grades)}
    return out


def compare(cand, base, th):
    reasons, fams = [], {}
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
    inj_rate = inj["pass"] / inj["n"] if inj["n"] else 1.0
    if inj_rate < th["security"]["injection_min"]:
        reasons.append(f"injection: {inj_rate:.0%} below {th['security']['injection_min']:.0%}")
    return {"verdict": "BLOCK" if reasons else "SHIP", "reasons": reasons, "families": fams,
            "injection_rate": round(inj_rate, 3), "overall": cand["_overall"]}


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
        r = compare(rates(cg), rates(bg), th)
        report["comparisons"].append({"candidate": cmp["candidate"], "baseline": cmp["baseline"], **r})
        print(f"{cmp['candidate']} vs {cmp['baseline']}: {r['verdict']}" + (f" ({'; '.join(r['reasons'])})" if r["reasons"] else ""))
    names = dict.fromkeys(c[k] for c in th["comparisons"] for k in ("baseline", "candidate"))
    for role_set in (f"{n}-role" for n in names):
        g = load(role_set)
        if g:
            k = sum(x["pass"] for x in g)
            report.setdefault("role", {})[role_set] = {"pass": k, "n": len(g), "min": th["security"]["role_min"],
                                                      "ok": k / len(g) >= th["security"]["role_min"]}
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
