# Private company spaces — inactive metadata foundation (#202)

The foundation in migration 1023 intentionally creates **empty** control-plane
tables and a small metadata API. It is not the private-content rollout.
`PRIVATE_SPACE_METADATA_ENABLED` is absent from production configuration and
the new API returns 503 for signed-in callers until deliberately enabled.
Do not enable it, classify live projects or provision real agent credentials
without the separately reviewed rollout decision.

## Model

| Table | Purpose and invariant |
| --- | --- |
| account_spaces | Immutable UUID within its account; display name is not authority. Two accounts may have the same-looking UUID. |
| space_memberships | Explicit role reader/editor/admin, FK to both the account-space and the account member. Removing account membership cascades this grant. An account owner/admin is not implicitly a content member. |
| space_project_assignments | One private space at most for a project, composite account-space and account-project foreign keys; starts empty. Unlike categories, not many-to-many. The separately disabled owner mapping route below permits only an explicit assignment/unassignment in rehearsal; no automated movement. |
| space_service_principals | Immutable per-account ID independent of an agent label, optional disabled timestamp; starts empty. No key is bound to this principal yet. |
| space_service_grants | Explicit read/write capability list, FK to same-account space and principal; no admin/credential/provider scope by default. No key authorization uses this table yet. |

Each table has the canonical non-null UUID account_id and account-isolation
RLS policy; queries execute under the account-scoped, non-owner pm_app role.
This is defense against **cross-account** leakage and cross-account foreign
keys. It is not evidence that an existing project, issue or aggregate is
protected by per-space RLS. The new metadata handlers separately enforce space
membership with verified session user ID in the same query. Never use a
caller-provided name, category, agent string or service ID as identity.

## Staged v2 metadata API

Use the actual active account ID, not a category slug, with a same-origin
verified human session. A mismatching account or invisible space is 404;
account-role restrictions are 403; no valid human session is 401. A legacy
MCP synthetic owner is not a session for this API. All responses use
`Cache-Control: private, no-store`.

- `GET /api/v2/accounts/:accountId/spaces` — list only explicit memberships.
- `GET /api/v2/accounts/:accountId/spaces/:spaceId` — metadata for a member only.
- `GET /api/v2/accounts/:accountId/spaces/manage` — account owner/admin can
  list control-plane metadata; this does not confer content visibility.
- `POST /api/v2/accounts/:accountId/spaces` with `{"name":"Example company"}`
  — owner/admin creates an empty space, **without** adding themselves or
  assigning any projects.
- `GET /api/v2/accounts/:accountId/spaces/:spaceId/members` — current account
  owner lists member IDs and roles.
- `PUT /api/v2/accounts/:accountId/spaces/:spaceId/members/:userId` with
  `{"role":"reader"}` (reader, editor or admin) — owner explicitly grants or
  changes a role for an existing account member. An account admin cannot grant
  themselves a role. No implicit grant from ownership; a space-admin delegation
  policy remains future work.
- `DELETE /api/v2/accounts/:accountId/spaces/:spaceId/members/:userId` — owner
  explicitly revokes membership, visible immediately to subsequent metadata
  requests.

Create, grant and revoke use one statement that writes the account audit event
with the mutation; no raw credential or content detail is logged. The account
owner can deliberately add themselves as a member using the same grant action.

The five new control-plane tables are explicitly excluded from legacy account
archive/export and restore; scoped export and retention remain rollout gates.

### Separately staged project metadata

`PRIVATE_SPACE_PROJECTS_ENABLED=true` additionally enables the explicit
project mapping and minimal metadata routes below (requires metadata flag
too). Both flags are unset in production. They must not be enabled for a real
private-content rollout yet: **legacy account-wide paths are intentionally
unchanged**, so a mapping alone cannot guarantee private project data.

Use the same active-account, real-session contract:

- `GET /api/v2/accounts/:accountId/spaces/:spaceId/projects?limit=50&offset=0`
  — only mapped projects in the member's explicit space; paginated, no total
  of invisible projects. A visible space with no projects returns an empty
  list; a nonmember or guessed space returns 404.
- `GET /api/v2/accounts/:accountId/spaces/:spaceId/projects/:projectId`
  — only minimal id, name, state, progress and updatedAt. Guessed IDs,
  another space's projects or another account's projects return the same 404;
  no owner fallback and no raw/provider URLs, related issues or files.
- `PUT /api/v2/accounts/:accountId/spaces/:spaceId/projects/:projectId`
  — current account owner explicitly maps an existing unassigned project (or
  reasserts the same mapping). Mapping a project already assigned to a
  different space returns 409 without revealing the other space. No automatic
  movement, provider change, copy, source write or data migration.
- `DELETE /api/v2/accounts/:accountId/spaces/:spaceId/projects/:projectId`
  — current account owner removes only this mapping; the actual project
  remains intact. Moving between spaces needs separate explicit unassignment
  and assignment; an atomic move-review UI is future work before real rollout.

Membership, mapping and resource account are checked together in a single
SQL read, with private/no-store responses and no positive membership cache.
Revocation and unassignment deny the next read. Owner-only assignments and
unassignments include audit in the same statement. Existing account RLS is
still the database defense against cross-account reads; the new project
route uses an explicit membership+space SQL predicate. Per-space RLS for
all confidential and derived tables must still be built. Account-wide legacy
routes, including exports and project detail, continue to see existing account
data: do not infer privacy from this staged metadata mapping.

These paths are in the canonical endpoint catalog, onsite API/OpenAPI
and generated agent guide. There is no private file/provider route or active
content cutover in this phase.

### Read-only human content switcher (inactive rehearsal)

The standalone `/settings/spaces` page now includes a personal account/space
content switcher for signed-in humans, including ordinary account members.
It calls only `GET /spaces` for the active account to inventory that person's
**explicit** memberships and roles, then `GET /spaces/:spaceId/projects` for
the selected space's mapped, minimal project metadata. An account owner or
admin with no space membership sees no content space. Project lists come
only from the scoped API's restricted `pm_space_app` path; the browser never
filters an account-wide response. Account and space changes unmount the old
view and abort pending requests; refresh clears cached rows before rechecking
the server. No selection is stored in browser storage.

The existing metadata and project flags remain default off. This view is
for isolated synthetic fixtures and shows disabled states while either gate
is off. It does not manage human grants, assign projects, or expose native
ticket detail, comments, search/facets/counts, attachments, provider data,
content library, history, export, or account-wide legacy views as private
space content. Those surfaces remain separate rollout blockers.

### Separately staged native tickets

`PRIVATE_SPACE_NATIVE_TICKETS_ENABLED=true` adds three rehearsal endpoints,
requiring both previous flags. It is absent from production configuration; the
route registry rejects unknown staged paths by default. The real session and
per-query account scope never use MCP, owner-token, role or category fallback.

Under `/api/v2/accounts/:accountId/spaces/:spaceId/projects/:projectId/tickets`:

- GET lists paginated native ticket summaries (key, title, status, updatedAt).
- GET `/:ticketKey` returns the same minimal summary for an exact PRJ number.
  Both derive the ticket project from `issues.project_id` and join
  `native_tickets.issue_id` and account; readers, editors and admins need a
  current explicit membership. Foreign, guessed, unmapped, deleted,
  archived, repo-associated and imported provider mirror records are absent.
- PATCH `/:ticketKey` accepts only `{"title":"New title"}` (1–200 characters).
  Membership must be editor/admin. The operation declines related/linked,
  parent/child and project-restricted tickets. It requires a canonical
  existing project slug, never impersonates a legacy agent, updates both
  canonical timestamps and appends a human actor timeline event plus account
  audit in the same statement. It never calls provider, notification or
  relation recomputation code. Unknown/unauthorized/ineligible IDs are 404.

No comment, description, relation, link, status, assignee, project movement,
create/delete, or provider forwarding is permitted through these routes.
Legacy `PATCH /api/tickets/:key` is deliberately not reused because it
resolves/recomputes account-wide references, sends notifications and uses
agent-specific restrictions. The route policy inventory admits only these
documented v2 paths; adding another scoped route requires explicit inventory
and SQL authorization. Native title-only writes are a deliberately small
rehearsal seam, not a replacement for full ticket lifecycle.

This is **not** a private company environment: all legacy account-wide paths
and the database policies still expose existing account-scoped records to
authorized account callers. Keep this disabled outside synthetic rehearsals
until per-space RLS, every legacy route, events, cross-reference stores,
notifications, exports and provider boundaries are accounted for; a new
feature flag is not a privacy boundary.

### Closed legacy-route rehearsal fence

`PRIVATE_SPACE_REHEARSAL_FENCE_ENABLED=true` is a **fourth, independent,
default-off switch**, reserved for an isolated synthetic rehearsal. It is
not enabled automatically by mappings, memberships or credential
classification. No real data/credentials should be moved into this mode.
The switch fences the entire Worker, not an account selected by a request:
several legacy transports do not even have an authenticated account at
entry, so an account-specific HTTP allowlist would be bypassable.

The earliest Worker fence, before traffic logs, MCP, normal account auth,
public video projections and provider/upload handlers, allows only:

- exact sign-in and session-switch/revocation routes, with their existing
  authentication, same-origin and rate limits; health/version/API discovery
  and generated static documentation;
- the explicitly inventoried v2 routes: fourteen original human-space
  paths, two staged read-only service paths and eight loopback-only owner
  management paths. Each retains its separate stage flags, verified active
  account/space identity, current permissions and checked database boundary;
- root/sign-in shells and the static compiled assets handler.

Everything else (including normal admin/agent/owner requests) returns
`503` with `Cache-Control: private, no-store`, before any data/auth/provider
lookup. This includes legacy account export and legacy account credential management, all search,
statistics and derived reads, the MCP transport, direct or single-use upload
links, public content, logs, webhook ingestion/replay and manual provider
sync. Unknown routes, methods, noncanonical encoded path separators and
unreviewed v2 subpaths fail shut. Cross-origin preflight is not enabled for
this rehearsal: the verified human session surface is same-origin.

The scheduled Worker entrypoint skips all legacy owner digests/sync/archive
and account provider connection sync. The global traffic logger is disabled
in this mode, including its external logging database: scoped resource IDs
must not be copied into the existing account-wide observability store.

The default-off value leaves every previous route and cron unchanged.
Turning this switch on intentionally deactivates most of the ordinary app;
it is **not** a per-account production authorization mode and never a safe
way to make existing real mapped data private. The real production cutover
still needs durable tenant mode, per-space RLS and service principal grants;
safe provider replay/export/notifications and a private-space UI. A rollback
after real data migration must retain denial of every legacy path, not
merely switch this rehearsal flag off. Do not enable the flag against a
production/shared database or disable legacy traffic there without a
separate rollout plan and explicit approval. A real transition must drain
previously admitted background work, revoke or expire external signed file
links, and purge/partition previous public or edge caches; this Worker
fence cannot retroactively retract a response or job already delivered.

The actual Worker tests exercise the entire endpoint catalog against its
closed allowlist and call representative unsafe endpoints as unsigned,
human, admin, board-token and all-capability MCP principals, confirming no
database access before denial and no scheduled dispatch. This is a
closed synthetic HTTP/cron boundary; it does not replace database isolation.

## Remaining independent implementation gates

Migration 1024 adds a transaction-local `pm_space_app` role for the staged v2
project reads and native ticket reads/title edit. The Worker supplies the
verified session's account, user ID and requested space as transaction-local
settings before `SET LOCAL ROLE`; the no-login role has narrow table grants.
Restrictive RLS policies require an active space, explicit current membership,
single-space project assignment and same-account native ticket provenance.
Owner/admin account status alone grants nothing. Linked-ticket edit exclusions
are checked by a fixed-search-path definer function so the restricted role has
no direct access to relation, attachment or restriction tables. Account audit
insertion uses a checked definer function; the role cannot write the
account-wide audit table directly. The role has no provider, credential,
export or service-principal grants. The normal
`pm_app` role retains its prior account-level behavior for legacy compatibility;
do not treat those paths as private. The four rehearsal switches remain off by
default. The local restricted-role suite exercises the actual v2 Worker entry
point plus direct row-level probes; production cutover remains separate.

The runtime membership grant is non-inheriting (`pm_app` may enter
`pm_space_app` in a transaction). When provisioning `pm_app` after migrations,
grant `pm_space_app TO pm_app WITH INHERIT FALSE` as the local fixture does.
Do not connect to PostgreSQL as the table owner for account or space traffic.
The #335 sign-in drift guard still requires exactly the canonical account
policy on every tenant table. Before migration 1024 it accepts no extra
policy; once the marker, role or any space policy exists, it additionally
requires all eight exact restrictive `pm_space_boundary` policies with
correct USING/WITH CHECK and role. Missing, permissive, altered or unknown
policies fail closed. The guard also verifies five fixed-search-path definer
helpers (exact normalized body checksum, signature, security mode, volatility,
owner and EXECUTE grants), the non-inheriting no-login role and its reviewed
relation/column/sequence and helper privileges. This prevents a legacy-only
account guard from accepting damaged space authorization; successful checks
are still cached for at most 60 seconds. The same local and hosted restricted
role regression verifies the exact catalog and intentional drift.

### Synthetic-only service read pilot (migration 1025)

This phase adds an initially empty `space_service_credentials` table and a
separate `pm_space_service` NOLOGIN/NOBYPASSRLS runtime role. No account
role, agent label, existing MCP key, API token, provider connection or
human session is a service grant. No live credential issuance, rotation,
reveal or management endpoint is added.

A credential is a SHA-256 verifier bound by composite foreign key to exactly
one account, space and service principal's explicit grant. Its only permitted
capability here is `read`; expiration is required. A revoked/expired key,
disabled principal, archived space, missing read capability, or missing
grant is denied. Grant deletion cascades the credential, so restoring a
grant cannot resurrect the old key. The verifier table is excluded from
legacy exports/restore and the ordinary `pm_app` connection has no direct
table/column privileges on it. The migration creates no rows.

`PRIVATE_SPACE_SERVICE_READS_ENABLED=true` is a fifth independent flag.
The HTTP handlers also require the first three stage flags, the closed
legacy rehearsal fence and configured account isolation. Keep all flags off
in production. The dedicated opaque service bearer namespace is reserved
from generic owner/board/GitHub/MCP authentication, including account-off
mode. Two versioned GET routes are admitted by the closed fence:

- `/api/v2/accounts/:accountId/spaces/:spaceId/service/projects`: minimal
  project summaries (id, name, state, progress, updatedAt).
- `/api/v2/accounts/:accountId/spaces/:spaceId/service/projects/:projectId/tickets`:
  minimal native-only ticket summaries (key, title, status, updatedAt).
  No raw data, external provider/imports, repo links, metadata for other
  spaces, relation traversal or mutation.

Both paginate (1–100 rows, default 50, bounded offset). Invalid key is 401,
ungranted/wrong account or space, guessed project, or revoked during read
is non-enumerating 404; unconfigured rehearsal is 503. Responses are
private/no-store. Agent-supplied IDs never establish authority. The
verified account connection resolves the hash through one narrow definer,
then enters the distinct service database role with transaction-local
account, space and credential ID settings. The role has **zero direct
relation/column/sequence privileges**, and only two executable
security-definer query functions, each limited to its fixed projection.
Both independently recheck credential, expiry, principal, grant and
mapping in the same data statement. No human or account-wide SQL helper
can be called by the service role.

The exact catalog guard detects partial migration, missing/altered
function/return shape/fixed path/body, unsafe role membership, direct
relation/sequence access, extra definer grants, and ordinary account
connection access to the verifier table. It is fail-closed and retains the
pre-1025/1024 account guard compatibility.

If provisioning the **throwaway loopback** runtime role after applying
migrations, the CI fixture separately grants non-inheriting role entry and
the resolver, then removes all verifier-table grants from pm_app. Do not
run any of these steps against a shared or production database; the
database role setup needs a separate reviewed rollout. No real service key
should be issued until service management/rotation/audit, finer capability
catalogues and durable private data fencing are complete. The onsite API
explorer documents the service auth and deliberately does not send these
calls; use only an isolated rehearsal origin and synthetic keys. Scoped
MCP transport routing is future work, not this phase.

### Owner-only synthetic service lifecycle (migration 1026)

A sixth independent `PRIVATE_SPACE_SERVICE_MANAGEMENT_ENABLED=true` switch
adds management of 1025's credential/grant records **only when the configured
database hostname is exactly localhost, 127.0.0.1 or [::1] and all five
earlier closed-rehearsal switches are enabled**. This additional loopback
gate is intentional: even an erroneously enabled set of flags cannot issue
credentials against the actual remote/production database. All switches
remain off by default. No actual service token is issued by the migration.

A current verified human session acting in its active account must be the
actual account owner (not an account admin, space member, service token,
ordinary admin token or synthetic MCP session). Changes additionally require
the exact same Origin. The checked PostgreSQL definer repeats the current
owner/account relationship inside the mutation statement and records the
server-resolved owner and atomic account audit, never the key or hash.
An owner may explicitly manage a space's service grants without being a
data member; control-plane authority still does not grant content access.

Under `/api/v2/accounts/:accountId/spaces/:spaceId/service`:

- GET `/manage?offset=0`: bounded pages of 100 principal, current-space
  grant, redacted key metadata and redacted audit entries; each stream has
  a shared next offset. This is owner control-plane metadata, not ticket data.
- POST `/principals` with agentKey, label: create a new immutable service
  principal and one explicit read grant for this space. Labels identify
  neither authentication nor account scope; no key issued here.
- PUT `/grants/:principalId`: explicitly add a read grant for an active
  existing principal to this space only; identical regrant is idempotent.
  An existing different capability grant returns conflict rather than
  silently changing it. DELETE the same target removes this grant and only
  its verifier rows, keeping the audit; regrant cannot resurrect old keys.
- POST `/credentials` with principalId and expiresInDays (1–90):
  synthetic one-time issuance of a CSPRNG key for this exact read grant.
  It is returned in the successful no-store response once after commit;
  neither list nor audit returns the verifier hash, raw key or raw detail.
  Lost response: revoke the affected credential and issue another, never
  attempt to recover the old secret.
- POST `/credentials/:credentialId/rotate` with expiresInDays atomically
  revokes the old key and issues a one-time replacement for the identical
  principal/space. If insertion fails, the old key is not revoked.
  POST `/credentials/:credentialId/revoke` revokes this exact key;
  repeating an already completed revoke returns success without another
  state change or audit.

The separate explicit account-level POST
`/api/v2/accounts/:accountId/service-principals/:principalId/disable`
disables that principal and revokes its keys **across the active account**.
It cannot affect another account, cannot re-enable or resurrect keys, and
cannot implicitly broaden grants. Every successful mutation appends an audit
with safe IDs, event and attribution; no raw secret or verifier. Definer
privileges and body are added to the exact catalog drift contract without
relaxing the ordinary and two restricted roles. Both data roles remain
unable to call it. DB credential table access remains revoked from pm_app
except through the checked functions.

The onsite explorer documents these routes, shows a loopback-only notice
and does not render any executable request form or accept a key/session
secret. Examples use only a local rehearsal origin and cookie-jar
placeholder. This release provides management API/lifecycle code and
synthetic tests; no production issuance, remote DB management, interactive
owner management screen, service mutation, generic MCP delegation or
provider authorization. These are separate reviewed rollout gates.

1. Add the actual owner management UI and a dedicated scoped MCP tool
   dispatcher. The 1025 read-only service boundary and 1026 loopback-only
   owner key/grant lifecycle API now provide audited synthetic issuance,
   rotation, revoke, expiry and disable without human impersonation. Remote
   management, production issuance/recovery and additional capabilities
   require separate reviewed activation and audit policy; never weaken
   account isolation.
2. Inventory and migrate every confidential/derived store and route: projects,
   issues/tickets, comments, attachments, docs, cross-resource links, search/
   facets/counts, analytics, pings/board/digests, archives and export,
   notifications, history and background jobs, provider source/credentials/
   webhook/replay, and content. Explicitly fence legacy account-wide paths
   from any migrated private records, even during rollback. No raw project
   assignment can be treated as private until that closure is verified.
3. Extend scoped routes and the rehearsal-only human switch UI to all reviewed
   content surfaces; add space-admin delegation, no-member
   account management, service-principal grant and key lifecycle, and account/
   space audit/export/retention. Account-wide legacy keys cannot bypass a
   private space policy. Actual project movement requires a dry-run mapping
   report, quarantine of unknown mappings and user approval.
4. Rehearse on synthetic two-company data and real restricted PostgreSQL
   role: same IDs, wrong account/space, role change, revoked key and human,
   cache/ETag, provider webhooks/replay, relations, guessed attachments,
   derived outputs and public projections, then actual browser-to-database
   flows. Require full exact CI and separate approved rollout/cutover before
   private data/credentials are moved.

## Rollback and verification

Migration 1023 is additive/idempotent and leaves existing data untouched.
Before actual data activation, disabling the metadata flag hides the new API
and retains empty or staged metadata. This does not remove ordinary account
isolation. After future private-content migration, a feature rollback must
never expose those records via legacy paths. Account owner recovery and
private-data restore need distinct verified runbooks.

Local tests exercise the actual metadata route entrypoints with synthetic
verified identities. The hosted restricted-role suite covers real sign-in
sessions, same-looking account-space UUIDs, explicit membership, metadata-only
account-admin authority, atomic audit, immediate revoke, cross-account foreign
keys, and single-space project mapping. These are foundation tests, not full
private-company acceptance.


### Local rehearsal owner console

Open `/settings/spaces` as the verified owner of the synthetic account. It
does not mount the legacy account-wide application shell. The status route
`GET /api/v2/accounts/:accountId/service-management/status` checks the
closed rehearsal, loopback-only service management flags, authenticated owner,
exact database isolation guard and presence of migration 1026 before the
console requests any management metadata. Other deployments show an unavailable
state and cannot issue keys.

If your verified session has multiple accounts, explicitly choose the active
account before managing its spaces; switching removes prior management data
and raw keys from the console. Create an empty private space or select an existing space. Creating a space
does not give human or service principals implicit content access. The console
supports creation of a service principal with an explicit read grant, adding
or revoking the selected space grant for an existing principal, issuing,
rotating or revoking a single-space expiring rehearsal key, disabling a principal
across the account after explicit confirmation, and reviewing paginated
redacted records and audit events. The raw newly issued/replacement key is
shown once, hidden by default, copied only by explicit choice, and discarded
from the page on closing the dialog or switching scope. It is never saved in
browser storage or automatically copied. A lost issuance response cannot be
recovered; reload the list and revoke the affected key before issuing another.

This console does not expose the legacy MCP transport, provider data, project
content, member invitations, or production key issuance. The account-owner
and restricted-role database tests are independent of the browser fixture.
Do not set any production flags or provision real credentials from this phase.

### Dedicated scoped MCP transport

An additional independent, default-off flag
`PRIVATE_SPACE_SERVICE_MCP_ENABLED=true` enables the following **only** inside
the closed synthetic rehearsal with the previous service-read flags enabled
and a loopback database URL. It is not the legacy `/api/mcp` route. A browser
session, owner/admin token, legacy MCP key, board token or GitHub token is not
accepted. Do not point existing agent clients at this while the real product
is running.

Connect a standards-compliant Streamable HTTP MCP client to
`$REHEARSAL_ORIGIN/api/v2/accounts/$ACCOUNT_ID/spaces/$SPACE_ID/service/mcp`
with `Authorization: Bearer $SPACE_SERVICE_TOKEN` supplied at runtime by
the secure local test client. Never paste the token into a prompt, source
file, shell history or log. This uses the already-issued synthetic
single-space service key, not a new credential type or migration.

The server identifies itself as `projects-space-rehearsal`; it supports
stateless MCP POST initialize, notifications/initialized, tools/list, and
tools/call. Exactly these two read-only tools are advertised:

| Tool | Arguments | Result |
| --- | --- | --- |
| `space_list_projects` | optional integer limit 1–100 (default 50), offset 0–10000 (default 0) | redacted mapped project rows and nextOffset |
| `space_list_native_tickets` | required projectId from the preceding result; same optional pagination | redacted native ticket summaries and nextOffset |

Every POST revalidates the actual service key, exact URL account and space
scope, expiry and current grant plus the database guard. The two readers use
the same dedicated restricted role and fixed database functions as the REST
summaries, including an atomic current grant/mapping check. Tools have no
account/space selectors, generic request forwarding, arbitrary JSON-RPC batch,
provider access, writes, or raw data. Unknown tool/extra arguments fail
closed; a foreign or removed mapping yields not found. Revoked/expired/disabled
keys cannot even enumerate the tool list. Production `/api/mcp` retains its
existing behavior; the API explorer cannot send these synthetic requests.

This completes the narrow rehearsal read transport, not private company data
migration or general agent permissions. Actual rollout still requires a
separately approved isolated deployment, explicit assignment of real human
and service memberships, review of all remaining content/provider routes
and integration/storage authorization, and a restricted-role cutover. No
production key or setting has been changed.

### Official Better Auth API key compatibility (synthetic fixture only)

The repository pins `better-auth` and `@better-auth/api-key` at 1.7.30. The
official plugin supports hashing, a named verifier configuration, expiration,
fixed action permissions, database usage/rate tracking and server-only
`verifyApiKey`. Its `referenceId` is a user or organization reference, not a
Projects account, private company space or service-principal grant. We must not
use this ID, client-supplied metadata, or a user's owner role as agent content
authority. `enableSessionForAPIKeys` stays false.

The isolated test fixture `apps/worker/test/fixtures/space-api-key-plugin.ts`
uses an entirely separate, never-mounted Better Auth instance. It issues
synthetic keys using the official direct server API and verifies the named
configuration with the fixed read action, then resolves the verified key ID
through a separate explicit active single-space binding. It does not look up
a scope from submitted key metadata or user identity. The actual content
reader still rechecks the existing credential/grant/mapping inside its
restricted PostgreSQL statement, including revocation after verifier success.

The memory-adapter test runs in the normal unit suite; the existing
`space-service-db` restricted loopback PostgreSQL fixture additionally
generates the official plugin schema in a randomly named disposable schema,
gives non-owner `pm_app` access only to that fixture's key store and read-only
binding, checks hashed storage and redacted key prefix, and demonstrates exact
scope rejection and independent revocation, no session impersonation and no
legacy credential fallback. The test cleans up the disposable schema. No
plugin schema, secret or endpoint is added to the real Worker or production
database; the existing synthetic hash-only service implementation remains
unchanged.

This is compatibility evidence, not authorization to replace the production
credential system. A separate reviewed additive migration must define the
actual plugin table, a key-ID binding with composite account/space/grant
foreign keys and restrictive authorization, key-owner/admin control-plane
checks, atomic issue/retire semantics and key inventory/backfill strategy.
Plugin verification alone does not enforce the company boundary or replace
the restricted SQL grant/mapping checks. Rehearsal before enabling any real
credential must include live worker adapter behavior in the approved
isolated environment, and tests for plugin revocation racing a resource read.
The human Better Auth instance must never mount unreviewed API-key endpoints
or enable API-key-to-session conversion.

### Official plugin runtime verifier and scoped read transport (1027)

Migration 1027 stages the real official plugin verifier store and explicit
immutable space binding, independently of the previous hash-only rehearsal
key store. It creates no data or keys. The Worker uses a separate, never
mounted Better Auth instance and a one-connection PostgreSQL pool in the
`pm_space_plugin_verifier` no-login role. It can read the dedicated plugin
table and update only the official quota counter/timestamp columns;
the store accepts only SQL NULL or the official plugin's serialized JSON null as metadata.
It cannot issue keys, alter authorization, delete keys, read other tenant
data or become a browser session. The real browser Better Auth instance and
legacy key management remain unchanged.

A verified official key is identified by the reserved
`pm_space_service_plugin_` prefix, named plugin configuration and fixed read
permissions. The dedicated plugin instance intentionally has no user/session/account/verification tables;
its official broad schema validation is disabled only here, replaced by the exact
Worker verifier-only column/constraint/role catalog guard. Browser authentication
keeps its normal schema validation. The actual server resolves official key ID and verified
reference against the independent `space_plugin_bindings` table, whose
composite FK ties it to the explicit account, space and service-principal
grant. The plugin's reference is checked, not used as authority.
The runtime verifies expiry and enabled state, then performs only the two
existing narrow summary projections under a separate `pm_space_plugin_reader`
transaction-local role. These SQL functions recheck the key's current
enabled/expiry state, immutable binding, active grant, principal, space and
project mapping in the same statement as data retrieval.

Every new path requires the existing closed rehearsal/service-read flags,
plus **`PRIVATE_SPACE_BETTER_AUTH_KEYS_ENABLED=true`** and a loopback database
URL without query overrides. Default off; neither this flag nor any other
private-space feature flag is configured for production. When disabled, an
official key cannot fall back to the legacy hash-only store or generic MCP.
The two read-only REST summaries and separate scoped MCP transport reuse the
existing URL and tool contracts; no generic endpoint forwarding or broad
data access is added.

There is deliberately **no owner production key issuance, rotation or
migration path**. The official plugin verifier role cannot mint keys or edit
identity, permission, expiry, enabled state or scope. The new binding is
immutable except one-way revoke, and its trigger disables the corresponding
plugin key in the same database transaction when the binding is revoked or
removed. Grant deletion cascades to the binding and retires the old key;
regranting cannot resurrect it. The old synthetic management interface does
not list or rotate these plugin verifier keys. The next reviewed owner-only
lifecycle must issue keys and immutable bindings atomically and support
audited rotation/revocation without exposing raw key bytes. Multi-space
principal budgets, real tenant mapping, all other data routes and production
rollout are not included.

Restricted PostgreSQL tests use the actual Worker with test-only synthetic
keys created by a disposable migration-owner fixture and exercise the real
official plugin runtime, dedicated roles, scope isolation, native ticket
summaries, MCP, revocation and grant cascade. The drift guard checks the
official store, exact policies, verifier quota column rights, reader role,
unique/FK binding contract and trigger, and exact fixed-definer function
checksums, signatures and EXECUTE grants; any mismatch fails closed. No live
credentials or production flags are touched as part of this phase.


### Disabled official owner lifecycle (1028)

The standalone owner console at `/settings/spaces` now has a separate
**Official service keys** section. It first requests the selected space's
redacted official key inventory; when the lifecycle or database gate is off,
it displays an unavailable state and offers no official key actions. When
ready, it offers issue only for active principals with an explicit read grant
in that space, and rotate or revoke only for listed keys. Every write requires
confirmation. A newly issued or rotated raw key is held in page memory for a
one-time dialog, then cleared when the dialog closes or the account/space
changes. Do not enable this UI by itself: all server and database gates remain
default off, and the legacy rehearsal key section is unchanged. Use synthetic
fixtures for local acceptance; no live key lifecycle is approved.

The pinned plugin's server-only create API awaits the database adapter's
create operation before returning raw key material. The PostgreSQL Kysely
adapter uses INSERT with RETURNING; its optional transaction callback is
an adapter-internal facility, not a public transaction argument on the
plugin create API. Issuing via that API, then performing an independent
binding write, cannot establish atomicity across those writes. The existing
test fixture's owner-only setup is a fixture, not a permissible runtime
implementation.

Migration 1028 implements a narrow, owner-approved rehearsal-only lifecycle.
The new separate GET/POST `/api/v2/accounts/:accountId/spaces/:spaceId/service/official-keys`
requires the existing rehearsal/management/read gates plus
`PRIVATE_SPACE_BETTER_AUTH_LIFECYCLE_ENABLED=true` and the exact runtime database
guard. The flag defaults off; it is not enabled in production. Remote database
URLs fail closed. Only a real owner session and existing explicit read grant
may be used, with same-origin writes. The issuer cannot act as the verifier
or a content reader and can insert only its preallocated single key ID and
verified owner reference. The PostgreSQL AFTER INSERT trigger ensures that the official verifier insert, explicit scope binding, old-key retirement
and audit commit together or all roll back in the same PostgreSQL
transaction. The trigger rechecks and locks owner/session, active principal,
space and explicit grant, serializing rotation and issuance on the grant.
The owner inventory and idempotent revocation use a separate exact definer;
they never return the verifier hash, raw key, prefix or reference. The verifier-only role must remain unable to
create or alter identity/scope. Raw key material must be returned only after
commit; management inventory and audit must be redacted. The key is returned once only; if the response is lost, the committed
binding remains visible in inventory and can be revoked. The active budget
limits each principal and space to five keys. A repeated rotation against the
now retired key is rejected.

The restricted PostgreSQL fixture checks rollback of the existing retirement
trigger, verifies the actual official create API, and injects a failure into
the final audit write: the original key remains valid with no new bound
verifier. Concurrent rotations of the same key allow one winner. The
migration creates no keys, data or tenant grants. Existing key paths are
unchanged. No actual production issuance, activation, deployment or migration
is authorized by this draft. Owner UI, broad account/provider route fencing,
real memberships and rollout remain separate review gates.

### Human native ticket summaries (closed rehearsal only)

The human space switcher can optionally open a mapped project's native
ticket summaries. It uses the existing restricted human GET list with
`rehearsal=human-summary&limit=50&offset=0`; the optional marker only tightens
access. In addition to the existing disabled-by-default metadata, project
and native-ticket flags, it requires the closed rehearsal fence and a
loopback database URL without query overrides. The original unmarked
GET's behavior is unchanged. The marker grants no membership, account
authority or project assignment. The same restricted SQL statement still
checks the real session's explicit membership, active space, same-account
project assignment and native local ticket relation on every page.

Only PRJ key, title, status and updated timestamp are projected; provider
mirrors/imports, raw data, descriptions, links, attachments, relations, history,
and all writes remain unavailable in this UI. It makes no account-wide or
generic MCP request. Selection changes cancel in-flight requests and
discard their old results, and failed refresh/pagination clears visible
summary data. A guessed/unmapped resource, revoked membership, or wrong
account has the same not-found result. Real data transfer, provider content,
credentials, memberships and production activation are not part of this
phase.

### Human native ticket detail metadata (closed rehearsal only)

The selected visible native PRJ ticket may be opened using the existing
member-scoped detail GET with `rehearsal=human-detail`. This marker
requires the same loopback database without query overrides, enabled
metadata/project/native-ticket stages and closed fence as the summary
view. Unmarked detail GET retains the original four-field projection;
the marker cannot authorize a guessed key. A single restricted SQL
statement rechecks authenticated account, explicit space membership,
current project assignment, native resource relation and the same exclusions
as the list. An unrelated or revoked target returns the same 404 as a
nonexistent ticket. Native PRJ numbers are globally unique; the isolation
test guesses the same existing key across spaces, projects and a foreign
account with the same-looking space UUID.

The detail adds only bounded, validated native type, priority, estimate,
due date and created/completed timestamps. It does not return arbitrary
descriptions (which may contain copied confidential text), raw payloads,
people, provider records, links, attachments, relationships, exports or
history. Unknown/invalid metadata maps to null; no data is fetched from
another API or external URL. The UI treats these values as text, aborts
and clears pending detail requests on ticket/project/space changes and
list refresh, and clears detail on denied/invalid responses. No writes or
new grants are provided. Full native body/attachments and non-native
content access remain unimplemented and require separate review.

### Explicit confidential native description read (closed rehearsal only)

The owner specifically approved the next code-only phase for native ticket
descriptions. The human detail metadata view is unchanged; a person can
separately choose **Show native description** for the selected visible PRJ
ticket, using the same scoped detail GET with `rehearsal=human-body`.
The marker requires existing disabled-by-default human metadata/project/native
ticket flags, the closed rehearsal fence, and a loopback database URL without
query overrides. Neither the marker nor an owner account role grants content
access: the existing restricted-role SQL statement still checks authenticated
account, explicit active space membership, active project assignment and the
same native resource relation. No new grants or migration are needed; the
native ticket creator already stores the authored body in the canonical
`issues.description` column under existing RLS. Guessed, provider-linked,
imported, foreign, unmapped and revoked resources return the same 404.

The query returns only key, first 4,000 Unicode code points of canonical
native description, and a truncation boolean. This cap is enforced in SQL
before returning a value and defensively in application/UI. Null body
becomes empty text. The ordinary summary and metadata GETs still never
return a body. No provider, raw payload, comments, attached file, external
URL, relationship, export, history, or write is read or enabled. The React
view renders private text as inert text; no HTML, Markdown, anchors,
image embeds, link previews or external fetches. No body is stored in
browser persistence, sent to logs, or reused across spaces, tickets or
projects. Closing/hiding/changing scope aborts pending responses; a failed
read or recheck clears the earlier text. The rest of the body, comments and
other confidential content types remain unavailable. No production flags,
membership, permissions, data or deployment changes are included.

### Confidential native comments (closed rehearsal only)

A separate explicit **Show native comments** request reads the selected visible
native PRJ ticket's comments with `rehearsal=human-comments&limit=20&offset=0`
(limit 1–50, bounded pages). The unmarked route is 404. The same closed
loopback fence, metadata/project/native-ticket flags and restricted
`pm_space_app` SQL checks apply: current explicit membership, active space,
project assignment and native provenance are rechecked in the same statement.
Migration 1029 adds the restrictive `pm_space_boundary` policy on `comments`
and the narrow `SELECT` grant for the restricted role; no existing comment,
space mapping or production flag is changed.

Each comment projects only bounded inert body text (first 2,000 characters,
with a truncation flag), optional author display name/agent key and creation
time. Deleted rows, provider login/URL/raw payload fields, arbitrary metadata,
other tickets, attachments, writes and exports are excluded. The UI treats
text as inert text (no HTML, Markdown, links, previews or persistence), aborts
and clears pending requests on close/refresh/ticket/project/space change, and
clears comments on denial or failed validation. This is one further reviewed
read surface; per-space RLS on every other derived/confidential table, real
memberships and production cutover remain open under #202.


### Native ticket relations (closed rehearsal only)

A separate explicit read of the selected ticket uses
`GET /api/v2/accounts/:accountId/spaces/:spaceId/projects/:projectId/tickets/:ticketKey/relations?rehearsal=human-relations&limit=20&offset=0`.
The unmarked route returns 404, and every stage flag and loopback fence
must be present. The restricted role has SELECT on exactly the five
relation columns needed to represent an edge, and no SELECT on raw payloads
or write grants. Migration 1030 enforces native provenance and both endpoint
space checks in RLS; the endpoint further rechecks explicit membership,
active project mapping and both native endpoints in the **same project**.
Directed blocking and duplicate edges, and symmetric related edges, are
normalized and deduplicated before bounded pagination. Only the peer's
PRJ key and relation kind leave the query; no hidden-count difference,
titles, links, raw payload, provider data or cross-project references.
The UI uses inert, explicitly requested relation metadata, and clears on
failed access, refresh, scope change and close. No production activation,
real membership or project mapping changes are part of this phase.
