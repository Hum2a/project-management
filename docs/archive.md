# Archive backup

The admin endpoint `GET /api/archive.jsonl` returns every public table as JSON Lines. Each line is `{"table":"issues","row":{...}}`. Send the admin bearer token or a Cloudflare Access JWT.

The nightly cron writes the same file to R2 only when the Worker has an `ARCHIVE` binding. That binding is not in `wrangler.jsonc` until the bucket exists, so a deploy cannot fail on a missing bucket. Objects under `archive/` older than 30 days are deleted on the next nightly run.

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
