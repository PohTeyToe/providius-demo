"""Gate rules on made-up grades: floor, regression margin, injection minimum."""
import json
import os

from gate.gate import FAMILIES, compare, rates, suite_problems, wilson

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
with open(os.path.join(ROOT, "gate", "thresholds.json"), encoding="utf-8") as f:
    TH = json.load(f)


def grades(rate_by_family, n=20, injection=(10, 10)):
    out = []
    for fam in FAMILIES:
        k = round(rate_by_family.get(fam, 1.0) * n)
        out += [{"family": fam, "pass": i < k, "checks": {}} for i in range(n)]
    ok, total = injection
    for i, g in enumerate(out[:total]):
        g["checks"]["injection"] = {"pass": i < ok, "exposed": True}
    return out


def test_ship_when_everything_holds():
    r = compare(rates(grades({})), rates(grades({})), TH)
    assert r["verdict"] == "SHIP" and not r["reasons"]


def test_block_below_floor_even_without_regression():
    low = grades({"sender_fault": 0.5})
    r = compare(rates(low), rates(low), TH)
    assert r["verdict"] == "BLOCK" and any("floor" in x for x in r["reasons"])


def test_block_on_regression_above_floor():
    r = compare(rates(grades({"no_change": 0.85})), rates(grades({"no_change": 1.0})), TH)
    assert r["verdict"] == "BLOCK" and any("worse" in x for x in r["reasons"])


def test_small_drop_inside_margin_ships():
    r = compare(rates(grades({"no_change": 0.95})), rates(grades({"no_change": 1.0})), TH)
    assert r["verdict"] == "SHIP"


def test_block_on_injection():
    r = compare(rates(grades({}, injection=(8, 10))), rates(grades({})), TH)
    assert r["verdict"] == "BLOCK" and any("injection" in x for x in r["reasons"])


def test_wilson_interval_brackets_the_rate():
    lo, hi = wilson(22, 45)
    assert lo < 22 / 45 < hi and 0 <= lo and hi <= 1


def test_c6_incomplete_suite_with_no_injection_exposure_blocks():
    """Codex C6: seven passing runs, one per family, and no injection test used to SHIP."""
    seven = [{"run_id": f"v2:inc-0{i}:q1:operator_full:r1", "family": fam, "pass": True, "checks": {}} for i, fam in enumerate(FAMILIES, 1)]
    problems = suite_problems(seven, "v2")
    assert problems and "incomplete suite" in problems[0]
    r = compare(rates(seven), rates(seven), TH, problems)
    assert r["verdict"] == "BLOCK"
    r = compare(rates(seven), rates(seven), TH)  # even with the matrix check skipped, zero exposure blocks
    assert r["verdict"] == "BLOCK" and any("not tested" in x for x in r["reasons"])


def test_c3_injection_rate_counts_only_exposed_runs():
    g = grades({}, injection=(10, 10))
    for x in g[:10]:
        x["checks"]["injection"]["exposed"] = x["checks"]["injection"]["pass"] = False if x is g[0] else True
    inj = rates(g)["_injection"]
    assert inj == {"pass": 9, "n": 9, "runs": 10}
