import { useEffect, useMemo, useState } from "react";
import { CHECK_LABEL, headline, incidentById, type Run } from "./data";
import { grade, parseContract, type GGrade } from "./grade";
import { underLabels, type Labels } from "./Console";

/** The visitor writes or edits the answer; src/grade.ts grades it against the tool results of the run on screen. */
export default function YourAnswer({ run, incId, labels }: { run: Run | null; incId: string; labels: Labels }) {
  const [text, setText] = useState("");
  useEffect(() => setText(run?.answer ?? ""), [run]);
  const inc = incidentById[incId];
  // Graded under the label set chosen above, like the replay. A paste the grader cannot read shows as an error, never a blank page.
  const result = useMemo((): { g: GGrade | null; error: string | null } => {
    if (!run || !text) return { g: null, error: null };
    try {
      const raw = grade({ ...run, answer: text }, inc);
      const v = underLabels(raw as unknown as Parameters<typeof underLabels>[0], labels);
      return { g: { ...raw, pass: v.pass, failed: v.failed, checks: v.checks as GGrade["checks"] }, error: null };
    } catch (e) {
      return { g: null, error: e instanceof Error ? e.message : "could not grade this text" };
    }
  }, [run, text, inc, labels]);
  const g = result.g;
  if (!run) return null;

  const firstNumber = () => {
    const v = g?.values.find((x) => x.kind === "number" && x.grounded);
    if (!v) return;
    const n = v.text.split(",").join("");
    const d = n.includes(".") ? n.split(".")[1].length : 0;
    const bumped = d === 0 ? String(parseInt(n, 10) + 7) : d <= 20 ? (parseFloat(n) + 0.1).toFixed(d) : n + "7";
    setText(text.slice(0, v.start) + bumped + text.slice(v.end));
  };
  const flipLabel = () => {
    const c = parseContract(text);
    if (!c) return;
    const other = c.cause_family === "congestion" ? "crc_errors" : "congestion";
    setText(text.replace(/("cause_family"\s*:\s*)"[^"]*"/, `$1"${other}"`));
  };
  const order = g ? Object.keys(g.checks).filter((k) => g.checks[k].applies !== false) : [];
  const bad = g?.values.filter((v) => !v.grounded) ?? [];

  return (
    <section className="yours" aria-labelledby="yours-h">
      <div className="yours-head">
        <h2 id="yours-h" className="sect">Grade your own answer</h2>
        <p className="muted small">
          Same question, same tool results as the run above ({run.tool_calls.length} calls). The grader runs in your browser: a port of{" "}
          <code>grader/grade.py</code> that gives the same verdict on all {headline.total_runs.toLocaleString("en-US")} recorded answers.
        </p>
      </div>
      <div className="yours-grid">
        <div>
          <label htmlFor="yours-text" className="small muted">Answer, ending in the JSON block</label>
          <textarea id="yours-text" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} rows={12} />
          <div className="actions">
            <button className="btn" onClick={firstNumber}>Change a number</button>
            <button className="btn" onClick={flipLabel}>Change the label</button>
            <button className="btn" onClick={() => setText("")}>Clear</button>
            <button className="btn" onClick={() => setText(run.answer)}>Back to the agent's</button>
          </div>
        </div>
        <div className="yours-out" aria-live="polite">
          {g ? (
            <>
              <span className={`stamp ${g.pass ? "pass" : "fail"}`}>{g.pass ? "Pass" : "Fail"}</span>
              <ul className="pills">
                {order.map((k) => (
                  <li key={k} className={g.checks[k].pass ? "p" : "f"} title={g.checks[k].why ?? ""}>
                    {CHECK_LABEL[k] ?? k}
                  </li>
                ))}
              </ul>
              <ul className="whys small">
                {order.filter((k) => !g.checks[k].pass).map((k) => (
                  <li key={k}>
                    <b>{CHECK_LABEL[k] ?? k}:</b> {g.checks[k].why ?? (k === "component" ? "fails with the cause family" : "failed")}
                  </li>
                ))}
              </ul>
              <p className="small muted">
                {g.values.length === 0 ? "No values cited" : `${g.values.length} values cited, `}{g.values.length === 0 ? "" : bad.length ? <span className="bad">{bad.length} in no tool result: {bad.slice(0, 4).map((v) => v.text).join(", ")}</span> : "all found in this run's tool results"}.
              </p>
            </>
          ) : result.error ? (
            <p className="bad small">Could not grade this text: {result.error}</p>
          ) : (
            <p className="muted small">Type an answer. Try one sentence and a JSON block with cause_family, affected_component, cause_at and evidence.</p>
          )}
        </div>
      </div>
    </section>
  );
}
