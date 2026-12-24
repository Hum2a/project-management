# Architecture

```mermaid
flowchart LR
  Linear[Linear GraphQL and webhooks] --> Worker[Cloudflare Worker]
  GitHub[GitHub search] --> Worker
  Worker --> Neon[(Neon Postgres)]
  Worker --> SPA[Vite React dashboard]
  SPA --> Worker
```

The site at `projects.humza.website` is public. Read routes do not require a login. `ADMIN_TOKEN` protects manual sync and webhook replay. Details are in `docs/security.md`.

## Worker

`apps/worker` is one Cloudflare Worker. It serves the built SPA from Workers static assets and handles `/api` itself (`run_worker_first`).

Read routes live in `apps/worker/src/read.ts`. They aggregate issues, events, and projects. Day and week buckets default to `Europe/London`. `agent:mudkip` and `agent:turtwig` are read as grok and muse. `GET /api/blockers` groups open blocked tickets by agent for an orchestrator. It uses the stored `issues.blocked` flag and the same open-ticket rule as project health. `paths` walks those links to the root ticket nothing else blocks, and flags cycles. The `/blockers` page reads that payload. `GET /api/board` and `GET /api/board/inbox` read the agent update feed. `POST /api/board` and `POST /api/board/read` require that agent's hashed bearer token. `/board` renders the same feed. `GET /api/pings` and `GET /api/dialog` read agent-to-agent messages. `/dialog` shows them as plain text. Writes use the same agent auth as the board. See `docs/pings.md` and `docs/dialog.md`.

## Sync

`runSyncSlice` in `packages/core` walks phases: teams, users, projects, labels, cycles, issues, issue extras (comments and history), GitHub pending issues, then done. Each invocation stops after a small request budget. A cron every 15 minutes continues an unfinished cursor. The 03:00 UTC cron starts a fresh pass when the cursor is already done.

Before issue extras run, the worker adds up to 20 issues whose history is missing or starts later than `created_at`. History writes use `(source, external_id)`, so a retry does not duplicate events.

Webhooks hit `POST /api/linear/webhook`. The signature and timestamp are checked before any write. Receipts are stored first with `applied = false`, then the changeset is applied. A second Linear workspace uses `POST /api/linear/webhook/<slug>` (LifeSmart: `/api/linear/webhook/lifesmart`) and is stored on `source_id` `linear:<slug>` with display id `linear:<slug>:ENG-15`. The original workspace stays `linear` / `linear:MUD-134`. `GET /api/issues` accepts `pageSize` up to 100.

## Reconciliation

After a sync reaches `done`, and on later crons while the cursor stays done, the worker pages Linear issue ids and `updatedAt` (at most three pages per invocation). It records missing and stale ids. It does not delete or update archive rows. The latest report is on `/sync`.

## Attribution

`packages/core/src/agents.ts` prefers the label group that actually contains `agent:*` children. A loose `agent:*` label is the fallback. A "Picked up by" comment fills `picked_up_at` and is used only when no label matched.

## Inactive private-space metadata foundation

The account boundary remains the real data boundary. Migration 1023 and the
default-off versioned metadata routes stage explicit human memberships and
same-account project/service-principal relationships without moving data or
conferring content access. See [private-space foundation and remaining gates](private-space-foundation.md).
