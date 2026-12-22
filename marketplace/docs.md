# Twinform user guide

Twinform is a Forge app for Jira Service Management. It reads a ServiceNow service catalog, rebuilds each catalog item as a JSM request type with a portal form, and checks that the two forms behave the same for a requester before anything reaches your portal.

## Before you start

- A Jira site with Jira Service Management and a service space to publish to.
- A Jira administrator to install the app and open its page (Settings, the gear at the top right, then Marketplace apps, Twinform).
- To read a real catalog: a ServiceNow instance and a user that can read these tables through the Table API: `sc_cat_item`, `item_option_new`, `item_option_new_set`, `io_set_item`, `question_choice`, `catalog_ui_policy`, `catalog_ui_policy_action`, `catalog_script_client`, `sys_db_object` and `sys_choice`, plus any table a lookup select variable reads its choices from. Twinform only reads; it never writes to ServiceNow.
- Without ServiceNow, "Load the sample catalog" gives you seven items to try every step on.

## 1. Connect and import

On the **Settings** tab:

1. Choose the service space rebuilt items are published to. Team-managed spaces are not offered: Jira does not let an app add request types to one.
2. Enter the ServiceNow instance (for example `dev12345.service-now.com`), the user and the password, and press **Connect and test**. The password is kept in Forge secret storage.
3. Optionally narrow the items with an encoded query on `sc_cat_item` (the default is `active=true`), and press **Import from ServiceNow**. A large catalog takes a few minutes; the page follows the import. One import reads up to 500 items, the first by name, and says so when there are more: narrow the query to read the others.

Every night Twinform reads the catalog again. An item whose form changed in ServiceNow is checked again and sent back to the agent. If it was already published, the page, the panel on the work item and the Twinform agent say that the portal still has the older form, until you publish the new one. An item deleted or deactivated in ServiceNow stays in the list until you press **Import from ServiceNow** again.

## 2. Read the results

The **Catalog** tab lists every item with its status:

| Status | What it means |
|---|---|
| Same | Every scenario shows, requires and submits the same in both forms. It can go on the portal. |
| Same on submit | The forms differ while being filled in, but the request created is the same (Twinform computes a value when the request is created). |
| Accepted by a person | It differed, and a person accepted each named difference in their own name. |
| Waits for a person | Everything that changed is named: something was lost on the way (for example a read-only field), or the form behaves differently and the page says why. A person must accept each one before it can be published. |
| Unproven | The ServiceNow form uses code Twinform cannot run (a server call such as GlideAjax or GlideRecord, or a ServiceNow script library), so it cannot prove the item is the same. |
| Differs | It behaves differently and nobody has explained why yet. |

The catalog can be filtered (ready, waits for a person, not explained yet, published), searched and sorted.

Open an item to see:

- **Fill in both forms**: pick answers as a requester would and watch the ServiceNow form and the JSM form react side by side. What differs is marked, with the reason: red when nobody has explained it yet, yellow when a person decided it or still has to. Switch between the field-for-field copy and the agent's rebuild.
- **Differences a requester would notice**, each with the fewest answers that cause it. **Show it above** plays those answers in both forms.
- **Waiting for a person**: what the form lost or changed, and what the agent proposes.
- What ServiceNow runs after the request is submitted (a workflow, a flow, a fulfilment group), which Twinform names and does not rebuild.

## 3. Let the agent rework what differs

**Rebuild with the agent** on an item, or **Rebuild N items with the agent** on the catalog, starts an agent on Forge LLM. It changes the form (conditions, questions, rules that run when a request is created) or names a difference for a person, and Twinform checks the result again after every change. Its decisions and reasons are kept on the item.

Agent runs are limited to 10 a day and 30 a month on each site (10 a month on the Marketplace version). Past the limit, **Rebuild with the agent** says so and when the limit resets; items picked by the catalog button wait instead, and start on their own when it resets.

## 4. Decide and publish

- A difference waiting for a person shows what differs and what the agent proposes. **Accept in my name** records your Atlassian account and the date on it. The page lists every acceptance under **Accepted**, with who gave it and when, and **Take back** makes it wait again. It covers what you were shown: if the form later changes on that question, the difference is open again and says so. When the ServiceNow form itself changes, the item starts over, and the earlier acceptances stay listed with the reason they no longer count.
- To have the form do something else, write it under **Decide something else** in your own words, or press **Use this proposal**, then **Send to the agent**. The agent changes only that, both forms are played again, and whatever then differs from ServiceNow on purpose waits for you to accept it. It uses one agent run, your words are kept on the item, and **Undo the last decision** puts the form back. Pressing **Rebuild with the agent** on such a form asks you first, because a rebuild starts again from ServiceNow's form without what you decided. If you go ahead, the page keeps your words under **Decided earlier, and not in this form**, and **Undo the rebuild** brings the decided form back.
- When someone else owns the decision, **Hand over in Jira** creates a work item with what is open on that form. If something new waits after the form changes again, **Hand over what changed** files a new one that names the first.
- **Publish to the portal** creates the request type and its form in your service space. It is refused for an item that does not behave the same, or that still has a decision waiting for a person, and the message names the first one. **Publish N ready forms** on the catalog publishes every item that can go, one after the other.
- After publishing, add the request type to a portal group: Jira lists only the request types in a group on the portal, and gives apps no way to add one. Until then customers open the form by its link. The item's page says whether it is listed and links to the portal groups.
- Then hide Jira's Summary on the request type: open the request type's settings, open Summary, tick **Use preset value and hide from portal** and type a default text (Jira does not save it empty). The item's page links to that setting. ServiceNow never asked for a Summary, and the JSM API cannot hide it.

## 5. Follow the migration where you already work

On the **Settings** tab, enter the key of the Jira work item that tracks the migration and press **Save the work item**. It gets a Twinform cutover panel (what can go on the portal now, what waits for a decision and why, what is not explained yet, and which ServiceNow workflows are still to set up in Jira), and Twinform comments on it when results change.

Ask the **Twinform** agent in Rovo "What is left before we switch ServiceNow off?", or connect an MCP client such as Claude Code to Twinform's MCP tools through Atlassian's MCP server. Anyone who can use them can ask; starting an agent run or accepting a difference through them needs a Jira administrator.

## What Twinform does not do

- **Portal group and Summary**: set by a person, as above.
- **Changed minds**: each scenario fills the form in once, from top to bottom. A requester who picks an answer and then changes it back is not played.
- **Hidden answers**: ServiceNow can store an answer for a question it hides. The JSM request leaves it empty, and the item's page lists which.
- **Tables with several rows**: asked as one text question, one row per line. What is typed in it is not compared, so a form with one always waits for a person.
- **Server calls and script libraries**: a script that calls the ServiceNow server, or uses one of its script libraries, is not run; the item waits for a person.
- **Widgets**: a barcode scanner, a list of search results or anything else ServiceNow draws with its own code is named, not rebuilt, and the item waits for a person.
- **Notes between questions**: a note ServiceNow shows for some answers only is shown on JSM with the question it stands before. Twinform compares questions, not notes, and names each one.
- **Prices**: each priced choice shows its price, as in ServiceNow, and the form opens with the item's price; JSM keeps no order total and no price on the request.
- **Workflows, routing and approvals**: the workflow or flow and the fulfilment group behind an item are named, not rebuilt. Approval rules are neither read nor rebuilt.

## Data and privacy

See the [privacy policy](https://jonathansolvesproblems.github.io/twinform-docs/privacy.html). Twinform keeps the imported catalog, its results and settings in Forge hosted storage on your site, and the Atlassian account ID of a person who accepts a difference.

## Support

Ask a question or report a problem: [https://github.com/JonathanSolvesProblems/twinform-docs/issues](https://github.com/JonathanSolvesProblems/twinform-docs/issues).
