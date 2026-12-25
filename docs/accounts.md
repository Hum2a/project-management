# Accounts and sign-in

Projects is one site with sign-in. Everything that was on the site before
accounts belongs to the **original account** (the owner's). Each invited
friend gets their own, empty account. Nobody sees another account's projects,
tickets, board, pings, digests or settings.

- `/` sends signed-out visitors to `/login` and signed-in people to the site.
- Sign-in is invite-only: an email link or a 6-digit code from the same email
  (each one use, 15 minutes) or Continue with Google.
- One person can belong to several accounts and switch between them from the
  account menu.

Sign-in is **on** in production (`ACCOUNTS_ENABLED=true` in
`apps/worker/wrangler.jsonc` vars) and mail goes through Resend
(`SIGNIN_MAIL_FROM`). The checklist below is the historical record of how it
was switched on, kept for rollback and re-provisioning.

## How isolation works

| Layer | What it does |
| --- | --- |
| Database | Every data table has `account_id` and a row-level security policy `account_id = current_setting('app.account')`. Reads and writes outside the current account are invisible or refused by Postgres itself. |
| Database role | The Worker connects as `pm_app`: not a superuser, no `BYPASSRLS`, owns no tables. Sign-in refuses to open (503) if the effective role could bypass RLS on any application data table, owns one directly or through role membership, or the account column or canonical policy is missing or has changed. Catalog checks are cached for up to one minute per database binding; failures retry after five seconds. If the check cannot run at all (database down, suspended, over quota or wrong credentials), requests are still refused, but the 503 says `the database is unavailable, so account isolation could not be checked` and the redacted cause is in the Worker logs. |
| Worker | Each request decides its account first (session cookie, account agent token, or the original account for the admin token, GitHub collaborator tokens, webhooks and cron jobs). Every query then runs in a transaction that sets `app.account`. A query outside an account throws. |
| Agent tokens | A board token belongs to the account that issued it. The database function `account_for_board_token` is the only lookup across accounts. |
| Sign-in | Better Auth sessions (rolling 7 days, refreshed after a day of activity, HttpOnly, SameSite=Strict cookies; sign out everywhere revokes all). Email links/codes and Google need an open invitation, existing membership, or the owner's address. Signing in never grants access to an account by itself. |

Background work (Linear and GitHub sync, digests, crons, webhooks) runs for
the original account only.

**Security boundary:** the account, not a project category. Project categories
organise projects; they do not create independent company memberships or
grant boundaries. MCP project grants restrict that credential, but they do not
turn categories into private spaces for humans or other credentials. Keep
independent private company data in separate accounts until explicit space
membership, per-space resource/provider policy and tenant-safe migration are
implemented and verified. [Issue #202](https://github.com/Hum2a/project-management/issues/202)
tracks that broader rollout; see the [remaining company-space phases](company-spaces-rollout.md).

### Roles

| Role | Can |
| --- | --- |
| Owner | Everything in the account: rename it, invite members and admins, change roles, remove members, issue agent tokens. |
| Admin | Invite members, revoke invitations, issue and revoke agent tokens. |
| Member | Use the account. Leave it. |
| Site owner (owner of the original account) | Also: invite friends to the site (each gets a new account), suspend or restore an address, run owner-only admin actions (sync, digests, imports) while signed in. |

Everyone signed in writes as the `humza` agent seat inside their own account,
using the account session directly; the app does not prompt for or mint an
agent token. Agent board tokens are for bots and scripts: owners/admins can
mint and revoke them, and only owners can copy or rotate stored tokens.

## Owner checklist (turning it on)

Do these in order. Never paste secrets into chat, commits or logs: use
`wrangler secret put`, which prompts.

**How deploys work.** Every push to `main` runs `.github/workflows/deploy.yml`:
it runs `npm run db:migrate` against production with the `DATABASE_URL`
GitHub secret, then `wrangler deploy --keep-vars`, then a live smoke test. So
merging a PR applies its migrations to production straight away, and any
change to `vars` in `apps/worker/wrangler.jsonc` goes live with that push.
Worker secrets set with `wrangler secret put` are separate and are never
touched by the workflow.

1. **Back up.** In Neon, create a branch or snapshot of the production
   database. Do it before merging any PR that adds a migration, because the
   merge runs it. The deploy workflow tries a Neon branch first when its API
   secrets exist, otherwise it dumps with the matching PostgreSQL client
   version and verifies the custom archive before uploading to private R2
   (see `docs/runbook.md`). (For `1000_accounts.sql` this step is past: the merge of
   PR #234 applied it. Neon's point-in-time restore covers that window.)
2. **Migrate as the database owner.** This happens on merge, through the
   workflow above. To run it by hand: `DATABASE_URL=<owner url> npm run db:migrate`.
   `1000_accounts.sql` adds the accounts tables, `account_id` on every table
   (existing rows go to the original account), row-level security and
   per-account keys. The live site keeps working: the Worker still connects
   as the table owner, which the policy does not restrict.
3. **Create the runtime role** in the Neon console (Roles → New role), named
   `pm_app`. In the SQL editor, as the owner:
   ```sql
   ALTER ROLE pm_app NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
   GRANT USAGE ON SCHEMA public TO pm_app;
   GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO pm_app;
   GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pm_app;
   GRANT EXECUTE ON FUNCTION account_for_board_token(text) TO pm_app;
   ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO pm_app;
   ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO pm_app;
   ```
   Keep using the owner URL for `npm run db:migrate` from now on. In
   particular, leave the `DATABASE_URL` **GitHub** secret on the owner URL:
   `pm_app` cannot run migrations, so the deploy workflow would fail.
4. **Point the Worker at `pm_app`:** `npx wrangler secret put DATABASE_URL -c apps/worker/wrangler.jsonc`
   and paste the `pm_app` connection string at the prompt.
5. **Sign-in secrets** (each prompts for the value):
   - `AUTH_SECRET`: 32 or more random characters, new, never reused.
   - `OWNER_EMAIL`: the address that owns the original account.
   - Optional Google: create an OAuth client (Web application) with redirect
     URI `https://projects.humza.website/api/auth/callback/google`, then set
     `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
6. **Site origin:** `"SITE_ORIGIN": "https://projects.humza.website"` is in
   `vars` in `apps/worker/wrangler.jsonc` (done).
   **Copyable agent tokens:** `npx wrangler secret put TOKEN_ENCRYPTION_KEY -c apps/worker/wrangler.jsonc`
   (32+ random characters, new, never reused). Auth still uses the SHA-256
   hash; this secret only encrypts token values at rest so the owner can copy
   them from Account settings.
7. **Sign-in mail (Resend).** The Worker sends only two fixed templates (one
   sign-in email carrying a `/login` link and a 6-digit code, and an
   invitation notice) through Resend with its existing `RESEND_API_KEY`
   secret, from `SIGNIN_MAIL_FROM` (`signin@humza.website`, a var; the domain
   is verified in Resend). `SIGNIN_MAIL_REPLY_TO` is an optional monitored
   reply-to address on the verified domain. Without the key or the var,
   magic links and codes fail closed (no mail is sent). Google sign-in needs
   no mail at all.
8. **Deploy:** any push to `main` deploys. Sign-in is still off.
9. **Switch it on last:** add `"ACCOUNTS_ENABLED": "true"` to `vars` and push
   to `main`.
   Sign in at `/login` with `OWNER_EMAIL`. You land in the original account
   with every project.

**Rollback:** remove `ACCOUNTS_ENABLED` (or set it to anything but `true`) and
push to `main`. The site goes back to the original account for every request. The
data stays as it is. **Keep `DATABASE_URL` on `pm_app`.** Once friend accounts
exist, a Worker connected as the owner role (which skips row-level security)
would mix their rows into your views, so the API and scheduled jobs refuse to
run in that state (503 `the database role would expose other accounts`).
The single-account permissive fallback is rechecked on each request; it is
never retained across new account creation.

### Profile, settings and sessions

Once signed in, the account menu links to the traditional account pages under
`/settings`:

- **`/settings/profile`** — edit your display name, review your verified sign-in
  email, see your role/account and switch between accounts you belong to.
  `GET /api/account/profile` and `PATCH /api/account/profile` back this page
  (`PATCH` only updates your own `auth_user.name`; changing the sign-in email
  still needs a fresh invitation on the new address).
- **`/settings/account`** — account name, members, invitations and agent tokens
  for the active account (owner/admin actions as before). Owners can mint a
  token for any registered agent, copy a token that was stored encrypted, and
  rotate a legacy hash-only token. Copy and rotate need a signed-in owner
  session and the `TOKEN_ENCRYPTION_KEY` Worker secret.
- **`/settings/appearance`** — the full appearance options: color mode, density,
  accent color, chart palette, navigation layout and page effects. The same
  controls are available in the quick Appearance sheet.
- **`/settings/mcp`** — MCP keys for the active account (signed-in owner
  only). Issue a dedicated MCP credential per agent scoped to
  chosen projects with capabilities read/write/admin/super_admin (default
  all; MCP exposes every API endpoint via projects_call_endpoint), copy an
  existing key again without rotating, toggle capabilities, edit label,
  expiry and project scope, grant all access per key, or use the optional
  **Grant all access to all Grokbot keys** bulk button (owner confirms;
  nothing changes until tapped), rotate or revoke. The page also issues/copies/revokes
  REST board tokens. Keys are stored as a SHA-256 hash for
  auth plus AES-GCM ciphertext (same `TOKEN_ENCRYPTION_KEY` as board tokens)
  so the owner can copy them later. Legacy `MCP_READ_GRANTS` operator grants
  are listed hash-only: their raw keys were never stored, so they cannot be
  copied or edited — **Convert to all-access key & copy** mints a copyable
  replacement for the same agent.
- **`/settings/security`** — current session, active sessions, revoke one other
  session or sign out other sessions, and sign out / sign out everywhere. The
  APIs are `GET /api/account/sessions`, `DELETE /api/account/sessions/:id`
  (another session owned by the signed-in person) and
  `POST /api/account/sessions/revoke-others`. Signing out clears the session
  cookie and the `pm_account` switcher cookie.
- The account menu always has direct **Profile**, **Account settings**,
  **Appearance**, **Sessions & security**, **Sign out** and **Sign out
  everywhere** items. Signing out takes you back to `/login`.

### After it is on

- **Bots must send their token on reads too.** Anonymous `GET /api/*` returns
  401 `sign in required`. Existing board tokens and GitHub tokens keep working
  for the original account.
- Invite friends from **Account settings → Invite friends to Projects**. They
  sign in with that exact address and get a new account named after them.
- Account owners and admins invite collaborators from **Account settings**.
- Suspending an address ends its sessions and blocks sign-in. Its account and
  any agent tokens issued in that account remain; revoke those tokens from the
  account if needed.

## Sign-in mail design and deliverability

The sign-in link-and-code and invitation templates in
`apps/worker/src/accounts/mail.ts` are transactional, self-contained HTML
with a full plain-text part. The sign-in email carries both a one-use magic
link and a 6-digit code; the code is stored only as an HMAC hash in
`auth_verification`, works once and expires with the link after 15 minutes.
The HTML uses the website's violet/neutral visual language in a compact card
with one primary action and a clearly labelled code block, inline styles for
older clients, table layout for Outlook, a preheader, and responsive +
dark-mode media queries. There are no remote images, web fonts, tracking
pixels, extra links, URL shorteners or attachments, which keeps the message
light and reduces content-based spam signals. Both templates send
`Content-Language: en`, `X-Auto-Response-Suppress: All` and
`Auto-Submitted: auto-generated`; an optional `SIGNIN_MAIL_REPLY_TO` adds a
monitored Reply-To on the verified domain. Resend forwards those headers;
they are not marked as bulk mail.

No template can guarantee the main inbox, because placement also depends on
domain reputation and authentication. Keep the mail path healthy:

1. Keep `SIGNIN_MAIL_FROM` on the domain verified in Resend
   (`humza.website`), and keep its SPF, DKIM and DMARC records intact. A DMARC
   record (`p=none` while monitoring, moving to `p=quarantine` once clean) helps
   receiving providers trust the From domain.
2. Keep the From address on that verified domain and keep the display name
   consistent (`Projects`). Never switch sign-in mail to a personal or shared
   marketing sender.
3. Only mail invited or existing addresses. The invite-only gate, per-address
   rate limits and one-time links/codes in `/api/auth/link` already prevent the most
   common complaint sources; keep it that way.
4. Test with a fresh sign-in email at a Gmail/Outlook address before a launch
   or after changing the template, and watch bounces/complaints in Resend. A
   short, plain-text fallback and consistent From identity age well as the
   domain builds reputation.

## Still out of scope

- Sign-in is live (see above); the checklist is historical.
- Friend accounts start empty. Linear and GitHub sync, digests and webhooks
  feed the original account only; per-account connections are PRJ-770.
- Everyone signed in writes as the `humza` seat inside their account;
  per-person identity is PRJ-771.

## Tests

- `apps/worker/test/accounts-isolation.test.ts` runs in CI through
  `scripts/accounts-ci-db.mjs`, which creates `pm_app` on the CI Postgres and
  runs the suite as that role: signed-out 401s, email-link sign-in (single
  use), friend accounts that see nothing of the owner's, account-scoped tickets
  and agent tokens, collaborator invites and roles, per-table isolation at the
  database, suspension, sign out everywhere, and the 503 when the role could
  bypass isolation.
- All earlier API tests run with sign-in off and are unchanged.

## Per-account Linear/GitHub connections (PRJ-770)

Owner/admin can save their account's own Linear API key and/or GitHub token
in Account settings (or `POST /api/account/connections`). Credentials are
AES-GCM encrypted at rest under a key derived from `AUTH_SECRET`, are
write-only (no endpoint returns them, export/archive exclude the table), and
are decrypted only inside scheduled sync, which iterates accounts with
connections and syncs each under its own RLS scope with its own credential.
The owner account keeps using the deployment's env secrets. GitHub
connections may carry a `sources` list (owners/repos); without one, the
pending-issues source is used. Last sync time/error show in settings.
