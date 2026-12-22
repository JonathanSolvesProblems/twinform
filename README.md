# Twinform

Rebuilds ServiceNow request forms in Jira Service Management, then tries the same answers on both, so you see what changed before your employees do.

[![Developer Laptop on the JSM customer portal with Linux picked: copied field for field it still asks about a docking station, Twinform's rebuild does not](preview/01-rebuild-vs-copy.png)](preview/01-rebuild-vs-copy.png)

**[Try both forms in your browser](https://jonathansolvesproblems.github.io/twinform-docs/try.html)**, with nothing to install: answer a ServiceNow form and watch its JSM copy react, then play the agent's recorded run on that form step by step and accept what is left. It runs the app's own check on seven sample forms.

Twinform is a Forge app for Jira Service Management (JSM). Moving a catalog there from ServiceNow means rebuilding what each form does by hand: one Marketplace app that moves the tickets lists scripts under ["Rebuild manually in JSM"](https://marketplace.atlassian.com/apps/1222255/servicenow-to-jsm-migration-by-help-desk-migration), and one car parts maker moved [over 200 request types](https://partners.sngular.com/atlassian/en/success-story-migration-from-servicenow-to-jira-service-management/) "as is" to make its license date.

1. **It rebuilds each form.** It reads a ServiceNow service catalog, without ever writing to it, and makes each item a JSM request type with its own form.
2. **It fills in both forms with the same answers:** every combination of answers that changes what the form does, or all pairs of them when there are too many. It compares what each form shows, requires and submits. You can do the same by hand on any item and watch both forms react.
3. **An agent works on what differs.** Claude, on Forge LLM, chooses between a condition on the form, a rule that runs when the request is created, or telling a person that JSM cannot do it. Both forms are played again after every change.
4. **The owner of the form decides the rest.** They accept a difference in their own name, or say in a sentence what the form should do instead, and the agent changes only that.
5. **Publish refuses until then.** A form reaches the portal when it behaves the same, or when a person has accepted each difference. The app checks this itself (`publishItem` in [src/forge/app.js](src/forge/app.js)), so nothing the agent writes gets around it. Each acceptance is listed with who gave it and when, and can be taken back. It covers what the person was shown: when the form later changes on the same question, it is open again (`reopenChanged` in [src/core/parity/run.js](src/core/parity/run.js), tested in [test/accept.test.js](test/accept.test.js) and [test/acceptance-list.test.js](test/acceptance-list.test.js)).

## What it found

Three ways to do the same work on the same forms, each one checked by Twinform.

| 38 public forms | Come out wrong, and no note names it | Change named, needs a person's decision | Use code only ServiceNow can run, and nothing explains it | Can go live with nobody deciding |
|---|---|---|---|---|
| Copied field for field | 15 | 14 | 7 | 2 |
| Fixed rules, the agent's tools | 0 | 36 | 0 | 2 |
| The agent | 0 | 35 | 1 | 2 |

These are 38 items from 10 public GitHub repositories. Of the copy's 15, 8 behave differently with the same answers and 7 have a rule Jira cannot build as it was copied. The 15 come down to 6 different cases: six are one small form repeated (Cleanup and Deprovision twice each, Start, Stop), two are twins (the Enclave forms), and four forms of the loan app share a section. The copy's 14 name themselves: Twinform says so when a table is asked as text, a script was not carried over, or a required list has nothing in it. "Code only ServiceNow can run" is a call to its server or one of its script libraries. The first two rows are computed by the commands below. The agent's row was read back from the app, where Claude ran on Forge LLM.

**Naming a difference does not need a model.** Fixed rules that try every change the tools allow (up to 248 on one form) leave nothing unnamed, and on 24 of the 38 forms no question then differs, against 23 for the agent. Counted one by one, 104 differences are left after the copy, 68 after the rules and 77 after the agent, so the rules get slightly closer to ServiceNow on their own. Until 22 December 2026 this table said the rules left 7 forms unnamed: my version of them was missing two steps the agent had, so I added them and ran it again.

**What only the model does** is the part a person needs next. The rules only have two notes: these fields behave differently, or this script could not be reproduced, and a person reviews it. The agent reads the old script, says what was lost in plain words and what to do instead, and turns the owner's sentence into a changed form. On "Co-Borrower", from ServiceNow's sample loan app, it also found two questions that ServiceNow itself can never show: their policy waits for `owned = own`, and `owned` is a tick box, so it is only ever true or false. ServiceNow's own portal agrees in all five graded scenarios. Both sets of notes are in the repository to compare: the rules' beside their results in [results/ablation-no-llm.json](results/ablation-no-llm.json), the agent's in [results/agent-notes.json](results/agent-notes.json). It does not publish more by itself: 35 of the agent's 38 need a person's decision. On 8 of those, accepting is not enough: a required question has an empty list, so Twinform refuses until someone decides something else for it. On 7 its choices did not come with the public files; on 1 it is a kind of list Twinform does not copy. A note only counts for the exact question or script it names (`explainer` and `statusOf` in [src/core/parity/run.js](src/core/parity/run.js)), and whether it is right is for the person who accepts it.

On ServiceNow's own demo catalog, whose forms are simpler, fixed rules already do almost everything: of the 76 items, the literal translation leaves 2 unexplained, the rules 0 and the agent 0.

Status: entered in Codegeist 2026, and submitted for listing on the Atlassian Marketplace.

## Video and write-up

- [Demo video](https://www.youtube.com/watch?v=68T05pryU50) (3:57): one catalog item from ServiceNow to the JSM portal, the agent run in real time on the production build, then the cutover panel, Rovo and MCP.
- [Blog post](https://jonathansolvesproblems.com/blog/twinform-servicenow-catalog-jira-service-management-parity/): the longer write-up of how I built and measured it.

## For the judges

- One click, no account: [both forms in your browser](https://jonathansolvesproblems.github.io/twinform-docs/try.html), with the app's simulators, comparison and publish rule (built by [tools/build-try.js](tools/build-try.js), compared with the app's results in [test/try-page.test.js](test/try-page.test.js)). No model runs there: the agent's part is its recorded runs ([results/sample-runs.json](results/sample-runs.json)), each kept only if playing its tool calls again gives exactly the form the app stored.
- Try the app on your own site: the testing guide is at [twinform-docs/judges.html](https://jonathansolvesproblems.github.io/twinform-docs/judges.html); the installation link is in the submission's testing instructions, or deploy your own copy with the commands under [The Forge app](#the-forge-app).
- What a person decides, and how the agent carries it out: `requestRebuild` with an `ask`, `acceptLoss` and `undoDecision` in [src/forge/app.js](src/forge/app.js), [src/agent/decision.js](src/agent/decision.js), tested in [test/decision.test.js](test/decision.test.js).
- The publish gate is code: `publishItem` in [src/forge/app.js](src/forge/app.js) runs parity again and refuses any status outside `PUBLISHABLE` ([src/core/parity/run.js](src/core/parity/run.js)).
- The same work with the model switched off, by a literal copy and by fixed rules with the agent's own tools: [results/ablation-no-llm.json](results/ablation-no-llm.json), per item in [results/agent-catalog.json](results/agent-catalog.json), and what the agent wrote on each public form in [results/agent-notes.json](results/agent-notes.json).
- The parity check graded by the two real portals: [results/live-snow-demo.json](results/live-snow-demo.json), [results/live-snow-corpus.json](results/live-snow-corpus.json) (ServiceNow's Service Portal) and [results/live-jsm.json](results/live-jsm.json) (the JSM portal).
- The Rovo agent, its actions and the MCP tools: [manifest.yml](manifest.yml); the skill other agents load: [skills/catalog-cutover/SKILL.md](skills/catalog-cutover/SKILL.md).
- The measured figures in this README and the write-up are checked against the saved results by [tools/check-claims.js](tools/check-claims.js), which CI runs on every push ([.github/workflows/check.yml](.github/workflows/check.yml)).

Five minutes, no account: run the commands below, then open `results/ablation-no-llm.json`. Under `groups`, `public corpus`, `byStatus` of `literal` and of `rules` are the first two rows of the table above (`same_except_flagged` and `held_for_person` are the named ones); the agent's result for each item is in `results/agent-catalog.json`, and `node tools/check-claims.js` prints each figure as it checks it.

## Preview

<table>
<tr>
<td width="25%"><a href="preview/02-try-both-forms.png"><img src="preview/02-try-both-forms.png" alt="Both forms of Developer Laptop side by side with Linux picked; the docking station question is marked red on the copy"></a><br><sub>Pick an answer, and both forms react</sub></td>
<td width="25%"><a href="preview/03-owner-decides.png"><img src="preview/03-owner-decides.png" alt="The Income form after its owner asked for a tick box: the co-borrower section shows when it is ticked"></a><br><sub>The owner decides in a sentence, the agent changes the form</sub></td>
<td width="25%"><a href="preview/04-publish-gate.png"><img src="preview/04-publish-gate.png" alt="Publish refused on Income: five decisions wait for a person"></a><br><sub>Publish refuses until someone signs for what changed</sub></td>
<td width="25%"><a href="preview/05-what-the-model-adds.png"><img src="preview/05-what-the-model-adds.png" alt="What a field-for-field copy, fixed rules and the agent each do with 38 public forms, and the note each writes on the same difference"></a><br><sub>What the model adds, and what it does not</sub></td>
</tr>
<tr>
<td width="25%"><a href="preview/06-cutover-panel.png"><img src="preview/06-cutover-panel.png" alt="The Twinform cutover panel on the migration work item"></a><br><sub>What is left, on the migration work item</sub></td>
<td width="25%"><a href="preview/07-rovo-agent.png"><img src="preview/07-rovo-agent.png" alt="The Twinform agent answering in Rovo chat"></a><br><sub>The Twinform agent in Rovo chat</sub></td>
<td width="25%"><a href="preview/08-mcp.png"><img src="preview/08-mcp.png" alt="Claude Code asking Twinform what is left, over MCP"></a><br><sub>The same question over MCP</sub></td>
<td width="25%"><a href="preview/09-built-on-forge.png"><img src="preview/09-built-on-forge.png" alt="The Forge and Rovo modules Twinform uses"></a><br><sub>One Forge app, no server of its own</sub></td>
</tr>
</table>

All 12 slides, each with its source, are in [devpost/gallery/](devpost/gallery/). The images in `preview/` are copies, and the claims check compares them with the slides ([tools/preview.js](tools/preview.js)).

## How to run it

Requirements: Node.js 22 or later, npm. (The Forge CLI, only needed to install your own copy, runs on Node 22.23.4, 24.22.1 or 26.12.1 and later.)

```sh
git clone https://github.com/JonathanSolvesProblems/twinform
cd twinform
npm install
npm test
node tools/check-claims.js
```

`npm test` runs the parity engine, the agent tools (with scripted tool calls, no model) and the sample catalog checks. `check-claims.js` reads the measured figures this README and the write-up state, computes them again from the files in `results/` and the code, and fails if one no longer matches or if a claim retired as untrue comes back.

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

The script downloads the public ServiceNow update sets the measurement uses, from ten GitHub repositories at pinned commits (they carry no license, so they are fetched rather than copied into this repository); the command above checks two of them. To recompute the first two rows of the table above on all 38 forms (about two minutes, no account), run `node tools/ablation.js data/fixtures/*`: it writes `results/ablation-no-llm-fixtures.json`. It needs `sh` and `git`. On Windows, run it in Git Bash with long paths turned on (`git config --global core.longpaths true`), or some file names in the repositories are too long to check out. If it already failed that way once, delete `data/fixtures` before running it again.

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
| Software Purchase | read-only prices a script computes | differs |
| Vendor Account | a server lookup fills a field | waits for a person |
| New Starter Kit | a multi-row variable set | waits for a person |
| Shared Mailbox | plain UI policies | same |
| VPN Access | a checkbox makes a date mandatory | same |

## What Twinform cannot do

- **Changed minds.** Each scenario fills the form in once, from top to bottom. A requester who picks an answer and then changes it back is not played.
- **Hidden answers.** ServiceNow can store an answer for a question it hides. The JSM request leaves it empty, and the item's page lists which.
- **Tables with several rows.** A multi-row variable set is asked as one text question, one row per line. What is typed in it is not compared, so a form with one always waits for a person.
- **Server calls and script libraries.** The simulator cannot run GlideAjax, GlideRecord or a ServiceNow script library. A form that depends on one is "unproven", never "same".
- **Widgets and notes.** A barcode scanner, a list of search results or anything else ServiceNow draws with its own code is named, not rebuilt. A note ServiceNow shows for some answers only is shown on JSM with the question it stands before, and named. Either one waits for a person.
- **Very large catalogs.** One import reads up to 500 items and says so when there are more. The largest I have run is 121, in one to two minutes.
- **The portal group.** Jira gives apps no way to put a request type in a portal group. Until a person does, customers reach the form only by its link. The item's page says so and links to the setting.

Twinform compares the form a requester fills in. Approvals, routing and fulfilment (what happens after the request is submitted) are not compared or rebuilt (the workflow and the group behind an item are named on its page; approval rules are not read), so "can go on the portal" means the form behaves the same, not that the item's whole process has moved. The app says so beside every ready count: on the admin page, on the cutover panel and in what `what-is-left` returns to the Rovo agent and MCP clients (`NOT_COMPARED` in `src/core/report.js`).

A request type published to JSM also asks for a Summary, which the ServiceNow item never did: the issue type requires it, and the JSM REST API only reads a request type's fields (`GET .../requesttype/{id}/field`); I found no endpoint that hides one. A person hides it in the request type's settings: open Summary, tick "Use preset value and hide from portal" and type a default text, which Jira requires (offered on the site on 7 Dec 2026, although Atlassian's page on customizing a request type still says Summary cannot be hidden). The app says this on every published item, with a link to that page.

Prices are shown, not totalled. A choice that costs more carries its price in its label, as the Service Portal shows it ("256 GB [add $100.00]"), and the form opens with the item's price ("Price: $999.00 + $45.00 Monthly"). JSM adds no order total and keeps no price on the request, so nothing sums them, and the app says so on every item that has a price. An exported application carries the amount without its currency, so a catalog read from files shows the number alone. Prices change no answer, so parity never reads them, and changing one in ServiceNow does not send an item back to the agent.

The ServiceNow side is a simulator that runs the catalog's UI policies and client scripts. It is graded against ServiceNow itself: `node tools/live-snow.js` plays the scenarios on the instance's own Service Portal (nothing is submitted) and compares what each variable shows, and which unanswered questions stop Submit (all 290 graded scenarios agree on both, and Submit is stopped in 77 of them). The sample items, every scenario: on ServiceNow's own portal, 109 of 109 scenarios agree (626 variable observations; 47 changed by a script or UI policy, 47 of them agree), and 3 scenarios it calls unproven are not counted. ServiceNow's demo catalog, up to 20 scenarios an item: on ServiceNow's own portal, its demo catalog: 123 of 123 scenarios agree (586 variable observations; 20 changed by a script or UI policy, 20 of them agree), and 55 scenarios it calls unproven on its demo catalog are not counted. The public corpus, the same way: on ServiceNow's own portal, the public corpus: 58 of 58 scenarios agree (1298 variable observations; 15 changed by a script or UI policy, 15 of them agree), and 151 scenarios it calls unproven on the public corpus are not counted. Those scenarios are on 24 of the public forms: on the others every scenario calls the server, or the questions point at tables the instance does not have. On 6 of the 24, 15 questions were left out for that same reason. Most of the 58 are forms whose scripts and policies change nothing for the answers given: the 15 that do change are on 4 forms. Those figures come after ten corrections the live portal forced: a Requested For variable starts on the person filling the form and is required (A12); making a hidden empty variable mandatory shows it (A13); choices with the same order are listed by value (A14); a checkbox default written "True" is "true" (A15); a select without "-- None --" cannot be emptied (A16); a locked question with no value can be answered once it is made mandatory (A17); a required tick box has to be ticked, or another box beside it (A18); and requiring, locking or hiding a whole section reaches the questions inside it (A19 to A21). I found A17 and A18 on 22 December, when a reading of the agent's notes did not fit what the portal does: until then the grader compared the questions but not the portal's own list of what stops Submit. It does now, and `node tools/live-boxes.js` asks the portal about the boxes themselves ([results/live-boxes.json](results/live-boxes.json)). The three about sections came the same day: `node tools/live-sections.js` tries them on 17 sections of 12 items ([results/live-sections.json](results/live-sections.json)). No form in either catalog uses them yet, so they changed no figure here. The simulator cannot run server calls (GlideAjax, GlideRecord) or ServiceNow's script libraries. A scenario that depends on one is graded "unproven", never "same", and the item is held back until a person accepts it or the live check settles it. The assumptions both simulators make about platform behaviour are listed in `src/core/sim/snow.js` (A1 to A21) and `src/core/sim/jsm.js` (J1 to J7).

The JSM side is a simulator too, and `node tools/live-jsm.js` grades it against the customer portal: it reads each published form's design from the portal itself, answers it the way a customer does (clicks, menu picks, typing; nothing is submitted), and compares what each question shows. Three of the published forms are from the public set, three are the samples and the rest are ServiceNow's demo forms. On the JSM customer portal, the 38 forms Twinform published: 96 of 96 scenarios agree (431 question observations; 31 changed by a section condition, 31 of them agree). Most of the 38 are simple demo forms with one scenario; Developer Laptop alone has 37. The Summary box Jira adds to every request type sits outside the form, so it is not counted as a difference here: until a person hides it, a requester sees one question more than in ServiceNow. A person picker and an attachment box are compared on whether they are shown and required, and left empty on both sides. It corrected the simulator once. The Forms API accepts a "hide" condition and the portal stores it, but the portal does not apply it: on 7 Dec 2026 Developer Laptop still showed the docking station for Linux. So Twinform writes every hide as a show of its negation (`showOf` in `src/core/jsm/forms.js`; J6 and J7), and the published forms have 0 "hide" conditions and 2 conditions with field checks. J3 (comparing typed text) is not yet graded live.
