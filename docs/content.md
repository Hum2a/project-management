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
| 3 ([PRJ-1837](https://projects.humza.website/issues/PRJ-1837)) | Library: file, folder and link import, gallery and list, playback, search and filters, versions, collections, tag tidy-up, frame-rate and rights flags | Shipped |
| 4 ([PRJ-1838](https://projects.humza.website/issues/PRJ-1838)) | Character sheets: turnarounds, expressions, palette, voice, personality, relationships, reference pack | Shipped |
| 5 ([PRJ-1839](https://projects.humza.website/issues/PRJ-1839)) | Takes compare (side by side, keep / maybe / reject, choose with a reason) and finished work (the animation archive and the story behind each piece) | Shipped |
| 6 ([PRJ-1840](https://projects.humza.website/issues/PRJ-1840)) | Approvals per platform and version, review and rights checklists, rights/IP records, Humza's IP decisions, My Desk card | Shipped |
| 7 | Captions per platform, export packages, manual publish with URL capture | Shipped ([PRJ-1841](https://projects.humza.website/issues/PRJ-1841)) |
| 8 | Calendar, series, campaigns, templates, planned post dates | Shipped ([PRJ-1842](https://projects.humza.website/issues/PRJ-1842)) |
| 9 | Prompt library, provider registry, costs and budgets | Shipped ([PRJ-1846](https://projects.humza.website/issues/PRJ-1846)) |
| 10 | Analytics: numbers per post, typed in by hand | Shipped ([PRJ-1847](https://projects.humza.website/issues/PRJ-1847)) |
| — | Agent uploads: chunked, resumable, manifest import | Shipped ([PRJ-1848](https://projects.humza.website/issues/PRJ-1848)) |
| 11 | Content health checks (tables, pipeline, planning, accounts, budgets, storage); the Projects connector is the API adapter | Shipped ([PRJ-1834](https://projects.humza.website/issues/PRJ-1834)) |

## Rules that are code, not notes

- **No silent publishing.** Scheduled needs a live approval for the item's
  current content version on every platform it goes to. Publishing,
  published, analytics and archived are never reached by moving the stage:
  each platform is published by hand (phase 7), which checks again. Only a
  person signed in to Projects can approve; agents get 403 and the refusal is
  audited. Scheduling is never approval.
- **Approvals are for one exact version.** `contentVersion` bumps only when
  what gets published changes (title, type, summary, details, characters,
  franchises, AI generated, language, where it comes from). That makes earlier
  approvals and checklist ticks stale. Stage moves and owner or tag edits do not.
- **Video approvals name one file** whose frame rate was measured on that file
  and meets the type's export minimum (60 fps for reels). A claimed frame rate
  is not enough.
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

## Library

The library (`/content/library`) holds animations, takes, character sheets,
references and anything else made or used, as `ASSET-n`.

- **Importing is never blocked on details.** Drop files or a whole folder, pick
  files, or paste a link. A title comes from the filename or link, and the kind
  from the file type. Everything else can be filled in later. Importing the same
  file or link twice is allowed; the result names the earlier copies.
- **Storage is honest about what is set up.** With an R2 bucket bound
  (`ARCHIVE`), files up to about 95 MB go to R2. Without one, which is the case
  in production today, files up to 5 MB are kept in Postgres under a 250 MB
  library quota, and anything larger is imported as a link. Binding R2 is
  Humza's call (infrastructure, free tier).
- **Links are stored, never fetched.** Only https, with no credentials and no
  private hosts. The Worker never downloads from them, so it cannot be used to
  scrape a platform.
- **Files are served safely.** Responses use `nosniff` and a sandboxed CSP.
  Only images, video and audio show inline (never SVG), and R2 supports byte
  ranges so video can seek. Exports and backups leave the file bytes out.
- **Versions.** Adding a new version makes it current; any version can be made
  current again. At most one per family is final. Older versions stay.
- **Frame rate is flagged, never assumed.** A video shows "frame rate not
  checked on the actual file" until someone records a measured fps *and how it
  was measured* (for example ffprobe on the exported file). The library records
  who checked it. Under 24 fps is flagged as laggy, and a claim that disagrees
  with the measurement is flagged. The browser reads duration and size on
  import; it never guesses fps.
- **Rights and IP** use the same fields and warnings as content items.
  Fan-inspired files can never be IP risk none.
- **Two-way links.** Setting a content item on an asset lists the asset on the
  item page, and the item page links back to the library filtered to it.
- **Collections** are hand-picked sets. Tags can be renamed or merged across
  the library and content items in one go.

## Characters

`/content/characters` lists one sheet per character (CHAR-n), with a cover
image, the palette and how many things are left to check. A sheet needs only a
name; everything else is optional.

- **Reference images are library files in slots**: four turnaround views
  (front, three-quarter, side, back), then expressions, poses and outfits (each
  needs a label, like "angry"), palette and other. One image per turnaround
  view and one main image. Adding a file to a sheet tags it with the character,
  so the library finds it.
- **Palette** colours (name and hex, copied with a click), **look**,
  **personality**, **voice** and **relationships** (friend, rival, family and so
  on) sit on the sheet.
- **Rename cascades.** Renaming a character renames them on every library file
  and content item that names them, and the history says how many changed.
  One live sheet per name; an archived sheet keeps its name free.
- **Reference pack** (`GET /api/content/characters/:id/pack`, or "Copy
  reference pack") gives the sheet plus absolute links to the *current* version
  of every live reference. Older takes and archived files are left out and
  listed with the reason. `ready` is true only when there is at least one
  reference, nothing was left out and nothing needs checking; the plain-text
  version pastes straight into a generator prompt.
- **Flags stay until resolved**: no references, missing turnaround views,
  fan-inspired or franchise-based characters (an IP decision is needed before
  publishing), high IP risk and blocked rights. Fan-inspired characters can never
  be IP risk none.

## Takes and finished work

**Compare takes** (`/content/library/:id/takes`, or "Compare takes" on any file
with more than one version) shows the takes of one shot side by side, with
"Play together" for videos and a table of length, size, frame rate, file
size, maker, cost and things to check, with the rows that differ highlighted.

- Each take gets a verdict, **keep**, **maybe** or **reject**, and a note.
  Rejecting never deletes or hides the file.
- **Choose this take** asks *why it wins*. The winner becomes the current
  version (and the final one if ticked), is marked keep, and the reason is kept.
- **Finished work** (`/content/archive`) lists every final, live file with its
  content item, how many takes were tried and the reason, filterable by year,
  series and character. An entry keeps the story: the prompt, every take with
  its verdict and note, what was chosen and why, the characters' sheets and
  the history of the whole family.

## Approvals and rights

The item page has three cards:

- **Checklists**: the type's review and rights lines as tick boxes. A tick
  counts for the current content version only. After a content edit it shows
  "Checked on an earlier version: check again".
- **Approvals**: one row per platform account, with **Approve**, **Ask for
  changes** or **Reject** (the last two need a note) and **Withdraw**. Before
  anyone can approve, the item must be waiting for approval, its checklists
  finished, its rights cleared and, for fan-inspired or high-risk work, Humza
  must have recorded an IP decision that says allow. The card lists whatever
  is still missing. Withdrawing needs a reason and is open to agents too,
  because it can only stop a post. History keeps every decision.
- **Rights records**: licences, permissions, original-work declarations,
  takedowns and Humza's IP decisions (allow or deny with a reason, person
  only), with holder, terms, evidence link and end date. Expired and withdrawn
  records stay listed and stop counting.

**My Desk** shows "Content waiting for approval" on Humza's desk: each item
waiting, and which platforms still need a decision.

## Publishing

Projects never posts to a platform. The **Publishing** card on the item page
has one row per platform account:

- **Write caption**: text, title, hashtags, alt text and the platform's
  AI-generated label. Each platform's limits are checked (X 280 characters,
  Threads 500, Instagram 2,200 and 30 hashtags, YouTube needs a title of at
  most 100, Reddit 300, and so on; the table is `CAPTION_LIMITS` in
  `packages/core/src/content-publishing.ts`). Problems are shown, and the
  caption still saves. AI-generated work must have the label on. A caption is
  part of what gets published, so changing it raises the content version:
  earlier approvals and checklist ticks go stale.
- **Export package**: the approved file (with its measured frame rate), the
  caption as you paste it, the title, alt text, AI label and who approved it,
  as copyable text. It says "Do not post yet" and why while anything is
  missing.
- **I posted it**: after posting by hand, paste the live post's link. It must
  be an https link on that platform's own site. Recording needs a live
  approval for this exact content version and account, passes every platform
  rule (Turtwig on Instagram @bounceyballer gets 403 and a `rule_blocked`
  audit entry) and a caption with no problems. There is one record per item,
  account and version: sending the same link again returns the first record,
  and a different link is refused. Once every platform has a post the item
  moves to Published.

## Planning

**Content > Planning** (`/content/plan`) has four parts:

- **Calendar**: one month at a time (Previous, This month, Next). Each day lists items due,
  posts planned per platform, posts made (with a link) and series whose next piece is due.
- **Series**: a regular show, with the days between pieces. Each one shows its items, how many
  are published, the last post, when the next piece is due and whether it is late. Renaming a
  series renames it on its items too.
- **Campaigns**: a push of several pieces towards one goal, with dates and a progress bar
  (published out of the rest; rejected and cancelled work is not counted). Open one to add or
  remove items by id.
- **Templates**: a starting point for new items: type, summary, series, tags, platforms and draft
  captions per platform. **Use** asks for a title and opens the new item.

On an item, the Publishing card has **Planned for** on each platform not yet posted. A planned
date is a plan only. It never approves, schedules or posts: Scheduled still needs a recorded
approval, and posting still needs the manual publish record.

## Prompts and costs

**Content > Prompts and costs** (`/content/costs`) has three parts:

- **Prompt library**: prompts worth keeping, by kind (video, image, voice, music, text), with
  tags, a provider and a model. Changing the wording saves a new version and keeps the old ones.
  Search covers titles, wording and tags. **Copy** puts the wording on the clipboard.
- **Providers**: each AI or tool provider, its plan and the *name* of the Worker secret that holds
  its key, like `KLING_API_KEY`. The key itself is set with `wrangler secret put` and never goes
  into Projects: anything that looks like a key or token, in a prompt, a note or the secret name,
  is refused.
- **This month**: money already spent, by provider, with the latest entries. Recording a cost is
  bookkeeping and spends nothing.

Free tier only unless Humza approves spend. A new provider is free with no budget. Making a
provider paid, or raising its monthly budget, needs a person signed in to Projects; agents get
403. Lowering a budget or going back to free is open to anyone. Spend over the budget, or any spend
on a free-only provider, is recorded and flagged on the provider and in the reply, never hidden.

## Agent uploads

An MCP call cannot carry a file, so agents upload in three steps:

1. **Start** over MCP: `POST /api/content/library/manifest` with up to 50 files (or
   `POST /api/content/library/uploads` for one). Each entry gives `filename`, `sizeBytes` and
   `sha256`, plus any library metadata (title, kind, role, characters, franchises, rights, series,
   `width`, `height`, `durationSeconds`, `fps` with `fpsMethod`), a `collection` and a
   `characterSheet` (`{ "character": "CHAR-2" }`).
2. **Send** each 5 MiB part straight to its single-use link:
   `split -b 5242880 -d -a 3 file part-` then `curl -X PUT --data-binary @part-000 <link for part 1>`.
   Every part is exactly 5 MiB except the last. A part can be sent again.
3. **Finish** over MCP: `POST /api/content/library/uploads/UPL-n/complete`. The stored file's size
   and SHA-256 are checked first; a mismatch adds nothing and discards the parts.

A file whose SHA-256 the library already holds comes back as a **duplicate** with its ASSET id and
is not stored again. It is still added to the character sheet and collection given.

Running the same manifest again is safe. Finished files come back as duplicates, and open uploads
come back as **resumed**, with fresh links for only the parts still missing.

Links work for 24 hours and are stored only as a hash. The traffic log records the route, never the
link. Files can be up to 500 MB (R2's free tier holds 10 GB in all).

## Analytics

**Content > Analytics** (`/content/analytics`) shows how posts did over the last 30 days, 90 days
or year: posts, views, engagement (likes, comments, shares and saves per view), top posts, and
totals by platform, series and type.

The numbers are read off each platform's own dashboard and typed in. Nothing is scraped and no
platform API is called. **Posts that need numbers** lists every post in the period with none yet;
**Add numbers** takes views, likes, comments, shares, saves and followers gained.

Numbers can only be recorded for a platform once the post itself is recorded, so every number
belongs to a real, approved post. One snapshot per post per day: a later one that day replaces
it, and earlier days stay as history. A number nobody typed in shows as a dash, never as zero.
Each recording is audited on the item.

## Health checks

The `/health` page includes six read-only **Content** checks:

- **Content tables** — every content phase table exists after migrations. Missing tables are red.
- **Content pipeline** — live items by stage, waiting for approval, due within a week, overdue items, overdue planned posts, failed publishing targets, and publication integrity (posts without a matching approved version, targets marked published without a URL, and targets marked published without a publish record). Integrity problems and failed targets are red; overdue items or planned posts are amber.
- **Content planning** — series with a cadence that are late, and open campaigns past their end date with work remaining. Either is amber.
- **Content platform accounts** — connection states and credential secret names that are not configured in the Worker environment (names only; values are never returned). An account in error is red; a missing credential secret name is amber.
- **Content providers & budgets** — this month's recorded spend against provider budgets, free-only spend, providers at 80% or more of budget, and provider credential secret names missing from the Worker environment (names only). Spending on a free-only provider or going over budget is red; 80%+ or a missing credential secret name is amber.
- **Content uploads & library storage** — chunked upload states and expired open upload links, library assets by storage (live and archived), Postgres quota use (including archived files) and whether the R2 `ARCHIVE` binding is present. Quota exhaustion is red; 80%+ quota, expired open uploads or R2-stored assets without a binding are amber.

They never change content, publish anything, spend money or call platform APIs. Results persist like all other health checks and work through the REST API, MCP connector (`read` to list, `write` to run) and `/health` UI.

## API publishing adapter

The **Projects connector** is the API adapter: its REST endpoints and MCP `projects_call_endpoint` expose every content operation, including health checks. Projects still never posts to a platform or scrapes one. After an approved post is made by hand or through a platform's official API, the connector records it with `POST /api/content/:id/publish` (platform account, post URL, optional posted time/note). The same approval-for-this-version, caption and system-rule checks apply, and the connector needs the `write` capability to make that call. No direct platform API adapter is enabled without a supported official API and owner credentials, and any such adapter must keep the approval gate first.

## Caption rules

Each platform account can carry its own caption rules, set in its rules
(`PATCH /api/content/platform-accounts/:key`). A caption that breaks one cannot be exported or
recorded as posted, and the publishing view lists exactly what to fix:

- `forbiddenWords`: names or words kept out of public text (caption, title, alt text and hashtags),
  matched as whole words in any case. For Moonpost, `["Humza", "Stef"]`.
- `keywordFirst`: the caption opens with a plain keyword, not an emoji, hashtag, mention or link.
- `hashtagCount`: exactly this many hashtags (5 for Moonpost), or null for no rule.
- `fanDisclaimer`: text the caption must include whenever the item's IP risk is not `none`.

The AI label rule (`aiDisclosureRequired`) and the Bounce system rule are unchanged.

## Generation approval

Generating an animation costs money, so a person confirms it first. Until then an animation cannot
move into **Generation or production**, or skip past it. On the item page the next-stage button
reads **Approve generation and start**: one tap records the confirmation and moves the item on.

Agents get 403 from `POST /api/content/:id/generation-approval` and should ask instead. The
confirmation covers the current content version (with an optional `budgetPence` and `note`), so a
changed brief or script needs a fresh one. Sending an item back to production for a retake is never
gated.

## Public videos

`GET /api/public/content/videos` lists published videos for public sites such as
moonpost.humza.website. It needs no sign-in, is read-only and is cached for five minutes. Filter with
`?account=moonpostframes` (handle or key) and `?series=`.

Only items with a recorded post appear, and every recorded post was approved for that exact version.
Each post comes with its link and, for YouTube, Instagram and TikTok, an embed link. Any account's
`forbiddenWords` are removed from titles and series.

## API

`GET /api/content/types` · `GET /api/content/summary` · `GET /api/content`
(filters: type, stage, project, owner, series, tag, character, q, archived) ·
`POST /api/content` · `GET|PATCH /api/content/:id` · `POST /api/content/:id/stage` ·
`/archive` · `/restore` · `/duplicate` · `PUT /api/content/:id/targets` ·
`POST /api/content/:id/links` · `DELETE /api/content/:id/links/:ticket` ·
`POST /api/content/:id/publish-check` · `GET|POST /api/content/platform-accounts` ·
`PATCH /api/content/platform-accounts/:key`.

Library: `GET|POST /api/content/library` (filters: q, kind, tag, character,
series, collection, item, role, current, archived) ·
`POST /api/content/library/upload` (multipart: `file` plus optional `meta` JSON) ·
`GET|PATCH /api/content/library/:id` · `GET /api/content/library/:id/file` ·
`POST /api/content/library/:id/current` · `/final` · `/archive` · `/restore` ·
`GET|POST /api/content/collections` · `PUT /api/content/collections/:id/assets`
(replace with `assets`, or `add` and `remove`) · `POST /api/content/tags/rename`.

Takes: `GET /api/content/library/:id/takes` · `POST /api/content/library/:id/review`
(verdict keep, maybe, reject or null, and/or note) · `POST /api/content/library/:id/choose`
(reason, optional final) · `GET /api/content/archive` (filters: year, series, character, q)
· `GET /api/content/archive/:id` (404 with a reason until the file is final).

Approvals: `GET /api/content/approvals` (the queue) · `GET /api/content/:id/approvals` ·
`POST /api/content/:id/approvals` (platformAccount, decision, note, assetId, expectedVersion =
the contentVersion you looked at; person only) · `POST /api/content/:id/approvals/:approval/revoke`
(reason) · `PUT /api/content/:id/checks` (list, label, checked) · `GET|POST /api/content/rights`
(filters: item, asset, kind, revoked) · `POST /api/content/rights/:id/revoke` (reason).

Publishing: `GET /api/content/:id/publishing` · `PUT /api/content/:id/captions/:account`
(text, title, hashtags, altText, aiLabel) · `GET /api/content/:id/package/:account` ·
`POST /api/content/:id/publish` (platformAccount, postUrl, optional postedAt and note).

Planning: `GET /api/content/calendar` (from, to; at most 92 days) ·
`PUT /api/content/:id/targets/:account/plan` (plannedAt or null) · `GET|POST /api/content/series` ·
`GET|PATCH /api/content/series/:id` (id or name) · `GET|POST /api/content/campaigns` ·
`GET|PATCH /api/content/campaigns/:id` · `PUT /api/content/campaigns/:id/items` (add, remove) ·
`GET|POST /api/content/templates` · `PATCH /api/content/templates/:id` ·
`POST /api/content/templates/:id/use` (title, optional dueAt, owner, projectId, summary).

Agent uploads: `POST /api/content/library/manifest` · `POST /api/content/library/uploads` ·
`GET /api/content/library/uploads/:id` · `POST /api/content/library/uploads/:id/complete` ·
`POST /api/content/library/uploads/:id/cancel` · `PUT /api/content/uploads/:token/parts/:part` (raw
bytes, authorised by the link).

Analytics: `GET /api/content/analytics` (from, to; default the last 30 days, at most a year) ·
`GET /api/content/:id/analytics` · `PUT /api/content/:id/metrics/:account` (views, likes, comments,
shares, saves, followersGained, watchSeconds, capturedOn, note).

Prompts and costs: `GET|POST /api/content/prompts` (q, kind, archived) · `GET|PATCH /api/content/prompts/:id`
(versions and costs) · `GET|POST /api/content/providers` · `PATCH /api/content/providers/:key` (paid or a
higher budget: a person only) · `GET /api/content/costs` (from, to, provider, item; at most a year) ·
`POST /api/content/costs` (provider, amountPence, spentOn, itemId, assetId, promptId, note).

Characters: `GET|POST /api/content/characters` (filters: q, series, archived) ·
`GET|PATCH /api/content/characters/:id` (id, number or exact name) ·
`PUT /api/content/characters/:id/references` · `GET /api/content/characters/:id/pack` ·
`POST /api/content/characters/:id/archive` · `/restore`.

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

Library: `packages/core/test/content-library.test.ts` (storage choice, link
checks, frame-rate flags, parsing), `apps/worker/test/content-library.test.ts`
(import by link, base64 and multipart, served bytes, duplicates, versions,
final, measured fps, optimistic edits, collections, tag rename, two-way item
links, archive and audit, all against Postgres in CI),
`apps/web/src/lib/content-library.test.ts` and
`apps/web/e2e/content-library.spec.ts` (upload, an oversized file refused
before sending, link import, filters, versions, final, the frame-rate check,
collections, the item link, and a 375px phone).

Characters: `packages/core/test/content-characters.test.ts` (sheet parsing,
reference rules, flags, the pack), `apps/worker/test/content-characters.test.ts`
(create, duplicate names, slots and labels, the pack skipping older takes,
lookup by name, optimistic edits, rename across files and items, archive and
history, against Postgres in CI), `apps/web/src/lib/content-characters.test.ts`
and `apps/web/e2e/content-characters.spec.ts` (sheet, slots, pack, rename,
archive, 375px phone).

Takes: `packages/core/test/content-takes.test.ts` (review and choice parsing,
compare rows, archive filters, the story), `apps/worker/test/content-takes.test.ts`
(reviews merge and audit, choosing needs a reason and makes the take current and
final, archive list, facets and entry, archived takes cannot be chosen, against
Postgres in CI), `apps/web/src/lib/content-takes.test.ts` and
`apps/web/e2e/content-takes.spec.ts` (compare, verdicts, notes, choose, finished
work, 375px phone).

Approvals: `packages/core/test/content-approvals.test.ts` (parsing, ticks per
version, per-platform status including stale and withdrawn, the approval gate
with the frame-rate rule, the publish check with IP decisions and the Turtwig
rule still winning), `apps/worker/test/content-approvals.test.ts` (agents
refused and audited, checklists, the scheduling gate, a publish check that
passes only with a live approval, an edit making it stale, withdrawing, and
rights records, against Postgres in CI), `apps/web/src/lib/content-approvals.test.ts`
and `apps/web/e2e/content-approvals.spec.ts` (tick, ask for changes, history,
a rights record, a 375px phone, and no publish call).

Publishing: `packages/core/test/content-publishing.test.ts` (platform limits,
hashtags, the AI label, post links, the export package),
`apps/worker/test/content-publishing.test.ts` (captions raise the version, no
post without approval, link checks, one record per version, Published), and
`apps/web/e2e/content-publishing.spec.ts` (caption, package, refused post, 375px).
Prompts and costs: `packages/core/test/content-costs.test.ts` (keys refused, provider secret names,
who may allow spend, costs, budgets), `apps/worker/test/content-costs.test.ts` (versions, agents
refused a budget, flagged spend), `apps/web/src/lib/content-costs.test.ts` and
`apps/web/e2e/content-costs.spec.ts` (versions, a refused budget, a flagged cost, 375px).
Analytics: `packages/core/test/content-analytics.test.ts` (snapshots, engagement, newest per post,
totals without invented zeros, ranges), `apps/worker/test/content-analytics.test.ts` (refused before
the post is recorded, one snapshot a day, overview and needs-numbers),
`apps/web/src/lib/content-analytics.test.ts` and `apps/web/e2e/content-analytics.spec.ts`.
Agent uploads: `packages/core/test/content-uploads.test.ts` (parts, manifest entries, fps needs a
method, refusals), `apps/worker/test/content-uploads.test.ts` (manifest, parts, resume with fresh
links, finish, character sheet, duplicates, a SHA-256 mismatch).

Health checks: `packages/core/test/content-health.test.ts` (pipeline integrity and overdue states,
planning lateness, budget/provider alerts, platform account errors and missing secret names,
storage quota and expired uploads, all table names), `apps/worker/test/health-checks.test.ts`
(catalogued check ids and secret redaction) and `apps/worker/test/content.test.ts` (runs every
content check and persists results against Postgres in CI).
