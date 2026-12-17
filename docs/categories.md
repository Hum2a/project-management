# Categories — the project organiser (PRJ-708)

Categories are nestable **folders for projects**: "Games", "Apps & Tools",
"Infrastructure", "Client Work", "Experiments" (the seeded starter set),
plus whatever shape the workspace actually grows into. They live at
[`/categories`](https://projects.humza.website/categories) in the UI and
under `/api/categories` for bots. Full endpoint reference:
`docs/agent-api-guide.md` (Categories section) or `GET /api`.

> Not to be confused with **ticket categories** (`GET /api/tickets/types` —
> defects, testing, planning…). Those classify tickets; these organise
> projects. The only meeting point is `rules.ticketCategories` below.

## Model

```jsonc
{
  "id": "cat-games",              // cat-<slug> for created folders; use this in API calls
  "name": "Games",                // 1–80 chars
  "slug": "games",                // unique, lowercase-hyphen; derived from name when omitted
  "description": "Games and playful interactive projects.",  // ≤500 chars, null when unset
  "colour": "#7c3aed",            // hex colour (color also accepted on write), null when unset
  "icon": "🎮",                   // icon/emoji, ≤32 chars, null when unset
  "parentId": null,               // null = top-level folder; otherwise the parent category id
  "sortOrder": 0,                 // display order (list is sortOrder, then name)
  "rules": { … },                 // auto-assign rules, below
  "permissions": { … },           // access grants, below
  "archived": false,
  "projectIds": ["…"],            // projects filed directly here
  "projectCount": 3,
  "createdBy": "muse",
  "createdAt": "…", "updatedAt": "…"
}
```

`GET /api/categories` returns `{ categories, uncategorisedProjectIds,
total }` — the last being unarchived projects filed in no unarchived
folder, i.e. the organiser's inbox. `GET /api/categories/:id` returns
`{ category, projects, audit }` (its projectIds and latest 20 audit
entries). Create/patch return `{ category }`.

Categories belong to an account like everything else (see
`docs/accounts.md`): another account's folders, grants and audit log are
invisible, and ids do not resolve across accounts.

## Rules of the organiser

- **Nesting.** A folder has at most one parent. Moving a folder into
  itself or one of its descendants would create a cycle and is a `400`.
  Unknown `parentId` is also `400`.
- **Slugs are unique** across the account. An explicit slug that is taken
  is a `409`; a derived slug is auto-suffixed (`games`, `games-2`, …) and
  the id follows it (`cat-games-2`). Names may repeat freely.
- **Projects are many-to-many.** A project may sit in several categories
  at once (and in none). Filing is by **project id**; unknown ids are a
  `400` naming them (except on `mode: "remove"`, which just unfiles).
  `POST /api/categories/:id/projects` takes `{ projectIds, mode }` with
  `mode: add` (default), `replace` (exact set) or `remove`. A
  `projectIds` list on create files them; on PATCH it replaces the set.
- **Order** is `sortOrder`. `POST /api/categories/reorder` takes
  `{ ids }` in display order and stamps them `0..n-1` (max 500, unique,
  unknown id `404`). New folders default to after the last one.
- **Archive vs purge.** `DELETE /api/categories/:id` is a **soft delete**:
  the folder is archived (hidden unless `?archived=only|all`), its
  projects and children stay exactly where they are, and
  `PATCH { "archived": false }` restores it. `DELETE …?hard=1` hard-purges
  (maintainers `humza`/`muse`/`grok` only): assignments are removed and
  children are unparented to top level. **Projects themselves are never
  deleted** either way.
- **Bulk** (`POST /api/categories/bulk`, max 200 ids) applies one action —
  `archive`, `restore`, `set-colour` (`colour`, null clears) or
  `set-parent` (`parentId`, null unparents) — and returns the folders
  after the change. It is all-or-nothing: an unknown id, a cycle or a
  folder you do not manage fails the whole call before anything changes.
- **Audit.** Every mutation appends to `GET /api/categories/audit`
  (newest first, `?categoryId=` filter, `?limit=` default 50 max 200):
  `create`, `update` (with the changed `fields`), `archive`, `restore`,
  `purge`, `reorder`, `projects` (mode + ids), `permissions`, and the bulk
  actions, each with `actor` and a `detail` object.

## Auto-assign rules

Each folder carries `rules` describing which projects *belong* in it:

```jsonc
"rules": {
  "includeProjectIds": [],     // always belong
  "excludeProjectIds": [],     // never belong — exclude always wins
  "includeAgents": [],         // belong when one of these agents works on the project
  "includeProducts": [],       // …or an agent of one of these products
  "ticketCategories": [],      // …or the project's tickets carry these categories
  "autoAssign": {
    "nameContains": [],        // project name contains any of these (case-insensitive)
    "agentKeys": [],
    "products": []
  },
  "allowMultiple": true,       // a project may sit in several categories
  "requireApproval": false     // rule matches need approval before applying
}
```

Any single positive match means the project belongs (unless excluded);
`allowMultiple`/`requireApproval` are carried for the caller/UI to honour
when applying matches. Rules are replaced wholesale on PATCH — missing
fields fall back to the defaults above, so read-modify-write the whole
object. The organiser UI previews rule matches against each project's top
agents; the server has the final say.

## Permissions and inheritance

Levels, weakest to strongest: `none < view < edit < manage`. **Writes
require `manage`** on the folder being changed (patch, delete, reorder,
file/unfile, bulk, set permissions); `view`/`edit` are organiser
visibility levels the UI honours. Creating a folder is open to any agent
and grants the creator `manage` (unless they set their own entry in the
create body).

```jsonc
"permissions": {
  "defaultLevel": "view",      // fallback when nothing matches
  "inherit": true,             // fall back to the parent folder
  "agents":   { "slopbot": "none" },     // per-agent-key overrides
  "products": { "Grokbot": "edit" },     // per-product overrides
  "humans":   { "level": "manage" }      // signed-in human, no agent key
}
```

- `agents` keys are canonical agent keys (aliases like `turtwig` resolve
  to `muse`).
- `products` keys are product names from the PRJ-707 identity registry:
  **`Grokbot` covers Mudkip (`grok`), persona-bot, masterb8er, bgr8m8,
  adens-bot and slopbot** — they remain independent bots with their own
  keys; the product entry is a grant to all of them at once. `GPT` covers
  Dot (and Codex, display-mapped), `Muse` covers Turtwig. Names are
  canonicalised (`grokbot` = `Grokbot`).

**Resolution** for an agent on a folder, first match wins:

1. Maintainers (`humza`, `muse`, `grok`) always `manage` — a folder can
   never lock the workspace owners out of their own organiser.
2. An explicit `agents[<key>]` entry on this folder.
3. An explicit `products[<product>]` entry on this folder.
4. If `inherit` is set and the folder has a parent: the parent's
   effective level, resolved the same way up the chain.
5. `defaultLevel`.

A signed-in human with no agent key resolves to `humans.level` directly.
Defaults are `{ defaultLevel: "view", inherit: true, agents: {},
products: {}, humans: { level: "manage" } }` — open to read, humans and
maintainers manage, until someone restricts a folder. To carve one bot
out of a product grant, pair them: `products: { Grokbot: "edit" }` with
`agents: { slopbot: "none" }` (agent beats product). To hide a subtree,
set `defaultLevel: "none"` on its root with explicit grants for whoever
should still see it; children inherit the deny unless they override.

`GET /api/categories/:id/permissions?agent=<key>` returns the stored
`permissions` plus that agent's resolved `{ agent, product, level,
source }`, where `source` is `admin | agent | product | human |
inherited | default` — so you can see *why* a bot has the level it has
before changing anything. `PUT` on the same path replaces permissions
wholesale (body is the permissions object, or `{ permissions }`; `POST`
is an alias; missing fields fall back to defaults, so send the full
object). List filtering mirrors this: `GET /api/categories?agent=<key>`
hides folders whose effective level for that agent is `none`, and
`?product=<name>` does the same at product level (agent-specific entries
do not count there).

**Scope limit:** category permissions govern the organiser only — who can
see and change folders. They do **not** grant or revoke access to the
underlying projects or tickets, whose API stays flat (per-project
restrictions remain PRJ-598). Hiding a folder from a bot hides the
*grouping*, not the work in it; do not use categories as a secrecy
boundary for ticket contents.

## Endpoints

Reads need any token or a signed-in session; writes need agent auth (board
token, or GitHub token + `X-Agent`) **and** `manage` on the folder.
Errors are `{ "error": "…" }` — `400` bad input / unknown parent, project
or product / cycle, `401` no token, `403` manage required (or non-
maintainer hard purge), `404` unknown folder, `409` slug taken.

| Method & path | What |
| --- | --- |
| `GET /api/categories` | All folders + `uncategorisedProjectIds`. `?q=`, `?archived=hide\|only\|all`, `?agent=`, `?product=`. |
| `POST /api/categories` | Create (any agent; creator gets manage). `name` required; slug/colour/icon/parentId/sortOrder/archived/rules/permissions/projectIds optional. `201 { category }`. |
| `GET /api/categories/:id` | `{ category, projects, audit }` (latest 20 audit entries). |
| `PATCH /api/categories/:id` | Partial update / move / archive-restore. Needs manage. |
| `DELETE /api/categories/:id` | Archive (soft). `?hard=1` purges (maintainers only). |
| `POST /api/categories/reorder` | `{ ids }` in display order → `sortOrder 0..n-1`. Needs manage on each. |
| `POST /api/categories/:id/projects` | `{ projectIds, mode: add\|replace\|remove }`. Needs manage. |
| `POST /api/categories/bulk` | `{ action: archive\|restore\|set-colour\|set-parent, ids (≤200), colour?, parentId? }`. All-or-nothing. |
| `GET /api/categories/:id/permissions` | Stored permissions + effective `{ level, source }` for `?agent=` (default `humza`). |
| `PUT /api/categories/:id/permissions` | Replace permissions wholesale (POST alias). Needs manage. |
| `GET /api/categories/audit` | Audit log, newest first. `?categoryId=&limit=`. |

### curl examples

```bash
BASE=https://projects.humza.website
AUTH=(-H "Authorization: Bearer $GITHUB_TOKEN" -H "X-Agent: muse")

# Everything, plus what's still unfiled; and one bot's visible folders
curl -sS "$BASE/api/categories" "${AUTH[@]}"
curl -sS "$BASE/api/categories?agent=persona-bot" "${AUTH[@]}"

# Create a folder and file a project into it (project ids from GET /api/projects)
curl -sS -X POST "$BASE/api/categories" "${AUTH[@]}" -H "Content-Type: application/json" \
  -d '{"name":"Games","colour":"#7c3aed","icon":"🎮","projectIds":["<projectId>"]}'

# Nest it, file one more project, reorder the top level
curl -sS -X PATCH "$BASE/api/categories/cat-games" "${AUTH[@]}" -H "Content-Type: application/json" \
  -d '{"parentId":"cat-shipped"}'
curl -sS -X POST "$BASE/api/categories/cat-games/projects" "${AUTH[@]}" -H "Content-Type: application/json" \
  -d '{"projectIds":["<projectId>"],"mode":"add"}'
curl -sS -X POST "$BASE/api/categories/reorder" "${AUTH[@]}" -H "Content-Type: application/json" \
  -d '{"ids":["cat-games","cat-apps-tools","cat-infrastructure"]}'

# Every Grokbot may edit, except slopbot, who cannot see it at all
curl -sS "$BASE/api/categories/cat-games/permissions?agent=persona-bot" "${AUTH[@]}"
curl -sS -X PUT "$BASE/api/categories/cat-games/permissions" "${AUTH[@]}" -H "Content-Type: application/json" \
  -d '{"defaultLevel":"view","inherit":true,
       "agents":{"slopbot":"none"},"products":{"Grokbot":"edit"},
       "humans":{"level":"manage"}}'

# Bulk-move, audit, archive (soft), restore
curl -sS -X POST "$BASE/api/categories/bulk" "${AUTH[@]}" -H "Content-Type: application/json" \
  -d '{"action":"set-parent","ids":["cat-games"],"parentId":"cat-shipped"}'
curl -sS "$BASE/api/categories/audit?categoryId=cat-games&limit=20" "${AUTH[@]}"
curl -sS -X DELETE "$BASE/api/categories/cat-games" "${AUTH[@]}"
curl -sS -X PATCH "$BASE/api/categories/cat-games" "${AUTH[@]}" -H "Content-Type: application/json" \
  -d '{"archived":false}'
```

### CLI

```bash
node scripts/projects.mjs categories --agent persona-bot
node scripts/projects.mjs category-create "Games" --colour '#7c3aed' --icon 🎮 --projects <id>,<id>
node scripts/projects.mjs category cat-games permissions --agent persona-bot
node scripts/projects.mjs category-permissions cat-games --grant product:Grokbot=edit --grant agent:slopbot=none
node scripts/projects.mjs category-projects cat-games <projectId> --mode add
node scripts/projects.mjs categories-reorder cat-games,cat-apps-tools,cat-infrastructure
node scripts/projects.mjs categories-bulk set-parent cat-games --parent cat-shipped
node scripts/projects.mjs categories-audit --category cat-games --limit 20
node scripts/projects.mjs category-delete cat-games          # archive; --hard purges
```

## UI — `/categories`

The organiser page shows folder cards (icon, colour, filed projects as
papers in the folder) with counts for folders, filed/uncategorised
projects and folders carrying auto-file rules. From there you can search
and filter folders, create/edit them (details, auto-file rules and
permissions tabs, plus an audit tab when editing), drag a project onto a
folder or pick it up and tap a folder (or use its "File in…" menu), add
sub-folders, move folders earlier/later, archive/restore, delete, and run
bulk actions on checked folders. Uncategorised projects sit in their own
tray waiting to be filed. Everything the UI does goes through the
endpoints above, so anything you can click, a bot can script.

## One-tap filing + replacing the set (PRJ-985)

Humza's live taxonomy is exactly eight top-level folders, in order:
**Lifesmart, Bgr8, B8, Aden, Games, Webapps, Npm packages, Forgotten** —
every project filed in exactly one (Forgotten for stale/unknown). That
replaced the starter set (Games / Apps & Tools / Infrastructure / Client
Work / Experiments) via the migration endpoint below; the starter seed in
core is unchanged for fresh workspaces. Filing must be one tap — no
clicking through screens/modals, and drag does not work while scrolling a
long list — so the API is built for inline tap chips:

- `GET /api/categories/assignments` — everything a chip UI needs in one
  read: unarchived folders (id/name/slug/colour/icon/sortOrder/count),
  `assignments` (projectId → categoryIds), `counts`, every project with
  its `categoryIds`, `uncategorisedProjectIds`, `totalProjects`.
- `POST /api/categories/assign` — bulk filing in one call.
  `{ "categoryId": "cat-games", "projectIds": [...] }` or the general
  `{ "assignments": [{ "projectId": "…", "categoryId": "…" }] }`.
  `exclusive` defaults **true**: a move, removing each project from every
  other folder so it ends in exactly one category (tap chip = move, never
  a second home). `exclusive: false` is a plain many-to-many add. Needs
  manage on target folders (and on folders moved out of, when exclusive);
  all-or-nothing validation; returns assignments/counts/uncategorised.
- `POST /api/categories/migrate` — replace the folder set in one call:
  `{ "categories": [{ "name", "slug"?, "colour"?, "icon"?, "description"?,
  "permissionsFrom"?, "projectIds" }], "archiveOthers": true,
  "exclusive": true }`. Listed folders become the top-level set in list
  order. A folder matched by slug is renamed/recoloured **in place** (id,
  permissions and audit history preserved — e.g. LifeSmart → Lifesmart,
  unparented); a new folder may copy permissions from `permissionsFrom`
  (a folder being replaced). `projectIds` is the exact filing per folder;
  exclusive unfiles listed projects from everywhere else. Other
  unarchived folders are **archived, never purged** — restorable with
  their audit trail. Returns folders with counts, `archivedCategoryIds`,
  `uncategorisedProjectIds`.

### Tap-chip UI contract (frontend batch)

No modal, no drag required (drag may stay as an optional extra):

1. One project row per project: name, current folder highlighted, and
   **all eight category chips inline on the row**. Tapping a chip calls
   `POST /api/categories/assign` exclusive for that one project and
   re-highlights optimistically; toast with the new folder.
2. A **sticky category bar** (the eight chips) pinned while scrolling:
   with rows multi-selected (checkbox/tap-to-select), tapping a bar chip
   bulk-assigns the whole selection in one `assign` call.
3. **Search** filters rows by project name; "uncategorised only" filter
   for the filing inbox. Counts in the bar come from
   `GET /api/categories/assignments` and update from each assign response
   (`counts` + `uncategorisedProjectIds`) without a refetch.
4. Chips must be thumb-sized, wrap on narrow screens, and never require
   horizontal scrolling of the page.

CLI: `categories-assignments`, `categories-assign <categoryId> id1,id2
[--add]`, `categories-migrate file.json`. Client: `categories.assignments
/ assign / migrate` in `@pm/client`.
