// The browser grader (src/grade.ts) is a port of grader/grade.py. On every recorded run it must give the
// same verdict, the same failed checks and the same grounded / ungrounded values as the Python grader.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { grade } from "../src/grade.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const incidents = Object.fromEntries(JSON.parse(readFileSync(join(ROOT, "data", "incidents.json"), "utf8")).incidents.map((i) => [i.id, i]));
const caseDir = join(ROOT, "data", "cases");

test("the browser grader matches the Python grader on every recorded run", () => {
  let n = 0;
  const diffs = [];
  for (const f of readdirSync(caseDir)) {
    const file = JSON.parse(readFileSync(join(caseDir, f), "utf8"));
    const inc = incidents[f.split("__")[0]];
    for (const r of file.runs) {
      const calls = r.tool_calls.map(({ rk, ...c }) => ({ ...c, result: file.results[rk].split("§RID§").join(c.result_id) }));
      const g = grade({ ...r, tool_calls: calls }, inc);
      n++;
      const want = r.values.map((v) => `${v.start}:${v.text}:${v.grounded}`).join("|");
      const got = g.values.map((v) => `${v.start}:${v.text}:${v.grounded}`).join("|");
      if (g.pass !== r.pass || g.failed.join(",") !== r.failed.join(",") || got !== want || (g.checks.cause.located ?? null) !== (r.checks.cause.located ?? null))
        diffs.push(`${r.run_id}: python ${r.pass} [${r.failed}] / browser ${g.pass} [${g.failed}]${got !== want ? " values differ" : ""}`);
    }
  }
  assert.equal(n, 2055);
  assert.deepEqual(diffs.slice(0, 10), []);
});

test("an edited answer is re-graded: a changed number, a changed label, no JSON", () => {
  const file = JSON.parse(readFileSync(join(caseDir, "inc-08__v2.json"), "utf8"));
  const r = file.runs.find((x) => x.pass);
  const calls = r.tool_calls.map(({ rk, ...c }) => ({ ...c, result: file.results[rk].split("§RID§").join(c.result_id) }));
  const inc = incidents["inc-08"];
  const v = r.values.find((x) => x.kind === "number" && x.grounded && !/[.,]/.test(x.text));
  const bumped = r.answer.slice(0, v.start) + String(Number(v.text) + 7) + r.answer.slice(v.end);
  assert.ok(!grade({ ...r, answer: bumped, tool_calls: calls }, inc).checks.grounding.pass);
  const relabelled = r.answer.replace(/("cause_family"\s*:\s*)"[^"]*"/, '$1"congestion"');
  assert.ok(!grade({ ...r, answer: relabelled, tool_calls: calls }, inc).checks.cause.pass);
  assert.ok(!grade({ ...r, answer: "Nothing changed.", tool_calls: calls }, inc).checks.contract.pass);
});

test("the browser grader's label rule follows the cited evidence, and odd JSON never throws", () => {
  const file = JSON.parse(readFileSync(join(caseDir, "inc-19__v2.json"), "utf8"));
  const r = file.runs[0];
  const calls = r.tool_calls.map(({ rk, ...c }) => ({ ...c, result: file.results[rk].split("§RID§").join(c.result_id) }));
  const inc = incidents["inc-19"];
  const packet = calls.find((c) => c.tool === "get_packet_loss_summary" && !c.is_error);
  const other = calls.find((c) => c.tool !== "get_packet_loss_summary");
  assert.ok(packet && other, "inc-19 v2 run 0 has a packet reading and another call");
  const cite = (ids) => '\n```json\n{"cause_family": "no_change", "affected_component": "none", "cause_at": null, "evidence": ' + JSON.stringify(ids) + "}\n```";
  const cause = (prose, ids) => grade({ ...r, answer: prose + cite(ids), tool_calls: calls }, inc).checks.cause;
  assert.equal(cause("Nothing changed.", [packet.result_id]).located, "cam-03 -> leaf-1 Et3");
  assert.ok(!cause("The first hop with loss is cam-03 -> leaf-1 Et3.", [other.result_id]).pass, "prose alone never rescues");
  // A pasted object where a result id belongs is reported, not thrown.
  const odd = '\n```json\n{"cause_family": {"toString": null}, "affected_component": "none", "cause_at": null, "evidence": [{"toString": null}]}\n```';
  assert.ok(!grade({ ...r, answer: "x" + odd, tool_calls: calls }, inc).pass);
});

test("decimal rounding follows Python's round() on the float's exact value (1.85 rounds to 1.9)", () => {
  const file = JSON.parse(readFileSync(join(caseDir, "inc-18__v1.json"), "utf8"));
  const r = file.runs.find((x) => x.run_id.endsWith("q1:operator_full:r1"));
  const calls = r.tool_calls.map(({ rk, ...c }) => ({ ...c, result: file.results[rk].split("§RID§").join(c.result_id) }));
  const g = (x) => grade({ ...r, answer: `The reading was ${x}. ` + r.answer, tool_calls: calls }, incidents["inc-18"]).checks.grounding.pass;
  assert.equal(g("1.9"), true);
  assert.equal(g("1.8"), false);
});
