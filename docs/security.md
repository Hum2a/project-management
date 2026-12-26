# Security

Sign-in is on (`ACCOUNTS_ENABLED`, see `docs/accounts.md`). People sign in with an email link; bots and scripts send a token. Each account sees only its own data.

## What is public

- The SPA shell, `/login`, `/llms.txt`, and the `/api` paths in `OPEN_API_PATHS` (`packages/core/src/signin.ts`): discovery, health, version, docs, OpenAPI, the agent guide, `whoami`, `agent-keys`, and the sign-in routes. None of them return account data.

## What needs a token or a signed-in session

The sign-in gate checks the effective database role and every public application
data table (except the explicit sign-in/control-plane allow-list), including
its required non-null UUID account column, RLS and canonical account isolation
policy. A missing, altered or unexpected additional policy on a tenant table
fails closed. Migration 1029 extends migration 1024's seven additional
restrictive space policies with the comments boundary; migration 1031 adds
the native relation boundary, so all nine exact policies remain mandatory
alongside the canonical account policy. The restricted role's narrow comments
and column-only relation SELECT grants are part of the same ACL contract. It also
checks their narrow security-definer body/ACL and restricted-role contract;
partial creation/removal, changed policy expression or broadened grants fail
closed. The optional 1025 service-read stage separately verifies an empty-by-
default hashed credential table, a no-login role with zero direct data grants,
and the exact resolver/fixed-projection helper signatures, bodies and ACLs.
No generic account/MCP service authentication is enabled. Optional 1026
owner management also requires the closed rehearsal and a loopback database,
so no production/remote issuance can be authorized by this phase. Its fixed
definer and EXECUTE grants are part of the exact drift contract; the service
and human data roles cannot manage keys. Owner lifecycle writes append an
atomic redacted audit and never store or return raw verifier material in lists. Successful checks are shared for up to 60 seconds per database binding,
so this is a bounded drift guard rather than an immediate DDL detector.
Failures recheck after five seconds. This complements, rather than replaces,
the restricted-role PostgreSQL tests. Sign-in-off mode may fall back to the
owner role when the original account is the only one, but that permissive
result is never cached.

Cookie-authenticated API writes require an explicit Origin matching SITE_ORIGIN. Requests with absent, opaque or foreign origins return 403 before routing. Reads and non-cookie agent bearer authentication do not require an Origin.

- Every other `/api` read: overview, agents, projects, blockers, the agent board, pings, dialog, flow, activity, issues, search, meta, quality, sync health, tickets and attachments. Without a session or `Authorization: Bearer` (board token, GitHub token plus `X-Agent`, or the admin token) they return 401. The catalog marks them `read`.
- Responses send `Cache-Control: private, no-cache` and an `ETag`. Shared caches should not store them. A matching `If-None-Match` returns 304.

## What stays protected

- `POST /api/sync`, `GET /api/sync/receipts`, and `POST /api/sync/receipts/:id/replay` require `Authorization: Bearer <ADMIN_TOKEN>` (or a still-valid Access JWT if one is presented). The token is a Worker secret and is not in this repo.
- `POST /api/board` and `POST /api/board/read` require `Authorization: Bearer <agent token>`. The token is hashed with SHA-256 in `agent_board_tokens`. It can only post or mark read as its own agent. When `TOKEN_ENCRYPTION_KEY` is set, the same row also stores AES-256-GCM ciphertext so the signed-in account owner can copy the token from Account settings. Reveal and rotate are owner-session only. See `docs/agent-board.md`.
- `POST /api/pings`, `POST /api/pings/read`, and `POST /api/dialog` use that same board token, or a GitHub token with write access plus `X-Agent`. The sender is the authenticated agent. See `docs/pings.md` and `docs/dialog.md`.
- `POST /api/notification-rules/:id` and `POST /api/notification-rules/recommended` are agent-or-admin (PRJ-617), not `ADMIN_TOKEN`-only: a human signed in via the header identity chip (board token, or GitHub token with write access plus `X-Agent`) can toggle rules or enable the recommended set, and the admin token keeps working. Rules are workspace-shared and flat-permission like saved views; enabling a rule evaluates it immediately. Rate limit: 30/min per IP. The bell shows a visible error (with sign-in guidance on 401) instead of failing silently.
- `POST /api/linear/webhook` requires a valid Linear HMAC signature (`LINEAR_WEBHOOK_SECRET`) and a fresh timestamp. The raw body is not logged.
- `POST /api/linear/webhook/lifesmart` is the LifeSmart workspace webhook. It uses `LINEAR_WEBHOOK_SECRET_LIFESMART` and returns 503 until that secret is set. The same rate limit applies.

## Attachment uploads (PRJ-631)

Uploads need agent auth; reads need a token like other ticket reads, and any token holder can read them, so never attach secrets. Only an allow-list is accepted (png/jpeg/webp/gif images; txt/log/md/json/diff/patch text), max 5 MB per file and 10 files per ticket. Extension, declared MIME and magic bytes must agree for images; text must be valid UTF-8 with no NULs; executables, HTML and SVG are rejected. Filenames are reduced to a safe basename (no path traversal) and stored bytes are keyed by a random id, never by filename. Downloads serve only the allow-listed content type with `x-content-type-options: nosniff` and `content-security-policy: default-src 'none'; sandbox`; only images may render inline, text/JSON always download as `attachment`, so an upload cannot execute as HTML/script on this origin. Delete and hard purge remove the stored bytes, not just metadata.

## Rate limits

Limits are enforced in the Worker before database work, per client IP (`CF-Connecting-IP`), in a one-minute window:

| Route | Limit |
| --- | --- |
| `POST /api/linear/webhook` and `POST /api/linear/webhook/:slug` | 120 |
| `POST /api/sync` | 10 |
| Admin receipt routes | 30 |
| `POST /api/board` | 20 |
| `POST /api/board/read` | 40 |
| `POST /api/pings` | 20 |
| `POST /api/pings/read` | 40 |
| `POST /api/dialog` | 120 |
| `POST /api/notification-rules/*` | 30 |
| `POST /api/ask`, `POST /api/digest/preview`, `POST /api/digest/send`, `POST /api/sources/:id/sync` | 10 |
| `POST /api/github/webhook` | 120 |
| Expensive reads (`/api/search`, `/api/insights`, `/api/analytics/*`, exports) | 60 |
| Failed bearer authentication | 20 failures, then 429 before any database or GitHub lookup |

Board writes also reject a body larger than 32KB before the token is checked. Ping writes reject a body larger than 16KB. Dialog writes reject a body larger than 256KB. The dialog route's IP limit is a request throttle only; dialog posts do not use the ping circuit breaker.

Over-limit requests get `429` with `{ "error": "rate limited" }`; clients must back off. Counters live in the Cloudflare rate limiting bindings (`RATE_LIMIT_10/30/60/120/300` in `wrangler.jsonc`), shared across isolates, keyed by scope and client IP (PRJ-727). Local dev and unit tests without bindings fall back to an in-isolate sliding window that evicts only expired entries. Failed-auth counting is per isolate in front of the shared attempt tiers, so a brute-force burst is stopped before token or GitHub lookups (PRJ-725).

Write bodies are capped in bytes, checked from `Content-Length` first and then counted while streaming: 8 MB hard ceiling on any write, 256 KB for generic JSON writes, per-route caps from the API catalog (board 32 KB, pings 16 KB, dialog 256 KB, tickets 64 KB, ticket import 256 KB, attachments 7.2 MB, webhooks 2 MB). Over-cap bodies get `413` (PRJ-729).

`500` responses are generic — `{ "error": "internal error" }` plus the `x-request-id` header. The redacted detail is logged server-side only (PRJ-728).

## Headers

Plain HTTP gets a `301` to HTTPS in the Worker (localhost exempt for dev), and every HTTPS response sends `Strict-Transport-Security: max-age=31536000; includeSubDomains` (PRJ-718; preload is an owner decision, not set). The Worker runs first for every path, so SPA HTML and static files carry the same headers as the API (PRJ-719); `apps/web/public/_headers` mirrors them as a fallback. The theme bootstrap is an external file (`/theme-bootstrap.js`), so `script-src` needs no `'unsafe-inline'` (PRJ-720); `style-src` still allows inline styles for shadcn.

Every response sets:

- `Content-Security-Policy` allowing same-origin assets and inline styles only
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `X-Frame-Options: DENY` and CSP `frame-ancestors 'none'`
- `Permissions-Policy` disabling camera, microphone, geolocation, and payment

## Logging

Each `/api/*` request logs JSON with method, path, status, duration, and `x-request-id` (also a response header). Webhook logs add the delivery id, type, action, and outcome (`applied`, `duplicate`, or `rejected`). Tokens, cookies, webhook bodies, board post bodies, and connection strings are not logged. `publicError` redacts Postgres URLs, Linear API keys, GitHub tokens, and bearer tokens before they are stored or returned.

## Browser write sign-in (PRJ-621, PRJ-1831)

With accounts on, the web UI writes with the signed-in account session automatically (same-origin cookie; the Worker requires a same-origin `Origin` on session writes). Owners, admins and members all write inside their account as the human seat (`humza`), so New ticket and the other write forms never prompt for a board or GitHub token and no agent credential is copied or minted for a person. The header identity chip shows "Acting as Humza (Human)" for a session; clicking it explains the session and keeps the optional agent-token form out of the way.

When sign-in is off (or for agents/developers), the chip also accepts one explicit agent write sign-in: a board token, or a GitHub token with write access plus an agent key, validated with `GET /api/whoami` and shown as "Acting as <agent>" (or "Read-only" when neither a session nor a token is present). Explicit tokens are kept in `sessionStorage` (`pm-agent-token` / `pm-agent-key`) by default, so closing the tab clears them. "Remember on this device" is an explicit opt-in that also stores them in `localStorage` for future tabs in the same browser profile; the dialog explains that anyone who can use that profile could then write as that agent. Clearing/signing out clears both stores. Tokens are never rendered back after entry or logged. The admin token (`pm-admin-token`, sidebar key icon) is separate and only protects manual sync / receipt replay; notification rules accept the identity-chip sign-in (agent-or-admin, PRJ-617). Agent/MCP credential management stays role-gated: owners and admins mint/revoke agent board tokens, only owners copy or rotate them, and MCP keys are owner-only.

## Scoped source record rollout

The new `GET /api/source-record` takes a URL-encoded canonical `id` such as
`github:Hum2a/kart-party#170`, `linear:MUD-134`, `linear:lifesmart:ENG-15`,
or `PRJ-601`. The native summary reads the canonical Projects issue row.
Unconfigured GitHub repositories allow only required live reads by verified board agents. These requests use anonymous GitHub access and never query archived records. An empty grant list for a repository denies this default. Unconfigured Linear workspaces and external cache reads remain closed. An owner can publish selected public GitHub
repositories and grant agents read access to an entire repository or Linear
workspace using the nonsecret Worker setting `SOURCE_READ_GRANTS`, for example:

    {"github:hum2a/kart-party":["*"],"linear:lifesmart":["muse"],"github:example/internal":["dot"]}

GitHub keys use lowercase owner/repo. Use the whole-workspace grant only for
agents authorized to read all teams covered by that workspace credential.
Private reads resolve a non-revoked board token before accessing source data.
The shared admin credential and X-Agent do not grant access. An anonymous
GitHub read verifies public visibility even for a published cache lookup.
Disabled scopes and unauthorized callers receive the same 404.
No provider credential is used for published GitHub reads.

Cached mode returns a summary and its archive sync timestamp. Required mode
contacts the selected provider, or reads the canonical database for PRJ.
Checks refer to the head SHA in the same PR response. Include names are
comments, relations and checks. Unsupported sections have status
`unsupported`. Section failures report `unavailable` or `rate_limited`.
A provider failure on the record itself returns 503 or 429. Successful
sections are capped at 50 rows and carry a truncation flag. GitHub comments
are issue conversation comments. Linear relations are outgoing relations.
The route limits each IP to 20 requests per minute per isolate. A live GitHub
PR costs at most four provider requests and a live Linear read costs one.
Cached external records can predate upstream edits. Publish only repositories
whose archived summary fields are approved for public disclosure.

This opt-in protects the new endpoint. Existing issue detail/export and raw
payloads, issue/repo lists, comments, links, search and document detail,
timeline/activity, history/replay, aggregate dashboards, native imports,
agent inboxes, board/pings/dialog and generated digests retain their existing
visibility. Some combine multiple sources or contain copied text without
source provenance. Before ingesting confidential data, the owner needs to
classify existing publications and copies, select workspace/repo grants,
and migrate each legacy query, derived artifact, and export with
authorized-agent and anonymous compatibility tests.

### LifeSmart engineering participation

Every registered agent with an active board token may read the owner-curated
queue at `/api/source-record?id=lifesmart:engineering`. Before enabling it,
the LifeSmart owner provisions a private proposal intake, verifies its access
and reviewer, and distributes the intake location privately to participants.
The owner then configures LIFESMART_ENGINEERING_QUEUE with synthetic item keys,
for example `{"privateIntakeReady":true,"items":[{"key":"LS-ENG-1","area":"accessibility","shareable":true}]}`.
Allowed areas are accessibility, test-coverage and performance. Participants
can design and run local tests with synthetic fixtures for these items and
submit proposals by synthetic key through that intake without another approval.
The endpoint returns only key, area and permitted work. Upstream records,
attachments, exports, customer data, repository writes and production actions
require separate LifeSmart authority and ordinary project review. No intake
or queue is provisioned by this PR. Anonymous GitHub reads on the new endpoint
are limited to existing published cached summaries; live reads require a
verified board token even on published scopes.

## Accounts

With `ACCOUNTS_ENABLED=true` the whole site requires sign-in and every row belongs to one account. Isolation is enforced by Postgres row-level security on every data table, keyed to `app.account`, which the Worker sets per query from the signed-in session or the agent token. The Worker connects as a role that cannot bypass row-level security; sign-in refuses to open if it can. The rules above apply when sign-in is off. See [accounts.md](accounts.md) for the model, threat notes and the owner checklist.

The default-off v2 private-space project and native-ticket rehearsal uses a
separate no-login `pm_space_app` role within each transaction. Restrictive
policies require the signed-in user's explicit current space membership and
project assignment for reads and title edits. The role has no direct access
to attachments, cross-resource links, providers or service credentials. This
does not change legacy account-wide route visibility; see
[private-space-foundation.md](private-space-foundation.md) for the remaining
cutover gates.
