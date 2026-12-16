# Private database rehearsal

For the complete synthetic suite, run `npm ci` and then
`node scripts/private-rehearsal.mjs` from the repository root. Use Node 22.12+
and a non-root account. Put initdb, pg_ctl and postgres from a PostgreSQL server
installation on PATH. On Linux, `export PATH="$(pg_config --bindir):$PATH"`
works with matching server tools installed. With Playwright Chromium installed,
add `--browser` to build the web app and exercise the private console.
The command uses fresh loopback databases, generated disposable credentials and
synthetic mail. It cleans up the temporary cluster when it exits. See the
[operator runbook](../../../docs/private-spaces.md) for expected checks and limits.

For manual inspection, use a disposable PostgreSQL database separate from the public archive. A local
operator creates three login roles named `pm_runtime`, `pm_job` and `pm_import` without
role memberships, superuser, create or bypass privileges. Set their passwords
interactively with psql's password command. Keep the migration owner separate.

Apply `001-auth.sql` then `002-spaces.sql`, `003-projections.sql` and `004-lifecycle.sql` once as the database owner with
`psql -X -v ON_ERROR_STOP=1 -1` and all files via `-f`. The first file is the
compiled Better Auth 1.7.30 PostgreSQL migration with email OTP and API Key
plugins. Check upstream schema changes when updating either pinned package.
These files live outside the legacy migration runner by design.

The runner supplies PM_TEST_OPERATOR, PM_TEST_RUNTIME, PM_TEST_IMPORT and PM_TEST_JOB for pm_rehearsal plus a separate seeded public DATABASE_URL. Do not point these variables at a shared database.

To bootstrap, the operator issues one invitation to a verified address via psql
using the `owner_email` variable. The recipient must verify the emailed code
before accepting the invitation. No automatic first-user owner assignment.

```sql
with first_company as (insert into companies(name) values ('Example') returning id)
insert into invitations(company,email,role)
select id,lower(:'owner_email'),'owner' from first_company;
```

Leave PRIVATE_SPACES_ENABLED unset for a code-only release. Only the exact
string `true` activates a separately approved instance. The Worker needs PRIVATE_DATABASE_URL for pm_runtime, PRIVATE_ORIGIN as an
exact HTTPS origin (localhost HTTP is allowed), PRIVATE_AUTH_SECRET of at least
32 high-entropy characters and a trusted PRIVATE_MAIL service binding exposing
deliver(email, otp). The test binding captures synthetic codes in process.
Use a fresh dedicated secret. Never send a code to logging or analytics.
