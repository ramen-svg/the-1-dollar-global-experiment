# the-1-dollar-global-experiment
Official website and project materials for THE $1 GLOBAL EXPERIMENT.

## Local outreach dashboard

The public landing page remains `index.html`. The separate operations dashboard source is kept under `.github/local-outreach/` and is not linked from the public site. It is a local Node.js application that serves only on `127.0.0.1`; private prospect records are stored in SQLite at:

```text
%APPDATA%\The $1 Global Experiment\outreach.sqlite3
```

Use Node.js 22.5 or later (the app uses Node's built-in `node:sqlite`; no packages or installation scripts are required). From the repository directory, run:

```powershell
node .\.github\local-outreach\outreach_app.mjs
```

Then open `http://127.0.0.1:8765/`. Stop the local server with `Ctrl+C`. The app creates its database on first run. For an isolated test database, set `OUTREACH_DB_PATH` to a temporary path outside the repository. The app refuses a database path inside the repository.

### Data and safeguards

- The SQLite database stores prospect records and an activity history, with a hard 1,000-record cap and no preloaded/sample records.
- Opt-outs are stored durably by normalized email (`trim().toLowerCase()`) in a private suppression table. Recording an email opt-out atomically suppresses every matching record and records activity; later records or email changes to that address are rejected. An opted-out record's contact channel cannot be changed. Opt-out requires a verified email in the official contact field. There is no unsuppress operation. Startup migration imports legacy opted-out emails and applies them to duplicate records without deleting their existing activity or drafts.
- Research is entered from public sources by the operator. Marking a source or contact channel verified records a timestamp; the app does not fetch or invent sources, identities, interests, or contact details. Eligibility remains distinct from explicit consent.
- Marking consent as given requires an explicit consent method and recorded date; a supporting evidence URL can also be saved. Existing databases are migrated automatically. Legacy consent statuses without method/date evidence are changed to unknown and an activity entry records that migration; opted-out status remains suppressed.
- Email draft actions require eligible status, explicit consent, verified source and official email address, and no opt-out. A contact-page URL alone cannot be used as a Gmail recipient. Opt-outs are permanent in the dashboard and block draft tracking, creation, and approval.
- Dashboard metrics are SQL counts over saved records/events. “Drafts tracked” counts both app-created drafts and existing Gmail drafts manually tracked by the operator. Contributions require an evidence URL. Tracking an existing Gmail draft requires the operator to enter its actual draft ID.
- The Composio draft adapter intentionally fails closed. Its CLI invocation and response contract have not been verified, so “Try draft creation” creates nothing. Integration requires verifying that contract and an explicitly authorized change. This app has no send action, bulk campaign, payment processing, or external research fetch.
- No API keys or OAuth tokens are stored by this app. Do not put credentials in the repository or prospect notes.

### Verify

Run the isolated tests without installing dependencies or touching the AppData database:

```powershell
node --test .\.github\local-outreach\outreach_app.test.mjs
```

The tests use disposable databases under the system temporary directory. They cover the 1,000-record cap, SQL-derived metrics, consent/source/contact gates, fail-closed draft behavior, opt-out suppression, and local request protections.
