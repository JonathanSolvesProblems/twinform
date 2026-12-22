# Testing Twinform

These steps take a fresh Jira Service Management site from nothing to a rebuilt catalog item on the portal, in about 20 minutes (sections 1 to 4). No ServiceNow instance is needed: Twinform bundles a sample catalog of seven items. Agent runs are paid by the developer, not by you.

Nothing to install yet? [Try both forms in the browser](https://jonathansolvesproblems.github.io/twinform-docs/try.html) plays the same seven sample items with the app's own code: pick an answer, step through what the agent did in a recorded run, accept what is left.

What it writes to your site: a request type with its form in the space you choose, each time you publish an item, and comments on the one work item you name in section 6. **Hand over in Jira**, if you press it on an item, adds a work item under that one. When someone sends a request on a form it rebuilt, it fills in the values ServiceNow would have computed and says so in an internal comment. It never writes to ServiceNow.

## What you need

- A Jira Service Management Cloud site where you are a site administrator. Your Codegeist development site (from `forge site provision`) is the best fit: it has Rovo, which section 7 needs, and service spaces already. Any other site, a free one included, works for everything else.
- One service space to publish to. Any existing service space will do. A new site opens on "Welcome to Service Collection" with a **Create space** button; otherwise **Spaces**, **Create space**. Choose **Service management**, the **Basic IT service management** template, **Use template**, any name, **Create space**.

## 1. Install

1. Open the installation link given with the submission.
2. Choose your site and press **Install**. Twinform is a Jira app; it asks for access to Jira and JSM work and request types, its own storage, and outbound calls to `*.service-now.com` and `*.servicenow.com` (used only if you connect a ServiceNow instance).

## 2. Load the sample catalog

1. Open **Settings** (the gear at the top right), **Marketplace apps**, then **Twinform** in the left menu.
2. On Twinform's **Settings** tab, choose your service space under **Service space**.
3. On the **Catalog** tab, press **Load the sample catalog**.

Twinform checks each item by playing the same requester answers through the ServiceNow form and the JSM form it built, and lists the result (the [user guide](https://jonathansolvesproblems.github.io/twinform-docs/index.html) explains each status). You should see two items **Same** (Shared Mailbox, VPN Access), two that **wait for a person** (New Starter Kit, Vendor Account) and three that **differ** (Developer Laptop, Building Access Badge, Software Purchase).

To see the gate, open **New Starter Kit** and press **Publish to the portal**: it behaves the same in every scenario, but one decision waits for a person (its multi-row "Equipment" set becomes one long-text question), so Twinform refuses, says why, and writes nothing. No agent run is needed.

## 3. Let the agent rework an item

1. Open **Developer Laptop**. Under **Fill in both forms** it opens on the answer that goes wrong: Linux. ServiceNow hides the docking station question, and the field-for-field copy still asks it. Pick another operating system and watch both forms react.
2. Press **Rebuild with the agent**. The agent runs on Forge LLM. In testing, runs on this item took 9 to 22 seconds; allow up to three minutes. The page says the agent is working and refreshes on its own: there is no need to press the button again.
3. The item should now be **Same**. Its page lists what the agent changed and why (here, the script became a condition on the form), and **Fill in both forms** now matches for Linux too.
4. Nothing in Twinform is written for Developer Laptop alone: **Building Access Badge** differs too, for another reason (a field ServiceNow hides and saves on every request). Rebuild it the same way; the agent works it out from that item's own form and names what it cannot carry over for a person to accept.

Each site may start 10 agent runs a day and 30 a month. Past the limit, **Rebuild with the agent** says so and when the limit resets; items picked by the catalog's agent button wait instead, and start on their own when it resets.

## 4. Publish it and try it on the portal

1. On **Developer Laptop**, press **Publish to the portal**. Twinform creates the request type and its form in your service space. It refuses an item that does not behave the same, and says which difference blocks it.
2. Press **Open it on the portal**. Choose Linux as the operating system: the docking station question disappears, as it does in ServiceNow.
3. Optional: the item's page lists two steps Jira gives apps no way to do, each with its link. Adding the request type to a portal group lists it on the portal's home page. Hiding the Summary removes the extra box Jira puts at the top of the form.

## 5. Decide something yourself

1. Open **New Starter Kit** again. Under **Decide something else**, type: `Always ask where the equipment should be shipped, even when they do not work remotely.` Press **Send to the agent** (one agent run).
2. The agent changes that one thing and Twinform plays both forms again. The form now differs from ServiceNow on purpose, so the change is listed under **Waiting for a person** beside the Equipment table.
3. Press **Accept in my name** on each. It records your Atlassian account and the date, the status becomes **Accepted by a person**, and **Publish to the portal** now goes through. **Undo the last decision** puts the form back as it was, and the page then says that the portal still has the one you published.

The page now lists what you accepted under **Accepted**, with your name and the date, and **Take back** makes a difference wait again. An acceptance covers what you were shown. If the form later changes on that question, by a new agent run or another decision, the difference is open again and says so.

Twinform never accepts a difference by itself: a person does, in their own name, here or through the Rovo agent after confirming its card.

## 6. Follow the migration on a work item

1. Create a work item in any space (for example "Move the catalog off ServiceNow"), or pick one.
2. On the **Settings** tab, enter its key under **Work item that asked for the migration** and press **Save the work item**.
3. Open the work item and expand **Twinform cutover** in its right-hand column. It shows what can go on the portal now, what waits for a decision and why, and what is not explained yet. Twinform comments on the work item when results change.

## 7. Ask Rovo (if Rovo is on for your site)

Open Rovo chat, choose the **Twinform** agent, and ask "What is left before we switch ServiceNow off?" or "Why is Vendor Account held back?". It answers from Twinform's stored results. Asking it to rebuild an item, to carry out a decision like the one in section 5 (each a paid agent run) or to accept a difference shows a card to confirm first, and needs a Jira administrator. If your site has no Rovo, skip this section: nothing else needs it.

## 8. Use the MCP tools from Claude Code (optional)

1. Turn on the app's MCP tools: [admin.atlassian.com](https://admin.atlassian.com), **Apps**, **Sites**, your site, **Connected apps**, **Twinform**, then enable its tools.
2. In a terminal with Claude Code installed:
   `claude mcp add --transport http twinform https://mcp.atlassian.com/forge/b91f5e41-25d9-40b0-8b90-a57824ddb999`
3. In Claude Code, run `/mcp`, choose **twinform** and sign in with the Atlassian account of your site.
4. Ask "What is left before we switch ServiceNow off?".
5. To hand over a decision (one agent run, needs a Jira administrator): "The owner of New Starter Kit decided: always ask where the equipment should be shipped, even when they do not work remotely. Have Twinform change the form." Claude Code starts Twinform's agent; it has no tool that accepts a difference or publishes.

The skill file the Rovo agent uses, [catalog-cutover/SKILL.md](https://github.com/JonathanSolvesProblems/twinform-docs/blob/main/skills/catalog-cutover/SKILL.md), works with any agent that reads skills: copy its folder into `.claude/skills/` of a project.

## 9. Your own ServiceNow catalog (optional)

On the **Settings** tab, enter an instance (for example `dev12345.service-now.com`; a free personal developer instance from [developer.servicenow.com](https://developer.servicenow.com) works), a user and its password, press **Connect and test**, then **Import from ServiceNow**. Twinform only reads, through the Table API; the tables it needs are in the [user guide](https://jonathansolvesproblems.github.io/twinform-docs/index.html). The password is kept in Forge secret storage.

## The source

The code, the tests and the script that checks the measured figures in the write-up are at [github.com/JonathanSolvesProblems/twinform](https://github.com/JonathanSolvesProblems/twinform). `npm install`, `npm test` and `node tools/check-claims.js` run without an account.

## If something does not work

Open an issue at [https://github.com/JonathanSolvesProblems/twinform-docs/issues](https://github.com/JonathanSolvesProblems/twinform-docs/issues). Do not paste passwords or tokens.
