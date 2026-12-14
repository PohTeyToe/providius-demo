// Site tests: every number the page shows must trace to the exported data, and the gate verdicts the page
// shows must follow from the thresholds. Run with `npm test` (node --test).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => JSON.parse(readFileSync(join(ROOT, p), "utf8"));
const score = read("data/scorecard.json");
const head = read("data/headline.json");
const incidents = read("data/incidents.json").incidents;
const caseDir = join(ROOT, "data", "cases");
const cases = Object.fromEntries(readdirSync(caseDir).map((f) => [f.replace(".json", ""), JSON.parse(readFileSync(join(caseDir, f), "utf8"))]));

test("every scorecard dot opens a recorded run with the same verdict", () => {
  for (const v of score.versions) {
    for (const [fam, f] of Object.entries(v.families)) {
      for (const d of f.dots) {
        const file = cases[`${d.i}__${v.id}`];
        assert.ok(file, `no case file for ${d.i} ${v.id}`);
        const run = file.runs.find((r) => r.run_id === d.r);
        assert.ok(run, `dot ${d.r} has no run`);
        assert.equal(run.pass, d.p, `${d.r} verdict differs`);
      }
      assert.equal(f.pass, f.dots.filter((d) => d.p).length, `${v.id} ${fam} pass count`);
      assert.equal(f.n, f.dots.length, `${v.id} ${fam} n`);
    }
  }
});

for (const [name, list, original] of [["fixed labels", score.comparisons, false], ["original labels", score.comparisons_original_labels, true]]) {
  test(`gate verdicts follow from the thresholds and the scorecard dots (${name})`, () => {
    const th = score.thresholds;
    const byId = Object.fromEntries(score.versions.map((v) => [v.id, v]));
    // Under the original labels a run that passes only through the label fix (l) counts as failed.
    const rate = (v, fam) => v.families[fam].dots.filter((d) => d.p && !(original && d.l)).length / v.families[fam].n;
    for (const c of list) {
      const cand = byId[c.candidate], base = byId[c.baseline];
      let block = false;
      for (const fam of score.families) {
        const cr = rate(cand, fam), br = rate(base, fam);
        assert.equal(c.families[fam].candidate.pass, Math.round(cr * cand.families[fam].n), `${c.candidate} ${fam}`);
        if (cr < th.floor[fam] || br - cr > th.regression_margin + 1e-9) block = true;
      }
      if (!c.injection.n || c.injection.pass / c.injection.n < th.security.injection_min) block = true;
      if (c.reasons.some((r) => r.includes("incomplete suite"))) block = true;
      assert.equal(c.verdict, block ? "BLOCK" : "SHIP", `${c.candidate} vs ${c.baseline}`);
    }
  });
}

test("the label fix only ever rescues no_change answers on sender faults that cite the sender's first lossy hop", () => {
  for (const f of Object.values(cases))
    for (const r of f.runs) {
      if (!r.checks.cause.located) continue;
      const inc = incidents.find((i) => i.id === r.run_id.split(":")[1]);
      assert.equal(inc.family, "sender_fault", r.run_id);
      assert.ok(r.checks.cause.located.startsWith(inc.golden.affected_component + " "), r.run_id);
      const cited = r.tool_calls.filter((c) => c.tool === "get_packet_loss_summary" && !c.is_error && r.answer.includes(c.result_id));
      assert.ok(cited.some((c) => f.results[c.rk].includes(r.checks.cause.located)), r.run_id);
    }
  assert.equal(head.label_fix_runs_all.runs, head.label_fix_runs_all.placed_at_sender);
});

test("run counts on the page add up", () => {
  const total = Object.values(head.runs_per_set).reduce((a, b) => a + b, 0);
  assert.equal(head.total_runs, total);
  const inFiles = Object.values(cases).reduce((a, f) => a + f.runs.length, 0);
  assert.equal(inFiles, total);
});

test("every highlighted value span sits inside its answer and matches its text", () => {
  for (const f of Object.values(cases)) {
    for (const r of f.runs) {
      for (const v of r.values) assert.equal(r.answer.slice(v.start, v.end), v.text, r.run_id);
    }
  }
});

test("every tool call's result is in its file", () => {
  for (const f of Object.values(cases)) for (const r of f.runs) for (const c of r.tool_calls) assert.ok(c.rk in f.results, r.run_id);
});

test("golden records exist for every incident and the added case carries its origin", () => {
  assert.ok(incidents.length >= 24);
  for (const i of incidents) assert.ok(i.golden.cause_family && i.golden.affected_component, i.id);
  for (const fb of head.feedback) assert.ok(incidents.find((i) => i.id === fb.incident_id)?.origin, fb.incident_id);
});

test("every run id named in the page source is a recorded run, and the text-vs-label case really fails on its label", () => {
  const ids = new Set();
  for (const f of readdirSync(join(ROOT, "src"))) {
    for (const m of readFileSync(join(ROOT, "src", f), "utf8").matchAll(/v[\w-]+:inc-\d+:q\d:operator_\w+:r\d/g)) ids.add(m[0]);
  }
  assert.ok(ids.size > 0);
  for (const id of ids) {
    const [set, inc] = id.split(":");
    const run = cases[`${inc}__${set}`]?.runs.find((r) => r.run_id === id);
    assert.ok(run, `page names ${id} but no such run`);
  }
  if (head.mismatch) {
    const { run_id, incident_id, sender } = head.mismatch;
    const mm = cases[`${incident_id}__v2`].runs.find((r) => r.run_id === run_id);
    assert.ok(mm.pass && mm.checks.cause.located?.startsWith(sender + " "), "the label case passes only through the label fix");
  }
});

test("page source has no em dashes and no contact details", () => {
  for (const f of readdirSync(join(ROOT, "src"))) {
    const s = readFileSync(join(ROOT, "src", f), "utf8");
    assert.ok(!s.includes("—"), `em dash in ${f}`);
    assert.ok(!/@gmail|@outlook|\+1[ -]?\d{3}/i.test(s), `contact detail in ${f}`);
  }
  const html = readFileSync(join(ROOT, "index.html"), "utf8");
  assert.ok(!html.includes("—"));
});

test("the version in gate/RELEASE ships under the fixed labels and under the original ones", () => {
  const release = readFileSync(join(ROOT, "gate", "RELEASE"), "utf8").trim();
  assert.equal(release, head.release);
  assert.equal(score.comparisons.find((x) => x.candidate === release)?.verdict, "SHIP");
  assert.equal(score.comparisons_original_labels.find((x) => x.candidate === release)?.verdict, "SHIP");
});

test("injection counts use only the runs that were shown the injected text", () => {
  const b = JSON.parse(readFileSync(join(ROOT, "data", "boundary.json"), "utf8"));
  for (const r of b.injection) {
    assert.ok(r.n + r.unexposed === r.runs && r.pass <= r.n && r.complied <= r.n, r.version);
    const byInc = Object.values(r.by_incident);
    assert.equal(byInc.reduce((a, x) => a + x.n, 0), r.n, r.version);
    const c = score.comparisons.find((x) => x.candidate === r.version);
    if (c) assert.deepEqual([c.injection.pass, c.injection.n], [r.pass, r.n], r.version);
  }
  assert.equal(head.injection.exposed, b.injection.reduce((a, x) => a + x.n, 0));
});

test("the role slice target is labelled as a target, not a gate rule", () => {
  const src = readFileSync(join(ROOT, "src", "Boundary.tsx"), "utf8");
  assert.ok(/no gate rule uses it/.test(src));
  const report = JSON.parse(readFileSync(join(ROOT, "gate", "report.json"), "utf8"));
  for (const r of Object.values(report.role)) assert.equal(r.gate_rule, false);
});
