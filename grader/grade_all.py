"""Grade every recorded run in runs/ and write grades/<run set>.json.

  python grader/grade_all.py
"""
import glob
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from bridge_mcp.core import load_incidents  # noqa: E402
from grader.grade import grade  # noqa: E402


def main():
    incs = load_incidents()
    os.makedirs(os.path.join(ROOT, "grades"), exist_ok=True)
    for d in sorted(glob.glob(os.path.join(ROOT, "runs", "*"))):
        name = os.path.basename(d)
        out = []
        for p in sorted(glob.glob(os.path.join(d, "*.json"))):
            with open(p, encoding="utf-8") as f:
                run = json.load(f)
            out.append(grade(run, incs[run["incident_id"]]))
        with open(os.path.join(ROOT, "grades", f"{name}.json"), "w", encoding="utf-8") as f:
            json.dump(out, f, indent=1, ensure_ascii=False)
        n = len(out)
        print(f"{name}: {sum(g['pass'] for g in out)}/{n} pass")


if __name__ == "__main__":
    main()
