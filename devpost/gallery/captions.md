# Gallery captions

Written by tools/render_gallery.js with the slides; paste each caption with its image.

## 01-ablation.png

The sponsor switched off, on the same items. What the model adds is naming the differences the rules leave unexplained.

Source: results/ablation-no-llm.json, results/agent-catalog.json · node tools/ablation.js

## 02-servicenow-grader.png

The parity engine is only as good as its ServiceNow side, so that side is graded against the real portal.

Source: results/live-snow-sample.json, -demo.json, -corpus.json · node tools/live-snow.js

## 03-grader-corrections.png

A grader that only confirms is not a grader. This one changed the code five times.

Source: src/core/sim/snow.js (A1 to A16) · test/portal.test.js

## 04-jsm-grader.png

Both simulators are checked against the platforms they imitate, and what is not covered yet is stated, not hidden.

Source: results/live-jsm.json · node tools/live-jsm.js

## 05-honesty-script.png

The slides are drawn from the same figures, by tools/render_gallery.js, so a changed result re-renders them.

Source: tools/check-claims.js, tools/facts.js · run in CI on every push
