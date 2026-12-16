-- Standalone private schema only. No definer rights, row deletion or content updates.
create table record_locations (
  company uuid, space uuid not null, id text, previous uuid[] not null, revision bigint not null default 1,
  primary key(company,id), foreign key(company,space) references spaces
);
alter table record_locations enable row level security;
alter table record_locations force row level security;
create policy location_lookup on record_locations for select to pm_runtime using (
  company::text=current_setting('pm.company',true) and
  (space::text=current_setting('pm.space',true) or current_setting('pm.space',true)=any(previous::text[]))
);
create policy location_write on record_locations for all to pm_runtime
  using (company::text=current_setting('pm.company',true) and space::text=current_setting('pm.space',true))
  with check (company::text=current_setting('pm.company',true) and space::text=current_setting('pm.move_to',true)
    and id=any(string_to_array(current_setting('pm.move_ids',true),','))
    and current_setting('pm.space',true)=any(previous::text[]));
grant select,insert,update(space,previous,revision) on record_locations to pm_runtime;

-- The ordinary tenant policy remains the source filter. PostgreSQL checks
-- SELECT visibility on the updated tuple as well as UPDATE WITH CHECK.
create policy move_destination on records for select to pm_runtime using (
  company::text=current_setting('pm.company',true) and space::text=current_setting('pm.move_to',true)
  and kind in ('project','issue') and recipient is null
  and id=any(string_to_array(current_setting('pm.move_ids',true),','))
  and exists (select 1 from memberships m where m.company=records.company and m.space=records.space
    and m.person=current_setting('pm.move_actor',true) and m.role='admin')
);
create policy move_check on records for update to pm_runtime using (false)
  with check (company::text=current_setting('pm.company',true) and space::text=current_setting('pm.move_to',true));
create policy move_only on records as restrictive for update to pm_runtime
  using (company::text=current_setting('pm.company',true) and space::text=current_setting('pm.space',true)
    and kind in ('project','issue') and author like 'human:%' and recipient is null
    and id=any(string_to_array(current_setting('pm.move_ids',true),','))
    and exists (select 1 from people p join memberships m using(company,person)
      where p.company=records.company and p.person=current_setting('pm.move_actor',true)
      and p.role='owner' and m.space=records.space and m.role='admin'))
  with check (company::text=current_setting('pm.company',true) and space::text=current_setting('pm.move_to',true)
    and exists (select 1 from memberships m where m.company=records.company and m.space=records.space
      and m.person=current_setting('pm.move_actor',true) and m.role='admin'));
grant update(space) on records to pm_runtime;
