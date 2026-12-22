<!--
The Devpost project story. tools/check-claims.js checks every figure in it.
-->

# Twinform

Rebuilds ServiceNow request forms in Jira Service Management, then tries the same answers on both, so you see what changed before your employees do.

## Inspiration

I've built ServiceNow catalogs for a living, two years at Cirque du Soleil and then integrations at IBM. The ServiceNow project I'm on now is tracked in Jira, so I'm in both all day.

The request catalog is where the whole company asks for things: a laptop, a new hire's setup, a software purchase, a door badge. When those forms move from ServiceNow to Jira Service Management (JSM), copying the fields is the easy part. What the form does while you fill it in lives in UI policies and client scripts that nobody has opened in years. Hide the docking station if they pick Linux. Ask for a supervisor only for the server room. The copied form looks right, then it quietly behaves differently, and someone in IT, HR or finance ends up chasing the answer it never asked for.

These moves can be big and rushed. One car parts maker took over 200 request types across "as is", because [its ServiceNow license was about to expire](https://partners.sngular.com/atlassian/en/success-story-migration-from-servicenow-to-jira-service-management/). And the Marketplace app that moves ServiceNow tickets into JSM lists scripts under ["Rebuild manually in JSM"](https://marketplace.atlassian.com/apps/1222255/servicenow-to-jsm-migration-by-help-desk-migration).

I wanted to know what changed before the switch, so I built the check.

## What it does

Twinform is a Forge app for the team doing the move. It reads a ServiceNow catalog (it never writes to it), rebuilds each item as a JSM request type with its own form, then fills in both forms with the same answers and compares what each one shows, requires and submits. It does that in simulators, which I graded on the two real portals. You can also do it yourself on any item: pick an answer, and both forms react side by side with the differences marked. [Try that in your browser](https://jonathansolvesproblems.github.io/twinform-docs/try.html), with nothing to install.

An agent (Claude on Forge LLM) works on what differs. For each rule it picks between a condition on the form, a rule that runs when the request is created, or telling a person that JSM can't do it. After every change, both forms are filled in again and it sees what still differs. That same page plays its recorded runs one step at a time.

Here is one form, start to finish. "Income" is part of a loan application ServiceNow published as a sample app. Its co-borrower section only shows when the loan case in the page link has a co-borrower, and a JSM form can't look that up.

1. Copied field for field, simple policies included, the form behaves differently and nothing says why. The rule behind that section reads a question the JSM form doesn't have.
2. The agent showed the section to everyone, said so, and suggested a "Has Co-Borrower" tick box instead.
3. The person who owns the form (here, me) answers in a sentence: "Ask Has Co-Borrower as a tick box, and show the co-borrower income section only when it is ticked."
4. The agent made that change in 22 seconds, took back the two notes that were no longer true, and left the link to the loan case alone, because nobody had decided that part.
5. The owner checks the result, accepts what still differs in their own name, and it goes to the portal. If the form later changes on one of those questions, that acceptance is open again.

Until step 5, "Publish to the portal" refuses, whatever the agent says.

The rest happens where the team already works. The Jira work item for the migration gets a panel with what is ready, what waits for a decision and why, and which ServiceNow workflows are still to set up in Jira. The Twinform agent in Rovo answers "What is left before we switch ServiceNow off?", and so does Claude Code over MCP. Every night Twinform reads ServiceNow again, checks what changed, and says which forms on the portal are now out of date.

## How I built it

- **Forge:** a UI Kit admin page, the work item panel, storage, a queue for agent runs, a trigger on new requests and scheduled triggers. There is no server of mine.
- **Forge LLM:** Claude Opus 5.5 in a tool loop. The app decides whether two forms behave the same, never the model.
- **Jira Service Management:** the REST API for request types and the Forms API for the forms.
- **Rovo and MCP:** an agent with five actions, four MCP tools, and an open source skill file that works in Claude Code as is.

The longer version is [on my blog](https://jonathansolvesproblems.com/blog/twinform-servicenow-catalog-jira-service-management-parity/).

## Challenges I ran into

**Trusting my own check.** Both forms are played in simulators I wrote, so I graded them on the real portals, with a script that fills in the same forms on ServiceNow's Service Portal and the JSM customer portal. ServiceNow's proved me wrong five times, and each one is fixed and tested. Now 102 of 102 scenarios agree on its demo catalog and 58 of 58 on public forms. Another 49 and 151 call ServiceNow's server, so I don't count them either way. On the JSM portal, 96 of 96 agree, over the 38 forms I've published. Most of those forms are simple, and 37 of the 96 come from one of them. The script never submits, so what happens after Submit isn't graded.

**Jira had its own surprises.** The portal ignores a "hide" condition that the API happily saves, so Twinform writes every hide as "show when not". An app also can't put a request type in a portal group or hide Jira's Summary, so the item's page tells you those two steps and links to them.

**What it can't do.** It can't run server calls, so a form that makes one while it's being filled in never counts as the same: a person has to try that part. (Income isn't one of those: its server call only runs when it's opened from a loan case.) It fills each form in once, from top to bottom, so someone who changes an answer back isn't covered. A table with several rows becomes one text question. Approvals and workflows are named, not rebuilt.

## Accomplishments that I'm proud of

I ran it on 38 forms from public ServiceNow catalogs on GitHub, none of them mine. Copied field for field, simple policies included, 16 of them behave differently and nothing says why. Fixed rules using the agent's own tools leave 7. The agent leaves none, apart from one form that depends on ServiceNow's server, which Twinform marks unproven.

Then the owner answers in a sentence, and the agent changes the form and checks it again. Fixed rules can't read that sentence.

The decisions stay with people. Of the 38, 35 need one, each with the change named, and only 2 can go live without anyone deciding, whether I copy the forms, use fixed rules or use the agent. A note only counts for the exact question or script it names, and whether it's right is for the person who accepts it to judge. Where the forms are simple, like ServiceNow's demo catalog, fixed rules do as well as the agent.

My test site holds 121 forms: those, the demo catalog and a few I wrote. One click published 34 of them in 60 seconds, each checked again on the way. Everything that's ready is live now, by link until an admin adds it to a portal group. The other 83 are held back, each with the reason written on it.

A script checks these numbers against the raw result files on every push. The video has my older count, 18, 9 and 2: my check was ignoring some reasons already written on the forms, so I fixed it and counted all three again.

## What I learned

I started out trying to get the model to match ServiceNow on everything. The useful part turned out to be making it say what it couldn't carry over, in words the owner of the form can answer.

## What's next for Twinform

Approvals first: sending each request to the team that matches its ServiceNow group. Then running the live portal check on a customer's own catalog before they switch.
