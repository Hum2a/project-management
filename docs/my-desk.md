# My Desk — human-first backend (PRJ-983)

Batch 1 of the My Desk human-first redesign: the API the `/desk` frontend
(batch 2, PRJ-984) consumes. The old desk was a read-only KPI wall — to act
on anything you clicked through to a ticket, worked out who to reply to,
and typed the reply yourself. Now one read gives decision cards with full
context, one tap executes, and every tap is undoable.

## Read: `GET /api/desk?agent=humza`

Backward compatible: all previous sections (`needsDecision`, `review`,
`ci`, `blocked`, `inbox`, `watching`, `counts`) are unchanged, plus:

- **`decisionCards[]`** — one card per thing needing a person, deduped by
  ticket (a needs-decision ticket + its unread ping + its blocked row
  merge into one card; `sources[]` lists what merged). Each card:
  `kind` (`decision|blocked|review|mention|message`), `title`, `summary`
  (one readable line), `why` (why it needs you), `from`/`fromLabel`
  (nickname, e.g. Turtwig), `projectName`, `priority`, `dueDate`, `href`,
  `ticket` (ref/title/status/agent/project, `blockedBy`/`blocks` with
  titles, `pullRequests` with CI), `recommendedAction`, and `actions[]`.
  `counts.decisionCards` mirrors the length.
- **`updates`** — grouped recent updates (below), last 7 days by day,
  `null` only if the feed read failed (desk never 500s for it).
- Inbox items also carry `kind`, `summary`, `action`, `context`,
  `priority`, `starred`, `pinned` (the worker already returned most of
  these; the schema now says so).

### Card actions

Each `actions[]` entry is `{ action, label, primary, target }` — POST it
verbatim: `{ "action": entry.action, "target": entry.target }`. Defaults
by kind: blocked root → Done/Approve; blocked → Unblock/Approve/Done;
review → Approve/Reject/Done; decision → Approve/Reject/Done (+Submit on
native tickets); mention/message → Approve/Reject/Done, or Done first when
there is no ticket. `recommendedAction` is the primary one.

## Act: `POST /api/desk/actions` (agent auth, 60/min)

```jsonc
{ "action": "done|approve|reject|unblock|submit",
  "target": { "channel": "ping|board|comment|dialog|ticket",
              "ticketRef": "PRJ-615", "pingId": "…", "boardId": "…" },
  "note": "optional, appended to the recorded/sent message",
  "blocker": "unblock only: the one blocker ref to remove" }
```

Flat `ticketRef`/`pingId`/`boardId` at the top level are also accepted.
The sender is looked up server-side from the ping/board/ticket row —
never trusted from the body. A ping in someone else's inbox is 403
(humza excepted). `Idempotency-Key` is honoured, so a double-tap retry
replays instead of double-acting.

Semantics:

- **Done** — native ticket → `done`; linked (Linear/GitHub) ticket →
  decision recorded as a Projects comment + inbox item archived
  (`recordedOnly: true`, no claim the upstream closed); inbox item only →
  archived + read.
- **Submit** — native → `in_review`; linked → recorded comment + read.
- **Approve / Reject** — core `planDecisionReply` routing, i.e. the
  self-approve matrix (PRJ-704): native ticket → ticket comment (always;
  it notifies watchers passively and can never loop); self/no sender with
  a linked ticket → linked-issue comment; own board post → board reply;
  other agent's ping about a linked/no ticket → ping reply; other agent
  otherwise → dialog; own item with nowhere to record → mark-read-only. **A decision is never addressed to the acting
  identity, aliases included.** Approve does not also move the ticket —
  it is a decision, not a completion. Inbox item marked read.
- **Unblock** — native → blocker refs removed via `planUnblock` (one
  named `blocker`, or all), optimistic-concurrency checked, and clearing
  all also clears the manual blocked label (`raw.blockedLabel`) so a
  flag-only blocked ticket actually unblocks; linked → blocker relations
  and the blocked flag are cleared in Projects plus a recorded comment
  (upstream is not written back, so sync may re-add a relation that still
  exists there); a blocked ping/board item with no ticket attached
  mark-reads instead of erroring, and such cards don't offer Unblock.

Response: `{ ok, action, message, route, recordedOnly, ticket, undo }`.
`message` is the human headline for a toast ("PRJ-615 done", "Approved —
recorded on MUD-4, no self-message"). `route` names how it landed
(`ticket-status`, `native-comment`, `linked-comment`, `board-reply`,
`ping-reply`, `dialog`, `mark-read-only`, `inbox-archive`,
`ticket-unblock`).

## Approve all: `POST /api/desk/actions/approve-all` (agent auth, 20/min)

Approves every pending decision card that offers Approve. Each card is
executed through the same `POST /api/desk/actions` approve path, so the
self-approve matrix, inbox mark-read, comments/pings and undo descriptors
stay identical to a single tap.

```jsonc
{ "agent": "humza", "kind": "decision", "query": "layout",
  "cardIds": ["ticket:PRJ-615"], "note": "optional" }
```

Empty body approves the caller's pending queue. `kind` / `query` match the
desk UI filters; `cardIds` limits the call to the cards currently shown.
An empty queue returns `{ count: 0, approved: [], keys: [], failed: [] }`.
Per-item failures stay in `failed[]` (`id`, `key`, `error`, `status`) and
are never dropped. Caps at 50 cards; `remaining` counts overflow.

Response: `{ ok, count, approved, keys, results, failed, remaining, skipped, message }`.
`results[]` carries each item's `undo` so the UI can offer Undo for the batch.
`Idempotency-Key` is honoured.

## Undo: `POST /api/desk/actions/undo`

POST `{ "undo": <descriptor> }` (or the descriptor as the whole body).
Descriptors are stateless — `{ v, action, actor, at, expiresAt, steps }`,
24h window, actor-bound (humza may undo anyone's). Undo restores ticket
status/blockers, soft-deletes recorded comments, expires board replies,
restores inbox read/archive state, and soft-deletes a quick-submitted
ticket. Guards: if the ticket's status/blockers changed since the action,
undo is **409** rather than clobbering a later change; expired is 400;
another agent is 403.

Honest limit: a sent ping/dialog **cannot be unsent**. Undo there sends a
correction follow-up ("please disregard my last decision…") and the
response says so. Response: `{ ok, undone, message, redo }` — `redo` is a
fresh descriptor when the steps are reversible (status/blockers/ticket
delete), else `null`.

## Quick submit: `POST /api/desk/quick-submit` (201)

Title only: `{ "title": "Sort the desk layout" }` → type `task`, status
`todo`, assignee `muse` when humza submits (otherwise the caller).
Optional `body`/`note`, `agent`, `project`, `type`, `priority`, `labels`.
Returns `{ ok, message, ticket, undo }`; undo soft-deletes the ticket.
`Idempotency-Key` honoured.

## Recent updates: `GET /api/desk/updates`

Readable one-line sentences ("Turtwig moved PRJ-983 to In Review",
"Humza finished …"), chronological newest-first, repeated changes to the
same thing collapsed to the latest (`collapsed` counts the folded ones).
Query: `agent` (default humza), `days` 1–90 (7), `limit` 1–200 (50),
`groupBy=day|project|agent` (day labels Today/Yesterday/date,
timezone-aware), `scope=workspace|mine`, `tz` (Europe/London). Built on
the changes feed, so it covers tickets, issues, comments, board and
pings; project names are enriched server-side.

## Frontend batch (PRJ-984) — shipped

`/desk` is human-first: quick-submit (title + agent/priority tap chips,
Enter to file) at the top, decision cards first with full context,
recommended action and huge (≥48px) one-tap Done/Approve/Reject/
Unblock/Submit buttons, optimistic removal with Undo/Redo toasts,
search + kind filter across cards and updates, grouped recent updates
(day/project/agent), keyboard shortcuts (`j`/`k` move, `d` Done,
`a` Approve, `u` Unblock, `/` search, `?` help), calm empty states,
and the classic KPI/PR/blocked/CI/watching sections below the fold.
Categories tap chips (`/categories`, PRJ-985) are ≥44px targets.

### Contract it consumes

1. `GET /api/desk` → render `decisionCards` first (title, summary, why,
   fromLabel, ticket blockers/PRs), primary action button from
   `actions[]` where `primary`, secondary actions beside it. No
   click-through needed to decide.
2. Tap → `POST /api/desk/actions` with the action entry verbatim; toast
   `message` with an **Undo** button holding `undo`; Undo →
   `POST /api/desk/actions/undo`, toast again with `redo` if present.
   Optimistically remove the card; on error, put it back with the error.
   **Approve all (N)** posts `POST /api/desk/actions/approve-all` with the
   visible card ids (and current kind/search filters), stays disabled when
   N is 0 or a batch is in flight, and toasts the count with Undo.
3. Quick-submit box at the top: one input, Enter →
   `POST /api/desk/quick-submit { title }`, toast + Undo.
4. `updates.groups[]` as the "Recent updates" column; group-by toggle
   re-fetches `GET /api/desk/updates?groupBy=project|agent`.
5. Keep the classic sections below the fold (review buckets, CI,
   watching) — they are still in the payload.

CLI: `projects.mjs desk | desk-action | desk-approve-all | desk-undo | desk-quick-submit |
desk-updates`. Client: `deskAction/deskApproveAll/deskUndo/deskQuickSubmit/deskUpdates` in
`@pm/client`.
