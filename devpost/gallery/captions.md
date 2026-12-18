# Gallery captions

Written by tools/render_gallery.js with the slides; paste each caption with its image.

## 01-hero.png

The same item rebuilt two ways and opened on the real portal: the literal copy keeps a question ServiceNow hides, Twinform's rebuild does not.

Source: Live captures, JSM customer portal, 2026-12-11 · tools/literal-copy.js (the literal copy, for comparison only), results/live-jsm.json

## 02-same-answer.png

A ServiceNow item and the JSM form Twinform built from it, with the same answer given on each.

Source: Live captures, 2026-12-11 · results/live-snow-sample.json, results/live-jsm.json

## 03-gate.png

Nothing reaches requesters until it behaves the same, or a person signs off by name.

Source: Live capture, Twinform admin page, 2026-12-18 · tools/capture_gallery.js gate

## 04-ablation.png

Forge LLM switched off, on the same items. What the model adds is naming the differences the rules leave unexplained.

Source: results/ablation-no-llm.json, results/agent-catalog.json · node tools/ablation.js

## 05-agent-decisions.png

Tool, question and reason for each change, read from the stored result, beside the parity status it led to.

Source: Live capture, Twinform admin page, 2026-12-18 · tools/capture_gallery.js agent-decisions

## 06-cutover-panel.png

The cutover status sits on the Jira work item the team already follows, and the counts move as items are fixed or signed off.

Source: Live captures, Jira work item, 2026-12-11 · tools/capture_gallery.js cutover-panel progress-comment

## 07-rovo-answer.png

The migration owner asks in plain words where the work already is, and the answer is the panel's counts.

Source: Live capture, Rovo chat in Jira, 2026-12-11 · tools/capture_gallery.js rovo-answer

## 08-mcp-answer.png

One open skill file serves the Rovo agent and Claude Code alike; in this recorded run Claude Code picked it from the question alone. Run on the developer's site, 121 items: ServiceNow's demo catalog, a public corpus and the samples.

Source: devpost/gallery/captures/mcp-skill.json, 2026-12-11, Claude Code 2.1.260, claude -p · node tools/ask_mcp.js --skill

## 09-built-on-forge.png

Everything Twinform does runs on Forge, its model included, and Rovo and MCP clients answer from the same stored results as the panel.

Source: manifest.yml · read by tools/render_gallery.js when the slide is drawn

## 10-servicenow-grader.png

The parity engine is only as good as its ServiceNow side, so that side is graded against the real portal.

Source: results/live-snow-sample.json, -demo.json, -corpus.json · node tools/live-snow.js

## 11-grader-corrections.png

The live grader found five rules the simulator missed; each became code with a test.

Source: src/core/sim/snow.js (A1 to A16) · test/portal.test.js

## 12-jsm-grader.png

Both simulators are checked against the platforms they imitate, and the JSM grader changed the code once.

Source: results/live-jsm.json · src/core/sim/jsm.js (J1 to J7)

## 13-summary-limit.png

The item page states the one step Twinform cannot do, beside the button that publishes it.

Source: Live capture, Twinform admin page, 2026-12-08 · tools/capture_gallery.js summary-limit

## 14-sources.png

Each data set can be fetched again with the command beside it, and the public catalogs are pinned by commit.

Source: devpost/sources.md · every figure with the file and the command that writes it

## 15-honesty-script.png

The slides are drawn from the same figures, by tools/render_gallery.js, so a changed result re-renders them.

Source: tools/check-claims.js, tools/facts.js · run in CI on every push
