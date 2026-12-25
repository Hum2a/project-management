# Operations runbook

No secret values belong in this file. Tokens live in Worker secrets: `DATABASE_URL`, `LINEAR_API_KEY`, `LINEAR_WEBHOOK_SECRET`, `LINEAR_API_KEY_LIFESMART`, `LINEAR_WEBHOOK_SECRET_LIFESMART`, `GITHUB_TOKEN`, `ADMIN_TOKEN`, `TOKEN_ENCRYPTION_KEY`. The LifeSmart pair is optional. `TOKEN_ENCRYPTION_KEY` encrypts copyable agent board tokens at rest. They are Worker secrets, not GitHub Actions secrets.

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
6. Nightly and restart syncs write `backfill` back to the teams phase for every targeted source before the 8-request slice loop, so `linear:lifesmart` is not left on a finished cursor when primary Linear spends the budget. Quarter-hour continuations then resume that backfill.
7. Incremental Linear sync stores `after` on the source when a `updatedAt` page has another page. The quarter-hour cron resumes that cursor, and one slice may fetch several pages while request budget remains.

## Reconciliation drift

`/sync` shows the latest `linear_count`, `archive_count`, and sample ids. Drift is a report. The job does not delete rows. A missing id usually means a webhook was dropped; the next full sync or a receipt replay should fill it. History gaps are queued automatically during the issue-extras phase. Reconciliation walks every configured Linear workspace with that workspace's API key (`linear` and `linear:lifesmart` when `LINEAR_API_KEY_LIFESMART` is set) and compares ids against archive rows for the same `source_id`.

## Access

There is no Access application to verify. A 401 on a read route is a bug. A 401 on `POST /api/sync` means the admin token was missing or wrong.

## Attachments (PRJ-631)

Uploaded ticket/comment files are stored in Postgres (`ticket_attachments.data` bytea, migration `0907`), not R2: no R2 bucket exists yet and creating one is infra (Mudkip's lane), so bytea makes uploads work live with zero new resources. Caps are 5 MB per file and 10 live files per ticket (`ATTACHMENT_LIMITS` in `packages/core/src/attachments.ts`) because free-tier database storage is finite; watch database size if attachments grow (`SELECT pg_size_pretty(sum(size_bytes)) FROM ticket_attachments WHERE deleted_at IS NULL`).

To move to R2 later (Mudkip/Humza): create the bucket, add an `ATTACHMENTS` (or reuse `ARCHIVE`) R2 binding in `apps/worker/wrangler.jsonc`, add an object-key column to `ticket_attachments`, backfill bytes to R2, then swap the read/write in `apps/worker/src/attachments.ts` behind the same API and drop `data`. Until the binding exists, do not add it to wrangler.jsonc or deploy will fail.

Deleting an attachment removes the row and bytes immediately; hard purge and comment deletion remove their files too. External-link rows in `attachments` (`projects:link:*`) are a different thing and are untouched by uploads.

## Alerts (PRJ-751)

Sync, webhook-replay, cron, archive, retention and sign-in mail failures
ping Humza in-app (`[alert] <kind>: …`, one per kind per 6 hours while
unread) and email `DIGEST_TO` when the Resend digest settings are
configured. The `uptime` GitHub Actions workflow checks deep health, the
HTTP→HTTPS redirect and HSTS every 15 minutes from outside Cloudflare; a
failed run emails the repo owner.

What to do per alert:

- **sync**: open `/sync`; the source error names the provider. Timeouts
  are labelled retryable and the quarter-hour cron retries. Check the
  provider status page before restarting a backfill.
- **webhook**: a receipt exhausted 5 replay attempts and is listed in
  Sync health (`failingReceipts`). Inspect it via
  `GET /api/sync/receipts?applied=false`, fix the cause, then replay with
  `POST /api/sync/receipts/:id/replay` (admin token).
- **cron / archive / retention**: check Worker logs for the route name in
  the alert. Archive failures usually mean the R2 bucket/binding; see
  Backups below.
- **signin-mail**: Resend refused or timed out. Check the Resend
  dashboard and that `RESEND_API_KEY`/`SIGNIN_MAIL_FROM` are still valid;
  sign-in links and codes fail until mail works.

## Backups and rollback (PRJ-734/745)

- Once a week (checked nightly at 03:00 UTC) the Worker streams the allow-listed archive
  (docs/archive.md) to R2 bucket `project-management-archive` as
  `archive/YYYY-MM-DD.jsonl`, multipart, 30-day expiry. The deploy
  workflow creates the bucket and binds `ARCHIVE` when the Cloudflare
  token allows it; if the deploy log warns R2 is unavailable, enable R2
  on the Cloudflare account (dashboard → R2 → enable, free tier) and give
  the deploy token Workers R2 Storage edit permission, then redeploy.
- Before migrations, the deploy workflow creates a Neon branch
  `pre-deploy-<timestamp>` when `NEON_API_KEY` and `NEON_PROJECT_ID`
  GitHub secrets exist. When those Neon secrets are not set, the deploy
  workflow runs `scripts/pre-migration-snapshot.mjs`: it probes the server
  major version, uses/installs the matching PostgreSQL client (currently 18
  from PGDG, so a runner `pg_dump` 16 cannot fail against PostgreSQL 18),
  dumps `DATABASE_URL` with `--format=custom` (without the rows of
  `webhook_receipts` and `ai_cache`), verifies the archive with
  `pg_restore --list`, and uploads it to the private R2 bucket
  `project-management-archive` at
  `pre-migration/pre-deploy-<timestamp>-<sha>.dump`. Connection details are
  passed through PostgreSQL environment variables, never command arguments or
  logs. A green deploy with the `Pre-migration pg_dump created and verified`
  log line proves the dump and readback passed and the R2 upload succeeded;
  skipped snapshot warnings still continue with atomic migrations (PRJ-749)
  and are not backup proof. A deploy with no pending migration takes no
  dump and logs `No pending migrations`. CI also exercises `--verify` against PostgreSQL 18.
- **Code rollback**: `npx wrangler deployments list -c apps/worker/wrangler.jsonc`
  then `npx wrangler rollback -c apps/worker/wrangler.jsonc` (or deploy
  the previous green commit). The deploy log prints recent deployments
  before each deploy.
- **Schema rollback**: migrations are additive; prefer rolling code back
  and leaving schema. If a migration itself is bad:
  - **From R2 pre-migration dump**: download with
    `npx wrangler r2 object get project-management-archive/pre-migration/<file>.dump --file restore.dump --remote`,
    then restore onto a fresh Neon branch with
    `pg_restore --clean --if-exists --no-owner --no-acl -d "$BRANCH_DATABASE_URL" restore.dump`.
  - **From Neon branch**: Neon console → Branches → restore `pre-deploy-<timestamp>`.
  - **From nightly JSONL archive**: replay onto a non-production branch with
    `RESTORE_TARGET=neon-branch PRODUCTION_DATABASE_HOST=<prod-host> DATABASE_URL="$BRANCH_DATABASE_URL" node --experimental-strip-types apps/worker/scripts/restore-archive.ts archive.jsonl`
    (docs/archive.md). Automated restore rehearsals run on every CI check
    in `apps/worker/test/restore-archive.test.ts`. Rehearse on a branch,
    never production.

## Neon data transfer

Neon Free allows 5 GB of data sent per project per month. Over that it
suspends the database until the next month and every API route returns 503
(25 December 2026). The limit counts data sent, not data stored. Large
readers, measured on the 24 December 2026 dump (579 MB uncompressed):

| Reader | Before | Now |
| --- | --- | --- |
| Pre-migration `pg_dump` | 579 MB, every deploy | about 153 MB, only with a pending migration |
| R2 archive | about 145 MB, every night | about 110 MB, once a week |

Check a new job that reads whole tables against this limit before it ships.

## Retention (PRJ-748)

Nightly pruning (`apps/worker/src/retention.ts`): notifications, pings,
dialog logs and board posts 7 days, read or not (starred and pinned ones are
kept, and a thread goes only when its newest message is 7 days old), applied
webhook receipts 7 days, unapplied 90 days, sync runs 90 days, expired
sessions/verifications immediately, auth-rate windows 2 days,
idempotency keys 7 days, AI cache 30 days. Issue/ticket history is
never pruned. Traffic logs live in the separate `LOG_DATABASE_URL`
database; prune `api_requests` there on the same schedule if it grows.
