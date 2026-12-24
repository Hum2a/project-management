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
| space_project_assignments | One private space at most for a project, composite account-space and account-project foreign keys; starts empty. Unlike categories, not many-to-many. There is no route or worker assigning a project in this phase. |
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

These paths are in the canonical endpoint catalog, onsite API/OpenAPI
and generated agent guide. There is no new space-switcher UI or private data
route in this phase. The old account/category/agent routes continue to behave
as before.

## Remaining independent implementation gates

1. Extend the shared principal contract with verified service principal/key
   binding, expiry/revocation and explicit per-key space/action scope; never
   turn a service key into a human session. Implement a space-scoped database
   context and restricted role policies for confidential resources. The
   current runtime RLS drift guard expects the canonical account policy;
   evolve that guard alongside the reviewed per-space policies, not by
   weakening account isolation.
2. Inventory and migrate every confidential/derived store and route: projects,
   issues/tickets, comments, attachments, docs, cross-resource links, search/
   facets/counts, analytics, pings/board/digests, archives and export,
   notifications, history and background jobs, provider source/credentials/
   webhook/replay, and content. Explicitly fence legacy account-wide paths
   from any migrated private records, even during rollback. No raw project
   assignment can be treated as private until that closure is verified.
3. Add scoped routes and human switch UI, space-admin delegation, no-member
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
