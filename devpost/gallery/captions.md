# Gallery captions

Written by tools/render_gallery.js with the slides; paste each caption with its image.

## 01-hero.png

One form, two ways: the copy keeps a question ServiceNow hides for Linux. Twinform's rebuild hides it too.

Source: Live captures, JSM customer portal, 2026-12-21 · tools/literal-copy.js (the copy, for comparison only), results/live-jsm.json

## 02-try-both.png

You can be the requester on any item: what each form shows, requires and hides is compared as you answer.

Source: Live capture, Twinform admin page, 2026-12-21 · tools/capture_gallery.js twin-literal, twin-rebuilt

## 03-decision.png

What JSM cannot do becomes a question for the person who owns the form, answered in plain words.

Source: Live capture, Twinform admin page, 2026-12-21 · tools/capture_gallery.js income-ticked

## 04-gate.png

Nothing reaches employees until it behaves the same, or a named person has accepted each difference.

Source: Live captures, Twinform admin page and JSM customer portal, 2026-12-21 · tools/capture_gallery.js gate income-portal

## 05-result.png

The same forms with Claude switched off, so you can see what the model adds and what it does not.

Source: results/ablation-no-llm.json, results/agent-catalog.json · node tools/ablation.js

## 06-catalog.png

Filter by what is ready, what waits for a person, what nobody has explained and what is published.

Source: Live capture, Twinform admin page, 2026-12-21, other companies' product names blurred · tools/capture_gallery.js catalog

## 07-cutover-panel.png

The status sits where the team already looks, and the counts move as forms are fixed or signed off.

Source: Live captures, Jira work item, 2026-12-21, other companies' product names blurred · tools/capture_gallery.js cutover-panel progress-comment

## 08-rovo-answer.png

The migration owner asks in plain words where the work already is, and the answer is the panel's counts.

Source: Live capture, Rovo chat in Jira, 2026-12-21 · tools/capture_gallery.js rovo-answer

## 09-mcp-answer.png

The answer has the panel's counts, and what the decision changed on purpose waits for a person to accept it.

Source: devpost/gallery/captures/mcp-skill.json, mcp-decide.json, 2026-12-21, Claude Code 2.1.354, claude -p · node tools/ask_mcp.js --skill, --decide

## 10-graded-live.png

A form that calls ServiceNow's server is marked unproven, never the same: the simulator cannot run that call.

Source: results/live-snow-sample.json, -demo.json, -corpus.json, live-jsm.json · node tools/live-snow.js, live-jsm.js

## 11-built-on-forge.png

Everything Twinform does runs on Forge, its model included, and Rovo and MCP clients answer from the same stored results as the panel.

Source: manifest.yml · read by tools/render_gallery.js when the slide is drawn

## 12-left-for-you.png

The page names the steps an app can't do in Jira, and links to each one.

Source: Live capture, Twinform admin page, 2026-12-21 · tools/capture_gallery.js left-for-you
