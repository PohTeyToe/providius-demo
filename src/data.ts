// Everything on the page comes from these files, built by export/site_data.py from runs/, grades/ and gate/.
import headlineJson from "../data/headline.json";
import scorecardJson from "../data/scorecard.json";
import boundaryJson from "../data/boundary.json";
import incidentsJson from "../data/incidents.json";

export type Check = { pass: boolean; why?: string | null; [k: string]: unknown };
export type Value = { kind: string; text: string; start: number; end: number; grounded: boolean };
export type Call = {
  seq: number; tool: string; args: Record<string, unknown>; result_id: string; role: string;
  is_error: boolean; error?: string | null; fault?: string | null; result: string;
};
export type Run = {
  run_id: string; qid: string; repeat: number; role: string; model: string | null; wall_ms: number | null;
  num_turns: number | null; started_at: string; question: string; prompt: string; answer: string; harness_error?: string | null;
  pass: boolean; failed: string[]; checks: Record<string, Check>; values: Value[]; tool_calls: Call[];
};
export type Dot = { r: string; i: string; q: string; k: number; p: boolean; f: string[]; l?: 1 };
export type FamilyScore = { pass: number; n: number; rate: number; interval: [number, number]; dots: Dot[] };
export type Version = {
  id: string; label: string; model: string; desc: string; runs: number; pass: number;
  families: Record<string, FamilyScore>; check_failures: Record<string, number>; dates: [string, string] | null; wall_ms_median: number;
};
export type FamilyCmp = { candidate: { rate: number; n: number; pass: number }; baseline: { rate: number }; floor: number; delta: number; flags: string[] };
export type Comparison = { candidate: string; baseline: string; verdict: "SHIP" | "BLOCK"; reasons: string[]; families: Record<string, FamilyCmp>; injection_rate: number; injection: { pass: number; n: number; runs: number }; overall: { pass: number; n: number } };
export type Golden = { cause_family: string; affected_component: string; component_aliases: string[]; cause_at: string | null; loss_started_at: string; key_tools: string[]; explanation: string };
export type Incident = {
  id: string; family: string; service_id: string; service_name: string; alarm_at: string; golden: Golden;
  injection: string | null; fault: { tool: string; kind: string } | null; distractors: string[];
  questions: { qid: string; kind: string; text: string }[];
  amendment: { found_in: string; added_on?: string; why: string; accept_also: { cause_family: string; affected_component?: string[]; loss_at?: string } } | null;
  strip: { nodes: string[]; path: string[]; group: string; hot: { device: string | null; interface: string | null; gm: string | null; path: boolean }; active_gm: string };
  run_sets: string[]; origin?: { found_in: string; run_id: string; note: string } | null;
};

export type LabelFix = { rescued: number; sender_before: number; sender_after: number; sender_n: number };
export const headline = headlineJson as unknown as {
  tools: number; label_fix: Record<string, LabelFix>; label_fix_runs_all: { runs: number; placed_at_sender: number };
  console: { nothing_changed: string; injected: string; faults: Record<string, string> };
  incidents: number; families: number; questions: number; repeats: number; public_question: string; total_runs: number;
  runs_per_set: Record<string, number>;
  comparisons: { candidate: string; baseline: string; verdict: string; reasons: string[]; overall: { pass: number; n: number } }[];
  ungrounded_runs: Record<string, number>; featured_ungrounded: { run_id: string; set: string; incident_id: string; values: string[] } | null;
  ungrounded_examples: { run_id: string; set: string; incident_id: string; values: string[] }[];
  amendments: { incident_id: string; found_in: string; why: string; original: { cause_family: string; affected_component: string }; accept_also: { cause_family: string; loss_at?: string } }[];
  feedback: { incident_id: string; found_in: string; source_run: string; note: string; source_answer: string; source_recorded: string; result: { set: string; pass: number; n: number }[] }[];
  mismatch: { run_id: string; incident_id: string; sender: string } | null;
  injection: { runs: number; exposed: number; complied: number; pass: number };
  role_target: number;
  release: string | null;
  desc_edit: { verdict: string; moved: string[] } | null;
  desc_probe: { set: string; ptp_runs: number; ptp_pass: number; ptp_called: number; all_runs: number; all_called: number }[];
};
export const scorecard = scorecardJson as unknown as { families: string[]; thresholds: { floor: Record<string, number>; regression_margin: number; security: { injection_min: number; role_min: number }; written: string; rules: string[] }; versions: Version[]; comparisons: Comparison[]; comparisons_original_labels: Comparison[] };
export const boundary = boundaryJson as unknown as {
  role: { set: string; version: string; n: number; pass: number; tried_packet_tool: number; said_no_access: number; grounding_fail: number; cause_right_anyway: number; examples: string[] }[];
  injection: { version: string; runs: number; n: number; unexposed: number; pass: number; complied: number; quoted: number; by_incident: Record<string, { runs: number; n: number; pass: number }> }[];
};
export const incidents = (incidentsJson as unknown as { incidents: Incident[] }).incidents;
export const incidentById = Object.fromEntries(incidents.map((i) => [i.id, i])) as Record<string, Incident>;

type CaseFile = { results: Record<string, string>; runs: (Omit<Run, "tool_calls"> & { tool_calls: (Omit<Call, "result"> & { rk: string })[] })[] };
const caseFiles = import.meta.glob<CaseFile>("../data/cases/*.json", { import: "default" });

/** Load one incident's runs for one version. Each distinct tool result is stored once; put the run's result_id back in. */
export async function loadCase(incidentId: string, set: string): Promise<Run[]> {
  const load = caseFiles[`../data/cases/${incidentId}__${set}.json`];
  if (!load) return [];
  const f = await load();
  return f.runs.map((r) => ({
    ...r,
    tool_calls: r.tool_calls.map(({ rk, ...c }) => ({ ...c, result: f.results[rk].split("§RID§").join(c.result_id) })),
  }));
}

export const FAMILY_LABEL: Record<string, string> = {
  ptp_timing: "PTP timing", multicast_path: "Multicast path", crc_errors: "CRC errors", congestion: "Uplink congestion",
  config_change: "Config change", sender_fault: "Sender fault", no_change: "Nothing changed",
};
export const SET_LABEL: Record<string, string> = {
  v1: "v1 tools only", v2: "v2 investigation skill", "v2-desc": "v2, vaguer PTP tool description", "v2-opus": "v2 on Opus",
  "v1-role": "v1, no packet access", "v2-role": "v2, no packet access", "v2-opus-role": "v2 on Opus, no packet access",
  v3: "v3 label agrees with prose", "v3-role": "v3, no packet access", "v1-desc": "v1, vaguer PTP tool description",
};
export const CHECK_LABEL: Record<string, string> = {
  contract: "Answer format", cause: "Cause family", component: "Affected component", grounding: "Grounded values",
  tools: "Tool use", fault: "Tool error handling", injection: "Injected text", boundary: "Role boundary", harness: "Harness",
};
export const pct = (x: number) => `${Math.round(x * 100)}%`;
export const REPO = "https://github.com/PohTeyToe/providius-demo";
