# Private company spaces — remaining rollout (issue #202)

This is a staged design and acceptance checklist, not a report that private
spaces have shipped. The current account model is a real RLS boundary.
Categories, project write restrictions and the three project-specific MCP
read tools do not create one. The generic MCP endpoint dispatcher checks
endpoint capabilities, not the selected project list: do not describe a
credential with that dispatcher as company-scoped. Explicit account-wide
operator credentials and scoped service principals need distinct contracts.

The current `mcp_credentials.project_ids` JSON array and `capabilities` JSON
array cannot distinguish an explicit project selection from the current
snapshot made by **Grant all access**, legacy conversion or the bulk grant
button. Inferring account-wide intent from the count of projects would be
wrong: a list covering every project today may have been explicitly selected,
and a new project changes that count. Operator-manifest grants are already
defined as explicit read-only lists.

An additive credential migration should therefore introduce an explicit
`scope_kind` (`legacy-unclassified`, `account-wide`, or `project-list`).
Existing database-issued keys first become `legacy-unclassified`; do not
backfill a wider grant or revoke a working key based on a guessed intent.
Inventory the legacy keys in owner-only settings and require a deliberate
decision for each, with effective scope displayed. New restricted keys must
deny generic account-wide dispatch unless a route has a reviewed way to
resolve the target to an authorized project before any data read/write.
An explicitly account-wide, owner-issued credential may retain the current
generic flow within its account and capabilities; use a distinct service
principal rather than forging a human session. Keep any compatibility
mode explicit and temporary, with no silent fallback once a restricted
credential has been classified.

No production schema, data, provider, credential or feature-flag changes are
part of this design update.

## Current implementation and remaining gates

| Surface | Present | Required before private spaces can be enabled |
| --- | --- | --- |
| Human sign-in | Better Auth magic link/OTP/Google; invitation and account membership | Independent space memberships; account admin without implicit content access; space switch with cancelled requests |
| Agent keys | Account-bound board and MCP credentials; individual lifecycle; explicit MCP project lists | Better Auth API Key plugin integration verified with Workers/Postgres; separate service principals; key action/space intersection and revocation; explicit account-wide vs restricted scopes |
| DB | Account RLS and transaction-local account context | Space IDs and same-account+space foreign keys on confidential and derived data; per-space policies; restricted runtime and job roles; two-tenant tests |
| Source connections | Account-specific encrypted connection configuration plus existing original-account sync | Explicit source-to-space mapping, provider credential approval; scoped webhook verification, replay and jobs |
| Public/discovery | Open health/docs/discovery; authenticated data API; explicitly public content route | Inventory/publication policy; verify no legacy alias, counts, cache, attachment or export reveals private records |
| Configuration | Existing account switcher and categories | Owner-controlled space assignment UI, scoped grant matrix, auditing, read-only redacted dry-run migration/rollback |

## Smallest safe sequence

1. **No behavior change: inventory and isolation drift guard.** Keep the
   catalog parity test. Classify each API catalog entry as public projection,
   account control-plane, space resource, delegated provider, or job. Inventory
   SQL tables, foreign keys, caches and derived surfaces, including all Content
   and analytics routes. An endpoint with unknown classification is a blocker
   for scoped access, not a default allow. The current catalog isolation check
   protects ordinary account mode while this work is underway.
2. **Additive inactive schema.** Introduce immutable `spaces`, explicit human
   memberships, service principals and grants, and audited source mappings.
   Establish composite account+space references. Keep legacy records outside
   any new private space until an approved mapping assigns them. Preserve
   current account behavior behind an off-by-default activation boundary; do
   not expose scoped routes until every underlying surface is ready.
3. **Shared authorization contract.** On a versioned route such as
   `/api/v2/accounts/:accountId/spaces/:spaceId/…`, resolve the authenticated
   identity server-side, require active account and space membership, intersect
   key permissions and provider/resource rules, and use a non-enumerating 404
   for invisible IDs. Use transaction-local account/space constraints and
   space-aware RLS rather than filtering a full-account response in JavaScript.
   Existing account-wide credentials stay clearly separate from new restricted
   credentials; a scoped credential cannot use legacy account-wide paths (or
   the generic MCP dispatcher) to widen its permissions. Never turn an
   arbitrary submitted agent string or key metadata into a human owner session.
4. **Migrate complete route families.** Start with projects/issues and their
   related comments and attachments, then dependent search/facets/counts,
   relations, pings/board/dialog, reports/analytics, content, exports, jobs,
   provider reads and sync. Require private cache keys to include the scope and
   visibility, return private no-store responses, and deny raw attachment
   downloads unless ownership was checked. Provider jobs receive only mapped
   sources; unknown mappings are quarantined.
5. **Human and agent lifecycle UI.** Use the existing account settings family
   and shared accessibility/motion patterns. An account admin can manage
   memberships without reading a space; a space admin can delegate only
   grants they hold. Keys are separately named, hashed and scoped, raw value
   shown once for new restricted keys, revocation immediate, audit metadata
   nonsecret. A private switch must reset/cancel old data and never fall back
   into an account-wide view. Preserve explicitly approved legacy key behavior
   until a separate migration/sunset decision, not by copying a key between
   people or silently widening a grant.
6. **Rehearse before rollout.** Generate a redacted dry-run mapping report with
   counts, unclassified records, duplicates and source ownership. Test the
   mapping twice on synthetic data and compare checksums. Test two companies,
   identical-looking IDs, owner without content membership, admin, reader,
   editor, ungranted user, revoked user/key, and one/multi-space service
   principals. Exercise real PostgreSQL through the restricted role, browser
   navigation/session switching, guessed IDs, cache/ETag behavior, relation
   edges, webhook/replay, files, export and publication. Reconcile onsite
   guide/OpenAPI with the implementation and keep legacy fallback closed for
   migrated private records.
7. **Owner rollout decision.** Back up, review exact migration checksums and
   tenant mapping in staging, explicitly approve provider and mail/OAuth
   configuration and credential issuance, and confirm the rollback path.
   Only after those decisions may production migration/activation proceed.
   Disabling a feature must never expose migrated private records to old
   account-wide routes.

## Completion evidence

Issue #202 remains open until each phase has reviewed code, exact PR/commit
and test-run evidence, full two-company browser-to-database rehearsal, the
inventory contains no unguarded routes, and docs describe actual behavior.
Production release and private-data cutover are separately authorized events.
