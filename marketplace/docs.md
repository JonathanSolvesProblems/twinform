# Twinform user guide

Twinform is a Forge app for Jira Service Management. It reads a ServiceNow service catalog, rebuilds each catalog item as a JSM request type with a portal form, and checks that the two forms behave the same for a requester before anything reaches your portal.

## Before you start

- A Jira site with Jira Service Management and a service space to publish to.
- A Jira administrator to install the app and open its page (Settings, the gear at the top right, then Marketplace apps, Twinform).
- To read a real catalog: a ServiceNow instance and a user that can read these tables through the Table API: `sc_cat_item`, `item_option_new`, `item_option_new_set`, `io_set_item`, `question_choice`, `catalog_ui_policy`, `catalog_ui_policy_action`, `catalog_script_client`, `sys_db_object` and `sys_choice`, plus any table a lookup select variable reads its choices from. Twinform only reads; it never writes to ServiceNow.
- Without ServiceNow, "Load the sample catalog" gives you seven items to try every step on.

## 1. Connect and import

On the **Settings** tab:

1. Choose the service space rebuilt items are published to.
2. Enter the ServiceNow instance (for example `dev12345.service-now.com`), the user and the password, and press **Connect and test**. The password is kept in Forge secret storage.
3. Optionally narrow the items with an encoded query on `sc_cat_item` (the default is `active=true`), and press **Import from ServiceNow**. A large catalog takes a minute or two; the page follows the import.

Every night Twinform reads the catalog again. An item whose form changed in ServiceNow is checked again and sent back to the agent. An item deleted or deactivated in ServiceNow stays in the list until you press **Import from ServiceNow** again.

## 2. Read the results

The **Catalog** tab lists every item with its status:

| Status | What it means |
|---|---|
| Same | Every scenario shows, requires and submits the same in both forms. It can go on the portal. |
| Same on submit | The forms differ while being filled in, but the request created is the same (Twinform computes a value when the request is created). |
| Accepted by a person | It differed, and a person accepted each named difference in their own name. |
| Waits for a person | It behaves the same, but something was lost on the way (for example a read-only field) and a person must accept it. |
| Held for a person | It behaves differently, but every difference is named; a person must accept each one before it can be published. |
| Unproven | The ServiceNow form calls the server (GlideAjax, GlideRecord), which Twinform cannot run, so it cannot prove the item is the same. |
| Differs | It behaves differently and nobody has explained why yet. |

Open an item to see the scenarios played, each difference with the answers that cause it, and what waits for a person.

## 3. Let the agent rework what differs

**Rebuild with the agent** on an item, or **Let the agent work on the N item(s) it has not seen that cannot go on the portal yet** on the catalog, starts an agent on Forge LLM. It changes the form (conditions, questions, rules that run when a request is created) or names a difference for a person, and Twinform checks the result again after every change. Its decisions and reasons are kept on the item.

Agent runs are limited to 10 a day and 30 a month on each site. Past the limit, **Rebuild with the agent** says so and when the limit resets; items picked by the catalog button wait instead, and start on their own when it resets.

## 4. Decide and publish

- A difference waiting for a person shows what differs and what the agent proposes. **Accept in my name** records your Atlassian account and the date on it.
- **Publish to the portal** creates the request type and its form in your service space. It is refused for an item that does not behave the same, or that still has a decision waiting for a person, and the message names the first one.
- After publishing, hide Jira's Summary on the request type: open the request type's settings, open Summary, tick **Use preset value and hide from portal** and type a default text (Jira does not save it empty). The item's page links to that setting. ServiceNow never asked for a Summary, and the JSM API cannot hide it.

## 5. Follow the migration where you already work

On the **Settings** tab, enter the key of the Jira work item that tracks the migration and press **Save the work item**. It gets a Twinform cutover panel (what can go on the portal now, what waits for whom, what is not explained yet), and Twinform comments on it when results change.

Ask the **Twinform** agent in Rovo "What is left before we switch ServiceNow off?", or connect an MCP client such as Claude Code to Twinform's MCP tools through Atlassian's MCP server. Anyone who can use them can ask; starting an agent run or accepting a difference through them needs a Jira administrator.

## What Twinform does not do

- **Summary**: hidden by a person, as above.
- **Server calls**: a script that calls the ServiceNow server is not run; the item is held for a person.
- **Prices**: each priced choice shows its price, as in ServiceNow, and the form opens with the item's price; JSM keeps no order total and no price on the request.
- **Approvals and routing**: approval rules and fulfilment groups are not rebuilt.

## Data and privacy

See the [privacy policy](privacy.html). Twinform keeps the imported catalog, its results and settings in Forge hosted storage on your site, and the Atlassian account ID of a person who accepts a difference.

## Support

Ask a question or report a problem: [https://github.com/JonathanSolvesProblems/twinform-docs/issues](https://github.com/JonathanSolvesProblems/twinform-docs/issues).
