# ADR 202 · Account and space isolation

Status: isolated rehearsal. The owner must approve any rollout. [Local database and bootstrap](../apps/worker/private-db/README.md) · [Worker entry](../apps/worker/src/private/index.ts) · [Onsite guide source](../apps/worker/src/private/contract.ts).

## Trust boundary

Use a dedicated PostgreSQL database, a fixed origin, and a separate migration owner. The existing archive credentials never select this database. The Worker intercepts /api/v2/ before legacy CORS, logging, handlers or asset fallback. /spaces renders outside the public shell. Its reads use fetch with no-store and bypass the dashboard cache. Unmounting a space aborts reads. Sign-out invalidates the session and signals other tabs. Use a dedicated origin and verify host-level request logging and backup restrictions before enabling confidential work. The current legacy archive can contain public copies of provider material. Inventory it separately before rollout.

Better Auth 1.7.30 handles hashed email codes, session issuance, expiry and sign-out. The server calls selected APIs directly. There is no generic auth handler, OAuth callback, password-reset surface or unmanaged API-key endpoint. The only new identity path requires access to the invited mailbox. A code expires after five minutes and allows three attempts. The cookie lasts up to eight hours, uses HttpOnly and SameSite Strict, and requires Secure outside local HTTP tests. Browser POSTs require exact Origin and JSON. The app rejects mixed cookies and bearer credentials. A login code, cookie or raw key must never be sent to support.

The account is the ownership boundary. Space membership is the human content gate. An account admin can invite members, create spaces and agents and stop agents and keys. Only owners issue or rotate keys, grant elevated account roles and remove people. An owner cannot remove themselves. Account admins can assign reader/editor only in spaces they administer. Owners may assign explicit space membership. New spaces include the creator as space admin. Invitations expire in 48 hours and are consumed atomically. Cancel pending invitations separately.

The service identity is an account-scoped agent UUID. The official API Key plugin stores hashes. Verification creates no browser session. An active binding intersects agent, key, space and action rows under composite foreign keys. Removing an agent grant cascades to the matching key permissions. Keys expire after 30 days. Rotation copies existing grants and shortens the previous validity window to at most five minutes. Use immediate revoke on compromise. Separate keys for environment and task carry independent grants. Environment and task labels are descriptive. Events record the initiating user or principal, credential ID, operation, target and time. The account audit route returns the latest 100 events.

| Actor | Capabilities |
|---|---|
| Unauthenticated visitor | Guide, schema, explicitly approved summary copies, sign-in initiation and verification |
| Account member with no space | Account identity and invitations |
| Reader | Space records, counts, search, downloads, engineering queue and private proposal submission |
| Editor | Reader plus create records and links |
| Space admin | Editor plus exports, source reads, replay, pause, publication and proposal review |
| Agent | Only granted read, write, queue, propose, export and source actions. Proposals also require queue. |
| Import role | Local batch insert and comparison of mapped imported issues |

## Route and derived-surface inventory

The legacy route catalog in packages/core/src/api-catalog.ts lists individual paths, aliases and methods. Its parity test verifies the existing Worker routes. The private contract test checks catalog groups against this matrix. Private resources use the account and space segments of /api/v2/accounts/{company}/spaces/{space}/. All mapped record kinds carry both IDs. Database RLS forces transaction-local context on records, links, connections, receipts and approvals. Account control tables use explicit predicates and separate permissions. The Worker rejects an elevated runtime. End the transaction before releasing a connection.

| Legacy family | Private equivalent and exclusions |
|---|---|
| `Discovery`, `Reference` | /api/v2/guide, /api/v2/openapi.json and /spaces. Public summaries have their own table with only slug and approved text. No shared saved views or global notifications. |
| `Issues`, `Tickets`, `Projects` | records, detail, links, download and export. Issue, project, comment, document, history and inline text attachment rows. Composite same-space parents and edges. No external attachment URL or public bucket. |
| `Search`, `Analytics` | search and counts apply the same visibility predicate as detail. The public autocomplete, charts, calendar, feeds, AI, history replay, digests and archive jobs cannot query the private database. There is no private AI or scheduled digest runner. |
| `Agents`, `Board`, `Pings`, `Dialog` | Account agent controls, scoped board rows, directed ping, notification and receipt rows. The author and recipient see directed records. Queue entries are separately approved, private proposals go only to admins. No public inbox mirror. |
| `Operations`, `Sync`, `Webhooks` | source, receipts, replay, pause and signed hooks. Reads require an explicit deployment mapping and an active DB connection. Existing crons, GitHub review automation, Linear archive and replay jobs use their own legacy database only. |

GET records, search, export return at most 50 records and an opaque next value passed as after. Export requires its own action. Use GET detail?id=… for a single scoped ID. POST records accepts title, body and optionally kind, parent or recipient. For a directed row use human: followed by the Better Auth user ID or agent: followed by the agent UUID. POST queue takes a separately curated title, body and approved=true. POST proposals uses its queue ID as parent. Never paste source or customer material into an engineering queue. POST publish takes id, approved=true and a manually vetted summary. Only the new public summaries endpoint exposes that copy. POST withdraw deletes that projection. A public copy can be retained by third parties.

### Provider rehearsal

The operator creates a paused connections row in an explicitly scoped transaction. PRIVATE_SOURCES is a JSON array of entries with company, space, id (connection UUID), provider (github or linear), scope (lowercase owner/repo or Linear URL key), upstream (immutable repository or organization ID as a string), and binding (unique uppercase suffix). PRIVATE_TOKEN_ and PRIVATE_HOOK_ plus that suffix select independent Worker secrets. A deployment reviewer must check unique scope, destination, minimum provider permissions, hook ownership and revocation. Enable only after pairing. Never reuse archive secrets. Missing or duplicate mappings fail closed.

POST hooks/{company}/{space}/{connection} under /api/v2 verifies the body signature and upstream ID before recording only a fingerprint and external issue identifier. Linear deliveries also require a fresh timestamp. Manual replay rechecks the active binding and makes a fresh scoped provider read. GitHub checks use the observed PR head. Pause blocks subsequent reads and deliveries. Private scheduled imports, outbound writes, arbitrary URLs, binary attachments and external object storage are unavailable in this phase.

## Rehearsal and cutover

1. Run the standalone SQL scripts on a fresh local database. Keep the public test database separate. Verify the runtime role has no role memberships and cannot alter tables. Check no-context reads and rollback on a reused connection. Configure the mail test binding only for synthetic addresses.
2. Inventory each legacy table, attachment, export, cache, search document, archive object, email and agent integration. Assign an accountable owner and disposition. Treat unresolved and multiply mapped items as quarantined. Never infer a company from a display label.
3. Prepare local JSON arrays of at most 100 issue rows. Fields are company, space, source, id, title, body and disposition (approved or exclude). Run `node scripts/private-backfill.mjs FILE COMPANY_UUID SPACE_UUID SOURCE` with PM_TEST_IMPORT on loopback. The dry run reports counts only. Review exclusions and conflicts. Add `--apply-local` only to rehearse a classified synthetic batch. Rerun and verify inserted=0 and matched=eligible. SHA-256 checks compare stored content and input. A conflict aborts the apply transaction. Unknown rows stay out. No automatic publication.
4. Run `npm ci`, `npm run typecheck`, `npm test`, `npm run build`, `npm run check:bundle` and `npm run test:e2e`. The browser test needs Chromium, PM_TEST_OPERATOR and PM_TEST_RUNTIME. Use a separately seeded disposable DATABASE_URL for legacy integration tests. Restrict all database URLs to local test services. Private integration tests skip without the opt-in URLs.
5. Before rollout, obtain owner sign-off for every mapping, account owner, retention period, publication, mail configuration and provider credential. Verify authentication, least privilege, cross-company denials, export sampling, log redaction and restore on isolated staging. Issue new keys per agent. Confirm client migration before retiring old board credentials. Old keys never gain private rights.
6. Back out by stopping issuance and ingestion, pausing each mapping, revoking grants and disabling PRIVATE_DATABASE_URL. Keep private records in the isolated database. Never feed them into legacy fallback routes or public search. Rehearse restoring to an isolated database under a migration owner, verify RLS and counts, invalidate restored sessions and keys, and obtain approval before reconnecting. Keep encrypted backups and access logs restricted. Audit events are append-only for runtime. No automated retention purge or hard-delete endpoint ships. Decide legal holds, backup expiry and account deletion policy before real data.
7. On suspected compromise disable the principal, revoke all affected keys, invalidate sessions in the isolated database, pause provider connections, remove approved copies and review the event log. Rotate affected secrets through the operator, retest the denial matrix and reissue only approved grants. For upgrades recompile and diff the Better Auth schema, test expiry, rotation and logout, and rehearse rollback before changing pinned versions.
