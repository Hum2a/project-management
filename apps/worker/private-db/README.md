# Private database rehearsal

Use a disposable PostgreSQL database separate from the public archive. A local
operator creates two login roles named `pm_runtime` and `pm_import` without
role memberships, superuser, create or bypass privileges. Set their passwords
interactively with psql's password command. Keep the migration owner separate.

Apply `001-auth.sql` then `002-spaces.sql` and `003-projections.sql` once as the database owner with
`psql -X -v ON_ERROR_STOP=1 -1` and all files via `-f`. The first file is the
compiled Better Auth 1.7.30 PostgreSQL migration with email OTP and API Key
plugins. Check upstream schema changes when updating either pinned package.
These files live outside the legacy migration runner by design.

Set local connection URLs in PM_TEST_OPERATOR, PM_TEST_RUNTIME and PM_TEST_IMPORT
and run `npm run test -w @pm/worker -- private.test.ts`. The suite creates
synthetic tenants. Destroy the disposable database after rehearsal.

To bootstrap, the operator issues one invitation to a verified address via psql
using the `owner_email` variable. The recipient must verify the emailed code
before accepting the invitation. No automatic first-user owner assignment.

```sql
with first_company as (insert into companies(name) values ('Example') returning id)
insert into invitations(company,email,role)
select id,lower(:'owner_email'),'owner' from first_company;
```

The Worker needs PRIVATE_DATABASE_URL for pm_runtime, PRIVATE_ORIGIN as an
exact HTTPS origin (localhost HTTP is allowed), PRIVATE_AUTH_SECRET of at least
32 high-entropy characters and a trusted PRIVATE_MAIL service binding exposing
deliver(email, otp). The test binding captures synthetic codes in process.
Use a fresh dedicated secret. Never send a code to logging or analytics.
