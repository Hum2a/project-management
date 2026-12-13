# Operations runbook

No secret values belong in this file. Tokens live in Worker secrets: `DATABASE_URL`, `LINEAR_API_KEY`, `LINEAR_WEBHOOK_SECRET`, `GITHUB_TOKEN`, `ADMIN_TOKEN`.

The dashboard is public on purpose. Cloudflare Access is not in front of it.

## Check sync

1. Open `/sync`, or `GET /api/sync`.
2. Read the phase, `updatedAt`, `lastError`, last webhook time, and the freshness pill.
3. A red pill means the last sync stored an error, or nothing has landed for 72 hours.
4. The banner on other pages links here when the last sync failed, webhooks have been quiet for 48 hours while issues still changed, or the latest reconciliation reports drift.

## Replay a webhook

1. `GET /api/sync/receipts?applied=false` with `Authorization: Bearer` the admin token. The payload is not returned.
2. `POST /api/sync/receipts/:id/replay` with the same header.
3. Replaying a receipt that is already applied returns `{ "ok": true, "noop": true }`.

## Restart a backfill

`POST /api/sync` with the admin token and body `{ "restart": true }` resets the cursor to the teams phase. The 15-minute cron keeps going until the phase is `done`. Rows are upserted. Nothing is deleted because a Linear issue was removed from a page.

## Re-enable the Linear webhook

1. In Linear, open the workspace webhook for this worker.
2. Confirm the URL is `https://projects.humza.website/api/linear/webhook`.
3. If Linear disabled it after failures, turn it back on. The signing secret must match the `LINEAR_WEBHOOK_SECRET` Worker secret. Do not paste the secret into git or into this doc.
4. Send a test delivery, or change an issue, and confirm `/sync` shows a new webhook time.

## Reconciliation drift

`/sync` shows the latest `linear_count`, `archive_count`, and sample ids. Drift is a report. The job does not delete rows. A missing id usually means a webhook was dropped; the next full sync or a receipt replay should fill it. History gaps are queued automatically during the issue-extras phase.

## Access

There is no Access application to verify. A 401 on a read route is a bug. A 401 on `POST /api/sync` means the admin token was missing or wrong.
