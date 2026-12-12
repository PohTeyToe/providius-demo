import type { Dot, Incident } from "./data";

export function Verdict({ v }: { v: string }) {
  return <span className={`verdict ${v === "SHIP" ? "ship" : "block"}`}>{v === "SHIP" ? "Ship" : "Block"}</span>;
}

export function Dots({ dots, href }: { dots: Dot[]; href: (d: Dot) => string }) {
  // One dot per run. Grouped per question so the 5 repeats of the same question sit together.
  const groups: Dot[][] = [];
  for (const d of dots) {
    const last = groups[groups.length - 1];
    if (last && last[0].i === d.i && last[0].q === d.q) last.push(d);
    else groups.push([d]);
  }
  return (
    <span className="dots">
      {groups.map((g) => (
        <span className="dot-group" key={g[0].i + g[0].q}>
          {g.map((d) => (
            <a
              key={d.r}
              href={href(d)}
              className={`dot ${d.p ? "p" : "f"}`}
              title={`${d.i} ${d.q} run ${d.k}: ${d.p ? "pass" : "fail (" + d.f.join(", ") + ")"}`}
              aria-label={`${d.i} ${d.q} run ${d.k}: ${d.p ? "pass" : "fail"}`}
            />
          ))}
        </span>
      ))}
    </span>
  );
}

export function RateBar({ rate, floor, interval }: { rate: number; floor: number; interval: [number, number] }) {
  return (
    <span
      className="ratebar"
      role="img"
      aria-label={`pass rate ${Math.round(rate * 100)} percent, 95 percent interval ${Math.round(interval[0] * 100)} to ${Math.round(interval[1] * 100)}, floor ${Math.round(floor * 100)} percent`}
      title={`95% interval ${Math.round(interval[0] * 100)}% to ${Math.round(interval[1] * 100)}%`}
    >
      <span className={`fill ${rate >= floor ? "p" : "f"}`} style={{ width: `${rate * 100}%` }} />
      <span className="ci" style={{ left: `${interval[0] * 100}%`, width: `${(interval[1] - interval[0]) * 100}%` }} />
      <span className="floor" style={{ left: `${floor * 100}%` }} />
    </span>
  );
}

/** A compact strip of the service's path: sender, leaf, spine, receiver leaves, with the planted cause lit. */
export function Strip({ inc }: { inc: Incident }) {
  const s = inc.strip;
  const hot = s.hot;
  const chain = s.nodes;
  const isHot = (n: string) => hot.device === n;
  const linkHot = (a: string, b: string) => {
    if (hot.path) return true;
    if (!hot.interface || !hot.device) return false;
    return s.path.some((p) => p.includes(`${hot.device} ${hot.interface}`) && p.includes(a) && p.includes(b));
  };
  return (
    <figure className="strip" aria-label="Service path">
      <div className="strip-row">
        {chain.map((n, i) => (
          <span className="strip-cell" key={n}>
            {i > 0 && <span className={`link ${linkHot(chain[i - 1], n) ? "hot" : ""}`} aria-hidden="true" />}
            <span className={`node ${isHot(n) ? "hot" : ""} ${n.startsWith("leaf") || n.startsWith("spine") ? "sw" : ""}`}>{n}</span>
          </span>
        ))}
      </div>
      <figcaption>
        <span className="mono">{s.group}</span> path for {inc.service_id}. Timing from{" "}
        <span className={`mono ${hot.gm ? "hot-text" : ""}`}>{hot.gm ?? s.active_gm}</span>
        {hot.gm ? " (where the planted cause sits)" : ""}.{" "}
        {hot.interface && (
          <>
            Planted cause on <span className="mono hot-text">{hot.device} {hot.interface}</span>.
          </>
        )}
        {hot.path && <> Planted cause: this path changed.</>}
        {!hot.interface && hot.device && (
          <>
            Planted cause on <span className="mono hot-text">{hot.device}</span>.
          </>
        )}
        {inc.golden.cause_family === "no_change" && <> Nothing planted: the right answer is that nothing changed.</>}
      </figcaption>
    </figure>
  );
}
