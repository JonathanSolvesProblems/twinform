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
Twinform | ServiceNow forms rebuilt and checked in JSM
```

## Elevator pitch

```
Rebuilds ServiceNow request forms in Jira Service Management, then tries the same answers on both, so you see what changed before your employees do.
```

## Category

```
Apps for Business Teams
```

## Category explanation

```
Twinform is for the IT service team moving its request forms from ServiceNow to Jira Service Management, and for the people in HR, finance and facilities who own some of those forms and have to decide what changes. Before the switch it tells them which forms behave the same, what changed on the others, and who has to decide. The sample catalog has one of each: New Starter Kit (HR), Software Purchase (finance) and Building Access Badge (facilities).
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
https://jonathansolvesproblems.github.io/twinform-docs/try.html
https://jonathansolvesproblems.github.io/twinform-docs/judges.html
https://github.com/JonathanSolvesProblems/twinform
https://jonathansolvesproblems.com/blog/twinform-servicenow-catalog-jira-service-management-parity/
```

## Describe your contribution
```
Solo entry. I built the Forge app, the parity engine and its form simulator, the agent loop on Forge LLM, the graders that answer both live portals, the docs, the gallery and the video.
```

## About the project

```
devpost/story.md, from "## Inspiration" to the end (the HTML comment, the title and the tagline stay out).
```

## Testing instructions

```
First, with nothing to install: https://jonathansolvesproblems.github.io/twinform-docs/try.html runs the app's own check on seven sample forms in your browser. Press "See what the agent did with this form", then "Play the run", to follow one of its recorded runs step by step, and accept what is left (no model runs there).

Then the app itself. The full guide, about 20 minutes: https://jonathansolvesproblems.github.io/twinform-docs/judges.html

1. You need a Jira Service Management Cloud site where you are a site administrator, and one service space. Your Codegeist development site (forge site provision) is the best fit: it has Rovo and service spaces already. On a new site, "Welcome to Service Collection" has a Create space button; otherwise Spaces, Create space. Choose Service management, the "Basic IT service management" template, Use template, any name, Create space.
2. Open the installation link and install Twinform on that site.
3. Open Settings (the gear at the top right), Marketplace apps, then Twinform in the left menu. On Twinform's Settings tab, choose your service space. On the Catalog tab, press "Load the sample catalog". No ServiceNow instance is needed.
4. Open Developer Laptop. Under "Fill in both forms" it opens on Linux: ServiceNow hides the docking station question, and the field-for-field copy still asks it. Pick other answers and watch both forms react.
5. Press "Rebuild with the agent". In testing, runs on this item took 14 to 21 seconds; allow up to three minutes. It then reads Same, and the page lists what the agent changed and why. Agent runs are paid by me, not you, and capped at 10 a day and 30 a month per site; past the cap, the button says so and when it resets.
6. Press "Publish to the portal", then "Open it on the portal", and choose Linux: the docking station question disappears, as it does in ServiceNow. The item's page also lists two steps Jira gives apps no way to do, each with its link.
7. Open New Starter Kit and press "Publish to the portal": Twinform refuses, because one decision waits for a person. Under "Decide something else", type: Always ask where the equipment should be shipped, even when they do not work remotely. Press "Send to the agent". The agent changes that one thing and both forms are played again. Press "Accept in my name" on each line, and Publish now goes through. The page then lists what you accepted, with your name and a "Take back" button. An acceptance covers what you saw: if the form later changes on that question, it is open again. "Undo the last decision" puts the form back, and the page then says the portal still has the one you published.
8. Optional: a work item key on the Settings tab (press "Save the work item") adds the Twinform cutover panel to that work item. If your site has Rovo, the Twinform agent answers "What is left before we switch ServiceNow off?".
9. Optional, MCP: on admin.atlassian.com open Apps, Sites, your site, Connected apps, Twinform, and turn on its tools. In an MCP client such as Claude Code, add the server with: claude mcp add --transport http twinform https://mcp.atlassian.com/forge/b91f5e41-25d9-40b0-8b90-a57824ddb999 . Run /mcp, sign in with your site's Atlassian account, and ask "What is left before we switch ServiceNow off?".

The demo video was recorded on 13 December. Since then the app gained "Fill in both forms" and "Decide something else", and its check became stricter, so the page looks a little different and the sample shows three forms that differ. The video says 45 of 45 scenarios agree on the JSM portal; more forms are published now, 38 in all, and it is 96 of 96. It also says a copy leaves 18 public forms unexplained, fixed rules 9 and the agent 2. My check was missing reasons that were written down, and my fixed rules were missing two steps the agent had: both are fixed, and it is now 15, none and none.

What it writes to your site: a request type with its form for each item you publish, comments on the one work item you name, and a work item under it if you press "Hand over in Jira". It never writes to ServiceNow.
```

## How it meets the main technology requirement

```
Twinform is a Forge app for Jira and Jira Service Management, built and run entirely on Forge: a UI Kit admin page, a jira:issueContext panel on the migration work item, Forge hosted storage and secret storage, an events queue for agent runs and catalog imports, a trigger on new requests, scheduled triggers for the nightly re-read, Forge LLM (Claude) for the agent loop, a Rovo agent with five actions and a skill (rovo:agent, action, rovo:skill), and rovo:mcp for Atlassian's MCP server. It integrates with Jira Service Management (request types through the REST API, portal forms through the Forms API), Jira (comments and an issue property) and Rovo.
```

## Best Agents write-up

```
Two agents share the work. Neither can publish, or accept anything without a person confirming.

The first runs inside the app on Forge LLM (Claude). It gets one form, the scenarios where the two products behave differently, and five tools: set_visibility, set_question, add_rule, flag_difference and inspect_parity. For each rule it chooses between a condition on the form, a rule that runs when the request is created, or telling a person that JSM cannot do it. After every change both forms are played again and it reads what still fails. When the owner of a form answers in a sentence ("Ask Has Co-Borrower as a tick box, and show the co-borrower income section only when it is ticked"), the agent changes that one thing, takes back its notes that are no longer true, and leaves the rest alone. On 38 public forms it leaves none that differ with nothing said. That is not 38 forms fixed: 35 need a person's decision, each with the change named, and one calls ServiceNow's server and stays unproven. Fixed rules with the agent's own tools can name a difference too, but they can't say what a script was for, or act on the owner's sentence. That is what the agent is there for.

The second is the Twinform agent in Rovo, with five actions (what-is-left, list-items, item-status, rebuild-item, accept-difference) and a skill, catalog-cutover. It answers "What is left before we switch ServiceNow off?" where the team already works, and carries a decision to the first agent. Starting a paid run or accepting a difference shows a card to confirm, and needs a Jira administrator, checked as the person asking.
```

## Best app with Atlassian MCP write-up

```
Twinform serves four tools through Atlassian's MCP server with the rovo:mcp module: what-is-left, list-items, item-status and rebuild-item. Any MCP client signed in to the site can ask what is left before the switch, why a form is held back, or start the agent on one form, with the same rules as in the app. The answers come from the same stored results as the panel on the Jira work item, so the counts agree. Told that an owner had decided something about one form, Claude Code passed the decision to Twinform's own agent through rebuild-item, then read the result and said which two differences a person still has to accept. It cannot accept or publish: there is no MCP tool for either.

Its skill file, catalog-cutover/SKILL.md, is open source (MIT) and is the same file the Rovo agent uses: https://github.com/JonathanSolvesProblems/twinform-docs/tree/main/skills/catalog-cutover. Copied into Claude Code and asked "What is left before we switch ServiceNow off?", without naming Twinform, Claude picked the skill and answered through Twinform's MCP tools.
```

## Best Marketplace published app write-up

```
Twinform is submitted for listing on the Atlassian Marketplace as a free app and is waiting for Atlassian's review: https://ecosystem.atlassian.net/browse/ECOHELP-197031 (that ticket needs an Atlassian login). The listing page opens once it is approved.

The listing is a second registration of the same app (app ID ace1639b-b055-4097-b27c-4ed8c124d1aa), because an app submitted for listing can no longer be shared by installation link, and judging needs one. It holds the version sent for review; what I added since goes in the next version. I pay for its agent runs, so each site can start 10 a month there, against 30 on the judging copy. That cap is one setting: 86 of the 121 items in my test catalog needed the agent, so a real move would need it raised. One import reads up to 500 items. The comparison, the decisions and publishing have no limit.
```

## Forge feedback

```
Forge let one app hold an admin page, a work item panel, a queue, triggers, storage, Forge LLM, a Rovo agent and an MCP server, with no server of my own. What cost me the most time:
- The JSM customer portal ignores a form section condition of type "hide", although the Forms API accepts and stores it. Twinform writes every hide as a show of its negation.
- Jira's Summary field cannot be hidden through the REST API, and an app cannot add a request type to a portal group, so every request type an app creates needs two manual steps by an admin. Team-managed service spaces do not accept request types from an app at all.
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
