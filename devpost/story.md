<!--
The Devpost project story. tools/check-claims.js checks every figure in it.
-->

# Twinform

Copied field for field into JSM, 18 of 38 real ServiceNow forms behave differently with no named cause. Twinform leaves 2 and names every other difference for the person who decides.

## Why I built it

Priya runs IT service at a 900-person company (she is a composite, not a real person). Leadership has chosen Jira Service Management over the ServiceNow renewal, and the catalog is hers to move: the request forms employees use to ask IT, HR, finance and facilities for things, each one a catalog item. The fields are the easy part. The behaviour lives in UI policies and client scripts, the rules that show, hide or require questions as someone answers, and nobody has read them in years: a question hidden for one kind of laptop, a section that opens only when a loan case has a co-borrower. Copy the fields across and every form looks right. Then some of them quietly behave differently for the people filling them in, and nobody finds out until requests arrive wrong.

> "I have built ServiceNow catalogs for a living: two years rolling ServiceNow out at Cirque du Soleil, where I modernized catalog items with automated approvals and order guides, then a year on integrations at IBM. Right now I work on a client's ServiceNow project, tracked in Jira.
>
> Copying the fields is the easy part. The behaviour lives in UI policies and client scripts nobody has opened in years, and you find out a form changed when the requests come in wrong. I wanted to know before cutover, so I built the check."
>
> Jonathan Andrei, who built Twinform. ServiceNow Certified System Administrator and Certified Application Developer, ITIL 4 Foundation, and author of the Udemy course "ServiceNow: Real Client Catalog, Flow Designer & Now Assist".

It is not only my experience. Admins planning the move ask about the catalog first: "Specifically, with the catalog, I am trying to replicate the ServiceNow workflows" ([thorngje, Atlassian Community, October 2021](https://community.atlassian.com/forums/discussion/1838973/switching-from-servicenow-to-jira-service-management)). The accepted answer, from a Community Champion: JSM's out-of-the-box workflows "do not offer the thing you ask... It can be done, but it need custom work." And the moves continue: in September 2025 another admin asked how to bring [150,000 tickets from ServiceNow to JSM](https://community.atlassian.com/forums/Jira-Service-Management/Migrating-ServiceNow-gt-JSM/qaq-p/3119770), "a bit concerned about handling such a large volume on my own". Twinform takes on the form side of that work, the questions and the logic between them; the fulfilment workflow is in "What it cannot do yet".

## What it does

Twinform is a Forge app for Jira Service Management. Priya points it at her ServiceNow instance (read-only access to the catalog tables), or loads the sample catalog, and for each catalog item Twinform:

1. **Rebuilds it** as a JSM request type with a native portal form, written through the JSM Forms API.
2. **Plays the same requester through both forms.** Every combination of answers that changes what the form does (all pairs of them when there are too many), comparing what each question shows, requires and submits.
3. **Lets an agent rework what differs.** An agent on Forge LLM (Claude) decides, rule by rule, between a form condition, a rule the app runs when the request is created, or a difference it names for a person, with the reason. Parity runs again after each change, and the agent reads which scenarios still fail.
4. **Holds back what does not behave the same.** "Publish to the portal" is refused unless every scenario behaves the same, or a person has accepted each named difference in their own name. That gate is code, not a prompt.

Here is a real case. ServiceNow's public sample loan application has an "Income" item: 8 variables, 2 UI policies, 1 client script. Its co-borrower income section appears only when the loan case, read from the page link and looked up on the server, has a co-borrower. A JSM form can do neither, so a literal copy behaves differently from ServiceNow on this item, and nothing says why. Fixed rules, given the agent's own tools, leave it at "Differs" too. The agent made the section always shown, flagged the page link and the server lookup as differences a person must decide, and proposed two fixes: an automation that links the request to its case after creation, or a visible "Has Co-Borrower" tick box that Twinform would then use to show the section. The item now waits for its owner with six named differences instead of differing silently.

Priya follows the migration in Jira, where the project already has a work item. A Twinform panel on the Jira work item that tracks the migration shows what is left: what can go on the portal now, what waits for a person and why, what is not explained yet. Those counts cover every item on the site (ServiceNow's demo catalog, the public corpus and the samples), and an item counts as ready once a person has accepted its differences, so they run higher than the result below, which is what each tier reaches with nobody deciding. Twinform posts a progress comment there when results change. She can ask the Twinform Rovo agent "What is left before we switch ServiceNow off?", or ask the same from Claude Code over MCP.

Twinform keeps checking after the first run. Every night it reads the ServiceNow catalog again and re-checks any item changed there. Every hour it starts agent runs that waited for the daily cap and brings the progress comment up to date. On every new request on a rebuilt request type, it applies the creation-time rules the agent wrote.

## The result

Of 38 items from real public ServiceNow catalogs, a literal translation leaves 18 behaving differently with no named cause, fixed rules with the agent's own tools leave 9, and the agent leaves 2.

That is what the model adds: it turns a silent difference into one a person can decide. Before cutover, the person moving the catalog has 2 forms left to investigate instead of 18, and every other difference comes with its reason and a proposed fix. The page says which of the three did the work on each item.

## How I built it

- **Forge:** a UI Kit admin page in Jira settings (the catalog, each item's differences, the agent's decisions, the publish gate); a `jira:issueContext` panel on the migration work item; Forge storage; an events queue for agent runs and catalog imports; a trigger on new requests; scheduled triggers for the nightly re-read and the hourly catch-up.
- **Forge LLM:** Claude Opus 5.5 in a tool loop the app runs. Its tools are `set_visibility`, `set_question`, `add_rule`, `flag_difference` and `inspect_parity`. The app, not the model, decides whether an item behaves the same.
- **Jira Service Management:** the REST API for request types, and the Forms API for portal forms with section conditions.
- **Jira:** the progress comment on the migration work item, and the issue property behind the panel.
- **Rovo:** the Twinform agent (`rovo:agent`) with five actions (`what-is-left`, `list-items`, `item-status`, `rebuild-item`, `accept-difference`) and a skill, `catalog-cutover`. Anyone who can use Rovo can ask; starting a paid run or accepting a difference needs a Jira administrator, checked as the person asking.
- **Atlassian MCP:** `rovo:mcp` serves `what-is-left`, `list-items`, `item-status` and `rebuild-item` to any MCP client. The skill is a plain Agent Skills file: copied into Claude Code, it was chosen from the question alone in the recorded run.

I wrote the longer version of how I built and measured it on my blog: [Twinform: rebuilding ServiceNow catalog items in Jira Service Management](https://jonathansolvesproblems.com/blog/twinform-servicenow-catalog-jira-service-management-parity/).

## How I measured it

- **The model switched off.** The same items, with the agent's own tools and start plan driven by fixed rules. Only the decider changes, so the gap above is what the model added.
- **What the model does not change.** It does not publish more by itself: on those 38 items, 2 can go on the portal with nobody deciding, whichever of the three does the work. On ServiceNow's demo catalog, whose forms are simpler, fixed rules already do almost everything: of the 76 items, the literal translation leaves 4 unexplained, the rules 2 and the agent 3, one more than the rules.
- **Both sides graded on the real products.** The ServiceNow side is a simulator that runs the catalog's UI policies and client scripts. A grader plays the scenarios on ServiceNow's own Service Portal: for its demo catalog, 102 of 102 scenarios agree (423 variable observations; 17 changed by a script or UI policy, 17 of them agree), and for the public corpus, 58 of 58 scenarios agree (1298 variable observations; 15 changed by a script or UI policy, 15 of them agree). The JSM side is graded the same way: on the JSM customer portal, the 3 forms Twinform published: 45 of 45 scenarios agree (262 question observations; 22 changed by a section condition, 22 of them agree). The ServiceNow grader forced five corrections before those numbers held, each seen on the live portal, and the JSM grader forced one: the portal does not apply a "hide" condition, so Twinform writes each as a show of its negation.
- **A script that fails when a number here stops matching the data.** `tools/check-claims.js` recomputes every figure on this page and in the README from the results files, and runs in CI on every push.

The public corpus is 38 items from 10 public GitHub repositories, each pinned by commit. Every figure has its file and command in `devpost/sources.md`.

## What it cannot do yet

- **Hide Jira's Summary.** JSM asks every requester for a Summary, and its REST API cannot hide a request type's field. The app says so on every published item, with the setting a person uses and a link to it.
- **Run server calls.** The simulator cannot run GlideAjax or GlideRecord. A scenario that depends on one is graded "unproven", never "same", and the item stays off the portal: 8 of the 13 "not explained yet" on the developer's site are these.
- **Add up prices.** Each priced choice shows its price, as ServiceNow's portal does, and the form opens with the item's price. JSM keeps no order total and no price on the request, and the app says so on the item.
- **Approvals, routing and fulfilment workflows.** Approval rules, fulfilment groups and the task sequence behind an item are not compared or rebuilt yet. The product says so beside every ready count: on the admin page, on the cutover panel, and in what the Rovo agent and MCP clients get back.

## What's next

Rebuild approvals and route each request to the Atlassian team that matches its ServiceNow assignment group. Write each request's total into a field, so finance sees what ServiceNow showed at checkout. Take the parity grader to a customer's own catalog before cutover, so the first portal they open has already been checked against the one they are leaving. I have asked ServiceRocket, an Atlassian partner, whether catalog logic is rebuilt by hand when a customer leaves ServiceNow, and how long it takes: that is the number Twinform has to beat.

## Why it fits

**Apps for Business Teams:** "Give business teams the context to act decisively. Help colleagues in marketing, sales, HR, finance, support, or legal move faster with the right information in front of them." Twinform gives an IT service team moving its catalog into JSM the one thing it lacks at cutover: which forms behave the same, and what is left for whom to decide. The catalog is where the rest of the business asks for things: the sample catalog that ships with Twinform holds New Starter Kit (HR), Software Purchase (finance), Building Access Badge (facilities) and Developer Laptop, and each goes through the same check.

- **Technological Implementation:** it reads real catalogs from a live ServiceNow instance, rebuilds them through the JSM Forms API, and its parity check is graded against both real portals.
- **Design:** one path from catalog to portal, with the refusal, the reasons and the limits stated in the product, and the status on the work item the team already follows.
- **Potential Impact:** every team that brings a ServiceNow catalog into JSM has to rebuild it. Twinform tells them before cutover which forms are safe to switch.
- **Innovation:** parity decides what ships, not the model. The agent's work is judged by playing the same requester through both products.
- **Presentation:** the video follows one item from ServiceNow to the JSM portal, with the agent run shown in real time on the production build, then the cutover panel and the Rovo and MCP answers.

**Best Marketplace published app:** "published to the Marketplace or submitted for listing." Twinform is submitted for listing on the Atlassian Marketplace as a free app and is waiting for Atlassian's review. The listed app is the same code under a second app registration, because an app submitted for listing can no longer be shared by installation link, and judging needs one.

**Best Agents:** "apps with reusable rovo:skill and rovo:action modules that other agents can invoke as tools." Twinform ships a Rovo agent, five actions and a skill.

**Best app with Atlassian MCP:** "exposes tools via the Atlassian MCP server using the rovo:mcp module. These can also be combined with open-source skill.md files which users can add to their third party agents." Twinform's skill file is open source (MIT, in the [public docs repository](https://github.com/JonathanSolvesProblems/twinform-docs/tree/main/skills/catalog-cutover)) and works unchanged in Claude Code with its MCP tools.
