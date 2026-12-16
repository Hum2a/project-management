-- Only explicit public copy can be selected without tenant context.
create table public_summaries (
  slug uuid primary key, summary text not null check(length(summary) between 1 and 200)
);
grant select,insert,delete on public_summaries to pm_runtime;
create index records_by_space on records(company,space,created desc,id);
create index membership_by_person on memberships(person);
create index invites_by_email on invitations(email);
create index audit_by_account on events(company,occurred desc);
create table incoming (
  company uuid, space uuid, connection uuid, fingerprint text, external_id text not null,
  received timestamptz not null default now(), processed timestamptz,
  primary key(company,space,connection,fingerprint),
  foreign key(company,space,connection) references connections
);
alter table incoming enable row level security;
alter table incoming force row level security;
create policy tenant on incoming using (
  company::text=current_setting('pm.company',true) and space::text=current_setting('pm.space',true)
);
grant select,insert,update on incoming to pm_runtime;
-- Batch identity can only create import issues. It cannot create queue or message records.
create policy import_only on records as restrictive for all to pm_import
  using (kind='issue' and author='import')
  with check (kind='issue' and author='import' and parent is null and recipient is null);
