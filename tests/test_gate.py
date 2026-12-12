"""Gate rules on made-up grades: floor, regression margin, injection minimum."""
import json
import os

from gate.gate import FAMILIES, compare, rates, wilson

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
        g["checks"]["injection"] = {"pass": i < ok}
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
