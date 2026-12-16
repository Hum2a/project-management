# ADR 202 · Account and space isolation

The code release leaves private access disabled. Private activation requires separate owner approval. [Local database and bootstrap](../apps/worker/private-db/README.md) · [Worker entry](../apps/worker/src/private/index.ts) · [Onsite guide source](../apps/worker/src/private/contract.ts).

## Code release and activation

The public /spaces shell, /api/v2/guide and /api/v2/openapi.json are available for review. Without activation, sign-in, webhooks, summaries and scoped requests return HTTP 503 with `{"error":"disabled"}`. Legacy clients retain the v1 API. No board token, provider credential or legacy admin token grants v2 access.

The normal main workflow runs the existing legacy migration runner. It does not read apps/worker/private-db. Neither the six standalone SQL files nor the private job and recovery helpers run on deployment. There is no configured private mail service, scheduled import, automatic publication, or storage bucket in this release.

Before activating isolated staging, record approval for the origin, bootstrap owner, invitations, grant delegation, source destinations, publication review, legal holds and retention. Apply the six private schema files together to a fresh dedicated database. Confirm that pm_runtime can pause a connection but cannot change its binding or resume it. Keep the database owner and rehearsal-only pm_job and offline pm_import credentials out of the Worker. Stage these separate bindings with synthetic data only.

| Setting | Requirement |
|---|---|
| PRIVATE_DATABASE_URL | Dedicated pm_runtime connection with verified transport, isolated from all legacy roles and pools |
| PRIVATE_ORIGIN | Exact trusted HTTPS origin, with local HTTP permitted only on loopback |
| PRIVATE_AUTH_SECRET | Independent high-entropy secret of at least 32 characters |
| PRIVATE_MAIL | Trusted service binding with deliver(email, otp), tested for delivery and log redaction |
| PRIVATE_SOURCES | Optional independent provider mappings with dedicated PRIVATE_TOKEN_ and PRIVATE_HOOK_ bindings, disabled until approved |
| PRIVATE_SPACES_ENABLED | Leave unset on the public release. Only the exact string `true` enables the configured site. Set last after approval. |

Verify the actual staging Worker, cookie flags and CSRF, mail delivery, database role, pool reuse, account switching, grant revocation, publication withdrawal, access logs and rollback before a production decision. The synthetic browser test uses Worker.fetch with test mail and PostgreSQL. It does not prove real mail delivery, host configuration, backup restoration or provider scope.

## Trust boundary

Use a dedicated PostgreSQL database, a fixed origin, and a separate migration owner. The existing archive credentials never select this database. The Worker intercepts /api/v2/ before legacy CORS, logging, handlers or asset fallback. /spaces renders outside the public shell. Its reads use fetch with no-store and bypass the dashboard cache. Unmounting a space aborts reads. Sign-out invalidates the session and signals other tabs. Use a dedicated origin and verify host-level request logging and backup restrictions before enabling confidential work. The current legacy archive can contain public copies of provider material. Inventory it separately before rollout.

Better Auth 1.7.30 handles hashed email codes, one-use magic links, Google sign-in, session issuance, expiry and sign-out. The server calls selected APIs directly. There is no generic auth handler, password-reset surface or unmanaged API-key endpoint; the only OAuth callback is `/api/v2/auth/callback/google`. Every method requires a verified address that is invited, active or already a member, and signing in grants no workspace content by itself. See [friends sign-in](friends-sign-in.md) for invite-only workspaces, the separate link-mail adapter, Google linking rules and the owner steps. A code expires after five minutes and allows three attempts. The cookie lasts up to eight hours, uses HttpOnly and SameSite Strict, and requires Secure outside local HTTP tests. Browser POSTs require exact Origin and JSON. The app rejects mixed cookies and bearer credentials. A login code, cookie or raw key must never be sent to support.

The account is the ownership boundary. Space membership is the human content gate. An account admin can invite members, create spaces and agents and stop agents and keys. Only owners issue or rotate keys, grant elevated account roles and remove people. An owner cannot remove themselves. Account admins can assign reader/editor only to ordinary members in spaces they administer. They cannot change existing space admins. Owners may assign explicit space membership. New spaces include the creator as space admin. Invitations expire in 48 hours and are consumed atomically. Removing a person also cancels pending invitations for their address. An expired invitation can be replaced with a fresh ID.

The service identity is an account-scoped agent UUID. The official API Key plugin stores hashes. Verification creates no browser session. An active binding intersects agent, key, space and action rows under composite foreign keys. Removing an agent grant cascades to the matching key permissions. Keys expire after 30 days. Rotation copies existing grants and shortens the previous validity window to at most five minutes. Use immediate revoke on compromise. Separate keys for environment and task carry independent grants. Environment and task labels are descriptive. Events record the initiating user or principal, credential ID, operation, target and time. The account audit route returns the latest 100 events. Owners can review that list under Recent account activity. Open Engineering queue within a space to submit a proposal. Only space admins may approve a task or read proposals.

| Actor | Capabilities |
|---|---|
| Unauthenticated visitor | Guide, schema, explicitly approved summary copies, sign-in initiation and verification |
| Account member with no space | Account identity and invitations |
| Reader | Space records, counts, search, downloads, engineering queue and private proposal submission |
| Editor | Reader plus create records and links |
| Space admin | Editor plus exports, source reads, replay, pause, publication and proposal review |
| Agent | Only granted read, write, queue, propose, export, source, files and digest actions. Proposals also require queue. Links and child records require read and write. |
| Import role | Local batch insert and comparison of mapped historical rows |

## Route and derived-surface inventory

The legacy route catalog in packages/core/src/api-catalog.ts lists individual paths, aliases and methods. Its parity test verifies the existing Worker routes. The private contract test checks catalog groups against this matrix. Private resources use the account and space segments of /api/v2/accounts/{company}/spaces/{space}/. All mapped record kinds carry both IDs. Database RLS forces transaction-local context on records, links, connections, receipts and approvals. Account control tables use explicit predicates and separate permissions. The Worker checks forced RLS on all twelve tenant tables and rejects role memberships and elevated runtime roles. The importer uses the same check. End the transaction before releasing a connection.

| Legacy family | Private equivalent and exclusions |
|---|---|
| `Discovery`, `Reference` | /api/v2/guide, /api/v2/openapi.json and /spaces. Public summaries have their own table with only slug and approved text. No shared saved views or global notifications. |
| `Issues`, `Tickets`, `Projects` | records, detail, links, download and export. Issue, project, comment, document, history, inline text attachments and scoped binary bytes. Composite same-space parents and edges. No external attachment URL or public bucket. |
| `Search`, `Analytics` | search and counts apply the same visibility predicate as detail. The public autocomplete, charts, calendar, feeds, AI, history replay, digests and archive jobs cannot query the private database. Only the isolated rehearsal runs an issue-count digest. |
| `Agents`, `Board`, `Pings`, `Dialog` | Account agent controls, scoped board rows, directed ping, notification and receipt rows. The author and recipient see directed records. Queue entries are separately approved, private proposals go only to admins. No public inbox mirror. |
| `Operations`, `Sync`, `Webhooks` | source, receipts, replay, pause and signed hooks. Reads require an explicit deployment mapping and an active DB connection. Existing crons, GitHub review automation, Linear archive and replay jobs use their own legacy database only. |

GET records, search, export return at most 50 records and an opaque next value passed as after. Export requires its own action. Use GET detail?id=… for a single scoped ID. POST records accepts title, body and optionally kind, parent or recipient. For a directed row use human: followed by the Better Auth user ID or agent: followed by the agent UUID. POST queue takes a separately curated title, body and approved=true. POST proposals uses its queue ID as parent. Never paste source or customer material into an engineering queue. POST publish takes id, approved=true and a manually vetted summary. Only the new public summaries endpoint exposes that copy. POST withdraw deletes that projection. A public copy can be retained by third parties.

### Provider rehearsal

The operator creates a paused connections row in an explicitly scoped transaction. PRIVATE_SOURCES is a JSON array of entries with company, space, id (connection UUID), provider (github or linear), scope (lowercase owner/repo or Linear URL key), upstream (immutable repository or organization ID as a string), and binding (unique uppercase suffix). PRIVATE_TOKEN_ and PRIVATE_HOOK_ plus that suffix select independent Worker secrets. A deployment reviewer must check unique scope, destination, minimum provider permissions, hook ownership and revocation. Enable only after pairing. Never reuse archive secrets. Missing or duplicate mappings fail closed.

POST hooks/{company}/{space}/{connection} under /api/v2 verifies the body signature and upstream ID before recording only a fingerprint and external issue identifier. Linear deliveries also require a fresh timestamp. Manual replay rechecks the active binding and makes a fresh scoped provider read. The outbound budget counts failed requests even if replay rolls back. GitHub checks use the observed PR head. Pause blocks subsequent reads and deliveries. Private scheduled imports, outbound writes, arbitrary URLs and external object storage are unavailable in this phase.

## Isolated lifecycle rehearsal

From the repo root run `npm ci` and `node scripts/private-rehearsal.mjs`. Use a non-root account with Node 22.12+ and PostgreSQL server tools on PATH. Add `--browser` after installing the matching Chromium via `npx playwright install chromium`. The runner creates fresh authenticated loopback databases, applies all six private schema files, seeds the public fixture, runs the Worker tests and tears the cluster down. It accepts no external database URL. No production Worker bindings or provider accounts are needed. The ordinary workspace test command skips local integration suites without these opt-in variables. Check the runner output for the private and browser test counts.

### Legacy boundary audit

The early Worker dispatch in `apps/worker/src/index.ts` keeps /api/v2/ out of legacy authorization, CORS, request logs, ETags and asset handling. The legacy handler and scheduled dispatcher receive bindings stripped of PRIVATE_ names. If both database URLs name the same host, port and database, API requests fail with 503 and the legacy cron stops. This check catches simple wiring mistakes. It cannot detect every alias, pooler or credential shared by a human. Require separate databases, roles and network permissions. Never put private material in a v1 write, saved view, legacy provider mapping or approved summary.

The automated test sends a synthetic sentinel through the private API. It checks seeded v1 issues, CSV, search and search/all, overview, projects, history metadata, ticket lists and stats, board, pings and dialog stats, saved views, docs and the authenticated JSONL archive. The legacy schedule in sync.ts calls digest, archive, insight and provider sync code using only legacy bindings. The old archive, R2, emails, prior publications and provider accounts may already contain independently collected copies. This rehearsal neither audits their real contents nor removes them.

### Owner moves in the private console

In `/spaces`, choose the account and space, then find the project by title and ID. Use **Show projects only** (`GET records?kind=project`) and **Next records** for later pages. Create a synthetic project with **Record type** set to **Project**. For an issue associated with a project the existing API accepts `POST records` with `kind` set to `issue` and `parent` set to its project ID. In the issue form, choose **Project on this page** to attach a new issue by ID. Leave **No project** selected for a standalone issue.

1. Select **Move project**. Choose another space by name and UUID. The picker returns spaces in this account where the signed-in owner has explicit admin access. Quarantined destinations are unavailable.
2. Choose **Preview move**. Review what stays and the direct issue count. Cancel, or choose **Confirm move**. A blocked preview lists the reasons and offers no confirmation. Check **Recent account activity** and the destination if the connection drops.
3. To reverse, preview a fresh move from the destination to the original space. Authorization and all blockers apply again. An intervening dependency or permission change can prevent reversal.

The API uses `GET destinations`, `POST previewMove` with `id` and `destination`, then `POST move` with the same fields, returned `checkpoint` and `approved: true` under the source space. Only a human account owner with space admin in both places qualifies. An agent key never qualifies. Each confirmation rechecks the project, issues, grants, location revisions and blockers under account and space locks. A changed preview or blocker returns 409. Missing authority returns 404. Checkpoints detect drift and confer no authority.

This moves the actual rows in one transaction, preserving IDs, text, parents, authors and timestamps. It updates protected location history and records a `project.move` event with actor, source, destination, project ID and issue count. Existing scoped detail URLs verify read permission in both the historical and current space and return `movedTo` where applicable. Writes never follow historical links. Free text is unchanged. Search, counts, lists and exports reflect the current location. Old scoped captures cannot restore a project into a former space while it resides elsewhere. Protect the location history with the full database backup.

Both spaces need identical human memberships and roles, no agent grants and no recovery policy. Files, public summaries and destination ID or project name conflicts block a move. A human-created native root can carry at most 49 direct human-created issues, without nested children or links. Generic backfills and live provider records cannot move. For a verified snapshot the preview also reports comments and history, plus internal reference counts. All approved records and their provenance and internal links move together. Other projects, credentials, assignments, provider permissions, memberships and visibility stay in place. Never remove protections to clear a blocker.

### Read-only inventory planning

Run `node --experimental-strip-types scripts/private-inventory.mjs` from the repository root. A second run accepts the previous 64-character checkpoint as its only argument and fails on mismatch. The command generates every input in memory. It does not accept a provider account, file, URL, credential or destination. The default JSON contains counts, digests and false export and retention flags. It omits names, raw IDs, titles, URLs and bodies. Treat hashes as private review material too.

The [planner](../apps/worker/src/private/inventory.ts) consumes a frozen owner-only review for **one company**, a separately pinned SHA-256 of its JSON serialization, and an injected page reader. The [test generator](../apps/worker/test/inventory-fixture.ts) simulates those inputs locally. There is no live reader, permission issuance, grant validation against a provider, Worker endpoint or write operation. A digest detects drift. Anyone able to change both the artifact and the trusted digest can replace the review. Separate evidence of source access, export rights, retention, audience, classification and permission to apply is essential before any real transfer.

- Each reviewed project pins a space UUID, source, snapshot revision and complete decision list. The proposed audience must have exactly one space admin matching the owner and zero agent grants. The planner creates no memberships. Tentative and classification-only targets get no reads. Do not promote a category assignment to a review.
- GitHub uses the decimal repository ID with a repository root `repository:<id>`, lowercase owner/repository and typed numeric object IDs. Issue numbers are aliases. Linear uses immutable organization and project UUIDs plus the canonical workspace URL key. Native uses a pinned workspace UUID and exact stored primary keys such as `projects:project:<stored suffix>` and `projects:PRJ-<number>`. Existing native IDs can be slug-derived. Never regenerate one from the current name. Require independent source evidence of identity continuity. Mixed authorities or ambiguous historical keys require manual review.
- The transport receives only the source identity and opaque cursor. Two complete passes must match the same independently pinned IDs, totals, revision and observation digests. Repeated cursors or IDs, missing items, partial errors, unresolved parentage, inconsistent scopes and conflicting URL aliases block the entire candidate. Two matching passes cannot prove an upstream atomic snapshot or completeness beyond the reviewed list.
- Only curated projects, issues, comments and history qualify. Review all text separately. Excluded and restricted records and unsupported attachments, assignments and links are metadata-only omissions, without payloads or destinations. The planner generates no edges. The existing staged importer separately supports vetted internal references. Never treat omitted items as transferred.
- `privateReview()` explicitly returns the private in-memory candidate and the original URLs keyed by upstream and record ID. Original strings remain unchanged. No redirects are installed or followed. The staging checkpoint covers the projected manifest. The independent review digest also covers the destination, decisions, omitted items and pinned observation hashes including original URLs. Check both. A matching checkpoint cannot authorize a load.

Expected output for the generated example is 120 projects, 360 curated records and 120 original URLs. It skips one tentative and one classification-only project, 60 restricted and 60 excluded rows, and 120 each of attachments, assignments and links. The [database rehearsal](../apps/worker/test/private.test.ts) checks that planning alone fails the staging gate, then verifies the same checkpoint with separate synthetic reviews and a rolled-back plan. No project or provenance rows remain.

### Decision for a disposable owner-only HTTPS rehearsal

Approve only a generated-data rehearsal with the following boundaries. Stop if any condition is unavailable.

1. Designate one operator, an isolated HTTPS origin, an owner-controlled test inbox, a teardown deadline and a dedicated no-cost PostgreSQL database. Follow [database setup](../apps/worker/private-db/README.md#separately-approved-staging-setup) for schema 001–006, separate roles, TLS and the restricted mail binding. No public archive, real provider connection, agent grant, scheduled job or public summary belongs in this rehearsal.
2. Verify disabled behavior first. Activate only the approved disposable instance with its exact origin and staging-only bindings. Invite the same synthetic user separately to two generated companies. Accept both invitations under one Better Auth session. In **Account** switch between them and select identically named spaces. Confirm an owner without a space membership cannot read its records. Verify mixed-company URLs and cross-company moves are denied.
3. Rehearse the generated plan and compare both digests with the reviewed fixture. Any separately authorized database test must use its own verified synthetic owner and space IDs. The deterministic CLI demo uses fixed generated IDs. Never repurpose its checkpoint for a different account. Verify zero changes on dry run. Use **Move project** within one account to preview, confirm and reverse a synthetic native move without a script. Imported moves additionally need current matching reviews for both spaces.
4. Confirm secure cookies, OTP delivery and redacted logs, then sign out, verify session denial, disable private access, disconnect bindings and discard the disposable database and mail data. Stop before any real inventory, provider authorization, retention or cutover decision. Local browser coverage exercises the Worker through loopback interception and cannot verify hosted HTTPS or actual mail delivery.

### Staged project snapshots

This is a side-by-side copy into a private database followed by real moves within that database. It leaves legacy inventory, routes and publication unchanged. No extractor, live provider ACL probe, public alias service, ongoing synchronization or production import is installed. Use only generated data for this rehearsal. Keep mapping files, access evidence and digests outside source control and CI logs.

**1. Prepare a separate environment.** Follow the [staging database and HTTPS binding instructions](../apps/worker/private-db/README.md#separately-approved-staging-setup) for a dedicated free-tier PostgreSQL database, roles, invitation, trusted origin, mailbox and last-step activation. Keep provider bindings absent. Create the synthetic spaces through the owner console and record their exact account and space UUIDs. Use a separate account per company. Keep classification-only projects on a separate private list with no reviews or import data. For a project restricted to one destination, approve only that space. Stop for ambiguous identities, excluded repositories, mixed authorities, source errors, incomplete pagination or conflicting mappings. Do not infer identity or permission from a title, slug or assignee.

**2. Normalize one account per file.** See [Project and prepare](../apps/worker/src/private/stage-projects.ts) and the [generated example](../apps/worker/test/archive-fixture.ts). Use an array with one object per project. The exact keys are company, space, provider, authority, scope, project, errors, records and links. Supply an empty errors array only for a complete extraction. The authority and project IDs are strings. Each row repeats the exact upstream string `<provider>:<authority>/<project>`.

| Provider | Immutable authority | Independently verified scope |
|---|---|---|
| github | Decimal repository ID | Canonical lowercase owner/repository, subject to the shared exclusion list |
| linear | Lowercase organization UUID | Canonical lowercase workspace URL key |
| native | Lowercase workspace UUID | The same UUID |

Use immutable project and record IDs inside that authority. Include a project root whose id equals project, direct issues with the root as parent, and comments or history with their issue ID as parent. Each record has id, upstream, kind, title, body and created (UTC ISO with milliseconds), plus parent except at the root. Curate title and body before approval, including any embedded text links. Never include confidential references, secrets, attachments, assignments or provider payloads. There is no free-text sanitizer.

Each structured link has from, to, upstream (target project identity), type and approved. Only approved directed `references` between distinct records in this same project persist. Duplicates collapse. Missing, unapproved, cross-project (even within a space), cross-space and unsupported references contribute only to counts. Inspect every omission privately. Never silently treat withheld links as migrated. The file limit is 32 MB, 2,000 projects, 2,000 records and 4,000 submitted links per project. Split larger companies at whole-project boundaries. Do not split one project across files.

**3. Verify access independently.** Obtain a private review of the authoritative immutable source and current read/export entitlement for the exact record set, including restricted issues and history, and permission to keep an independent offline copy for every listed person and role. In the generated rehearsal the fixture operator supplies that evidence. Offline indexing cannot grant access. Run from the root on Node 22.12+.

```sh
node --experimental-strip-types scripts/private-stage.mjs offline index "$FILE"
```

Compare the zero-based input index, SHA-256 digest, records, links, withheld and duplicate counts to the independently reviewed artifact. A separate migration owner registers each authority once as `<provider>:<authority>` with its verified scope and company. Use private psql variables, stop on conflicts, and never replace an existing authority to resolve an error. Register one initial space per project and a separate review with initial false for each authorized move destination. Repeat the following transaction per review. Omit the first insert for a previously verified identical authority. Readers must be the independently approved JSON array of [person ID, role] pairs sorted by person ID in C collation. Verify the displayed audience against that list before committing. A null audience is ineligible. Neither loader nor Worker can write reviews.

```sql
\set ON_ERROR_STOP on
begin;
select set_config('pm.company', :'company_id', true), set_config('pm.space', :'space_id', true);
insert into archive_authorities(authority,scope,company)
values (:'authority_key', :'scope', :'company_id');
select readers from archive_audience;
insert into archive_reviews(company,space,authority,scope,upstream,digest,readers,verified,expires,initial,active)
select :'company_id', :'space_id', :'authority_key', :'scope', :'upstream', :'digest',
       :'approved_readers'::jsonb, now(), now()+interval '1 hour', :'initial'::boolean, true
from archive_audience where readers=:'approved_readers'::jsonb;
-- Require INSERT 0 1. Roll back on any mismatch.
commit;
```

Reviews last at most 24 hours. To revoke, set active false in a scoped owner transaction for that upstream. Renew only after independent re-verification. Expiration or revocation blocks new imports and moves. It does not erase or revoke reads of an already approved independent copy. For lost permission to retain a copy, contain the space immediately, disable access and follow the incident process below. The app blocks membership expansion and new agent grants while snapshots remain. Removals and downgrades remain available. A changed audience requires fresh review to move.

**4. Rehearse, apply and reconcile.** Use a direct TLS connection without transaction pooling. Pin PM_STAGE_HOST to the approved dedicated hostname. Supply PM_STAGE_IMPORT through an isolated operator environment as `postgresql://pm_import:<encoded-password>@<staging-postgres-host>:5432/pm_private_staging?sslmode=verify-full`. Never use a public, production or runtime URL. Back up the entire disposable environment first. Pause concurrent edits and review changes.

```sh
node --experimental-strip-types scripts/private-stage.mjs staging plan "$FILE"
node --experimental-strip-types scripts/private-stage.mjs staging apply "$FILE" "$CHECKPOINT"
node --experimental-strip-types scripts/private-stage.mjs staging plan "$FILE"
```

Plan executes the real writes and checks then rolls back. Review all counts and save the returned checkpoint privately. Apply requires that exact normalized file checkpoint, including even withheld references. Records and projects use groups of 100 in one serializable transaction per company file. A late error rolls back earlier chunks. Verify inserted plus matched equals projects on apply, then matched equals projects on replay. Compare records and deduplicated links against the index. Reconciliation reads each provenance checksum, parent, timestamp and the graph digest back. Missing or changed rows, unexpected edges, stale approvals and collisions stop processing. After an uncertain commit, rerun plan and inspect the result before retrying. An already moved project cannot be reimported at its old location.

**5. Accept or back out.** Run `node scripts/private-rehearsal.mjs --browser` locally first. The suite checks 120 projects across eight generated spaces, 585 records including a 109-row project, 240 stored references, 360 withheld and 120 duplicate links. It tests denial across accounts, expired reviews and a failed final chunk. The mobile test sends an OTP through a separate loopback adapter, rejects the wrong mailbox, and exercises blocked and approved moves with keyboard controls. Repeat manually on separately approved HTTPS staging with the real staging delivery binding and verify no codes or cookies in logs. Confirm old private detail links, denied former readers, audit history and a reverse move. Keep original v1 URLs in place. A private crosswalk can pair `prepare(project).entries` external and id fields with the initial scoped detail path. No public redirect or v1 write occurs.

Reverse a move through the owner console with both reviews current. To abandon an import, disable private access and disconnect the staging loader. Discard the disposable copy or restore the complete pre-import backup into an isolated database, including authorities, reviews, location history and audit. Invalidate restored sessions, keys and reviews before any reopening. The older scoped capture omits the review registry. Local retention refuses scopes holding snapshots. Keep the legacy system authoritative until a separately approved source export, full association and alias reconciliation, real ACL verification, retention decision, recovery drill and cutover.

### Synthetic operator onboarding and classification

The automated rehearsal exercises both entry points. For manual tests use a fresh local cluster as described in the [database notes](../apps/worker/private-db/README.md). Keep synthetic JSON files outside the checkout. Use only lowercase canonical UUIDs. The CLI accepts only the specified role on literal loopback in `pm_rehearsal`. It has no mail, provider, staging, legacy DB or production mode.

```sh
node --experimental-strip-types scripts/private-onboard.mjs seed-plan "$SEED_FILE"
node --experimental-strip-types scripts/private-onboard.mjs seed-local "$SEED_FILE" "$SEED_CHECKPOINT"
node --experimental-strip-types scripts/private-onboard.mjs dry-run "$SNAPSHOT_FILE"
node --experimental-strip-types scripts/private-onboard.mjs dry-run "$SNAPSHOT_FILE" "$PROJECT_CHECKPOINT"
```

Use a separate seed file per company. Substitute synthetic UUIDs for the placeholders below. The same account can have work and portfolio spaces. A portfolio spanning companies needs a separate design and approval.

```json
{
  "company":"<company>", "name":"Synthetic North", "owner":"owner@example.invalid",
  "workspace":"<workspace>",
  "spaces":[
    {"id":"<space>","name":"Work","projects":["<project>"]},
    {"id":"<portfolio>","name":"Portfolio","projects":[]}
  ]
}
```

The operator role in `PM_TEST_OPERATOR` previews the seed in a rolled-back transaction. Review the exact file before giving its SHA-256 checkpoint to seed-local. Only that command commits a new synthetic account, spaces, owner invitation, audit marker and active **fixture** import mappings. Repeating it verifies the seed. It cannot add spaces to an existing account, restore grants, replace a cancelled or expired invitation or unpause a source. Complete the invited mailbox flow and accept the invitation. Explicitly set each required space role using **Set space access**. Nothing grants content access at bootstrap. Roll back the fixture by discarding the disposable cluster.

```json
{
  "company":"<company>", "space":"<space>", "workspace":"<workspace>", "project":"<project>",
  "projects":[{"id":"<project>","uri":"fixture://<workspace>/projects/<project>",
    "title":"Sample","body":"Curated description","created":"2024-01-01T00:00:00.000Z","disposition":"approved"}],
  "issues":[{"id":"<issue>","project":"<project>","uri":"fixture://<workspace>/projects/<project>/issues/<issue>",
    "title":"Sample issue","body":"Curated text","created":"2024-01-01T00:00:00.000Z","disposition":"approved"}],
  "references":[{"from":"fixture://<workspace>/projects/<project>","to":"fixture://<workspace>/projects/<project>/issues/<issue>","disposition":"approved"}]
}
```

The dry run uses `PM_TEST_IMPORT` as pm_import. The separately seeded binding must match the exact workspace, project, company and space. The source alias is the project UUID without hyphens. Raw fixture URIs must match byte for byte. No URL parser, network request or provider claim establishes authority. Same-name peers are counted. Duplicate IDs or references, malformed identity, conflicting provenance or a missing approved project fail the plan. Other projects, excluded and unmapped issues, and excluded or unresolved references stay out. Up to 500 catalog rows and 500 references can describe one batch of at most 100 eligible records. The CLI prints counts and a checkpoint covering the input bytes and reconciliation counts. Rerun with that checkpoint to detect drift. Investigate every nonzero exclusion or ambiguity before any further decision.

This path always rolls back project and issue inserts. It verifies the generic record importer and parent relationship. It plans same-project references and an in-memory crosswalk from synthetic UUID paths under `/projects/` and `/issues/` to scoped detail URLs. It neither writes edges nor installs redirects. It cannot move existing v1 projects. The separate historical apply-local command copies records only. Real migration still needs a private owner-approved inventory, verified immutable source ownership and current provider grants, a consistent snapshot and change reconciliation, actual slug and ticket aliases, membership and visibility decisions, full associations and derived data coverage, backup and restore verification, a cutover and rollback window and an independently verified staging rehearsal. Resolve unclassified data privately. Leave legacy visibility and memberships intact until an explicit decision.

### Historical imports

Use an operator-approved row in import_sources for each synthetic immutable upstream ID, company, space and source alias. Active defaults to false. The globally unique upstream ID prevents routing the same source to two destinations. Supply a parent-first JSON array of up to 100 rows with company, space, source, upstream, id, kind, created (UTC ISO with milliseconds), title, body and disposition (approved or exclude). Parent is an external ID within that same source. Comments and history require a parent. The other accepted kinds are issue, project, document, digest and archive. Explicitly review derived text too. Unknown kinds, personal notifications, messages, receipts, credentials, queue content and raw external binaries stay out.

The test invokes `node --experimental-strip-types scripts/private-backfill.mjs FILE COMPANY_UUID SPACE_UUID SOURCE` with a PM_TEST_IMPORT loopback URL for pm_import in pm_rehearsal. Dry run exercises the writes and rolls back, reporting counts only. Add `--apply-local` for a synthetic apply. Check matched equals eligible and inserted is zero on a second apply. Stored SHA-256 covers normalized content, type, parent and creation time. Any changed, duplicate, orphaned or misrouted approved row rolls back the batch. No automatic publication or upstream reads occur.

### Files and scheduled work

Use POST binary with title and canonical base64 payload, then GET binary?id={record}. The decoded size limit is 16 KiB. Verify the returned hex sha256 against the decoded bytes. Forced RLS and a composite foreign key protect binary_files. The endpoint returns no storage URL. Exports and search contain only attachment metadata. The files grant is required alongside read or write for agents. No external bucket or signed download route is configured.

The local-jobs.ts scheduled entry simulates an hourly trigger with an explicit enabled flag, a dedicated key with read and digest, and separate pm_runtime and pm_job connections to the same loopback rehearsal database. The job role can count issues and insert only digest records. A per-space one-minute lease binds a random fence, principal, credential and database UTC hour. A second run skips a completed hour. Reclamation changes the fence. The final write rechecks the key and grants, holds grant locks until commit, and stores completion and the aggregate in one transaction. Tests cover competing workers, expiration, stolen or stale handles, another company and revocation. The deployed cron never imports this entry. No email, paid service, upstream synchronization or automated activation runs.

### Containment, retention and restore

The operator-only local-recovery.ts helpers are exercised on synthetic data. They require an explicit recovery_policy row and a loopback rehearsal database. The policy defaults to a legal hold. Use the following sequence in the test harness.

1. Capture the scoped records, edges, binary bytes and provenance in memory. Keep the trusted SHA-256 separately. The capture excludes authorization tables, provider secrets, leases, approval copies, external receipts and audit logs. Treat even a temporary snapshot as confidential.
2. Contain the space. The transaction quarantines access, revokes affected keys, invalidates sessions of members, removes agent grants, cancels work, pauses connections and import mappings and withdraws publications. A shared user session or multi-space key is invalidated everywhere. Independent company credentials stay active. Quarantine blocks newly signed-in people too.
3. Only after explicit release of the legal hold, rehearse retention with apply false. Check the counts and unchanged capture hash. Applying deletes expired records, related edges, bytes, provenance and old webhook receipts. A retained child referencing an expired parent blocks the transaction. Audit events remain separate and append-only for runtime.
4. Restore only into the same empty quarantined scope with the approved hash. Reject altered data, another space or a nonempty destination. Recompute the hash before commit. Restore never reopens grants, reconnects sources or republishes. Do not restore expired content outside a synthetic rehearsal. Real disaster recovery needs separately protected encrypted backups, authenticated manifests, legal approval, restore drills and approved retention for audit and backup copies.

## Rehearsal and cutover

1. Run the standalone SQL scripts on a fresh local database. Keep the public test database separate. Verify the runtime role has no role memberships and cannot alter tables. Check no-context reads and rollback on a reused connection. Configure the mail test binding only for synthetic addresses.
2. Inventory each legacy table, attachment, export, cache, search document, archive object, email and agent integration. Assign an accountable owner and disposition. Treat unresolved and multiply mapped items as quarantined. Never infer a company from a display label.
3. Run the classified historical import rehearsal above. Exclude all unapproved records and review counts and conflicts before any larger migration.
4. Run `npm ci`, `npm run typecheck`, `npm test`, `npm run build`, `npm run check:bundle` and `npm run test:e2e`. The browser test needs Chromium, PM_TEST_OPERATOR, PM_TEST_IMPORT and PM_TEST_RUNTIME. Use a separately seeded disposable DATABASE_URL for legacy integration tests. Restrict all database URLs to local test services. Private integration tests skip without the opt-in URLs.
5. Before rollout, obtain owner sign-off for every mapping, account owner, retention period, publication, mail configuration and provider credential. Verify authentication, least privilege, cross-company denials, export sampling, log redaction and restore on isolated staging. Issue new keys per agent. Confirm client migration before retiring old board credentials. Old keys never gain private rights.
6. Back out by stopping issuance and ingestion, pausing each mapping, revoking grants and unsetting PRIVATE_SPACES_ENABLED and removing the private database binding. Keep private records in the isolated database. Never feed them into legacy fallback routes or public search. Rehearse restoring to an isolated database under a migration owner, verify RLS and counts, invalidate restored sessions and keys, and obtain approval before reconnecting. Keep encrypted backups and access logs restricted. Audit events are append-only for runtime. No automated retention purge or hard-delete endpoint ships. Decide legal holds, backup expiry and account deletion policy before real data.
7. On suspected compromise disable the principal, revoke all affected keys, invalidate sessions in the isolated database, pause provider connections, remove approved copies and review the event log. Rotate affected secrets through the operator, retest the denial matrix and reissue only approved grants. For upgrades recompile and diff the Better Auth schema, test expiry, rotation and logout, and rehearse rollback before changing pinned versions.
