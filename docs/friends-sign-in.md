# Friends sign-in (invite-only workspaces)

Status: **built and tested, not activated.** Production still returns 503 for
every `/api/v2` route. Nothing in this change binds mail, Google, the private
database or `PRIVATE_SPACES_ENABLED` to the live Worker. The steps below are for
the owner and are listed in the order they must happen. Activation is last.

This builds on [private spaces](private-spaces.md) (ADR 202): a separate
Postgres database with forced row-level security, Better Auth 1.7.30, `/spaces`
as the console, and `/api/v2` as the API.

## What a friend can do

1. A site admin invites the friend's exact email (**Invite friends to Projects**
   on `/spaces`, or `POST /api/v2/site/invitations`). The invite lasts 7 days
   and lets them create one workspace by default (0–20).
2. The friend opens `/spaces` and signs in by one of the following:
   - **Email me a sign-in link**: a magic link that works once and expires
     after 15 minutes.
   - **Continue with Google**: Google must report the same, verified address.
   - **Send code**: the existing eight-digit code. Today that is the owner's
     path, using the owner-only `PRIVATE_MAIL` adapter.
3. On first sign-in they see **Create your workspace**. One step creates the
   workspace, its first space (they become its space admin) and, optionally,
   their first project.
4. In **Workspace access** they invite collaborators. Each invitation carries
   a workspace role and, optionally, one space role that is granted when the
   invitation is accepted. Collaborators can sign in, but they cannot create
   workspaces unless a site admin also invites them to the site.
5. One login switches among every workspace the person belongs to, using the
   **Workspace** picker. **New workspace** appears while they still have quota
   left.
6. Moving a project and creating records work as before, inside the selected
   workspace.

## Trust boundaries (enforced server-side)

| Rule | Where |
|---|---|
| Only verified, eligible addresses get a user row or a session. Eligible means a live site invitation or active site access, a live workspace invitation, or existing membership. A suspended address is refused, whatever else applies. | `eligible()` + `databaseHooks.user/session.create.before` in `apps/worker/src/private/auth.ts` |
| Signing in grants nothing inside any workspace. Access comes only from `people` / `memberships` rows created by accepting an invitation addressed to that exact email, or by `create_workspace`. | `control.ts` `POST accept`, `007-friends.sql` |
| A new workspace is always a brand-new company. Runtime still cannot insert companies (004). `create_workspace()` is a `SECURITY DEFINER` function that checks active site access for the caller's verified email and the quota, under a row lock. | `007-friends.sql` |
| The owner's companies and the eight empty migration spaces are unreachable: no invitation, no membership. Nothing is copied or exposed. | tests: `private-friends.test.ts` "isolated workspace" |
| Agent API keys stay scoped to company + space + action. A key cannot create workspaces or reach another workspace. | `identify()`, `site.ts`, tests |
| Magic link: the token is stored hashed and consumed atomically on first use (Better Auth). It is carried in the URL **fragment** (`/spaces#magic=…`), so it never reaches server logs or `Referer`, and mail scanners cannot spend it. The page spends it only when the person presses **Continue**, then clears it from history. | `packages/core/src/private-signin.ts`, `signin.ts`, `spaces.tsx` |
| Google account linking needs `email_verified` from Google, a local account already verified by mailbox proof, and an identical address. No provider is trusted blindly. OAuth tokens are encrypted at rest, and Projects never calls Google APIs. | `auth.ts` `account.accountLinking`, `encryptOAuthTokens` |
| Redirects go only to same-origin paths under `/spaces`. The OAuth result is re-validated before the 302. | `safeNext()`, `landing()` |
| Rate limits: per hashed IP, 30 auth requests a minute. Per hashed address, 8 a minute and 20 an hour. Responses never reveal whether an address is invited. | `signin.ts`, `policy.ts budget()` |
| Session revocation: **Sign out everywhere** (`POST auth/logout-all`). A site admin's **Suspend and sign out** deletes every session for that address immediately and blocks all methods. | `signin.ts`, `site.ts` |
| Cookies stay HttpOnly, Secure, SameSite Strict and scoped to `/api/v2`. Only the short-lived signed OAuth `state` cookie is SameSite Lax, because it must survive the top-level return from Google. | `auth.ts` `advanced.cookies.state` |
| Mail for invited recipients goes through a **separate** reviewed Worker, `projects-link-mail`. It is not the owner-only `projects-private-mail` adapter, which is unchanged. It sends two fixed templates, only to URLs on this origin's `/spaces`, and logs nothing. | `apps/worker/src/private/link-mail/`, `wrangler.link-mail.jsonc` |

## API

All routes live under `/api/v2/` (see `/api/v2/openapi.json` and the onsite guide at `/api/v2/guide`).

```
GET  auth/methods                  {code, link, google}
POST auth/link     {email, next?}  always {ok:true}
POST auth/magic    {token}         sets the session cookie
POST auth/google   {next?}         {url}: navigate there
GET  auth/callback/google          302 to /spaces (or /spaces?signin=failed)
POST auth/code / auth/verify       eight-digit code (unchanged)
POST auth/logout / auth/logout-all
GET  site                          {canCreate, workspaces, used, admin, invites?}
POST site/invitations {email, workspaces?}   site admins
POST site/suspend     {email}                site admins
POST site/restore     {email}                site admins
POST workspaces       {name, space?}         {account, space}
POST accounts/{company}/invite {email, role, space?, access?}
```

## Database: `apps/worker/private-db/007-friends.sql`

- `site_access` table: `email`, `person`, `status` (invited/active/suspended),
  `admin`, `workspaces` quota, `invited_by`, `expires`, `accepted`.
- `companies.created_by` and `companies.created`.
- `invitations.space`, `invitations.access` and `invitations.invited_by`.
- `create_workspace(person, name, space)`, a `SECURITY DEFINER` function
  executable only by `pm_runtime`.
- The migration adds no rows. It does not touch existing companies, spaces or
  records.

## Tests

- `packages/core/test/private-signin.test.ts` (pure): safe redirects,
  magic-link fragments, method detection and names.
- `apps/worker/test/private-friends.test.ts` (Postgres, forced RLS), 11 cases:
  - magic link: one use, expiry, uninvited and expired addresses get no mail;
  - per-address rate limit;
  - workspace creation, quota and isolation from the owner's company;
  - agent-key scoping;
  - collaborator invitation with a space role;
  - suspension ending sessions and blocking every method;
  - sign out everywhere;
  - Google sign-in for invited, verified addresses only;
  - Google linking rules;
  - tampered OAuth state.
- `apps/worker/test/private-link-mail.test.ts`: the mail adapter refuses
  foreign URLs, tokens in invitations, header injection and HTML injection.
- `apps/web/e2e/friends-signin.spec.ts`: covers the sign-in screen for each set
  of methods, the magic-link landing, onboarding, the collaborator empty state
  and sign out everywhere.
- Existing coverage still applies: `private.test.ts` (owner code path, keys,
  moves), `private-contract.test.ts` (every documented route returns 503 while
  disabled) and the legacy v1 suites.
- CI runs the Postgres-backed private tests via `scripts/private-ci-db.mjs`.
  It uses a throwaway database, roles with random one-run passwords, and
  loopback only.

## Owner steps

Never paste a secret into chat, a commit, a screenshot or shell history.
`wrangler secret put` prompts for the value, so type or paste it there. Do the
steps in this order. Each step is safe to stop after, because the site stays
disabled until step 6.

### 1. Database (Neon project "Projects Private Spaces", db `pm_private`)

1. From a trusted machine, connect as the **migration owner** (not
   `pm_runtime`). Apply the new file once:
   `psql -X -v ON_ERROR_STOP=1 -1 -f apps/worker/private-db/007-friends.sql`
   (the connection string comes from your password manager or an environment
   variable, not the command line).
2. Bootstrap yourself as the first site admin. This is the only manual row:
   ```sql
   insert into site_access(email, admin, workspaces, status, expires)
   values (lower(:'owner_email'), true, 5, 'invited', now() + interval '7 days');
   ```
   (run it in psql with `\set owner_email` typed interactively). Your first
   verified sign-in turns it `active`.
3. Your eight existing empty spaces are untouched and stay unreachable to
   friends. Migrating them stays a separate step.

### 2. Mail for invited recipients (Cloudflare Email Sending)

`projects-signin.humza.website` is already onboarded. Check the plan before
sending to friends:

- **Workers Free:** sending is free, but only to *verified destination
  addresses* in the Cloudflare account. For an invite-only launch, add each
  friend's address under Email Service → destination addresses. They confirm
  it from a Cloudflare email. This costs nothing.
- **Workers Paid:** any recipient, with 3,000 emails a month included, then
  $0.35 per 1,000. That is a spend decision, so it is not made here.
- New accounts start with a conservative daily quota. Check the dashboard
  limits.

Then:

1. Review `apps/worker/wrangler.link-mail.jsonc`. Confirm `ORIGIN`, `FROM` and
   `allowed_sender_addresses`.
2. Deploy it yourself:
   `npx wrangler deploy -c apps/worker/wrangler.link-mail.jsonc`.
   It has no workers.dev or preview URL.
3. Do not bind it to the live Worker yet. Step 5 adds the binding together
   with the rest.

Leave `projects-private-mail` (owner-only codes) exactly as it is. Without the
link-mail binding, the magic-link button is hidden and the API returns 503 for
`auth/link`. Invitations still work, and invitees can use Google.

### 3. Google OAuth client

In Google Cloud Console (an owner-controlled project):

1. OAuth consent screen: External, app name "Projects", support email of your
   choice, scopes `openid`, `email` and `profile` only. In Testing mode, add
   each friend as a test user, or publish the app. Basic scopes need no
   verification review.
2. Credentials → Create OAuth client ID → Web application.
   - Authorized JavaScript origin: `https://projects.humza.website`
   - Authorized redirect URI:
     `https://projects.humza.website/api/v2/auth/callback/google`
     (Better Auth base path `/api/v2/auth` + `/callback/google`, exactly.)
3. Store both values as Worker secrets. They are never vars and never
   committed:
   ```
   npx wrangler secret put PRIVATE_GOOGLE_CLIENT_ID     -c apps/worker/wrangler.jsonc
   npx wrangler secret put PRIVATE_GOOGLE_CLIENT_SECRET -c apps/worker/wrangler.jsonc
   ```
   With either secret missing, **Continue with Google** is hidden and its
   routes return 503.

### 4. Runtime secrets

- `PRIVATE_DATABASE_URL`: the `pm_runtime` connection string, with TLS
  required. First give the role `LOGIN` and a password through Neon. It is
  NOLOGIN today. Never use the migration owner here.
- `PRIVATE_AUTH_SECRET`: at least 32 random characters. Generate it in your
  password manager.
- `PRIVATE_ORIGIN`: `https://projects.humza.website`. This one is a var, not a
  secret.

### 5. Bindings (still disabled)

Add these to `apps/worker/wrangler.jsonc` in a reviewed PR:

```jsonc
"services": [
  { "binding": "PRIVATE_LINK_MAIL", "service": "projects-link-mail" }
  // PRIVATE_MAIL -> projects-private-mail only if you also want the owner code path live
],
"vars": { "PRIVATE_ORIGIN": "https://projects.humza.website" }
```

Deploy. `/api/v2/*` must still return `503 {"error":"disabled"}`.

### 6. Activation (your explicit decision)

1. `npx wrangler secret put PRIVATE_SPACES_ENABLED` and enter `true`.
2. Sign in at `/spaces`, invite one friend, and confirm:
   - the link arrives and works once;
   - Google works for an invited address and fails for another;
   - the friend sees only their own workspace;
   - **Suspend and sign out** ends their session.
3. Roll back by deleting `PRIVATE_SPACES_ENABLED`. Every private route returns
   503 again, and nothing else changes.

## Still blocked or not done

- **Not live.** Nothing above has been executed against production: no
  migration 007 on Neon, no secrets, no bindings, no deploy, no activation.
- **Mail delivery not proven.** The adapter is unit-tested only. Real delivery,
  spam placement and the Workers Free verified-destination flow need the
  owner's deploy and a test send. Any recipient needs Workers Paid, which is a
  spend decision.
- **Google not proven.** There is no OAuth client yet. The flow is tested
  against a stubbed token endpoint, which does not prove Google's consent
  screen or a real redirect.
- **Database tests need CI.** This machine has no Postgres. The private DB
  suites, old and new, run in CI through `scripts/private-ci-db.mjs`. Check
  that job on the PR.
- **Public sign-up is not built.** Sign-up is invite-only by design. If it is
  added later, it must only create a new isolated workspace.
- **Owner migration.** Migrating the owner's eight spaces is a separate step,
  as requested.
