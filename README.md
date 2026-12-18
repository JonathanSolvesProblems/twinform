# Twinform

Twinform rebuilds ServiceNow catalog items in Jira Service Management, proves each one behaves the same, and names every difference it cannot remove for the person who decides.

[![Developer Laptop on the JSM customer portal with Linux picked: the literal copy still asks about a docking station, Twinform's rebuild does not](preview/01-rebuild-vs-literal-copy.png)](preview/01-rebuild-vs-literal-copy.png)

Twinform is a Forge app for Jira Service Management. It reads a ServiceNow service catalog, rebuilds each item as a JSM request type with a form, and then plays the same requester through both forms: every combination of answers that changes what the form does (or all pairs of them, when there are too many). An agent on Forge LLM (Claude) reworks the form until the two behave the same, carries the client scripts it can over as form conditions and creation-time rules, and names what JSM cannot do. An item reaches the portal only when parity says it behaves the same, or when a person has accepted each named difference in their own name. That gate is code, not a prompt.

Status: entered in Codegeist 2026, and submitted for listing on the Atlassian Marketplace. The Forge app runs on a Jira site, reads a real ServiceNow instance (a personal developer instance with ServiceNow's own demo catalog: 91 active items, 76 with variables; the instance also holds the seven sample items below, which are counted apart), and publishes rebuilt items to the JSM portal.

## Video and write-up

- [Demo video](https://www.youtube.com/watch?v=TOnZjrhbwEc) (3:36): one catalog item from ServiceNow to the JSM portal, the agent run in real time on the production build, then the cutover panel, Rovo and MCP.
- [Short](https://www.youtube.com/shorts/XjQ6BbE2IfI) (0:53): the result on one form, in under a minute.
- [Blog post](https://jonathansolvesproblems.com/blog/twinform-servicenow-catalog-jira-service-management-parity/): the longer write-up of how I built and measured it.

## For the judges

- Try it on your own site: the testing guide is at [twinform-docs/judges.html](https://jonathansolvesproblems.github.io/twinform-docs/judges.html); the installation link is in the submission's testing instructions, or deploy your own copy with the commands under [The Forge app](#the-forge-app).
- The publish gate is code: `publishItem` in [src/forge/app.js](src/forge/app.js) runs parity again and refuses any status outside `PUBLISHABLE` ([src/core/parity/run.js](src/core/parity/run.js)).
- What the model adds, against a literal copy and against fixed rules with the agent's own tools: [results/ablation-no-llm.json](results/ablation-no-llm.json), per item in [results/agent-catalog.json](results/agent-catalog.json).
- The parity check graded by the two real portals: [results/live-snow-demo.json](results/live-snow-demo.json), [results/live-snow-corpus.json](results/live-snow-corpus.json) (ServiceNow's Service Portal) and [results/live-jsm.json](results/live-jsm.json) (the JSM portal).
- The Rovo agent, its actions and the MCP tools: [manifest.yml](manifest.yml); the skill other agents load: [skills/catalog-cutover/SKILL.md](skills/catalog-cutover/SKILL.md).
- Every figure in this README and the write-up is recomputed by [tools/check-claims.js](tools/check-claims.js), which CI runs on every push ([.github/workflows/check.yml](.github/workflows/check.yml)).

Five minutes, no account: run the commands below, then open `results/ablation-no-llm.json`. Under `groups`, `public corpus`, the `byStatus.differs` of `literal` and of `rules` is how many items each tier without the model leaves behaving differently with no named cause; the agent's result for each item is in `results/agent-catalog.json`, and `node tools/check-claims.js` prints each figure as it checks it.

## Preview

<table>
<tr>
<td width="25%"><a href="preview/02-publish-gate.png"><img src="preview/02-publish-gate.png" alt="The publish gate refusing Order Your Plants"></a><br><sub>The publish gate refuses a form that behaves differently</sub></td>
<td width="25%"><a href="preview/03-what-the-model-adds.png"><img src="preview/03-what-the-model-adds.png" alt="Items left unexplained by a literal copy, fixed rules and the agent"></a><br><sub>What the model adds, on 38 public catalog items</sub></td>
<td width="25%"><a href="preview/04-agent-decisions.png"><img src="preview/04-agent-decisions.png" alt="Developer Laptop on the admin page with the agent's changes"></a><br><sub>Every change the agent makes, beside its result</sub></td>
<td width="25%"><a href="preview/05-cutover-panel.png"><img src="preview/05-cutover-panel.png" alt="The Twinform cutover panel on the migration work item"></a><br><sub>What is left, on the migration work item</sub></td>
</tr>
<tr>
<td width="25%"><a href="preview/06-rovo-agent.png"><img src="preview/06-rovo-agent.png" alt="The Twinform agent answering in Rovo chat"></a><br><sub>The Twinform agent in Rovo chat</sub></td>
<td width="25%"><a href="preview/07-mcp.png"><img src="preview/07-mcp.png" alt="An MCP client asking Twinform what is left"></a><br><sub>The same question over MCP</sub></td>
<td width="25%"><a href="preview/08-built-on-forge.png"><img src="preview/08-built-on-forge.png" alt="The Forge and Rovo modules Twinform uses"></a><br><sub>One Forge app, no server of its own</sub></td>
<td width="25%"><sub>All 15 slides, each with its source: <a href="devpost/gallery/">devpost/gallery/</a>. The images in <code>preview/</code> are copies the claims check compares with the slides (<a href="tools/preview.js">tools/preview.js</a>).</sub></td>
</tr>
</table>

## How to run it

Requirements: Node.js 22 or later, npm.

```sh
git clone https://github.com/JonathanSolvesProblems/twinform
cd twinform
npm install
npm test
node tools/check-claims.js
```

`npm test` runs the parity engine, the agent tools (with scripted tool calls, no model) and the sample catalog checks. `check-claims.js` reads every figure this README and the write-up state, computes it again from the files in `results/` and the code, and fails if one no longer matches or if a claim retired as untrue comes back.

### Parity check of the sample catalog, no account needed

```sh
node tools/parity.js data/sample
```

This loads the seven sample items from `data/sample/twinform-sample-catalog.xml`, translates each one literally into a JSM form, and prints what a requester would see differently, with the answers that cause it.

### Parity check of two real public catalogs

```sh
sh tools/fetch-fixtures.sh
node tools/parity.js data/fixtures/CBIIT_Tissue-Resource-Request data/fixtures/platform-experience_sample-app-loan-process
```

The script downloads the public ServiceNow update sets the measurement uses, from ten GitHub repositories at pinned commits (they carry no license, so they are fetched rather than copied into this repository); the command above checks two of them. It needs `sh` and `git`. On Windows, run it in Git Bash with long paths turned on (`git config --global core.longpaths true`), or some file names in the repositories are too long to check out.

### The agent, outside Forge

```sh
export ANTHROPIC_API_KEY=...
node tools/agent.js data/sample --item "Developer Laptop" --max-dollars 1
```

Runs the same agent loop the Forge app runs, through the Anthropic API instead of Forge LLM, and writes the plan, the parity result and the agent's decisions.

### The Forge app

```sh
npm install -g @forge/cli
forge login
forge register
forge deploy
forge install --site <your-site>.atlassian.net --product jira
```

Then open Settings (the gear), Marketplace apps, Twinform. "Load the sample catalog" works without ServiceNow. To read a real catalog, add the instance on the Settings tab (read-only Table API access to the catalog tables).

### Ask Twinform from Claude Code (MCP)

The app is also an MCP server (Forge `rovo:mcp`) with three read tools, `what-is-left`, `list-items` and `item-status`, and `rebuild-item`, which queues the agent on one item and spends Forge LLM.

```sh
claude mcp add --transport http twinform https://mcp.atlassian.com/forge/b91f5e41-25d9-40b0-8b90-a57824ddb999
claude mcp login twinform        # the Atlassian account of the site where Twinform is installed
node tools/ask_mcp.js            # asks "What is left before we switch ServiceNow off?" with the read tools only
```

`ask_mcp.js` runs `claude -p` and writes the question, the tools Claude called, the counts they returned and the answer to `devpost/gallery/captures/mcp-what-is-left.json`. The tool names carry the Forge environment (`what-is-left_development`); set `TWINFORM_ENV` for another one.

The Rovo agent's skill, [`skills/catalog-cutover/SKILL.md`](skills/catalog-cutover/SKILL.md), is a plain Agent Skills file, so any agent that reads skills can use it with the MCP tools. For Claude Code, copy the folder into `.claude/skills/` of a project (or `~/.claude/skills/`). `node tools/ask_mcp.js --skill` does that in an empty folder, asks the question without naming Twinform, and records in `devpost/gallery/captures/mcp-skill.json` whether Claude chose the skill.

### Against a real ServiceNow instance

Put the instance and an admin login in a `.env` file at the repository root (it is gitignored, and no tool prints the values):

```sh
SNOW_INSTANCE=dev12345.service-now.com
SNOW_USER=admin
SNOW_PASSWORD=...
```

```sh
node tools/snow-load.js                  # load the 7 sample items, same sys_ids, and read every field back
node tools/snow-read.js --sample         # read them through the app's own reader; must match the bundled copy
node tools/snow-read.js "active=true"    # read the whole active catalog and check each item literally
node tools/ablation.js                   # the model switched off: literal translation, then the agent's tools driven by fixed rules
```

The Table API accepts `catalog_ui_policy_action.ui_policy`, `catalog_variable` and `catalog_script_client.cat_variable` and silently leaves them empty, even for an admin, so `snow-load.js` sets those three fields with a server script on the instance's Background scripts page and then reads them back. `ablation.js` writes `results/ablation-no-llm.json`; `tools/agent-results.js` reads the agent's results from the app's admin page and prints the rows side by side.

## What the sample catalog shows

Each item is written for this project and built on a pattern found in a real public catalog:

| Item | Pattern | Literal translation |
|---|---|---|
| Developer Laptop | a client script hides a field | differs |
| Building Access Badge | policies read a hidden flag a script sets | differs |
| Software Purchase | read-only prices a script computes | held for a person |
| Vendor Account | a server lookup fills a field | held for a person |
| New Starter Kit | a multi-row variable set | waits for a person |
| Shared Mailbox | plain UI policies | same |
| VPN Access | a checkbox makes a date mandatory | same |

## What Twinform cannot do

Twinform compares the form a requester fills in. Approvals, routing and fulfilment (what happens after the request is submitted) are not compared or rebuilt, so "can go on the portal" means the form behaves the same, not that the item's whole process has moved. The app says so beside every ready count: on the admin page, on the cutover panel and in what `what-is-left` returns to the Rovo agent and MCP clients (`NOT_COMPARED` in `src/core/report.js`).

A request type published to JSM also asks for a Summary, which the ServiceNow item never did: the issue type requires it, and the JSM REST API only reads a request type's fields (`GET .../requesttype/{id}/field`); I found no endpoint that hides one. A person hides it in the request type's settings: open Summary, tick "Use preset value and hide from portal" and type a default text, which Jira requires (offered on the site on 7 Dec 2026, although Atlassian's page on customizing a request type still says Summary cannot be hidden). The app says this on every published item, with a link to that page.

Prices are shown, not totalled. A choice that costs more carries its price in its label, as the Service Portal shows it ("256 GB [add $100.00]"), and the form opens with the item's price ("Price: $999.00 + $45.00 Monthly"). JSM adds no order total and keeps no price on the request, so nothing sums them, and the app says so on every item that has a price. An exported application carries the amount without its currency, so a catalog read from files shows the number alone. Prices change no answer, so parity never reads them, and changing one in ServiceNow does not send an item back to the agent.

The ServiceNow side is a simulator that runs the catalog's UI policies and client scripts. It is graded against ServiceNow itself: `node tools/live-snow.js` plays the scenarios on the instance's own Service Portal (nothing is submitted) and compares what each variable shows. The sample items, every scenario: on ServiceNow's own portal, 109 of 109 scenarios agree (626 variable observations; 47 changed by a script or UI policy, 47 of them agree), and 3 scenarios it calls unproven are not counted. ServiceNow's demo catalog, up to 20 scenarios an item: on ServiceNow's own portal, its demo catalog: 102 of 102 scenarios agree (423 variable observations; 17 changed by a script or UI policy, 17 of them agree), and 49 scenarios it calls unproven on its demo catalog are not counted. The public corpus, the same way: on ServiceNow's own portal, the public corpus: 58 of 58 scenarios agree (1298 variable observations; 15 changed by a script or UI policy, 15 of them agree), and 145 scenarios it calls unproven on the public corpus are not counted. Those figures come after five corrections the grader forced, each seen on the live portal: a Requested For variable starts on the person filling the form and is required (A12); making a hidden empty variable mandatory shows it (A13); choices with the same order are listed by value (A14); a checkbox default written "True" is "true" (A15); a select without "-- None --" cannot be emptied (A16). Together they touch 26 items of ServiceNow's demo catalog. The simulator cannot run server calls (GlideAjax, GlideRecord). A scenario that depends on one is graded "unproven", never "same", and the item is held back until a person accepts it or the live check settles it. The assumptions both simulators make about platform behaviour are listed in `src/core/sim/snow.js` (A1 to A16) and `src/core/sim/jsm.js` (J1 to J7).

The JSM side is a simulator too, and `node tools/live-jsm.js` grades it against the customer portal: it reads each published form's design from the portal itself, answers it the way a customer does (clicks, menu picks, typing; nothing is submitted), and compares what each question shows. So far, on the JSM customer portal, the 3 forms Twinform published: 45 of 45 scenarios agree (262 question observations; 22 changed by a section condition, 22 of them agree). It corrected the simulator once. The Forms API accepts a "hide" condition and the portal stores it, but the portal does not apply it: on 7 Dec 2026 Developer Laptop still showed the docking station for Linux. So Twinform writes every hide as a show of its negation (`showOf` in `src/core/jsm/forms.js`; J6 and J7), and the published forms have 0 "hide" conditions and 2 conditions with field checks. J3 (comparing typed text) is not yet graded live.
