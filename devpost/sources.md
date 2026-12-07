# Sources

Every figure the write-up states comes from one of the entries below: a file this build wrote,
with the command that writes it again, or a published page. `tools/check-claims.js` checks the
figures it knows against the files on every push.

## Measurements this build made

| Figure | File | How to reproduce |
|---|---|---|
| ServiceNow's own demo catalog: 98 active items, 83 with variables | `results/live-read-catalog.json` | `node tools/snow-read.js "active=true"` against a personal developer instance with ServiceNow's demo data, read 5 Dec 2026 |
| Public corpus: 38 items from 10 public GitHub repositories, read back from the instance exactly as exported | `results/live-read-corpus.json` | `sh tools/fetch-fixtures.sh`, `node tools/snow-load.js <folders>`, `node tools/snow-read.js --corpus <folders>`; repositories and pinned commits are listed in `tools/fetch-fixtures.sh` |
| Model switched off, same tools: literal translation, and the agent's own tools driven by fixed rules, per group | `results/ablation-no-llm.json` | `node tools/ablation.js` |
| The agent's results (Forge LLM, Claude), per item by ServiceNow sys_id | `results/agent-catalog.json` | the admin page's "Show the results as JSON", read by `node tools/agent-results.js` |
| Publishable with no person, three rows on the same items: demo catalog (83 items), publishable with no person: literal 48, rules 49, agent 49; public corpus (38 items), publishable with no person: literal 2, rules 2, agent 2 | `results/ablation-no-llm.json`, `results/agent-catalog.json` (read 7 Dec 2026, 71 agent runs) | `node tools/ablation.js`, then `node tools/agent-results.js` |
| Items left behaving differently with no named cause: demo catalog (83 items), left unexplained: literal 7, rules 3, agent 3; public corpus (38 items), left unexplained: literal 18, rules 9, agent 2 | the same two files | the same commands; `tools/facts.js` counts them |
| The ServiceNow stand-in graded against ServiceNow's own Service Portal, sample items: on ServiceNow's own portal, 114 of 114 scenarios agree (649 variable observations; 48 changed by a script or UI policy, 48 of them agree). The 3 scenarios the stand-in calls unproven stay unproven: the instance has the sample's catalog records, not the VendorLookup script include they call | `results/live-snow-sample.json` | `node tools/live-snow.js` against the personal developer instance after `node tools/snow-load.js`, run 7 Dec 2026; nothing is submitted |
| What an agent run costs | Forge developer console, Usage and charges, 6 Dec 2026: LLM input $10.10 and output $3.50 for December to date; the admin page's token counts per day (5 Dec: 819k read, 60k written for 40 runs; 6 Dec: 1.4M read, 94k written for 40 runs) | Opus 5.5 on Forge LLM at the console's listed credit rates |

## Platform facts, from published pages

| Fact | Source |
|---|---|
| A Forge app's MCP tools are served at `https://mcp.atlassian.com/forge/<appId>`, off by default, and a site admin enables them per site | [rovo:mcp module](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/), updated 24 Nov 2026 |
| A Rovo agent uses a skill only when the skill is listed under the agent; SKILL.md `name` matches its folder | [rovo:skill module](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-skill/), updated 24 Nov 2026 |
| A Forge app cannot call the Teams public REST API | [Teams public API](https://developer.atlassian.com/platform/teams/rest/v1/api-group-teams-public-api/): "Forge and OAuth2 apps cannot access this REST resource" |
| A request type's fields can be read through the JSM REST API but not hidden | [JSM REST, request type](https://developer.atlassian.com/cloud/jira/service-desk/rest/api-group-requesttype/): `GET /rest/servicedeskapi/servicedesk/{id}/requesttype/{id}/field`; no endpoint changes a field's visibility (checked 5 Dec 2026) |

## Observed on the instance, reproducible

| Observation | How to see it |
|---|---|
| The ServiceNow Table API accepts `catalog_ui_policy_action.ui_policy`, `catalog_variable` and `catalog_script_client.cat_variable` on a write and leaves them empty, even for an admin | `node tools/snow-load.js` writes them through the Table API, reads them back, and reports each one it had to set with a server script instead |
