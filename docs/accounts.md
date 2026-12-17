# Accounts and sign-in

Projects is one site with sign-in. Everything that was on the site before
accounts belongs to the **original account** (the owner's). Each invited
friend gets their own, empty account. Nobody sees another account's projects,
tickets, board, pings, digests or settings.

- `/` sends signed-out visitors to `/login` and signed-in people to the site.
- Sign-in is invite-only: an email link (one use, 15 minutes) or Continue
  with Google.
- One person can belong to several accounts and switch between them from the
  account menu.

Sign-in is **off** until the owner switches it on (`ACCOUNTS_ENABLED=true`).
While it is off, the site behaves exactly as it did before: every request acts
for the original account.

## How isolation works

| Layer | What it does |
| --- | --- |
| Database | Every data table has `account_id` and a row-level security policy `account_id = current_setting('app.account')`. Reads and writes outside the current account are invisible or refused by Postgres itself. |
| Database role | The Worker connects as `pm_app`: not a superuser, no `BYPASSRLS`, owns no tables. Sign-in refuses to open (503) if the role could bypass the policy. |
| Worker | Each request decides its account first (session cookie, account agent token, or the original account for the admin token, GitHub collaborator tokens, webhooks and cron jobs). Every query then runs in a transaction that sets `app.account`. A query outside an account throws. |
| Agent tokens | A board token belongs to the account that issued it. The database function `account_for_board_token` is the only lookup across accounts. |
| Sign-in | Better Auth sessions (8 hours, HttpOnly, SameSite=Strict cookies). Links and Google need an open invitation, existing membership, or the owner's address. Signing in never grants access to an account by itself. |

Background work (Linear and GitHub sync, digests, crons, webhooks) runs for
the original account only.

### Roles

| Role | Can |
| --- | --- |
| Owner | Everything in the account: rename it, invite members and admins, change roles, remove members, issue agent tokens. |
| Admin | Invite members, revoke invitations, issue and revoke agent tokens. |
| Member | Use the account. Leave it. |
| Site owner (owner of the original account) | Also: invite friends to the site (each gets a new account), suspend or restore an address, run owner-only admin actions (sync, digests, imports) while signed in. |

Everyone signed in writes as the `humza` agent seat inside their own account.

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
   merge runs it. (For `1000_accounts.sql` this step is past: the merge of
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
6. **Site origin:** add `"SITE_ORIGIN": "https://projects.humza.website"` to
   `vars` in `apps/worker/wrangler.jsonc`.
7. **Sign-in mail.** Deploy the mail Worker once:
   `npx wrangler deploy -c apps/worker/wrangler.link-mail.jsonc`. It sends only
   two fixed templates (a sign-in link to `/login`, an invitation notice) from
   `signin@projects-signin.humza.website`. Then bind it in
   `apps/worker/wrangler.jsonc`:
   ```jsonc
   "services": [{ "binding": "LINK_MAIL", "service": "projects-link-mail" }]
   ```
   Cost note: on Workers Free, Email Sending only delivers to addresses
   verified in the Cloudflare account. Mailing any invited friend needs
   Workers Paid (3,000 emails a month included, then $0.35 per 1,000). That is
   the owner's decision. Google sign-in needs no mail at all.
8. **Deploy** the main Worker: commit steps 6 and 7 and push to `main` (the
   workflow deploys), or run `npm run deploy` by hand. Sign-in is still off.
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

### Profile, settings and sessions

Once signed in, the account menu links to the traditional account pages under
`/settings`:

- **`/settings/profile`** — edit your display name, review your verified sign-in
  email, see your role/account and switch between accounts you belong to.
  `GET /api/account/profile` and `PATCH /api/account/profile` back this page
  (`PATCH` only updates your own `auth_user.name`; changing the sign-in email
  still needs a fresh invitation on the new address).
- **`/settings/account`** — account name, members, invitations and agent tokens
  for the active account (owner/admin actions as before).
- **`/settings/appearance`** — the full appearance options: color mode, density,
  accent color, chart palette, navigation layout and page effects. The same
  controls are available in the quick Appearance sheet.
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

The sign-in link and invitation templates in
`apps/worker/src/link-mail/message.ts` are transactional, self-contained HTML
with a full plain-text part. They use the website's violet/neutral visual
language in a compact card with one action, inline styles for older clients,
table layout for Outlook, a preheader, and responsive + dark-mode media
queries. There are no remote images, web fonts, tracking pixels, extra links,
URL shorteners or attachments, which keeps the message light and reduces
content-based spam signals. Both templates send `Content-Language: en` and
`X-Auto-Response-Suppress: All`; they are not marked as bulk mail.

No template can guarantee the main inbox, because placement also depends on
domain reputation and authentication. Keep the mail path healthy:

1. Use the dedicated sending subdomain already configured for Cloudflare
   Email Sending (`projects-signin.humza.website`), and keep its SPF, DKIM and
   DMARC records intact. A DMARC record (`p=none` while monitoring, moving to
   `p=quarantine` once clean) helps receiving providers trust the From domain.
2. Keep `FROM` on that onboarded domain and keep the display name consistent
   (`Projects`). Never switch sign-in mail to a personal or shared marketing
   sender.
3. Only mail invited or existing addresses. The invite-only gate, per-address
   rate limits and one-time links in `/api/auth/link` already prevent the most
   common complaint sources; keep it that way.
4. Test with a fresh sign-in email at a Gmail/Outlook address before a launch
   or after changing the template, and watch bounces/complaints in Cloudflare.
   A short, plain-text fallback and consistent From identity age well as the
   domain builds reputation.

## Still blocked or out of scope

- Nothing is live until the checklist above is done. This change ships with
  sign-in off.
- Friend accounts start empty. Linear and GitHub sync, digests and webhooks
  feed the original account only; there is no per-account integration setup
  yet.
- Everyone signed in writes as the `humza` seat inside their account; there is
  no per-person agent identity yet.
- Email links to people outside the Cloudflare account need Workers Paid
  (see step 7).

## Tests

- `apps/worker/test/accounts-isolation.test.ts` runs in CI through
  `scripts/accounts-ci-db.mjs`, which creates `pm_app` on the CI Postgres and
  runs the suite as that role: signed-out 401s, email-link sign-in (single
  use), friend accounts that see nothing of the owner's, account-scoped tickets
  and agent tokens, collaborator invites and roles, per-table isolation at the
  database, suspension, sign out everywhere, and the 503 when the role could
  bypass isolation.
- All earlier API tests run with sign-in off and are unchanged.
