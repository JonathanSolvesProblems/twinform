# Twinform privacy policy

Last updated: 22 December 2026

Twinform is a Forge app for Jira Service Management, made by JonathanSolvesProblems (Jonathan
Andrei, Ontario, Canada). It runs entirely on Atlassian's Forge platform. I run no server of my
own, and nothing Twinform handles is sent to me.

## What Twinform stores

Everything below is kept in Forge hosted storage for your site, on Atlassian's platform:

- **The ServiceNow catalog it imports**: each catalog item's definition (its variables, choices,
  prices, UI policies and client scripts), read from the ServiceNow instance your admin connects.
- **The parity results**: for each item, the scenarios it played through both forms, the
  differences it found, and the plan it rebuilt the form from.
- **The ServiceNow connection**: the instance address, the user name and the password your admin
  enters, kept in Forge secret storage.
- **Settings**: the JSM service space to publish to, the key of the work item that follows the
  migration, the site address, and the agent run counters for the day and the month.
- **What the owner of a form decided**: the sentence a person types under "Decide something else",
  with its date, kept with that item. Do not type personal data in it.
- **Who accepted a difference**: when a person accepts a difference by name, Twinform keeps their
  Atlassian account ID and the date on that difference, also after the acceptance stops counting
  because the form was made again. This is the only personal data it keeps on its own.
  It keeps no names, email addresses or other profile details, and it does not keep who asked
  for an agent run.

## Where data goes

- **Your ServiceNow instance**: Twinform calls the instance your admin connects with read-only
  Table API requests (GET) for the catalog tables, using the credentials entered. It never writes
  to ServiceNow. This is the only address outside Atlassian it calls (`*.service-now.com`,
  `*.servicenow.com`).
- **Forge LLM**: when a person asks the agent to rebuild an item, and when the nightly check finds
  an item that is new or changed in ServiceNow, the item's
  definition, the parity results and any decision typed for that item are sent to Forge LLM,
  Atlassian's hosted model service (Claude models), under Atlassian's terms for Forge LLM. Requests raised on the portal and requesters' answers are not
  sent to it.
- **Rovo and MCP clients**: when a person on your site asks the Twinform Rovo agent, or an MCP
  client they connected through Atlassian's MCP server (for example Claude Code), what is left in
  the migration or how one item stands, Twinform answers with the catalog items' names, statuses
  and differences, the address of the ServiceNow instance they were read from and the link of the migration work item, and for a difference already accepted, the Atlassian account ID of the person
  who accepted it and the date. It sends that answer only to the agent or client that asked, under
  Atlassian's terms for Rovo and for its MCP server. Anyone on your site who can use the Twinform agent or
  connect an MCP client can ask these questions. Starting an agent run or accepting a difference
  through Rovo or MCP is refused unless the person asking is a Jira administrator.
- **Your Jira site**: Twinform creates request types and forms in the service space you choose,
  comments on the migration work item, marks that work item so its cutover panel shows, creates a
  work item under it when a person presses "Hand over in Jira", and, on a
  new request of a rebuilt request type, fills in the values ServiceNow would have computed and
  says so in an internal comment on the request.

Twinform has no analytics, no tracking and no advertising.

## Logs

Twinform writes errors to Forge's app logs (for example, an item that failed to import and why).
The developer can read the logs of a site's installation only when that site's admin allows it.

## Personal data rights

The account IDs Twinform keeps are reported to Atlassian through Atlassian's personal data
reporting API at least once every 7 days. When Atlassian reports that an account was closed,
Twinform erases that account ID from every acceptance; the acceptance itself and its date stay,
so the migration record still says a difference was accepted.

## Retention and deletion

Data stays in your site's Forge storage until Twinform is uninstalled. Atlassian deletes an app's
Forge storage after it is uninstalled, under its Forge data deletion terms.

## Contact

Questions or requests about this policy: [https://github.com/JonathanSolvesProblems/twinform-docs/issues](https://github.com/JonathanSolvesProblems/twinform-docs/issues).
