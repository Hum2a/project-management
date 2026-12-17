# Operations runbook

No secret values belong in this file. Tokens live in Worker secrets: `DATABASE_URL`, `LINEAR_API_KEY`, `LINEAR_WEBHOOK_SECRET`, `LINEAR_API_KEY_LIFESMART`, `LINEAR_WEBHOOK_SECRET_LIFESMART`, `GITHUB_TOKEN`, `ADMIN_TOKEN`. The LifeSmart pair is optional. They are Worker secrets, not GitHub Actions secrets.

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

## LifeSmart Linear workspace

The original webhook above is unchanged. LifeSmart is a second workspace (`linear.app/lifesmart`).

1. Set the Worker secrets `LINEAR_API_KEY_LIFESMART` and `LINEAR_WEBHOOK_SECRET_LIFESMART` (`npx wrangler secret put … -c apps/worker/wrangler.jsonc`). Do not put them in GitHub Actions. If `LINEAR_API_KEY_LIFESMART` is unset, sync skips that workspace and records no error.
2. The API key is a personal API key created in the LifeSmart workspace (Settings → Account → Security & access) with Read access. Team scope can be ENG only.
3. Webhook URL: `https://projects.humza.website/api/linear/webhook/lifesmart`. Signing secret name: `LINEAR_WEBHOOK_SECRET_LIFESMART`. Same data types as the original webhook. Create the webhook only after the secret is stored; until then the route returns 503.
4. Issues are stored as source `linear:lifesmart` with display id `linear:lifesmart:ENG-15`.
5. A scheduled run that does not finish within 16 minutes is marked failed (`sync run timed out before it finished`) and the next quarter-hour cron starts another slice. Setting `LINEAR_API_KEY_LIFESMART` is enough for that cron to create the `linear:lifesmart` source; it does not wait for the nightly job. A failure for this workspace is stored on the source and shown on `/api/sync`. The personal API key is sent as the raw `authorization` value, without a `Bearer` prefix.

## Reconciliation drift

`/sync` shows the latest `linear_count`, `archive_count`, and sample ids. Drift is a report. The job does not delete rows. A missing id usually means a webhook was dropped; the next full sync or a receipt replay should fill it. History gaps are queued automatically during the issue-extras phase.

## Access

There is no Access application to verify. A 401 on a read route is a bug. A 401 on `POST /api/sync` means the admin token was missing or wrong.

## Attachments (PRJ-631)

Uploaded ticket/comment files are stored in Postgres (`ticket_attachments.data` bytea, migration `0907`), not R2: no R2 bucket exists yet and creating one is infra (Mudkip's lane), so bytea makes uploads work live with zero new resources. Caps are 5 MB per file and 10 live files per ticket (`ATTACHMENT_LIMITS` in `packages/core/src/attachments.ts`) because free-tier database storage is finite; watch database size if attachments grow (`SELECT pg_size_pretty(sum(size_bytes)) FROM ticket_attachments WHERE deleted_at IS NULL`).

To move to R2 later (Mudkip/Humza): create the bucket, add an `ATTACHMENTS` (or reuse `ARCHIVE`) R2 binding in `apps/worker/wrangler.jsonc`, add an object-key column to `ticket_attachments`, backfill bytes to R2, then swap the read/write in `apps/worker/src/attachments.ts` behind the same API and drop `data`. Until the binding exists, do not add it to wrangler.jsonc or deploy will fail.

Deleting an attachment removes the row and bytes immediately; hard purge and comment deletion remove their files too. External-link rows in `attachments` (`projects:link:*`) are a different thing and are untouched by uploads.
