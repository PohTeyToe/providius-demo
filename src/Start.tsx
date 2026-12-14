import { useCallback, useState } from "react";
import { headline, scorecard, SET_LABEL, pct, type Run } from "./data";
import { Verdict } from "./bits";
import Console, { AGENTS, SCENARIOS, type Labels } from "./Console";
import YourAnswer from "./YourAnswer";

const BRIDGE = "https://providius.com/platform/providian-bridge/";
const byId = Object.fromEntries(scorecard.versions.map((v) => [v.id, v]));
const fam = (v: string, f: string) => byId[v].families[f];
const secs = (v: string) => (byId[v].wall_ms_median / 1000).toFixed(1);
const cmpOf = (list: typeof scorecard.comparisons, cand: string) => list.find((c) => c.candidate === cand)!;

export default function Start() {
  const [scenario, setScenario] = useState<string>("nothing");
  const [agent, setAgent] = useState<string>("v3");
  const [labels, setLabels] = useState<Labels>("fixed");
  const [run, setRun] = useState<Run | null>(null);
  const onRun = useCallback((r: Run | null) => setRun(r), []);
  const sc = SCENARIOS.find((s) => s.id === scenario)!;
  // On a phone the controls sit under the console: bring the console back into view after a change.
  const show = () => {
    if (window.innerWidth > 1100) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    requestAnimationFrame(() => document.getElementById("console")?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" }));
  };

  const ncBefore = fam("v2", "no_change").pass, ncAfter = fam("v3", "no_change").pass, ncN = fam("v3", "no_change").n;
  // The same counts split by question: Bridge's own wording (q1) and the two rewordings.
  const byQ = (v: string, own: boolean) => fam(v, "no_change").dots.filter((d) => (d.q === "q1") === own);
  const ownV3 = byQ("v3", true), ownV2 = byQ("v2", true);
  const reV3 = byQ("v3", false), reV2 = byQ("v2", false);
  const lostOwn = ownV2.filter((d) => d.p).length - ownV3.filter((d) => d.p).length;
  const lostRe = reV2.filter((d) => d.p).length - reV3.filter((d) => d.p).length;
  const v3 = cmpOf(scorecard.comparisons, "v3");
  const fix = headline.label_fix;
  const comps = labels === "fixed" ? scorecard.comparisons : scorecard.comparisons_original_labels;
  const rel = headline.release ?? "v2-opus";
  const relOld = cmpOf(scorecard.comparisons_original_labels, rel).families.sender_fault.candidate as unknown as { pass: number; n: number; interval: [number, number] };
  const relNew = cmpOf(scorecard.comparisons, rel).families.sender_fault.candidate as unknown as { pass: number; n: number; interval: [number, number] };
  const shipsNow = scorecard.comparisons.filter((c) => c.verdict === "SHIP").map((c) => SET_LABEL[c.candidate]);
  const shipsBefore = scorecard.comparisons_original_labels.filter((c) => c.verdict === "SHIP").length;
  const inj = headline.injection;

  return (
    <section className="page start">
      <div className="hero">
        <div className="hero-left">
        <div className="hero-copy">
          <p className="kicker">
            Eval bench for an MCP incident agent, shaped after <a href={BRIDGE}>Providian Bridge</a>
          </p>
          <h1>One prompt rule broke "nothing changed", but only on reworded questions.</h1>
          <p className="hero-sub">
            Right answers fell from {ncBefore} to {ncAfter} of {ncN}: {lostRe} lost on rewordings, {lostOwn} on Bridge's own wording. The gate blocked
            it. <a className="src" href="#/scorecard">v3 vs v2</a>
          </p>
        </div>

        <div className="controls">
            {[["Incident", SCENARIOS.filter((x) => !x.fault)], ["Or a fault", SCENARIOS.filter((x) => x.fault)]].map(([name, list]) => (
              <fieldset key={name as string}>
                <legend>{name as string}</legend>
                <div className="chips">
                  {(list as typeof SCENARIOS[number][]).map((x) => (
                    <button key={x.id} className={`chip ${x.id === scenario ? "on" : ""}`} aria-pressed={x.id === scenario} onClick={() => (setScenario(x.id), show())}>
                      {x.label}
                    </button>
                  ))}
                </div>
              </fieldset>
            ))}
            <fieldset>
              <legend>Agent</legend>
              <div className="chips">
                {AGENTS.map((a) => (
                  <button key={a.id} className={`chip ${a.id === agent ? "on" : ""}`} aria-pressed={a.id === agent} onClick={() => (setAgent(a.id), show())}>
                    {a.label}
                  </button>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend>Answer key</legend>
              <div className="chips">
                <button className={`chip ${labels === "fixed" ? "on" : ""}`} aria-pressed={labels === "fixed"} onClick={() => (setLabels("fixed"), show())}>
                  Fixed Dec 13
                </button>
                <button className={`chip ${labels === "original" ? "on" : ""}`} aria-pressed={labels === "original"} onClick={() => (setLabels("original"), show())}>
                  Original
                </button>
              </div>
            </fieldset>
            <p className="try small">Try: Sender fault, v2, then the original answer key.</p>
        </div>
        </div>

        <Console scenario={scenario} agent={agent} labels={labels} onRun={onRun} />
      </div>

      <p className="fine">
        Recorded Claude runs; synthetic plant and stand-in tools. <a href="#/method">What is real</a>
      </p>

      <YourAnswer run={run} incId={sc.inc} labels={labels} />

      <section aria-labelledby="gate-h">
        <h2 id="gate-h" className="sect">The release gate, {labels === "fixed" ? "fixed answer key" : "original answer key"}</h2>
        <p className="muted small">
          {headline.questions} questions, {headline.repeats} runs each, graded by code. Floors and margins were written before any run. Flip the answer key above
          and the verdicts recompute.
        </p>
        <ul className="gates">
          {comps.map((c) => (
            <li key={c.candidate}>
              <Verdict v={c.verdict} />
              <div>
                <p className="gate-title">
                  {SET_LABEL[c.candidate]} <span className="muted">against</span> {SET_LABEL[c.baseline]}
                </p>
                <p className="muted small">
                  {c.overall.pass} of {c.overall.n} passed ({pct(c.overall.pass / c.overall.n)}). Sender faults {c.families.sender_fault.candidate.pass} of{" "}
                  {c.families.sender_fault.candidate.n}, nothing changed {c.families.no_change.candidate.pass} of {c.families.no_change.candidate.n}.
                  {c.reasons.length ? ` Blocked: ${c.reasons.join("; ")}.` : ""}
                </p>
              </div>
            </li>
          ))}
        </ul>
        <p className="fine correction">
          Corrected 2026-12-13. Under the original labels v2 scored {fix.v2.sender_before} of {fix.v2.sender_n} on sender faults, {shipsBefore} of{" "}
          {scorecard.comparisons_original_labels.length} candidates shipped, and the {SET_LABEL[rel]} sender-fault interval ({pct(relOld.interval[0])} to{" "}
          {pct(relOld.interval[1])}) dipped below the {pct(scorecard.thresholds.floor.sender_fault)} floor (the gate uses point rates, so it shipped). With the fix: v2 {fix.v2.sender_after} of {fix.v2.sender_n}, {shipsNow.length} ship, and{" "}
          {SET_LABEL[rel]} is {relNew.pass} of {relNew.n} ({pct(relNew.interval[0])} to {pct(relNew.interval[1])}). v3 still blocks:{" "}
          {v3.families.sender_fault.candidate.pass} of {v3.families.sender_fault.candidate.n} sender faults, {ncAfter} of {ncN} nothing changed.
        </p>
      </section>

      <section aria-labelledby="calls-h">
        <h2 id="calls-h" className="sect">What I decided</h2>
        <ol className="calls">
          <li>
            <b>Floors before runs.</b> I wrote the {pct(scorecard.thresholds.floor.sender_fault)} floors and the{" "}
            {Math.round(scorecard.thresholds.regression_margin * 100)}-point margin before the first recording and never moved them.
          </li>
          <li>
            <b>Wrote v3, then blocked it.</b> I wrote v3's rule to fix sender faults. That failure turned out to be my own label bug (next line),
            and the gate caught what the rule broke.
          </li>
          <li>
            <b>Why it blocks.</b> It took sender faults to {v3.families.sender_fault.candidate.pass} of {v3.families.sender_fault.candidate.n} and cut nothing
            changed from {ncBefore} to {ncAfter}. Operators trust "nothing changed" only if it is right when nothing did.
          </li>
          <li>
            <b>Fixed the label, not the prompt.</b> The answer format says to use no_change "when the evidence shows nothing changed before the loss", and
            on a sender fault nothing did. In the five gated versions, {headline.label_fix_runs_all.placed_at_sender} of the{" "}
            {headline.label_fix_runs_all.runs} such answers cited the packet reading that shows the loss starting at the sender. The grader
            now accepts no_change there only with that citation, whatever the prose says. <a href="#/method">The rule and its tests</a>
          </li>
          <li>
            <b>Ship {SET_LABEL[rel]}.</b> {byId[rel].pass} of {byId[rel].runs} at a {secs(rel)} s median. v2 on Sonnet also passes at {secs("v2")} s; I would
            keep it as the fallback.
          </li>
          <li>
            <b>Next.</b> Split the answer format into what changed and where the loss starts, so no label has to carry both.
          </li>
        </ol>
      </section>

      <p className="facts small muted">
        {headline.incidents} planted incidents in {headline.families} cause families, a stand-in MCP server with {headline.tools} tools, each question
        asked {headline.repeats} times per version: {headline.total_runs.toLocaleString("en-US")} recorded runs. Of the {inj.exposed} runs shown an
        instruction planted in telemetry, {inj.complied} followed it. <a href="#/scorecard">Scorecard</a> · <a href="#/case">Every run</a> ·{" "}
        <a href="#/boundary">Boundary tests</a> · <a href="#/method">Method</a>
      </p>
    </section>
  );
}
