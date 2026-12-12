import { headline, scorecard, SET_LABEL, pct } from "./data";
import { Verdict } from "./bits";

const BRIDGE = "https://providius.com/platform/providian-bridge/";

const caseLink = (runId: string) => {
  const [set, inc] = runId.split(":");
  return `#/case/${inc}/${set}/${encodeURIComponent(runId)}`;
};

export default function Start() {
  const h = headline;
  const feat = h.featured_ungrounded;
  const ungroundedTotal = Object.values(h.ungrounded_runs).reduce((a, b) => a + b, 0);
  const mismatch = h.mismatch;
  return (
    <section className="page start">
      <div className="start-grid">
        <div>
          <p className="kicker">An eval suite and release gate for an MCP incident agent</p>
          <h1>Is the answer right, every time, and does it rest on evidence the tools returned?</h1>
          <div className="intro">
            <p>
              Providian Bridge connects AI clients to Providius's NVRT, BMG and CRIO through MCP, and its{" "}
              <a href={BRIDGE}>public page</a> asks the kind of question an operator types mid-incident: <q>{h.public_question}</q> An answer to
              that is only useful if it's right every time, rests on evidence the tools actually returned, and stays inside what the operator is
              allowed to see.
            </p>
            <p>
              So I built the test bench for it, not the agent: a stand-in MCP server over a synthetic ST 2110 plant with {h.incidents} planted
              incidents, Claude answering each question {h.repeats} times, and code grading every run for the right cause, grounded evidence,
              allowed tools, and honest "nothing changed" answers.
            </p>
            <p>
              What it found: when the loss starts at the sender, the agent often traces it there, says nothing changed and labels it "no
              change", while the golden record calls it a sender fault. That is partly my own label scheme, which lets the two overlap; the fix
              belongs in the answer format, not in another prompt rule.
            </p>
            <p>
              Start with the scorecard
              {mismatch && (
                <>
                  , or open <a href={caseLink(mismatch.run_id)}>an answer that traces the loss to the sender but labels it "no change"</a>
                </>
              )}
              .{" "}
              {feat ? (
                <>
                  {ungroundedTotal} of {h.total_runs.toLocaleString()} answers cited a value no tool returned;{" "}
                  <a href={caseLink(feat.run_id)}>here is one</a>.
                </>
              ) : (
                <>No answer cited a value that no tool returned.</>
              )}
            </p>
            <p className="muted">
              Everything here is synthetic and recorded offline: the facility, the MCP server and the incidents are mine, not Providius's, and
              this doesn't claim anything about how Providian Bridge works inside. Providius didn't ask for this and isn't involved.
            </p>
          </div>

          <div className="actions">
            <a className="btn primary" href="#/scorecard">
              See the scorecard
            </a>
            {(feat || mismatch) && (
              <a className="btn" href={caseLink((feat ?? mismatch)!.run_id)}>
                {feat ? "Open the case with no evidence" : "Open a failing case"}
              </a>
            )}
            <a className="btn" href="#/boundary">
              See the boundary tests
            </a>
          </div>
        </div>

        <aside className="gate-aside" aria-label="Release gate">
          <h2 className="sect">Release gate</h2>
          <p className="lede">
            Same {h.questions} questions, {h.repeats} runs each, graded by code. Floors and margins were committed before any run.{" "}
            <a href="#/method">How the gate decides</a>.
          </p>
          <ul className="gates">
            {scorecard.comparisons.map((c) => (
              <li key={c.candidate}>
                <Verdict v={c.verdict} />
                <div>
                  <p className="gate-title">
                    {SET_LABEL[c.candidate]} <span className="muted">against</span> {SET_LABEL[c.baseline]}
                  </p>
                  <p className="muted small">
                    {c.overall.pass} of {c.overall.n} runs passed ({pct(c.overall.pass / c.overall.n)}).{" "}
                    {c.reasons.length ? `Blocked: ${c.reasons.join("; ")}.` : "No family below its floor or past the regression margin."}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </aside>
      </div>

      <h2 className="sect">What is real here</h2>
      <dl className="real">
        <div>
          <dt className="tag real-tag">Real, public</dt>
          <dd>
            The operator question and the four evidence types (network, timing, flow, packet), from Providius's public{" "}
            <a href={BRIDGE}>Providian Bridge page</a>.
          </dd>
        </div>
        <div>
          <dt className="tag real-tag">Real, recorded</dt>
          <dd>
            {h.total_runs.toLocaleString()} Claude runs through the Claude Code CLI with the MCP server attached, recorded offline and replayed
            here. Grades and gate verdicts are computed by code from those runs. No model is called from this page.
          </dd>
        </div>
        <div>
          <dt className="tag mock-tag">Mock</dt>
          <dd>
            The facility, devices, services, incidents and telemetry (synthetic, seeded). The MCP server and its tool names are a stand-in;
            Providian Bridge's real tools are not public. Field names follow public standards (IEEE 1588 / SMPTE ST 2059, ST 2110, IGMP).
          </dd>
        </div>
        <div>
          <dt className="tag">Not claimed</dt>
          <dd>How Providian Bridge, Providian AI or any Expert Skill work inside. No Providius data, API, screenshot or document is used.</dd>
        </div>
      </dl>
    </section>
  );
}
