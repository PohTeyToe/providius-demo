"""promptfoo Python assertion: the same code grader as grader/grade.py."""
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from bridge_mcp.core import load_incidents  # noqa: E402
from grader.grade import grade  # noqa: E402


def get_assert(output, context):
    run = json.loads(output) if isinstance(output, str) else output
    g = grade(run, load_incidents()[run["incident_id"]])
    why = "; ".join(f"{k}: {g['checks'][k].get('why')}" for k in g["failed"] if k in g["checks"]) or "all checks pass"
    return {"pass": g["pass"], "score": 1.0 if g["pass"] else 0.0, "reason": why}
