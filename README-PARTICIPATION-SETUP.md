# THE $1 — Free participation system

The Cloudflare Pages Functions API and D1 schema handle free participation. Only a same-origin submission with explicit consent and a verified Turnstile response can register a browser.

## What is recorded

- One registration per browser that retains the signed `the1_participant` cookie.
- A one-way SHA-256 hash of the random browser identifier.
- A random referral code, optional referring code, allowlisted source label, and timestamp.
- No name, email address, raw IP address, or user-agent string is stored by this feature.

A browser-based registration count is **not** a verified unique-person count. Clearing cookies or changing browsers can create another record. The public stats API and homepage label it accordingly.

## Files

- `functions/api/config.js` — reports whether registration is configured and exposes only the public Turnstile sitekey.
- `functions/api/participate.js` — same-origin POST, Turnstile Siteverify, signed browser cookie, one registration per browser cookie, referral attribution.
- `functions/api/stats.js` — aggregate public counts only.
- `functions/_lib/security.js` — origin checks, Turnstile verification, cookie signing and validation.
- `database/migrations/0001_create_participants.sql` — D1 schema.
- `_routes.json` — invokes Pages Functions only for `/api/*`; static assets remain static.
- `wrangler.toml` — local-development D1 binding only. It intentionally omits `pages_build_output_dir`; do not use it as production deployment configuration.

## Local setup (Windows PowerShell)

Run commands from the repository root.

1. Merge these files into the repository without deleting existing files.
2. Copy `.dev.vars.example` to `.dev.vars` and replace `PARTICIPANT_COOKIE_SECRET` with a long random local-only value. The included Turnstile credentials are Cloudflare's public test keys and are for local testing only.
3. Initialize the local D1 database:

   ```powershell
   npx.cmd wrangler d1 migrations apply the1-global-experiment-local --local
   ```

4. Start Pages locally:

   ```powershell
   npx.cmd wrangler pages dev .
   ```

5. Open `http://localhost:8788` and test the free participation form. The local D1 state is stored under `.wrangler/` and is ignored by Git.
6. In another PowerShell window, run all tests:

   ```powershell
   npm test
   ```

The exact local D1 database name is configured in `wrangler.toml` and bound as `DB`.

## Production prerequisites

The Cloudflare Pages project deploys from main. Keep the production D1 database separate from preview.

In Cloudflare Pages > Settings > Bindings, add a D1 database binding with variable name `DB`, then redeploy. Apply the SQL migration to that remote database using Wrangler after creating it in your Cloudflare account.

Set these production variables/secrets in the Cloudflare Pages dashboard:

- `TURNSTILE_SITE_KEY` — the public sitekey for a Turnstile widget restricted to your production hostname(s).
- `TURNSTILE_SECRET_KEY` — secret key stored as a secret, never committed.
- `PARTICIPANT_COOKIE_SECRET` — a long random secret stored as a secret.
- `TURNSTILE_ALLOWED_HOSTNAMES` — comma-separated exact hostnames, without scheme or path.
- Do **not** set `TURNSTILE_TEST_MODE=true` in production.

Only enable registration after the D1 binding, production Turnstile widget, and secrets are configured. Cloudflare requires server-side Siteverify validation; a client-only widget is not sufficient.

## Important limits

- This is an early participation counter, not identity verification, an anti-fraud guarantee, or a fundraising system.
- It uses Turnstile plus a signed browser cookie and same-origin checks. Sophisticated automated abuse may still occur; monitor results and add platform rate limiting before scaling.
- The public campaign does not accept funds. The existing sandbox is limited to the postcards preview hostname.
- Outreach CRM data remains separate in `.github/local-outreach/` and is not exposed through public APIs.

## Direct contributions

The public /support page shows the approval status in English and Vietnamese. /api/support returns only the public summary and never uses a donor cookie. It only permits a redirect on the production hostname with a current, reviewed campaign record. No URL, amount or recipient supplied by a visitor can select the destination.

Before publishing a recipient, verify permission to name them, an official campaign-specific link, attribution to the 100 meals, actual currency, any minimum and fees, and the reporting agreement. Keep the confirmation private. Enter only public details in approvedCampaign in functions/_lib/funding.js. Use approved=true, a new revision ID for each change, UTC starts and expires in milliseconds, exact host and HTTPS url, recipient, three-letter currency and the eight disclosure fields in both en and vi. Test fixtures are fictional. Never deploy them. Review and update all closed-status copy and dated media in the same release, and update the closed-release test for the new state.

To pause, set PAUSE_DIRECT_SUPPORT to 1 on the production deployment and redeploy, or publish a null record. Remove the variable entirely before reopening. Check /api/support and an old handoff URL after the change. A link click is never proof of payment. Reconcile gifts and meals with the recipient using aggregate records only.
