"""promptfoo Python provider: one investigation through the same path as harness/run.py.

The prompt promptfoo renders is ignored on purpose: the run needs the incident id to start the right
MCP server, so the provider takes it from the test vars and sends the fixed question from the dataset.
The output is the whole run record as JSON so the assertion can grade the tool trace too.
"""
import json
import os
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from harness.run import inputs_hash, load_questions, run_one  # noqa: E402


def call_api(prompt, options, context):
    v = context["vars"]
    version = (options.get("config") or {}).get("version", "v2")
    q = next(x for x in load_questions() if x["incident_id"] == v["incident_id"] and x["qid"] == v["qid"])
    out = os.path.join(tempfile.mkdtemp(prefix="pf_"), "run.json")
    rec = run_one(version, q, 0, "operator_full", out, inputs_hash(version, q, "operator_full"))
    if rec.get("harness_error"):
        return {"error": rec["harness_error"]}
    return {"output": json.dumps(rec), "latencyMs": rec.get("wall_ms")}
