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

Apply `001-auth.sql` then `002-spaces.sql`, `003-projections.sql`, `004-lifecycle.sql`, `005-project-moves.sql`, `006-archive.sql` and `007-friends.sql` (invite-only site access and self-created workspaces; see [friends sign-in](../../../docs/friends-sign-in.md)) once as the database owner with
`psql -X -v ON_ERROR_STOP=1 -1` and all files via `-f`. The first file is the
compiled Better Auth 1.7.30 PostgreSQL migration with email OTP and API Key
plugins. Check upstream schema changes when updating either pinned package.
These files live outside the legacy migration runner by design.

CI runs the same private suites with `node scripts/private-ci-db.mjs <loopback admin URL>`, which creates a throwaway database and one-run role passwords and applies every numbered file in order.

The runner supplies PM_TEST_OPERATOR, PM_TEST_RUNTIME, PM_TEST_IMPORT and PM_TEST_JOB for pm_rehearsal plus a separate seeded public DATABASE_URL. Do not point these variables at a shared database.

For repeatable synthetic onboarding use [the seed and dry-run commands](../../../docs/private-spaces.md#synthetic-operator-onboarding-and-classification).
The rehearsal runs them through Node, accepts a synthetic invitation via the Worker
and verifies that explicit membership is still necessary. The optional browser run
covers a keyboard move on a mobile viewport. The Worker checks forced RLS on
record_locations and archive_reviews too. An installation missing 006 fails the private role check.

## Separately approved staging setup

Use a dedicated free-tier PostgreSQL instance with no paid upgrade or shared
legacy connection. Verify available capacity, connection limits, backup options
and TLS certificate validation first. Stop if the free tier cannot provide
the required isolation. Use a private migration-owner connection to
`pm_private_staging` on `<staging-postgres-host>`. Create the three distinct
roles above without inherited memberships, ownership, schema or database CREATE,
replication, role creation, database creation, superuser or BYPASSRLS. Restrict
network and database access. Check effective permissions, including PUBLIC and
provider defaults. Apply files 001 through 006 together on the fresh database.
Only the migration owner runs DDL. Never bind it or either offline role to the Worker.

For a separately authorized empty staging fixture, review one account UUID and
a synthetic test mailbox under owner control. Use psql variables from a protected
operator session. A repeat with the same UUID creates no new invitation. Inspect
existing state on any mismatch. Do not renew expired or cancelled access automatically.

```sql
with created as (
  insert into companies(id,name) values (:'company_id'::uuid, :'fixture_name')
  on conflict (id) do nothing returning id
)
insert into invitations(company,email,role)
select id,lower(:'owner_email'),'owner' from created;
```

Use a dedicated HTTPS host such as `https://<staging-host>` for both the console
and API. Set PRIVATE_ORIGIN to exactly that origin with no path or trailing slash.
Provide a separate staging secret and a verified TLS PRIVATE_DATABASE_URL for
pm_runtime through the staging secret store. Bind PRIVATE_MAIL to a reviewed
staging service exposing `deliver(email, otp)` and restricted to the approved
test mailbox. Verify delivery and log redaction independently. No provider,
job or import bindings are required. Only after staging approval enable the
flag last, sign in at /spaces, accept the invitation, create two fixture spaces
and verify both allowed and denied moves. Test disablement and backup recovery
before considering production. The fixture bootstrap and old backfill remain loopback only.
For generated GitHub, Linear and native snapshots, use the separate
[operator procedure](../../../docs/private-spaces.md#staged-project-snapshots).
Only the dedicated staging CLI accepts an explicitly pinned staging host.

Leave PRIVATE_SPACES_ENABLED unset for a code-only release. Only the exact
string `true` activates a separately approved instance. The Worker needs PRIVATE_DATABASE_URL for pm_runtime, PRIVATE_ORIGIN as an
exact HTTPS origin (localhost HTTP is allowed), PRIVATE_AUTH_SECRET of at least
32 high-entropy characters and a trusted PRIVATE_MAIL service binding exposing
deliver(email, otp). The browser rehearsal uses a send-only HTTP adapter on a random loopback
port with one synthetic recipient. It cannot deliver external mail.
Use a fresh dedicated secret. Never send a code to logging or analytics.
