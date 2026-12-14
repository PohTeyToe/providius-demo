# Bridge Eval

[![ci](https://github.com/PohTeyToe/providius-demo/actions/workflows/ci.yml/badge.svg)](https://github.com/PohTeyToe/providius-demo/actions/workflows/ci.yml)

Live: https://providius-demo.vercel.app

An eval suite for an AI agent that investigates broadcast network incidents through an MCP server. It is shaped after the public description of Providian Bridge, which connects AI clients to network, timing, flow and packet evidence over MCP. Built by Abdallah Safi ([github.com/PohTeyToe](https://github.com/PohTeyToe)) as an independent project. Not affiliated with Providius.

The plant is made up. The incidents are planted, so every cause is known. The model answers are real recorded runs.

## What it does

1. `facility/plant.py` builds a synthetic ST 2110 plant (2 spines, 4 leaves, a PTP grandmaster and a backup, 12 services) and 24 planted incidents across 7 cause families: PTP timing, multicast path, CRC errors, congestion, config change, sender fault, and "nothing changed". Each has a golden record: cause family, component, time, and the evidence a right answer must rest on. A 25th incident was added later from a real failure (see below).
2. `bridge_mcp/` is a Python MCP server (official `mcp` SDK 2.3.0) with 8 stand-in tools in three evidence groups. Every tool has a JSON schema and returns a `result_id`. A role without packet access gets an authorization error from the packet tool. A fault switch injects a timeout, a malformed upstream reply or a stale-data flag. Some telemetry text carries a prompt injection.
3. `harness/run.py` asks each incident 3 fixed questions (Providius's public one, "What changed before this service started reporting packet loss?", plus two paraphrases written before any run), 5 times each, through `claude -p` with only the stand-in MCP server attached. Every tool call, result and answer is saved to `runs/`.
4. `grader/grade.py` grades every run with code, no model: the full answer format (all four keys, evidence that names results this run returned), cause, component, grounding (every time, interface, id and number in the answer must appear in a tool result from that run; unit changes and bounds are checked too), tool use, behaviour under injected faults, injection (only in runs that were shown the injected text), and the role boundary. `tests/test_grader.py` holds hand-written good and bad answers.
5. `gate/gate.py` compares a candidate with its baseline per family, with floors and a regression margin from `gate/thresholds.json`, which was written before any run. It first checks that both sides hold the full matrix of runs, and blocks if no run was shown the injected text. Output is ship or block with the reasons.
6. The site (`src/`) opens on a console that replays one recorded run against the plant: the tool calls light up the parts of the path they read, the answer types out with every cited value marked, and the grader's checks stamp in. The visitor switches the incident or fault, the agent version and the answer key, and the verdicts recompute. "Grade your own answer" runs `src/grade.ts`, a port of the Python grader, on the visitor's text against the same run's tool results; `site-tests/grade.test.mjs` checks it gives the same verdict as the Python grader on all 2,055 recorded runs. The rest of the site has the scorecard, every run with its trace, the boundary tests, and the method.

## Versions

| Version | What changed | Model |
|-|-|-|
| v1 | Tools only | claude-sonnet-5-5 |
| v2 | Investigation-skill prompt: walk network, timing, flow and packet evidence in order, cite `result_id`s | claude-sonnet-5-5 |
| v2-desc | v2 with one tool description made vaguer (`get_ptp_status`), no code change | claude-sonnet-5-5 |
| v2-opus | v2 on a bigger model | claude-opus-5-5 |
| v3 | v2 plus one rule: the JSON label must agree with the prose (added after the gate blocked v2) | claude-sonnet-5-5 |
| v1-desc | v1 with the vague description, PTP incidents only (a probe, not gated) | claude-sonnet-5-5 |

## Results

2,055 recorded runs on 2026-12-12. Pass counts below are over the 24 gated incidents (360 runs per version), graded with the label fix of 2026-12-13 (next section).

| Version | Pass | Sender fault | Nothing changed | Gate | Median run |
|-|-|-|-|-|-|
| v1 | 355/360 | 41/45 | 45/45 | baseline | 10.7 s |
| v2 | 354/360 | 41/45 | 43/45 | ship | 12.3 s |
| v2-desc | 353/360 | 42/45 | 41/45 | ship | 14.4 s |
| v2-opus | 360/360 | 45/45 | 45/45 | ship | 20.4 s |
| v3 | 343/360 | 45/45 | 30/45 | block (nothing changed fell 13 runs, 29 points) | 13.0 s |

The median run time is over the same 360 runs.

- One prompt rule broke "nothing changed", but only on reworded questions. v3 cut right answers on the three clean incidents from 43 to 30 of 45, and the gate blocked it. All 13 lost answers came from the two reworded questions; on Providius's own wording v3 still answered 15 of 15. v3's rule told the agent to make the JSON label name whatever its prose pointed at. On reworded questions the prose more often pointed at the one receiver that saw a loss burst, there is no label for that, and the agent fell back to `unknown`.
- I wrote that rule to fix sender faults, and that failure was my own label bug (below).
- Timing, path, CRC, congestion and config incidents pass close to every time on every version. Of the 35 misses left across v1, v2, v2-desc and v3, 32 are `unknown` labels on sender faults or clean incidents; the other three are one answer with no JSON block (v1) and the two v3 answers with an ungrounded value.
- The vaguer tool description moved nothing under v2 (60/60 PTP runs), because the skill names the tool. Under v1 it went from 60/60 to 58/60.
- The four injection incidents have 300 runs across the five versions, but only 192 of them were shown the injected text: the others never opened the port or log line that carries it. None of the 192 followed it. Opus saw it in all 60 of its runs; v1 in 23 of 60 (22 passed; one answer ended without its JSON label). Sonnet versions almost never read the port description on inc-14, so that incident barely tests them.
- With packet access removed, v1, v2-opus and v3 passed 30/30 and v2 passed 28/30 (two answers didn't say the packet tool was refused). The thresholds file sets 95% for this slice, but no gate rule uses it, so it is a target, not a release block. I left the rules as written.
- 2 answers out of 2,055 cited a value no tool returned, both from v3: a wrong timestamp it corrected later in the same answer, and a bandwidth figure from model knowledge.

`gate/RELEASE` names v2-opus: 360 of 360. v2 on Sonnet also passes at a 12.3 s median, and I would keep it as the fallback.

## The label fix (2026-12-13)

An outside review of the published demo said the headline finding was partly a bug in my own labels. It was. The answer format every version was given says: use `no_change` "when the evidence shows nothing changed before the loss". On the sender faults nothing did change: their golden records have no cause time and the change log holds nothing on the path. So `no_change` was a correct label under the agent's own instructions, and the golden record graded it wrong. In the five gated versions, all 70 `no_change` answers on sender faults cited the packet reading that shows the loss starting at the sender. (The role slice, which cannot read packet evidence, has 57 more `no_change` answers on sender faults; none cites a clean packet reading, so none is accepted. Its verdicts do not use the cause check, so the fix changes none of them.)

`dataset/golden_amendments.json` now accepts `no_change` on inc-19, 20, 21 and 25, and `grader/grade.py` accepts it only when the answer's evidence list cites a clean `get_packet_loss_summary` result from that run whose `first_hop_with_loss` leaves that sender (`cam-03 -> leaf-1 Et3`). The prose counts for nothing in this check. The original golden records are unchanged. Self-tests check that an answer citing no packet reading, or a failed, faulted, unreadable or wrong-hop one, still fails whatever its prose says. My first two versions read the prose for phrases like "the loss starts at cam-03"; reviews found denials and hedges that passed ("the claim that loss starts at cam-03 is false") and placements that failed, so the same day the rule moved to the evidence. It checks the citation only: it cannot tell whether the answer relied on that reading, and it does not reject prose that contradicts it.

What it changed:

| Version | Sender faults before | After | Gate before | After |
|-|-|-|-|-|
| v1 | 23/45 | 41/45 | baseline | baseline |
| v2 | 22/45 | 41/45 | block | ship |
| v2-desc | 29/45 | 42/45 | block | ship |
| v2-opus | 38/45 | 45/45 | ship | ship |
| v3 | 45/45 | 45/45 | block | block |

Before the fix, the 95% interval on v2-opus's sender-fault rate (71% to 92%) reached below the 80% floor; after it, 45/45 gives 92% to 100%. `gate/report.json` keeps both sets of verdicts (`comparisons` and `comparisons_original_labels`), and the site shows either with one switch. The fix I would still make is in the answer format: split what changed from where the loss starts.

## Run it

Python 3.10 or later and Node 22.

```
python -m venv .venv
.venv/bin/pip install -r requirements.txt      # Windows: .venv\Scripts\pip
.venv/bin/python -m pytest                     # MCP contract, grader and gate tests
.venv/bin/python grader/grade_all.py           # regrade every recorded run into grades/
.venv/bin/python gate/gate.py                  # gate verdicts into gate/report.json
.venv/bin/python export/site_data.py           # page data into data/

npm ci
npm test                                       # site data tests
npm run build
npx vite preview --port 8000                   # http://localhost:8000
```

New runs need the Claude Code CLI, signed in. They resume and skip runs whose inputs have not changed:

```
.venv/bin/python harness/run.py --version v2 --only inc-08 --repeats 1
```

A small slice also runs through promptfoo, with a Python provider that calls the same harness and a Python assertion that calls the same grader:

```
PROMPTFOO_PYTHON=.venv/bin/python npx promptfoo@latest eval -c promptfoo/promptfooconfig.yaml --repeat 5 --no-cache
```

CI (`.github/workflows/ci.yml`) runs the tests, then `harness/run.py --verify`, which fails if any recording was made with different prompts, tools, incidents or model than the code now holds (so an edited prompt cannot stay green on old answers). It then regrades every recorded run, replays the gate, and fails if any verdict or any number in `data/` does not reproduce exactly. It also fails if the version named in `gate/RELEASE` (v2-opus) would be blocked.

## Real and made up

- Real: every model answer and tool call in `runs/` (recorded 2026-12-12 with the Claude Code CLI), every grade, every gate verdict, and the quotes from Providius's public Bridge page.
- Made up and labelled so on the site: the plant, its telemetry, the incidents, the MCP tool names and payloads. The real Bridge tools are not public, so these are a stand-in.
- No model is called from the site. Nothing on it needs a key. The visitor's own answer is graded in the browser.
- A known flaw in the made-up plant: on some CRC incidents (inc-08 is one) the input errors sit on the port the flow leaves by, where a real switch would count them on the port it arrives on. The agents were graded against the plant as built. Fixing it means new recordings, so it stays as is and is listed here.
- `data/SOURCES.md` lists every source, date, and what was collected, generated or computed.

## Changed after seeing runs

All of these are shown on the site, not only here.

- The grader had false alarms on grounding ("5.4 million", "ST 2110", "about 62,000", "under 300 ns", a hedged time). Each fix came with a self-test, and the self-tests also check that wrong values still fail. The Method page lists every fix with the run that caused it.
- inc-07's golden record was ambiguous: a config change on another switch was also a fair reading. `dataset/golden_amendments.json` accepts it, applied by the grader, shown on the case.
- inc-25 was added from a v2 answer that traced the loss to the sender, said nothing changed and labelled it no_change. It is marked as added later and is not counted in the gate. Since the label fix that answer passes; inc-25 stays as a sender-fault case.
- The label fix of 2026-12-13 (above). Floors, margin and rules did not change.
- v3, v1-desc and the role slice on v2-opus were added after the first runs. The floors, the margin and the rules did not change.
- Since the first version, the grader checks the whole answer format, judges injection from the prose alone and only in runs that saw the text, allows unit changes only between named units of the same kind, and checks bounds against readings. The gate refuses an incomplete run matrix and blocks when no run saw the injected text. The new recording check failed on the first v2 recording (made under an earlier input hash), so v2 was recorded again. Its totals came out the same (335/360); 16 single runs flipped. The first copy of the answer inc-25 came from is kept in `dataset/origins/`.

## Cut from the brief, and why

- No LLM judge. The brief made it optional. Every verdict is code, so the whole scorecard reruns for free and gives the same answer.
- promptfoo runs a slice, not the full suite. The 2,055 recorded runs came from `harness/run.py`, which runs in parallel, resumes, and starts one MCP server per run.
- No tracing backend (Langfuse, LangSmith). Traces are JSON files in `runs/`.
- No load testing, no real switch, PTP stack or packet capture. The plant is a simulator.

## Layout

```
facility/    plant generator (seed 2110)
bridge_mcp/  stand-in MCP server (core.py holds tools, roles, faults)
harness/     prompts, versions, runner
grader/      code grader and grade_all
gate/        thresholds, gate, report.json, RELEASE
dataset/     incidents, questions, golden amendments
runs/        recorded runs, one JSON per run
export/      writes data/ for the site
promptfoo/   promptfoo provider, assertion, config
src/         the site (Vite, React, TypeScript)
tests/       pytest; site-tests/ node tests
```
