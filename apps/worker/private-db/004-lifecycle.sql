-- Separate offline import and job roles. No legacy runner or cron uses these tables.
alter table agent_permissions drop constraint agent_permissions_action_check;
alter table agent_permissions add constraint agent_permissions_action_check
  check(action in ('read','write','export','queue','propose','source','files','digest'));

create table binary_files (
  company uuid, space uuid, record text, payload bytea not null check(octet_length(payload) between 1 and 16384),
  checksum bytea generated always as (sha256(payload)) stored,
  primary key(company,space,record),
  foreign key(company,space,record) references records on delete cascade
);
create table import_sources (
  company uuid, space uuid, source text, upstream text not null unique,
  active boolean not null default false,
  primary key(company,space,source), unique(company,space,source,upstream),
  foreign key(company,space) references spaces
);
create table provenance (
  company uuid, space uuid, source text, upstream text not null, external_id text, record text not null,
  checksum bytea not null check(octet_length(checksum)=32),
  primary key(company,space,source,external_id), unique(company,space,record),
  foreign key(company,space,source,upstream) references import_sources(company,space,source,upstream),
  foreign key(company,space,record) references records on delete cascade
);
create table digest_leases (
  company uuid, space uuid, slot timestamptz not null, fence uuid not null,
  agent uuid not null, credential text not null,
  foreign key(company,agent,credential) references credentials(company,agent,id),
  expires timestamptz not null, completed boolean not null default false,
  primary key(company,space), foreign key(company,space) references spaces
);
do $$
declare t text;
begin
  foreach t in array array['binary_files','import_sources','provenance','digest_leases'] loop
    execute format('alter table %I enable row level security',t);
    execute format('alter table %I force row level security',t);
    execute format('create policy tenant on %I using (
      company::text=current_setting(''pm.company'',true)
      and space::text=current_setting(''pm.space'',true))',t);
  end loop;
end $$;
grant select,insert on binary_files to pm_runtime;
grant select on import_sources to pm_import;
grant select,insert on provenance to pm_import;
alter policy import_only on records
  using (author='import' and kind in ('issue','project','document','comment','history','archive','digest'))
  with check (author='import' and recipient is null and kind in ('issue','project','document','comment','history','archive','digest'));
grant select,insert,update on digest_leases to pm_job;
grant select(company,space,id,kind),insert on records to pm_job;
create policy job_only on records as restrictive for all to pm_job
  using (kind='issue' and recipient is null)
  with check (kind='digest' and author='job' and recipient is null and parent is null);

-- Only the isolated operator can set a retention decision or containment state.
create table recovery_policy (
  company uuid, space uuid, keep_days int not null check(keep_days between 1 and 36500),
  legal_hold boolean not null default true, quarantined boolean not null default false,
  primary key(company,space), foreign key(company,space) references spaces
);
alter table recovery_policy enable row level security;
alter table recovery_policy force row level security;
create policy tenant on recovery_policy using (
  company::text=current_setting('pm.company',true) and space::text=current_setting('pm.space',true)
);
grant select on recovery_policy to pm_runtime,pm_import;

-- Only the operator pairs or resumes a provider. Runtime may pause an active
-- mapping, never create a destination, change its identity or turn it back on.
revoke insert,update,delete on connections from pm_runtime;
grant update(active) on connections to pm_runtime;
create policy pause_only on connections as restrictive for update to pm_runtime
  using (active) with check (not active);
revoke update on incoming from pm_runtime;
grant update(processed) on incoming to pm_runtime;
revoke insert,delete on companies from pm_runtime;
revoke update,delete on spaces from pm_runtime;
revoke update on publications from pm_runtime;
