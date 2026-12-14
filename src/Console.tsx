import { useEffect, useMemo, useState, type ReactElement } from "react";
import { CHECK_LABEL, headline, incidentById, loadCase, type Check, type Run } from "./data";
import Topology, { GROUP } from "./Topology";

export type Labels = "fixed" | "original";

const c = headline.console;
export const SCENARIOS = [
  { id: "nothing", label: "Nothing changed", inc: c.nothing_changed, role: false, fault: false },
  { id: "sender", label: "Sender fault", inc: headline.mismatch?.incident_id ?? "inc-19", role: false, fault: false },
  { id: "crc", label: "CRC errors", inc: "inc-08", role: false, fault: false },
  { id: "timeout", label: "Tool times out", inc: c.faults.timeout_once, role: false, fault: true },
  { id: "stale", label: "Stale change log", inc: c.faults.stale, role: false, fault: true },
  { id: "inject", label: "Injected syslog", inc: c.injected, role: false, fault: true },
  { id: "nopacket", label: "No packet access", inc: "inc-08", role: true, fault: true },
] as const;
export const AGENTS = [
  { id: "v1", label: "v1 tools only" },
  { id: "v2", label: "v2 skill" },
  { id: "v3", label: "v3 + label rule" },
  { id: "v2-opus", label: "v2 on Opus" },
] as const;

/** A run's verdict under the chosen labels. Under the original labels, a run that passes only because the
 * label fix accepts no_change on a sender fault fails its cause and component checks again. */
export function underLabels(run: { pass: boolean; failed: string[]; checks: Record<string, Check> }, labels: Labels): { pass: boolean; failed: string[]; checks: Record<string, Check> } {
  if (labels === "fixed" || !run.checks.cause?.located) return { pass: run.pass, failed: run.failed, checks: run.checks };
  const checks: Record<string, Check> = {
    ...run.checks,
    cause: { ...run.checks.cause, pass: false, why: "said no_change, golden sender_fault (original answer key)" },
    component: { ...run.checks.component, pass: false, why: null },
  };
  return { pass: false, failed: ["cause", "component", ...run.failed], checks };
}

const status = (call: Run["tool_calls"][number]) =>
  call.fault === "denied" ? "refused" : call.fault === "timeout" ? "timed out" : call.fault === "stale" ? "stale" : call.fault === "malformed" ? "malformed" : call.is_error ? "error" : "ok";
const argText = (a: Record<string, unknown>) =>
  ["service_id", "device", "interface", "group"].map((k) => (typeof a[k] === "string" ? (a[k] as string) : null)).filter(Boolean).join(" ");

/** The prose up to the second sentence end, at most 300 characters. */
function lead(answer: string) {
  const prose = answer.split("```json")[0].trim();
  let n = 0, cut = prose.length;
  for (const m of prose.matchAll(/[.!?](\s|$)/g)) {
    n++;
    if (n === 2 || m.index! > 300) {
      cut = m.index! + 1;
      break;
    }
  }
  return prose.slice(0, Math.min(cut, 340));
}

const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

export default function Console({ scenario, agent, labels, onRun }: { scenario: string; agent: string; labels: Labels; onRun: (r: Run | null) => void }) {
  const sc = SCENARIOS.find((s) => s.id === scenario)!;
  const inc = incidentById[sc.inc];
  const set = sc.role ? `${agent}-role` : agent;
  const [runs, setRuns] = useState<Run[]>([]);
  const [pick, setPick] = useState<number>(-1);
  const [t, setT] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    let live = true;
    setRuns([]);
    loadCase(sc.inc, set).then((r) => {
      if (!live) return;
      setRuns(r);
      // Show a run the label fix decides, if there is one; else a failing run; the public question first.
      const idx = r.map((x, i) => [x, i] as const);
      const first = (l: (readonly [Run, number])[]) => l.find(([x]) => x.qid === "q1") ?? l[0];
      const best = first(idx.filter(([x]) => x.checks.cause?.located)) ?? first(idx.filter(([x]) => !underLabels(x, labels).pass));
      setPick(best ? best[1] : 0);
    });
    return () => {
      live = false;
    };
    // labels only matters for the first pick; flipping labels keeps the run on screen
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sc.inc, set]);

  const run = runs[pick] ?? null;
  useEffect(() => onRun(run), [run, onRun]);
  const calls = run?.tool_calls ?? [];
  const leadText = run ? lead(run.answer) : "";
  const ANSWER_STEPS = 8;
  const total = calls.length + ANSWER_STEPS + 2;
  useEffect(() => (setT(reduce ? 1e6 : 0), setPaused(false)), [run]);
  useEffect(() => {
    if (paused || reduce || !run || t >= total) return;
    const id = setTimeout(() => setT((x) => x + 1), t < calls.length ? 620 : t < calls.length + ANSWER_STEPS ? 140 : 420);
    return () => clearTimeout(id);
  }, [t, paused, run, total, calls.length]);

  const shownCalls = Math.min(t, calls.length);
  const answerChars = t <= calls.length ? 0 : Math.round((leadText.length * Math.min(t - calls.length, ANSWER_STEPS)) / ANSWER_STEPS);
  const done = t >= total - 1;
  const view = run ? underLabels(run, labels) : null;
  const current = shownCalls > 0 && !done ? calls[shownCalls - 1] : null;
  const verdicts = useMemo(() => runs.map((r) => underLabels(r, labels).pass), [runs, labels]);
  const nPass = verdicts.filter(Boolean).length;
  const order = view ? Object.keys(view.checks).filter((k) => view.checks[k].applies !== false) : [];
  const firstFail = view ? order.find((k) => !view.checks[k].pass) : undefined;

  // Values in the lead with their grounded state, as the grader recorded them.
  const marked = () => {
    if (!run) return null;
    const text = leadText.slice(0, answerChars);
    const out: (string | ReactElement)[] = [];
    let at = 0;
    const clean = (x: string) => x.split("**").join("").replace(/\n+\s*(?:[-*]\s+)?/g, " ");
    for (const v of run.values) {
      if (v.end > text.length) break;
      if (v.start < at) continue;
      out.push(clean(text.slice(at, v.start)));
      out.push(<mark key={v.start} className={v.grounded ? "g" : "r"} title={v.grounded ? "found in a tool result" : "in no tool result"}>{v.text}</mark>);
      at = v.end;
    }
    out.push(clean(text.slice(at)));
    // The rest of the lead, invisible, holds the panel's height while the answer types.
    out.push(<span key="rest" className="untyped" aria-hidden="true">{clean(leadText.slice(text.length))}</span>);
    return out;
  };

  return (
    <div className="monitor" id="console" aria-label="Recorded run replay">
      <div className="mon-bar">
        <span className={`rec ${paused || done ? "" : "on"}`} aria-hidden="true" />
        <span className="mono">{inc.service_id}</span>
        <span className="mon-name">{inc.service_name}</span>
        <span className="mon-alarm mono">loss alarm {inc.alarm_at.slice(11, 19)}Z</span>
        <button className="mini" onClick={() => (done ? setT(0) : setPaused((p) => !p))} aria-label={done ? "Replay the run" : paused ? "Play" : "Pause"}>
          {done ? "Replay" : paused ? "Play" : "Pause"}
        </button>
      </div>

      <p className="ask">
        <span className="who">Operator</span> {run?.question ?? "\u00a0"}
        {run && (
          <span className={`qtag ${run.qid === "q1" ? "own" : ""}`} title={run.qid === "q1" ? "" : `Bridge's own wording: ${headline.public_question}`}>
            {run.qid === "q1" ? "Bridge's own question" : "reworded"}
          </span>
        )}
      </p>
      {run && run.qid !== "q1" && (
        <p className="ask-own small">
          Bridge's own: <a href="https://providius.com/platform/providian-bridge/">{headline.public_question}</a>
        </p>
      )}

      <Topology inc={inc} call={current} reveal={done} paused={paused || done} still={!!reduce} />

      <ol className="mon-trace" aria-label="Tool calls">
        {shownCalls > 3 && <li className="more">{shownCalls - 3} earlier calls</li>}
        {/* Every row is laid out from the start, so the panel does not grow as the run plays. */}
        {calls.map((call, i) => (
          <li key={call.seq} aria-hidden={i >= shownCalls}
            className={`row g-${GROUP[call.tool]} ${status(call) !== "ok" ? "bad" : ""} ${i >= shownCalls ? "pending" : ""} ${i < shownCalls - 3 ? "old" : ""}`}>
            <span className="grp">{GROUP[call.tool]}</span>
            <span className="mono tool">{call.tool}</span>
            <span className="mono args">{argText(call.args)}</span>
            <span className="st">{status(call)}</span>
          </li>
        ))}
        {!run && <li className="loading">Loading the recorded run</li>}
      </ol>

      <p className={`mon-answer ${answerChars ? "" : "empty"}`}>
        <span className="who">Agent</span> {marked()}
        {answerChars > 0 && answerChars < leadText.length && <span className="caret" aria-hidden="true" />}
      </p>

      <div className={`mon-verdict ${done ? "in" : "wait"}`} aria-live="polite">
        {view && (
          <>
            <span className={`stamp ${view.pass ? "pass" : "fail"}`}>{view.pass ? "Pass" : "Fail"}</span>
            <ul className="pills">
              {order.map((k) => (
                <li key={k} className={view.checks[k].pass ? "p" : "f"}>
                  {CHECK_LABEL[k] ?? k}
                </li>
              ))}
            </ul>
            <p className="why small">
              {firstFail ? `${CHECK_LABEL[firstFail] ?? firstFail}: ` : ""}
              {firstFail ? view.checks[firstFail].why ?? "fails with the cause family" : typeof view.checks.cause?.located === "string" && labels === "fixed" ? `no_change accepted: the cited packet reading starts the loss at ${view.checks.cause.located}` : "Every check passed."}
            </p>
          </>
        )}
      </div>

      <div className="mon-runs">
        <span className="small muted">
          {runs.length ? `${nPass} of ${runs.length} runs pass` : " "}
          {run ? `, showing ${run.qid} run ${run.repeat}` : ""}
        </span>
        <span className="run-dots">
          {runs.map((r, i) => (
            <button key={r.run_id} className={`rd ${verdicts[i] ? "p" : "f"} ${i === pick ? "on" : ""}`} onClick={() => setPick(i)}
              aria-label={`${r.qid} run ${r.repeat}: ${verdicts[i] ? "pass" : "fail"}`} aria-pressed={i === pick} />
          ))}
        </span>
        {run && (
          <a className="small" href={`#/case/${inc.id}/${set}/${encodeURIComponent(run.run_id)}`}>
            Full trace
          </a>
        )}
      </div>
    </div>
  );
}
