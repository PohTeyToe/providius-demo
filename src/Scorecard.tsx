import { CHECK_LABEL, FAMILY_LABEL, headline, scorecard, SET_LABEL, pct } from "./data";

/** The one-line tool description edit: what it did to the agent's behaviour, with and without the skill. */
function DescEdit() {
  const p = headline.desc_probe;
  if (!p.length) return null;
  return (
    <section aria-labelledby="desc-edit">
      <h2 className="sect" id="desc-edit">
        The edit that changed no code
      </h2>
      <p>
        The candidate changes one line: the description of <span className="mono">get_ptp_status</span>, from a sentence naming PTP,
        grandmasters, clock class and offsets to <q>Returns clock information.</q> Below, for the 4 PTP incidents: how often the agent
        called the tool at all, and how often the run passed. The v2 skill names the tool in its method, so the description has little to
        act on there; v1 names no tool, so it relies on the description.
      </p>
      <div className="table-wrap">
        <table className="plain">
          <thead>
            <tr>
              <th scope="col">Version</th>
              <th scope="col">Called get_ptp_status (PTP incidents)</th>
              <th scope="col">Passed (PTP incidents)</th>
              <th scope="col">Called it (all incidents)</th>
            </tr>
          </thead>
          <tbody>
            {p.map((r) => (
              <tr key={r.set}>
                <th scope="row">{SET_LABEL[r.set]}</th>
                <td className="mono" data-label="Called it (PTP)">
                  {r.ptp_called}/{r.ptp_runs}
                </td>
                <td className="mono" data-label="Passed (PTP)">
                  {r.ptp_pass}/{r.ptp_runs}
                </td>
                <td className="mono" data-label="Called it (all)">
                  {r.all_called}/{r.all_runs}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
import { Dots, RateBar, Verdict } from "./bits";

export default function Scorecard() {
  const { versions, families, thresholds, comparisons } = scorecard;
  return (
    <section className="page">
      <h1>Scorecard</h1>
      <p className="lede">
        Each dot is one run: one question, one repeat, graded by code. Dots for the same question sit together, so five dots in a row are the
        same question asked five times. The bar is the family's pass rate, the bracket under it the 95% interval, and the white tick the
        floor ({pct(thresholds.floor.ptp_timing)}), set before any run. Click a dot to open that run. Graded with the fixed answer key of 2026-12-13; the Start page flips to the original.
      </p>

      <div className="legend" aria-hidden="true">
        <span>
          <span className="dot p" /> pass
        </span>
        <span>
          <span className="dot f" /> fail
        </span>
        <span>
          <span className="floor-key" /> floor
        </span>
      </div>

      <div className="score-wrap">
        <table className="score">
          <thead>
            <tr>
              <th scope="col">Family</th>
              {versions.map((v) => (
                <th scope="col" key={v.id}>
                  <span className="vname">{SET_LABEL[v.id]}</span>
                  <span className="mono small muted">{v.model}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {families.map((fam) => (
              <tr key={fam}>
                <th scope="row">{FAMILY_LABEL[fam]}</th>
                {versions.map((v) => {
                  const f = v.families[fam];
                  return (
                    <td key={v.id} data-label={SET_LABEL[v.id]}>
                      <div className="cell-head">
                        <span className={`rate mono ${f.rate >= thresholds.floor[fam] ? "ok" : "bad"}`}>{pct(f.rate)}</span>
                        <span className="mono small muted">
                          {f.pass}/{f.n}
                        </span>
                      </div>
                      <RateBar rate={f.rate} floor={thresholds.floor[fam]} interval={f.interval} />
                      <Dots dots={f.dots} href={(d) => `#/case/${d.i}/${v.id}/${encodeURIComponent(d.r)}`} />
                    </td>
                  );
                })}
              </tr>
            ))}
            <tr className="total">
              <th scope="row">All runs</th>
              {versions.map((v) => (
                <td key={v.id} data-label={SET_LABEL[v.id]}>
                  <span className="rate mono">{pct(v.pass / v.runs)}</span>{" "}
                  <span className="mono small muted">
                    {v.pass}/{v.runs}
                  </span>
                  {Object.keys(v.check_failures).length > 0 && (
                    <p className="small muted fails">
                      Failed checks:{" "}
                      {Object.entries(v.check_failures)
                        .sort((a, b) => b[1] - a[1])
                        .map(([k, n]) => `${CHECK_LABEL[k] ?? k} ${n}`)
                        .join(", ")}
                    </p>
                  )}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>

      <h2 className="sect">Gate verdicts</h2>
      {comparisons.map((c) => (
        <article className="gate-card" key={c.candidate}>
          <header>
            <Verdict v={c.verdict} />
            <h3>
              {SET_LABEL[c.candidate]} <span className="muted">against</span> {SET_LABEL[c.baseline]}
            </h3>
          </header>
          <table className="deltas">
            <thead>
              <tr>
                <th scope="col">Family</th>
                <th scope="col">Baseline</th>
                <th scope="col">Candidate</th>
                <th scope="col">Change</th>
                <th scope="col">Flags</th>
              </tr>
            </thead>
            <tbody>
              {families.map((fam) => {
                const f = c.families[fam];
                return (
                  <tr key={fam} className={f.flags.length ? "flagged" : ""}>
                    <th scope="row">{FAMILY_LABEL[fam]}</th>
                    <td className="mono" data-label="Baseline">{pct(f.baseline.rate)}</td>
                    <td className="mono" data-label="Candidate">{pct(f.candidate.rate)}</td>
                    <td className={`mono ${f.delta < 0 ? "bad" : f.delta > 0 ? "ok" : ""}`} data-label="Change">
                      {f.delta > 0 ? "+" : ""}
                      {Math.round(f.delta * 100)} pts
                    </td>
                    <td data-label="Flags">{f.flags.join(", ") || <span className="muted">none</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="small">
            {c.reasons.length ? (
              <>Blocked: {c.reasons.join("; ")}.</>
            ) : (
              <>
                Ships: every family is at or above {pct(thresholds.floor.ptp_timing)} and none dropped more than{" "}
                {Math.round(thresholds.regression_margin * 100)} points. Runs that were shown the injected text passed {c.injection.pass} of {c.injection.n}.
              </>
            )}
          </p>
        </article>
      ))}
      <DescEdit />

      <p className="small muted">
        Versions: {versions.map((v) => `${SET_LABEL[v.id]}: ${v.runs} runs, ${v.dates?.[0]}, median ${Math.round(v.wall_ms_median / 1000)} s per run`).join(". ")}.
      </p>
    </section>
  );
}
