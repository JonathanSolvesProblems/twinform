# Twinform

Leaving ServiceNow? Twinform rebuilds every catalog item in Jira Service Management, client scripts included, and proves it behaves the same.

Twinform is a Forge app for Jira Service Management. It reads a ServiceNow service catalog, rebuilds each item as a JSM request type with a form, and then plays the same requester through both forms: every combination of answers that changes what the form does (or all pairs of them, when there are too many). An agent on Forge LLM (Claude) reworks the form until the two behave the same, carries client scripts over as creation-time rules, and names what JSM cannot do. An item reaches the portal only when parity says it behaves the same, or when a person has accepted each named difference in their own name. That gate is code, not a prompt.

Status: in development for Codegeist 2026. The parity engine, the agent loop and the Forge app are built and tested locally; the first deploy to a Jira site and the first live run on a real ServiceNow instance are next.

## How to run it

Requirements: Node.js 22 or later, npm.

```sh
git clone <this repo>
cd Codeheist
npm install
npm test
```

`npm test` runs the parity engine, the agent tools (with scripted tool calls, no model) and the sample catalog checks.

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

The script downloads two public ServiceNow update sets from GitHub at pinned commits (they carry no license, so they are fetched rather than copied into this repository).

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

Then open Jira settings, Apps, Twinform. "Load the sample catalog" works without ServiceNow. To read a real catalog, add the instance on the Settings tab (read-only Table API access to the catalog tables).

To load the sample items into a ServiceNow instance as well (for the live comparison): `node tools/sample-unload.js`, then in ServiceNow open any list, right-click a column header, Import XML, and choose `data/sample/twinform-sample-catalog.xml`.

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

The ServiceNow side is a stand-in that runs the catalog's UI policies and client scripts; it cannot run server calls (GlideAjax, GlideRecord). A scenario that depends on one is graded "unproven", never "same", and the item is held back until a person accepts it or the live check settles it. The assumptions both stand-ins make about platform behaviour are listed in `src/core/sim/snow.js` (A1 to A9) and `src/core/sim/jsm.js` (J1 to J5).
