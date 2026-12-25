# Archive backup

The admin endpoint `GET /api/archive.jsonl` streams the archive as JSON Lines. Each line is `{"table":"issues","row":{...}}`. Admin authentication required.

Only allow-listed account-scoped data tables are exported (`ARCHIVE_TABLES` in `apps/worker/src/archive.ts`). Auth, account, token and idempotency tables are never exported, and a table in neither list fails the export so new migrations choose deliberately (PRJ-721). Export pages through rows and streams; attachment metadata and bytes travel as separate lines (`ticket_attachments`, then one `ticket_attachment_data` line per file still in Postgres) so memory stays bounded (PRJ-746).

Once a week the nightly cron writes the same stream to R2 bucket `project-management-archive` (multipart) when the `ARCHIVE` binding is present. The deploy workflow provisions the bucket and injects the binding when the Cloudflare token allows it, and warns instead of failing when it cannot (PRJ-745, docs/runbook.md). It is weekly because each export reads about 110 MB out of Neon, which meters data sent; if a week's export fails, the next night tries again. An `issue_events` line leaves out `raw` when it equals `payload`, and the restore script puts it back. Objects under `archive/` older than 30 days are deleted on the next nightly run. Attachment uploads also use this bucket under `attachments/` when bound (PRJ-747).

## Restore onto a Neon branch

Do not point this at production.

1. Create a Neon branch from the archive database.
2. Save that branch URL as `DATABASE_URL` in the shell. Leave production `PRODUCTION_DATABASE_HOST` set to the production endpoint hostname.
3. Run:

```
RESTORE_TARGET=neon-branch PRODUCTION_DATABASE_HOST=ep-production.region.aws.neon.tech \
  node --experimental-strip-types apps/worker/scripts/restore-archive.ts archive.jsonl
```

The script inserts rows inside one transaction and rolls back unless `RESTORE_TARGET` is exactly `neon-branch` and the host is a `*.neon.tech` name other than `PRODUCTION_DATABASE_HOST`.
