-- Independent, offline access reviews. Neither loader nor Worker issues them.
create table archive_authorities (
  authority text primary key, scope text unique not null, company uuid not null references companies,
  unique(company,authority,scope)
);
create table archive_reviews (
  company uuid, space uuid, authority text not null, scope text not null, upstream text,
  digest text not null check(digest ~ '^[a-f0-9]{64}$'), readers jsonb not null,
  verified timestamptz not null, expires timestamptz not null,
  active boolean not null default false, initial boolean not null default false,
  primary key(company,space,upstream), foreign key(company,space) references spaces,
  foreign key(company,authority,scope) references archive_authorities(company,authority,scope),
  check(expires>verified and expires<=verified+interval '24 hours'),
  check(starts_with(upstream,authority||'/'))
);
create unique index one_initial_space on archive_reviews(upstream) where initial;
alter table archive_reviews enable row level security;
alter table archive_reviews force row level security;
create policy review_lookup on archive_reviews for select using (
  company::text=current_setting('pm.company',true) and space::text=current_setting('pm.space',true)
);
grant select on archive_reviews to pm_import,pm_runtime;

-- FORCE also applies to non-superuser migration owners. Only the owner
-- can attest a review, with an explicit scope even in an operator session.
do $$ begin
  execute format('create policy review_owner on archive_reviews for all to %I using (
    company::text=current_setting(''pm.company'',true) and space::text=current_setting(''pm.space'',true))',current_user);
end $$;

-- Review changes cannot race a move or the offline serializable snapshot.
create function lock_review() returns trigger language plpgsql as $$
declare c uuid; s uuid;
begin
  if tg_op='DELETE' then c:=old.company; s:=old.space;
  else c:=new.company; s:=new.space; end if;
  if tg_op='UPDATE' and (old.company,old.space,old.authority,old.upstream,old.scope,old.initial)
      is distinct from (new.company,new.space,new.authority,new.upstream,new.scope,new.initial)
    then raise exception 'immutable review'; end if;
  perform pg_advisory_xact_lock_shared(hashtextextended(c::text,202));
  perform pg_advisory_xact_lock(hashtextextended(c::text||s::text,0));
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
create trigger review_changes before insert or update or delete on archive_reviews
  for each row execute function lock_review();

-- Only scoped person IDs and roles. Any agent grant makes the audience ineligible.
create view archive_audience with (security_barrier=true) as
  select jsonb_agg(jsonb_build_array(person,role) order by person collate "C") as readers
  from memberships where company::text=current_setting('pm.company',true)
    and space::text=current_setting('pm.space',true)
    and not exists (select from agent_permissions where company::text=current_setting('pm.company',true)
      and space::text=current_setting('pm.space',true));
grant select on archive_audience to pm_import,pm_runtime;

-- Inactive, immutable snapshot metadata follows the actual root row. No
-- connection, credential, approval or active import mapping can follow it.
alter table import_sources
  add column archive_root text, add column digest text, add column scope text,
  add constraint snapshot_fields check (
    (archive_root is null and digest is null and scope is null) or
    (not active and archive_root is not null and digest is not null and scope is not null)),
  add foreign key(company,space,archive_root) references records on update cascade;
create unique index archive_by_root on import_sources(company,space,archive_root) where archive_root is not null;
alter table provenance drop constraint provenance_company_space_record_fkey,
  add foreign key(company,space,record) references records on update cascade on delete cascade,
  alter constraint provenance_company_space_source_upstream_fkey deferrable initially deferred;
alter table edges drop constraint edges_company_space_origin_fkey,
  drop constraint edges_company_space_destination_fkey,
  add foreign key(company,space,origin) references records on update cascade,
  add foreign key(company,space,destination) references records on update cascade;
grant select on import_sources,provenance to pm_runtime;
grant insert on import_sources to pm_import;
grant select,insert on edges to pm_import;
create policy archive_edge_reads on edges as restrictive for select to pm_import using (
  exists (select from provenance p where p.company=edges.company and p.space=edges.space
    and p.record in (edges.origin,edges.destination))
);
-- The import role cannot read native records. Report only the affected
-- snapshot alias if a new child outside the approved graph has appeared.
create view archive_extra_children with (security_barrier=true) as
  select p.source from provenance p join records r
    on (p.company,p.space,p.record)=(r.company,r.space,r.parent)
  where p.company::text=current_setting('pm.company',true) and p.space::text=current_setting('pm.space',true)
    and not exists (select from provenance child where (child.company,child.space,child.source,child.record)
      =(p.company,p.space,p.source,r.id));
grant select on archive_extra_children to pm_import,pm_runtime;
create policy archive_insert on import_sources as restrictive for insert to pm_import with check (
  not active and archive_root is not null and exists (
    select from archive_reviews v where v.company=import_sources.company and v.space=import_sources.space
      and v.upstream=import_sources.upstream and v.scope=import_sources.scope and v.digest=import_sources.digest
      and v.initial and v.active and v.verified<=clock_timestamp() and v.expires>clock_timestamp()
      and v.readers=(select readers from archive_audience))
);
create policy archive_edges on edges as restrictive for insert to pm_import with check (
  exists (select from provenance a join provenance b using(company,space,source,upstream)
    join import_sources i using(company,space,source,upstream)
    where a.company=edges.company and a.space=edges.space and a.record=origin and b.record=destination
      and i.archive_root is not null)
);

-- Preserve the original same-company and dual-admin checks. The only extra
-- writable column remains records.space. The database moves dependent keys.
alter policy move_destination on records using (
  company::text=current_setting('pm.company',true) and space::text=current_setting('pm.move_to',true)
  and kind in ('project','issue','comment','history') and recipient is null
  and id=any(string_to_array(current_setting('pm.move_ids',true),','))
  and exists (select 1 from memberships m where m.company=records.company and m.space=records.space
    and m.person=current_setting('pm.move_actor',true) and m.role='admin')
);
alter policy move_only on records using (
  company::text=current_setting('pm.company',true) and space::text=current_setting('pm.space',true)
  and recipient is null and id=any(string_to_array(current_setting('pm.move_ids',true),','))
  and ((kind in ('project','issue') and author like 'human:%') or
    (author='import' and kind in ('project','issue','comment','history') and exists (
      select from provenance p join import_sources i using(company,space,source,upstream)
      where p.company=records.company and p.space=records.space and p.record=records.id
        and i.archive_root=current_setting('pm.move_root',true) and not i.active)))
  and exists (select 1 from people p join memberships m using(company,person)
    where p.company=records.company and p.person=current_setting('pm.move_actor',true)
    and p.role='owner' and m.space=records.space and m.role='admin')
);
