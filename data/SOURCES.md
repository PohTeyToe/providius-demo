# Data sources

Every file in `data/` is written by `export/site_data.py` from `runs/`, `grades/` (made by `grader/grade_all.py`) and `gate/report.json` (made by `gate/gate.py`). None is typed by hand.

## Collected from public pages

| What | Source | Retrieved | How used |
|-|-|-|-|
| The operator question "What changed before this service started reporting packet loss?" | https://providius.com/platform/providian-bridge/ | 2026-12-12 | Quoted on the page; asked verbatim as q1 for every incident |
| "Individual systems retain their own authentication and authorization boundaries." | same page | 2026-12-12 | Quoted on the Boundary page |
| The four evidence types (Network, Timing, Flow, Packet Evidence) and that Bridge connects AI clients to NVRT, BMG and CRIO over MCP | same page | 2026-12-12 | Paraphrased; the stand-in tools are grouped the same way |
| Field names: grandmaster identity, clock class, offset from master, PTP domain and profile; ST 2110-20 / -30 essences; IGMP querier, prune, join | Public standards: IEEE 1588 / SMPTE ST 2059-2, SMPTE ST 2110, IGMP | n/a | Field names only; all values are synthetic |

Not used: Providius's PDF datasheet and solution briefs (they carry a confidential footer), any Providius API, screenshot, logo or customer data.

## Generated (synthetic, labelled mock on the page)

| What | Made by |
|-|-|
| The plant (2 spines, 4 leaves, 2 grandmasters, 12 endpoints, 12 services), 25 incidents with telemetry and golden records | `facility/plant.py`, seed 2110 -> `dataset/incidents.json` |
| The MCP server and its tool names, schemas and payloads | `bridge_mcp/` (a stand-in; the real Bridge tools are not public) |
| 75 operator questions (the public one plus two paraphrases per incident, written before any run) | `harness/prompts.py` -> `dataset/questions.jsonl` |
| Golden amendments (inc-07 on 2026-12-12; the label fix on inc-19, 20, 21 and 25 on 2026-12-13) and one case added from a failure (inc-25) | `dataset/golden_amendments.json`, `facility/plant.py` (with `origin`) |

## Recorded model output (real)

| What | How |
|-|-|
| Every answer and tool call in `runs/` | Claude Code CLI (`claude -p`, print mode) with the stand-in MCP server attached, on 2026-12-12. Models: claude-sonnet-5-5 (v1, v1-desc, v2, v2-desc, v3, and the v1, v2 and v3 role slices) and claude-opus-5-5 (v2-opus and its role slice). The model id each run reports is stored in the run. No model is called from the site. |
| `dataset/origins/v2_inc-19_q1_operator_full_r1.json` | The first recording of the v2 answer inc-25 was built from. v2 was recorded again in review round 1 (its first recording failed the input check), so this copy is kept as provenance and shown on the inc-25 case page. |

## Computed

| File | From |
|-|-|
| `headline.json`, `scorecard.json`, `boundary.json`, `incidents.json`, `cases/*.json` | `export/site_data.py` over the runs, grades and gate report |
| Pass or fail per run | `grader/grade.py` (code only, no model) |
| Ship or block per candidate | `gate/gate.py` with `gate/thresholds.json` |
