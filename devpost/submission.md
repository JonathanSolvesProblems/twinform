# Devpost submission, field by field

Pasted into the "Enter a Submission" form. One field per block, final values only. Required by the
rules ("Submission Requirements"): a video under 5 minutes on YouTube with no
third-party trademarks, an installation link, instructions for every configuration step, a text
description, how the project meets the main technology requirement, the category and bonus prizes,
and a write-up for each bonus selected.

Not below: the installation link itself, which goes only into the form's private installation and
testing fields. The survey questions and
the eligibility checkboxes are answered in the form itself.

## Project name

```
Twinform | ServiceNow forms rebuilt and proven in JSM
```

## Elevator pitch

```
Copied field for field into JSM, 18 of 38 real ServiceNow forms behave differently with no named cause. Twinform leaves 2 and names every other difference for the person who decides.
```

## Category

```
Apps for Business Teams
```

## Category explanation

```
Twinform is for the IT service and support team moving its ServiceNow catalog to Jira Service Management. Before cutover it tells them which request forms behave the same as in ServiceNow, and what is left, for whom, to decide. The catalog is where HR, finance and facilities ask for things: the sample catalog holds New Starter Kit (HR), Software Purchase (finance) and Building Access Badge (facilities), and each goes through the same check.
```

## App ID

```
b91f5e41-25d9-40b0-8b90-a57824ddb999
```

## Project start date

```
December 4, 2026
```

## Building on an existing app?

```
No. Twinform is a new app, built from scratch during the Submission Period. The first commit is from 4 December 2026, and every commit in the repository is from the Submission Period.
```

## Bonus prizes

```
Best Agents - Rovo/Assignable agents
Best app with Atlassian MCP
Best Marketplace published app
```

## Built with

```
forge, forge-llm, ui-kit, rovo, mcp, jira-service-management, jira, claude, javascript, node.js
```

## Video demo link

```
https://www.youtube.com/watch?v=TOnZjrhbwEc
```

## Try it out links

```
https://jonathansolvesproblems.github.io/twinform-docs/judges.html
https://jonathansolvesproblems.github.io/twinform-docs/
https://github.com/JonathanSolvesProblems/twinform
https://jonathansolvesproblems.com/blog/twinform-servicenow-catalog-jira-service-management-parity/
```

## Describe your contribution
```
Solo entry. I built the Forge app, the parity engine and its form simulator, the agent loop on Forge LLM, the graders that answer both live portals, the docs, the gallery and the video.
```

## About the project

```
devpost/story.md, from "## Why I built it" to the end (the HTML comment and the title stay out).
```

## Testing instructions

```
The full guide: https://jonathansolvesproblems.github.io/twinform-docs/judges.html

1. You need a Jira Service Management Cloud site where you are a site administrator, and one service space. Your Codegeist development site (forge site provision) is the best fit: it has Rovo and service spaces already. Any other site works for everything but step 7's Rovo agent. On a new site, "Welcome to Service Collection" has a Create space button; otherwise Spaces, Create space. Choose Service management, the "Basic IT service management" template, Use template, any name, Create space.
2. Open the installation link and install Twinform on that site.
3. Open Settings (the gear at the top right), Marketplace apps, then Twinform in the left menu. On Twinform's Settings tab, choose your service space. On the Catalog tab, press "Load the sample catalog". No ServiceNow instance is needed. To see the gate, open New Starter Kit and press "Publish to the portal": it behaves the same in every scenario, but one decision waits for a person, so Twinform refuses and says why, and writes nothing.
4. Open Developer Laptop (it differs: in ServiceNow a script hides the docking station question for Linux). Press "Rebuild with the agent". In testing, runs on this item took 14 to 21 seconds; allow up to three minutes. It then reads Same, and the page lists what the agent changed and why. Agent runs are paid by me, not you, and capped at 10 a day and 30 a month per site; past the cap, the button says so and when the cap resets.
5. Press "Publish to the portal". Then do the one step Jira's API does not allow an app to do (the item's page says so): press "Open the request type's settings", open Summary, tick "Use preset value and hide from portal", type a Default text (Jira refuses to save it empty) and press Save changes.
6. Press "Open it on the portal" and choose Linux: the docking station question disappears, as it does in ServiceNow.
7. Optional: Building Access Badge differs for another reason; the agent reworks it from its own form the same way and names what it cannot carry over, so it ends as Waits for a person. Software Purchase lists differences you can accept in your own name. A work item key on the Settings tab (press "Save the work item") adds the Twinform cutover panel to that work item. If your site has Rovo, the Twinform agent answers "What is left before we switch ServiceNow off?".
8. Optional, MCP: on admin.atlassian.com open Apps, Sites, your site, Connected apps, Twinform, and turn on its tools. In an MCP client such as Claude Code, add the server with: claude mcp add --transport http twinform https://mcp.atlassian.com/forge/b91f5e41-25d9-40b0-8b90-a57824ddb999 . Run /mcp, sign in with your site's Atlassian account, and ask "What is left before we switch ServiceNow off?".

What it writes to your site: one request type with its form per item you publish, and comments on the one work item you name. It never writes to ServiceNow.
```

## How it meets the main technology requirement

```
Twinform is a Forge app for Jira and Jira Service Management, built and run entirely on Forge: a UI Kit admin page, a jira:issueContext panel on the migration work item, Forge hosted storage and secret storage, an events queue for agent runs and catalog imports, a trigger on new requests, scheduled triggers for the nightly re-read, Forge LLM (Claude) for the agent loop, a Rovo agent with five actions and a skill (rovo:agent, rovo:action, rovo:skill), and rovo:mcp for Atlassian's MCP server. It integrates with Jira Service Management (request types through the REST API, portal forms through the Forms API), Jira (comments and an issue property) and Rovo.
```

## Best Agents write-up

```
Twinform ships a Rovo agent with five actions (what-is-left, list-items, item-status, rebuild-item, accept-difference) and a reusable skill, catalog-cutover, that other agents can invoke. The agent answers "What is left before we switch ServiceNow off?" from the app's stored parity results. Asking it to start a paid agent run or accept a difference shows a confirmation card and needs a Jira administrator, checked as the person asking. Inside the app, a second agent on Forge LLM reworks each form in a tool loop (set_visibility, set_question, add_rule, flag_difference, inspect_parity) until both products behave the same; the app, not the model, decides what reaches the portal.
```

## Best app with Atlassian MCP write-up

```
Twinform exposes what-is-left, list-items, item-status and rebuild-item through Atlassian's MCP server with the rovo:mcp module, so any MCP client can ask what is left before cutover. Its skill file, catalog-cutover/SKILL.md, is open source under MIT: https://github.com/JonathanSolvesProblems/twinform-docs/tree/main/skills/catalog-cutover. Copied into Claude Code, Claude chose the skill from the question alone and answered through Twinform's MCP tools.
```

## Best Marketplace published app write-up

```
Twinform is submitted for listing on the Atlassian Marketplace as a free app, waiting for Atlassian's review: https://ecosystem.atlassian.net/browse/ECOHELP-197031 (listing: https://marketplace.atlassian.com/apps/3819631770). The listed app is the same code under a second app registration (app ID ace1639b-b055-4097-b27c-4ed8c124d1aa), because an app submitted for listing can no longer be shared by installation link, and judging needs one. It caps the paid agent runs a site can start each day and each month, and it says beside every ready count what it does not compare yet: approvals, routing and fulfilment.
```

## Forge feedback

```
Forge let one app hold an admin page, a work item panel, a queue, triggers, storage, Forge LLM, a Rovo agent and an MCP server, with no server of my own. What cost me the most time:
- The JSM customer portal ignores a form section condition of type "hide", although the Forms API accepts and stores it. Twinform writes every hide as a show of its negation.
- Jira's Summary field cannot be hidden through the REST API, so every request type an app creates needs one manual step by an admin.
- rovo:mcp tools are served at mcp.atlassian.com/forge/<app id>, not on the main Rovo MCP server, and each site admin has to turn them on under Connected apps.
- A Jira installation and a Confluence installation of the same app keep separate storage, and the MCP endpoint reached the empty one until I made the app Jira only.
- An app submitted for Marketplace listing can no longer be shared by installation link, so I registered the same code a second time for the listing. A free listing also cannot declare a required product.
- Forge LLM's chat API has no prompt caching option, so an agent loop pays the full input price on every turn.
- From 5 January 2027, deploys with rovo:mcp need app.rovo in the manifest, which needs a newer Forge CLI and Node 24.22.
```

## AI tools used

```
In the product: the agent that reworks each form runs on Forge LLM (Claude Opus 5.5), and the Twinform agent in Rovo chat runs on Rovo. During development: Claude Code as a coding assistant.
```
