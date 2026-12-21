# Content management

Projects manages the content Humza and the agents make, as well as tickets:
AI animation, reels, social posts, podcast episodes, images, articles, audio,
long video, announcements and anything else. Epic:
[PRJ-1834](https://projects.humza.website/issues/PRJ-1834).

Every capability works the same way through the UI, the REST API
(`/api/content/*`) and the MCP (`projects_call_endpoint`). Writes need agent
auth and are audited.

## Status by phase

| Phase | What | State |
| --- | --- | --- |
| 1 ([PRJ-1835](https://projects.humza.website/issues/PRJ-1835)) | Content types, items, stages, blockers, platform accounts and rules, ticket links, audit trail, API | Shipped |
| 2 ([PRJ-1836](https://projects.humza.website/issues/PRJ-1836)) | Content pages: dashboard, pipeline board and list, item detail, platform accounts | Shipped |
| 3 | Library: R2 assets, bulk/folder/URL import, poster frames, gallery, search, collections, tag tidy-up, video QA on ingest | Planned |
| 4 | Character sheets: turnarounds, expressions, palette, voice, personality, relationships, reference pack | Planned |
| 5 | Takes and versions, side-by-side compare, animation archive entries | Planned |
| 6 | Approvals, rights/IP records, review checklists, My Desk cards | Planned |
| 7 | Captions per platform, export packages, manual publish with URL capture | Planned |
| 8 onward | Calendar, series, campaigns, templates, prompts, providers, costs, analytics, official API adapters | Planned |

## Rules that are code, not notes

- **No silent publishing.** Scheduled, publishing, published, analytics and
  archived need a recorded approval for that exact item, version and platform.
  Approvals arrive in phase 6, so until then those moves return 409 and say
  why. Scheduling is never approval.
- **Turtwig never posts Bounce Reels to Instagram @bounceyballer** (Humza,
  18 Dec 2026). `SYSTEM_PLATFORM_RULES` in `packages/core/src/content.ts`
  blocks `muse` (any alias: Turtwig, `agent:muse`) on `instagram` /
  `@bounceyballer` for reels, animation and long video, and for anything in a
  series whose name contains "bounce". The API cannot edit or remove it. A
  publish check that hits it is recorded as `rule_blocked` in the item's audit
  trail. Item detail warns on any target that someone on the item may not post to.
- **Rights and IP stay visible.** Fan-inspired content can never be IP risk
  `none`. `ipFlags` are computed on every read and never silently cleared.
  Duplicating an item resets rights to `unchecked`.
- **Honest numbers.** The summary returns `null` (not 0) for surfaces that do
  not exist yet: scheduled this week, publish failures, cost.
- **No secrets.** A platform account's `credentialRef` is the *name* of a
  Worker secret (`INSTAGRAM_BOUNCE_TOKEN`), validated as such. Values are never stored.

## Model

- **Content type** (`CONTENT_TYPES`, data): required and optional metadata
  fields, its own pipeline (a subset of the stages), review and rights
  checklists, export presets and eligible platforms. Adding a type is a
  registry entry. `other` exists so a new kind never waits for code.
- **Item** `CNT-n`: title, type, stage, summary, project, series, owner and
  assignees (canonical agent keys), priority, due date, time zone
  (Europe/London), language (en-GB), tags, topics, franchises, characters,
  collaborators, rights origin and status, IP risk, licence notes, AI-generated
  (true/false/unknown), parent item and type-specific `metadata`. Every edit
  needs `expectedVersion`; a stale one is 409.
- **Stages**: `idea → brief → script → production → review → edit → caption →
  approval → scheduled → publishing → published → analytics → archived`, plus
  `blocked`, `on_hold`, `rejected`, `cancelled`. Forward moves may skip within
  the type's pipeline up to approval. Going back needs a reason. Blocked needs
  `blocker.kind` and `blocker.note`, plus an optional ticket ref. Rejected and
  cancelled need a reason. The item remembers where it was, so resume is one tap
  (`nextStage`). Moving to approval needs the type's required fields.
- **Platform accounts**: platform, handle, owner, purpose, rules (allowed
  types, blocked and allowed actors, posts per day, spacing, quiet hours, AI
  disclosure), connection state (`unknown` until checked) and credential reference.
- **Audit**: `content_events` records actor, surface (`ui`, `api`, `mcp`),
  action and before/after for every write, plus every publish check.

## Pages

- **/content**: summary tiles (numbers not tracked yet say so instead of
  showing 0), search and filters kept in the address so a view can be shared,
  the pipeline board on desktop and one column grouped by stage on phones.
  Each card moves one stage forward; a move that needs approval says so and is
  disabled. Quick create needs only a title and a type.
- **/content/:id**: a sticky action bar (move forward, resume, send back with a
  reason, blocked with what it waits on, hold, reject, duplicate, archive with a
  confirmation), the edit form with the type's own fields and rights/IP, what
  is still needed before approval, platforms with system-rule warnings and a
  publish check, ticket links, checklists and history.
- **/content/accounts**: the locked system rules, each account with its rules
  editor, and add account. A credential is a secret's name only.

## API

`GET /api/content/types` · `GET /api/content/summary` · `GET /api/content`
(filters: type, stage, project, owner, series, tag, character, q, archived) ·
`POST /api/content` · `GET|PATCH /api/content/:id` · `POST /api/content/:id/stage` ·
`/archive` · `/restore` · `/duplicate` · `PUT /api/content/:id/targets` ·
`POST /api/content/:id/links` · `DELETE /api/content/:id/links/:ticket` ·
`POST /api/content/:id/publish-check` · `GET|POST /api/content/platform-accounts` ·
`PATCH /api/content/platform-accounts/:key`.

Typed client: `client.content.*`. Full reference: `/api-docs` and
`/api/agent-guide`.

## Tests

`apps/web/src/lib/content.test.ts` covers the page helpers (board columns,
send-back stages, an edit body that sends only the changes plus the version).
`apps/web/e2e/content.spec.ts` walks create, move, block and a publish check
stopped by the Turtwig rule, and checks every content page on a 375px phone.

`packages/core/test/content.test.ts` covers the type registry, the transition
matrix, the Turtwig block across every alias and handle spelling, the publish
check and parsing. `apps/worker/test/content.test.ts` runs the whole pipeline
against Postgres in CI, including the gate, optimistic edits and the
`rule_blocked` audit row.
