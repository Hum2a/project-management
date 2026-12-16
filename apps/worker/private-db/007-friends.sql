-- Invite-only sign-in for friends: site access, self-created workspaces and
-- collaborator invitations that can carry one space role.
-- Run once as the migration owner after 001-006, like the other files.
-- Creates no rows. The owner bootstraps the first site admin separately
-- (docs/friends-sign-in.md, "Owner steps").

-- Who may sign in to the site at all, and who may create workspaces.
-- 'invited' rows expire; the first verified sign-in turns them 'active'.
-- 'suspended' blocks sign-in for that address even if it belongs to workspaces.
create table site_access (
  email text primary key check (email = lower(email) and length(email) <= 254),
  person text unique references "user" on delete set null,
  status text not null default 'invited' check (status in ('invited','active','suspended')),
  admin boolean not null default false,
  workspaces integer not null default 1 check (workspaces between 0 and 20),
  invited_by text references "user" on delete set null,
  created timestamptz not null default now(),
  expires timestamptz not null default now() + interval '7 days',
  accepted timestamptz
);

-- Who created a workspace, for the per-person quota.
alter table companies
  add column created_by text references "user" on delete set null,
  add column created timestamptz not null default now();

-- A collaborator invitation may grant one explicit space role on acceptance.
alter table invitations
  add column space uuid,
  add column access text check (access in ('reader','editor','admin')),
  add column invited_by text references "user" on delete set null,
  add constraint invitation_space foreign key (company, space) references spaces on delete cascade,
  add constraint invitation_access check ((space is null) = (access is null));

grant select, insert, update on site_access to pm_runtime;

-- The runtime role still cannot insert companies directly (004). This is the
-- only way a signed-in person gets a new workspace: an active, unsuspended
-- site_access row for their verified email, and quota left. It never attaches
-- to an existing company, so it cannot reach pre-existing spaces or records.
create function create_workspace(p_person text, p_name text, p_space text)
returns table (company uuid, space uuid)
language plpgsql security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_column
declare
  v_email text;
  v_quota integer;
  v_used integer;
  v_company uuid;
  v_space uuid;
begin
  if p_name is null or length(btrim(p_name)) not between 1 and 100
     or p_space is null or length(btrim(p_space)) not between 1 and 100 then
    raise exception 'invalid workspace name' using errcode = '22023';
  end if;
  select u.email into v_email from "user" u where u.id = p_person and u."emailVerified";
  if v_email is null then
    raise exception 'not eligible' using errcode = '42501';
  end if;
  -- Serialize concurrent creations by the same person so the quota holds.
  select a.workspaces into v_quota from site_access a
    where a.email = lower(v_email) and a.status = 'active' and a.person = p_person
    for update;
  if v_quota is null then
    raise exception 'not eligible' using errcode = '42501';
  end if;
  select count(*) into v_used from companies c where c.created_by = p_person;
  if v_used >= v_quota then
    raise exception 'workspace quota reached' using errcode = '42501';
  end if;
  insert into companies(name, created_by) values (btrim(p_name), p_person) returning id into v_company;
  insert into people(company, person, role) values (v_company, p_person, 'owner');
  insert into spaces(company, name) values (v_company, btrim(p_space)) returning id into v_space;
  insert into memberships(company, space, person, role) values (v_company, v_space, p_person, 'admin');
  insert into events(company, space, actor, operation, target)
    values (v_company, null, p_person, 'POST workspaces', v_company::text);
  return query select v_company, v_space;
end $$;

revoke all on function create_workspace(text, text, text) from public;
grant execute on function create_workspace(text, text, text) to pm_runtime;
