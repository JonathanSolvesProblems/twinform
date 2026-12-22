# Twinform on the Atlassian Marketplace

Everything the listing and the review ask for, in one place, checked against the code at the
commit that last changed this file. A field with a value in capitals is still to be decided.

## Two app registrations, one codebase

The Codegeist rules require an installation link for judging. Atlassian's guide to listing a
Forge app says: "Once you've listed an app on the Marketplace, you won't be able to distribute
the app via the developer console. In order to share and test this app, you'll need to copy the
app's code, create a new, unlicensed version of the app, and share this version via installation
link." The developer console says the same applies once an app is submitted for listing.

So:

- **Twinform** (app id `b91f5e41-25d9-40b0-8b90-a57824ddb999`) stays shared by installation link,
  for the judges. It is the app the demo, the MCP endpoint and the measurements use.
- **A second registration of the same code** is the one submitted for listing. Its production
  deploy uses a copy of `manifest.yml` with the other app id and without the
  `compatibility` block (a free listing may not declare a required product; the judges' app keeps
  it because Forge will not change it once installed); nothing else differs.
  Registered 13 Dec 2026 as app `ace1639b-b055-4097-b27c-4ed8c124d1aa` in the same developer space,
  deployed to production (2.0.0) from a clean checkout whose `manifest.yml` carries that id, and
  shared with the same company, support, privacy, terms and personal-data answers as the judges'
  app. Its production environment sets `TWINFORM_RUNS_PER_MONTH=10`, so a site that installs it
  from the Marketplace can start at most 10 paid agent runs a month (`forge variables set -e
  production TWINFORM_AGENT off`, then a deploy, turns them off everywhere).
- **Submitted for listing 13 Dec 2026** as Marketplace app 3819631770 (key
  `com.jonathansolvesproblems.twinform`, version 2.1.0), review ticket
  https://ecosystem.atlassian.net/browse/ECOHELP-197031. Listing page once approved:
  https://marketplace.atlassian.com/apps/3819631770.

## How a Forge app gets listed

1. The developer space is made public on the Marketplace (developer console, the space's
   Settings, "Make public on Marketplace", which accepts the Marketplace Partner Agreement). It
   makes the space name and the contact email public and cannot be undone.
2. The listed app is deployed to production and shared; the listing form only offers apps that
   are.
3. Both apps carry the same distribution details: company, support contact, privacy policy,
   terms, "stores personal data: yes".
4. The listing is created with the text below and submitted for review.

## Listing text

- **Name**: Twinform
- **Tagline**: Rebuild ServiceNow catalog items in Jira Service Management, proven to behave the same.
- **Summary**: Twinform reads a ServiceNow service catalog, rebuilds each item as a JSM request type
  with a form, and plays the same requester answers through both forms. An item reaches the portal
  only when it behaves the same, or when a person has accepted each named difference in their own
  name.
- **Highlight 1, Rebuilt, not copied**: each item's variables, UI policies and client scripts
  become a JSM form with conditions and creation-time rules. An agent on Forge LLM reworks what a
  literal translation gets wrong, and names what JSM cannot do.
- **Highlight 2, Proven before it goes live**: every combination of answers that changes the form
  (all pairs when there are too many) is played through both. The publish gate is code: an item
  that differs is refused, with the answers that show the difference.
- **Highlight 3, The cutover where the work is**: a Twinform cutover panel on the migration work
  item shows what can go on the portal now, the decisions waiting for a person and what nobody has
  explained yet. Progress comments land on the same work item, and a Rovo agent and MCP tools
  answer "what is left before we switch ServiceNow off?"
- **Categories**: IT support and service; Administrative tools. **Keywords**: Migration, IT Support,
  Import/Export, Artificial Intelligence.
- **Pricing**: free.
- **Support**: https://github.com/JonathanSolvesProblems/twinform-docs/issues. **Documentation**: https://jonathansolvesproblems.github.io/twinform-docs/.
  **Privacy policy**: https://jonathansolvesproblems.github.io/twinform-docs/privacy.html (the text is `marketplace/privacy.md`). **End user terms**: Twinform's own
  terms, https://jonathansolvesproblems.github.io/twinform-docs/terms.html (the text is `marketplace/terms.md`). **Supported**: no; questions go to the support address above.
- **Screenshots** (1840 x 900): the cutover panel on a work item; an item's parity result with
  its scenarios; a held item's refusal with the answers that show the difference; the Rovo agent
  answering "what is left"; the admin catalog.

## Scopes, and why each is needed

Each scope is the one Atlassian's REST documentation lists for the calls in `src/forge/`.

| Scope | Used for |
|---|---|
| `read:jira-work` | Reading forms on requests and form templates (Forms API); the issue-created trigger. |
| `write:jira-work` | Writing computed values into a new request's form; the progress comment and the issue property on the migration work item. |
| `manage:jira-project` | Creating and saving form templates on the service space (Forms API). |
| `read:servicedesk-request` | Listing service desks and request types; reading a new request and its request type. |
| `write:servicedesk-request` | The internal comment on a request saying which values Twinform filled in. |
| `read:requesttype:jira-service-management`, `write:requesttype:jira-service-management` | Creating the rebuilt request type (Atlassian lists both for "Create request type"). |
| `storage:app` | The imported catalog, the results, the settings and the ServiceNow connection. |
| `report:personal-data` | Reporting the account IDs on acceptances (see the privacy policy). |

## Remote hosts, what is sent, and why

- `*.service-now.com`, `*.servicenow.com`: the customer's own ServiceNow instance. Twinform sends
  read-only Table API requests (GET) for the catalog tables, with the user and password the
  customer's admin entered (Basic authentication), to import the catalog it rebuilds. Nothing is
  written to ServiceNow, and no Atlassian data is sent there.

## Privacy and Security tab

- Stores personal data: yes, the Atlassian account ID of a person who accepts a difference, with
  the date. Reported through the personal data reporting API; erased when the account closes.
- Data storage: Forge hosted storage only. No data leaves Atlassian except the read-only requests
  to the customer's ServiceNow instance.
- Logging: errors go to Forge app logs, readable by the developer only when a site admin allows it.
- AI: Forge LLM (Claude), on catalog definitions and the decisions typed for them only, when a person
  asks for an agent run or the nightly check finds an item new or changed in ServiceNow; the runs are capped per site at 10 a day and 10 a month (30 a month on the judges' copy).
