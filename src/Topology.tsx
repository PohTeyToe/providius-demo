import { useEffect, useRef, useState } from "react";
import type { Call, Incident } from "./data";

export const GROUP: Record<string, string> = {
  get_service_health: "flow", list_alarms: "flow", get_topology: "network", get_multicast_path: "network",
  get_interface_counters: "network", get_ptp_status: "timing", get_packet_loss_summary: "packet", get_change_log: "change",
};

type Hop = { from: string; to: string; fromIf: string | null };

/** Sender, its leaf and spine on the left; receiver leaves and receivers fan out to the right; the
 * grandmaster sits above the spine. Packets flow along every hop; hops downstream of the planted loss
 * drop some of them. Built from the incident's own path, so every scenario draws its own plant. */
export default function Topology({ inc, call, reveal, paused, still }: { inc: Incident; call: Call | null; reveal: boolean; paused: boolean; still: boolean }) {
  const svg = useRef<SVGSVGElement>(null);
  const [narrow, setNarrow] = useState(() => window.matchMedia("(max-width: 640px)").matches);
  useEffect(() => {
    const m = window.matchMedia("(max-width: 640px)");
    const on = () => setNarrow(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  useEffect(() => {
    const s = svg.current;
    if (!s) return;
    if (paused) s.pauseAnimations();
    else s.unpauseAnimations();
  }, [paused, inc.id]);

  const s = inc.strip;
  const hops: Hop[] = s.path.map((p) => {
    const [a, b] = p.split(" -> ");
    const [from, fromIf = null] = a.split(" ");
    return { from, to: b.split(" ")[0], fromIf };
  });
  const sender = hops[0].from;
  const sLeaf = hops[0].to;
  const spine = hops[1].to;
  const rLeaves = hops.filter((h) => h.from === spine).map((h) => h.to);
  const recv = (leaf: string) => hops.filter((h) => h.from === leaf && !h.to.startsWith("spine")).map((h) => h.to);

  const W = narrow ? 400 : 520, H = 196;
  const X = narrow ? [30, 118, 204, 290, 352] : [44, 158, 268, 374, 470];
  const pos: Record<string, [number, number]> = {};
  pos[sender] = [X[0], 122];
  pos[sLeaf] = [X[1], 122];
  pos[spine] = [X[2], 122];
  const gm = s.hot.gm ?? s.active_gm;
  pos[gm] = [X[2], 34];
  const leafYs = rLeaves.length === 1 ? [122] : rLeaves.map((_, i) => 86 + (i * 72) / (rLeaves.length - 1));
  rLeaves.forEach((l, i) => {
    pos[l] = [X[3], leafYs[i]];
    const rs = recv(l);
    rs.forEach((r, j) => {
      const spread = rLeaves.length === 1 ? 64 : 30;
      pos[r] = [X[4], rs.length === 1 ? leafYs[i] : leafYs[i] - spread / 2 + (j * spread) / (rs.length - 1)];
    });
  });

  // Where the loss starts: the sender itself, a device and interface, or the whole path.
  const hot = s.hot;
  const fam = inc.family;
  const lossFrom = (() => {
    if (fam === "sender_fault") return 0;
    if (hot.path) return 1;
    if (hot.device && hot.interface) return s.path.findIndex((p) => p.includes(`${hot.device} ${hot.interface}`));
    return -1;
  })();
  const downstream = new Set<number>();
  if (lossFrom >= 0) {
    const reach = new Set([hops[lossFrom].to]);
    downstream.add(lossFrom);
    hops.forEach((h, i) => {
      if (i > lossFrom && reach.has(h.from)) {
        downstream.add(i);
        reach.add(h.to);
      }
    });
    if (hot.path) hops.forEach((_, i) => i >= lossFrom && downstream.add(i));
  }
  const receiverDrop = fam === "ptp_timing" ? new Set(hops.map((h) => h.to).filter((n) => !/^(leaf|spine)/.test(n))) : fam === "no_change" ? new Set([hops[hops.length - 2]?.to].filter(Boolean)) : new Set<string>();

  // What the current tool looks at.
  const g = call ? GROUP[call.tool] : null;
  const argDev = call && typeof call.args.device === "string" ? (call.args.device as string) : null;
  const lit = (n: string) => {
    if (!call) return null;
    if (g === "timing") return n === gm ? "timing" : null;
    if (g === "flow") return n === sender || receiverDrop.has(n) || recv(rLeaves[0]).includes(n) || rLeaves.some((l) => recv(l).includes(n)) ? "flow" : null;
    if (g === "network" && call.tool === "get_interface_counters") return argDev === n ? "network" : null;
    if (g === "network") return /^(leaf|spine)/.test(n) ? "network" : null;
    if (g === "change") return /^(leaf|spine)/.test(n) || n === argDev ? "change" : null;
    if (g === "packet") return n !== gm ? "packet" : null;
    return null;
  };
  const linkLit = g === "packet" || (g === "network" && call?.tool !== "get_interface_counters");
  const causeNode = fam === "sender_fault" ? sender : hot.gm ?? hot.device;
  const err = call && (call.is_error || call.fault);

  const nodes = Object.keys(pos);
  const path = (h: Hop) => {
    const [x1, y1] = pos[h.from];
    const [x2, y2] = pos[h.to];
    const mx = (x1 + x2) / 2;
    return `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`;
  };

  return (
    <svg key={narrow ? "n" : "w"} ref={svg} className={`topo ${err ? "err" : ""}`} viewBox={`0 0 ${W} ${H}`} role="img"
      aria-label={`Path of ${inc.service_id} from ${sender} through ${sLeaf} and ${spine} to ${rLeaves.join(" and ")}. Timing from ${gm}.`}>
      <line x1={pos[gm][0]} y1={pos[gm][1] + 14} x2={pos[spine][0]} y2={pos[spine][1] - 16} className={`ptp ${hot.gm && reveal ? "cause" : ""} ${lit(gm) ? "lit-timing" : ""}`} />
      {hops.map((h, i) => (
        <g key={i}>
          <path d={path(h)} className={`hop ${downstream.has(i) ? "lossy" : ""} ${linkLit ? `lit-${g}` : ""}`} id={`hop-${inc.id}-${i}`} />
          {!still &&
            [0, 1, 2].map((k) => {
              const drop = downstream.has(i) && k === 1;
              return (
                <circle key={k} r={drop ? 3.4 : 3} className={`pkt ${drop ? "drop" : ""}`}>
                  <animateMotion dur={`${1.8 + (i % 2) * 0.2}s`} begin={`${(k * 0.6 + i * 0.13).toFixed(2)}s`} repeatCount="indefinite" path={path(h)} />
                  {drop && <animate attributeName="opacity" values="1;1;0;0" keyTimes="0;0.45;0.6;1" dur={`${1.8 + (i % 2) * 0.2}s`} begin={`${(k * 0.6 + i * 0.13).toFixed(2)}s`} repeatCount="indefinite" />}
                </circle>
              );
            })}
        </g>
      ))}
      {nodes.map((n) => {
        const [x, y] = pos[n];
        const sw = /^(leaf|spine)/.test(n);
        const isGm = n === gm;
        const l = lit(n);
        const cause = reveal && n === causeNode;
        return (
          <g key={n} className={`nd ${l ? `lit-${l}` : ""} ${cause ? "cause" : ""} ${receiverDrop.has(n) ? "rxdrop" : ""}`} transform={`translate(${x},${y})`}>
            {sw ? <rect x={narrow ? -33 : -26} y={-13} width={narrow ? 66 : 52} height={26} rx={5} /> : isGm ? <polygon points="0,-15 15,0 0,15 -15,0" /> : <circle r={13} />}
            <text y={sw ? 5 : isGm || (narrow && n !== sender && y < 122) ? -21 : 33} x={narrow && n === sender ? -14 : 0}
              textAnchor={narrow && n === sender ? "start" : "middle"}>{n}</text>
            {cause && <circle className="ring" r={sw ? 34 : 19} />}
          </g>
        );
      })}
    </svg>
  );
}
