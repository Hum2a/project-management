# ADR 202 · Account and space isolation

The code release leaves private access disabled. Private activation requires separate owner approval. [Local database and bootstrap](../apps/worker/private-db/README.md) · [Worker entry](../apps/worker/src/private/index.ts) · [Onsite guide source](../apps/worker/src/private/contract.ts).

## Code release and activation

The public /spaces shell, /api/v2/guide and /api/v2/openapi.json are available for review. Without activation, sign-in, webhooks, summaries and scoped requests return HTTP 503 with `{"error":"disabled"}`. Legacy clients retain the v1 API. No board token, provider credential or legacy admin token grants v2 access.

The normal main workflow runs the existing legacy migration runner. It does not read apps/worker/private-db. Neither the five standalone SQL files nor the private job and recovery helpers run on deployment. There is no configured private mail service, scheduled import, automatic publication, or storage bucket in this release.

Before activating isolated staging, record approval for the origin, bootstrap owner, invitations, grant delegation, source destinations, publication review, legal holds and retention. Apply the five private schema files together to a fresh dedicated database. Confirm that pm_runtime can pause a connection but cannot change its binding or resume it. Keep the database owner and rehearsal-only pm_job and pm_import credentials out of the Worker. Stage these separate bindings with synthetic data only.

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

Better Auth 1.7.30 handles hashed email codes, session issuance, expiry and sign-out. The server calls selected APIs directly. There is no generic auth handler, OAuth callback, password-reset surface or unmanaged API-key endpoint. The only new identity path requires access to the invited mailbox. A code expires after five minutes and allows three attempts. The cookie lasts up to eight hours, uses HttpOnly and SameSite Strict, and requires Secure outside local HTTP tests. Browser POSTs require exact Origin and JSON. The app rejects mixed cookies and bearer credentials. A login code, cookie or raw key must never be sent to support.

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

The legacy route catalog in packages/core/src/api-catalog.ts lists individual paths, aliases and methods. Its parity test verifies the existing Worker routes. The private contract test checks catalog groups against this matrix. Private resources use the account and space segments of /api/v2/accounts/{company}/spaces/{space}/. All mapped record kinds carry both IDs. Database RLS forces transaction-local context on records, links, connections, receipts and approvals. Account control tables use explicit predicates and separate permissions. The Worker checks forced RLS on all eleven tenant tables and rejects role memberships and elevated runtime roles. The importer uses the same check. End the transaction before releasing a connection.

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

From the repo root run `npm ci` and `node scripts/private-rehearsal.mjs`. Use a non-root account with Node 22.12+ and PostgreSQL server tools on PATH. Add `--browser` after installing the matching Chromium via `npx playwright install chromium`. The runner creates fresh authenticated loopback databases, applies all five private schema files, seeds the public fixture, runs the Worker tests and tears the cluster down. It accepts no external database URL. No production Worker bindings or provider accounts are needed. The ordinary workspace test command skips local integration suites without these opt-in variables. Check the runner output for the private and browser test counts.

### Legacy boundary audit

The early Worker dispatch in `apps/worker/src/index.ts` keeps /api/v2/ out of legacy authorization, CORS, request logs, ETags and asset handling. The legacy handler and scheduled dispatcher receive bindings stripped of PRIVATE_ names. If both database URLs name the same host, port and database, API requests fail with 503 and the legacy cron stops. This check catches simple wiring mistakes. It cannot detect every alias, pooler or credential shared by a human. Require separate databases, roles and network permissions. Never put private material in a v1 write, saved view, legacy provider mapping or approved summary.

The automated test sends a synthetic sentinel through the private API. It checks seeded v1 issues, CSV, search and search/all, overview, projects, history metadata, ticket lists and stats, board, pings and dialog stats, saved views, docs and the authenticated JSONL archive. The legacy schedule in sync.ts calls digest, archive, insight and provider sync code using only legacy bindings. The old archive, R2, emails, prior publications and provider accounts may already contain independently collected copies. This rehearsal neither audits their real contents nor removes them.

### Owner moves in the private console

In `/spaces`, choose the account and space, then find the project by title and ID. Use **Next records** for later pages. Create a synthetic project with **Record type** set to **Project**. For an issue associated with a project the existing API accepts `POST records` with `kind` set to `issue` and `parent` set to its project ID. In the issue form, choose **Project on this page** to attach a new issue by ID. Leave **No project** selected for a standalone issue.

1. Select **Move project**. Choose another space by name and UUID. The picker returns spaces in this account where the signed-in owner has explicit admin access. Quarantined destinations are unavailable.
2. Choose **Preview move**. Review what stays and the direct issue count. Cancel, or choose **Confirm move**. A blocked preview lists the reasons and offers no confirmation. Check **Recent account activity** and the destination if the connection drops.
3. To reverse, preview a fresh move from the destination to the original space. Authorization and all blockers apply again. An intervening dependency or permission change can prevent reversal.

The API uses `GET destinations`, `POST previewMove` with `id` and `destination`, then `POST move` with the same fields, returned `checkpoint` and `approved: true` under the source space. Only a human account owner with space admin in both places qualifies. An agent key never qualifies. Each confirmation rechecks the project, issues, grants, location revisions and blockers under account and space locks. A changed preview or blocker returns 409. Missing authority returns 404. Checkpoints detect drift and confer no authority.

This moves the actual rows in one transaction, preserving IDs, text, parents, authors and timestamps. It updates protected location history and records a `project.move` event with actor, source, destination, project ID and issue count. Existing scoped detail URLs verify read permission in both the historical and current space and return `movedTo` where applicable. Writes never follow historical links. Free text is unchanged. Search, counts, lists and exports reflect the current location. Old scoped captures cannot restore a project into a former space while it resides elsewhere. Protect the location history with the full database backup.

The initial slice requires identical human memberships and roles, no agent grants and no recovery policy in either space. Only a human-created native root project with at most 49 direct human-created native issues qualifies. Imported and provider records, nested children, linked records, files, approvals and destination ID or project name conflicts block the move. Unrelated records stay put. No membership, key, connection, provider permission, legacy route or publication changes. Never remove protections just to get a green preview.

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
4. Run `npm ci`, `npm run typecheck`, `npm test`, `npm run build`, `npm run check:bundle` and `npm run test:e2e`. The browser test needs Chromium, PM_TEST_OPERATOR and PM_TEST_RUNTIME. Use a separately seeded disposable DATABASE_URL for legacy integration tests. Restrict all database URLs to local test services. Private integration tests skip without the opt-in URLs.
5. Before rollout, obtain owner sign-off for every mapping, account owner, retention period, publication, mail configuration and provider credential. Verify authentication, least privilege, cross-company denials, export sampling, log redaction and restore on isolated staging. Issue new keys per agent. Confirm client migration before retiring old board credentials. Old keys never gain private rights.
6. Back out by stopping issuance and ingestion, pausing each mapping, revoking grants and unsetting PRIVATE_SPACES_ENABLED and removing the private database binding. Keep private records in the isolated database. Never feed them into legacy fallback routes or public search. Rehearse restoring to an isolated database under a migration owner, verify RLS and counts, invalidate restored sessions and keys, and obtain approval before reconnecting. Keep encrypted backups and access logs restricted. Audit events are append-only for runtime. No automated retention purge or hard-delete endpoint ships. Decide legal holds, backup expiry and account deletion policy before real data.
7. On suspected compromise disable the principal, revoke all affected keys, invalidate sessions in the isolated database, pause provider connections, remove approved copies and review the event log. Rotate affected secrets through the operator, retest the denial matrix and reissue only approved grants. For upgrades recompile and diff the Better Auth schema, test expiry, rotation and logout, and rehearse rollback before changing pinned versions.
