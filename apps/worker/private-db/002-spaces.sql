-- Dedicated database, run as migration owner. Runtime and import roles are provisioned separately.
revoke create on schema public from public;
create table companies (
  id uuid primary key default gen_random_uuid(), name text not null
);
create table spaces (
  company uuid references companies, id uuid default gen_random_uuid(), name text not null,
  primary key(company,id)
);
create table people (
  company uuid references companies, person text references "user", role text not null check(role in ('owner','admin','member')),
  primary key(company,person)
);
create table invitations (
  id uuid primary key default gen_random_uuid(), company uuid not null references companies,
  email text not null check(email = lower(email)), role text not null check(role in ('owner','admin','member')),
  expires timestamptz not null default now() + interval '48 hours', unique(company,email)
);
create table agents (
  company uuid references companies, id uuid default gen_random_uuid(), name text not null,
  active boolean not null default true, primary key(company,id)
);
create table credentials (
  company uuid not null, agent uuid not null, id text primary key, environment text not null,
  task text not null, cutoff timestamptz not null, revoked boolean not null default false,
  unique(company,agent,id), foreign key(company,agent) references agents
);
create table memberships (
  company uuid, space uuid, person text, role text not null check(role in ('admin','reader','editor')),
  primary key(company,space,person), foreign key(company,space) references spaces,
  foreign key(company,person) references people on delete cascade
);
create table agent_permissions (
  company uuid, space uuid, agent uuid, action text check(action in ('read','write','export','queue','propose','source')),
  primary key(company,space,agent,action), foreign key(company,space) references spaces,
  foreign key(company,agent) references agents
);
create table key_permissions (
  company uuid, space uuid, agent uuid, action text, credential text,
  primary key(company,space,agent,action,credential),
  foreign key(company,agent,credential) references credentials(company,agent,id),
  foreign key(company,space,agent,action) references agent_permissions on delete cascade
);
create table events (
  company uuid not null references companies, space uuid, actor text not null, credential text,
  operation text not null, target text, occurred timestamptz not null default now(),
  foreign key(company,space) references spaces
);
create table request_limits (
  bucket text primary key, minute timestamptz not null, hits integer not null
);
create table records (
  company uuid, space uuid, id text, kind text not null check(kind in
    ('issue','project','comment','document','attachment','history','digest','notification','board',
     'ping','receipt','archive','queue','proposal','source','webhook')),
  title text not null, body text not null, parent text, recipient text, author text not null,
  created timestamptz default now() not null, primary key(company,space,id),
  foreign key(company,space) references spaces,
  foreign key(company,space,parent) references records
);
create table edges (
  company uuid, space uuid, origin text, destination text,
  primary key(company,space,origin,destination),
  foreign key(company,space,origin) references records,
  foreign key(company,space,destination) references records
);
create table connections (
  company uuid, space uuid, id uuid default gen_random_uuid(), provider text not null check(provider in ('github','linear')),
  scope text not null, binding text not null unique, active boolean not null default false,
  primary key(company,space,id), unique(provider,scope), foreign key(company,space) references spaces
);
create table publications (
  company uuid, space uuid, record text, slug uuid unique default gen_random_uuid() not null,
  summary text not null, primary key(company,space,record), foreign key(company,space,record) references records
);
do $$
declare t text;
begin
  foreach t in array array['records','edges','connections','publications'] loop
    execute format('alter table %I enable row level security',t);
    execute format('alter table %I force row level security',t);
    execute format('create policy tenant on %I using (
      company::text = current_setting(''pm.company'',true)
      and space::text = current_setting(''pm.space'',true))',t);
  end loop;
end $$;
grant select,insert,update,delete on "user","session","account",verification,apikey,
  people,spaces,companies,invitations,agents,credentials,memberships,agent_permissions,key_permissions,
  request_limits,connections,publications to pm_runtime;
grant select,insert on events,records,edges to pm_runtime;
grant select,insert on records to pm_import;
