// Offline fixtures only. Never import this module into a Worker or scheduled handler.
import type pg from "pg";
import type { Candidate } from "./backfill.ts";
import { field, requireOpen, uuid } from "./policy.ts";

function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw Error(reason);
}
function shape(row: object, allowed: string) {
  check(row && typeof row === "object" && !Array.isArray(row) &&
    Object.keys(row).every(key => allowed.split(" ").includes(key)), "unexpected field");
}
function id(value: string) {
  check(typeof value === "string" && uuid.test(value), "noncanonical ID");
  return value;
}
function label(value: string) {
  check(field(value) === value, "noncanonical name");
  return value.normalize("NFKC").replace(/\s+/g," ").toLowerCase();
}
function unique(values: string[]) {
  check(new Set(values).size === values.length, "duplicate identity or label");
}
function mapping(workspace: string, project: string) {
  return { source:id(project).replaceAll("-",""), upstream:`fixture://${id(workspace)}/projects/${project}` };
}

interface Seed {
  company:string; name:string; owner:string; workspace:string;
  spaces:{ id:string; name:string; projects:string[] }[];
}

// New accounts only. A replay verifies the original transaction, never repairs
// drift, reinstates a cancelled invite or reopens a paused import.
export async function bootstrap(db:pg.Client, seed:Seed, checkpoint:string, commit:boolean) {
  shape(seed,"company name owner workspace spaces");
  const company = id(seed.company);
  const workspace = id(seed.workspace);
  const name = label(seed.name);
  check(typeof seed.owner === "string" && /^[a-z0-9._+-]{1,64}@example\.invalid$/.test(seed.owner), "fixture owner required");
  check(Array.isArray(seed.spaces) && seed.spaces.length && seed.spaces.length <= 50, "invalid spaces");
  const projects = seed.spaces.flatMap(space => {
    shape(space,"id name projects");
    check(Array.isArray(space.projects), "invalid project list");
    return space.projects.map(id);
  });
  check(projects.length <= 2000, "too many mappings");
  unique(projects);
  unique(seed.spaces.map(space => id(space.id)));
  unique(seed.spaces.map(space => label(space.name)));

  await db.query("begin isolation level serializable");
  try {
    check((await db.query(`select 1 where current_user='postgres' and current_database()='pm_rehearsal'
      and inet_server_addr()='127.0.0.1'`)).rowCount, "wrong operator");
    await db.query("set local lock_timeout='3s'");
    const companies = (await db.query("select id,name from companies")).rows;
    check(!companies.some(c => c.id !== company && label(c.name) === name), "ambiguous company");
    const existing = companies.find(c => c.id === company);
    if (existing) {
      check(existing.name === seed.name && (await db.query(`select 1 from events where company=$1
        and actor='operator' and operation='fixture.seed' and target=$2`,[company,checkpoint])).rowCount, "seed changed");
      check((await db.query(`select 1 from invitations where company=$1 and email=$2 and role='owner' and expires>now()
        union all select 1 from people p join "user" u on p.person=u.id
        where p.company=$1 and u.email=$2 and u."emailVerified" and p.role='owner'`,[company,seed.owner])).rowCount === 1,
        "missing owner or invitation");
    } else {
      await db.query("insert into companies(id,name) values($1,$2)",[company,seed.name]);
      await db.query("insert into invitations(company,email,role) values($1,$2,'owner')",[company,seed.owner]);
      await db.query("insert into events(company,actor,operation,target) values($1,'operator','fixture.seed',$2)",[company,checkpoint]);
    }
    // A synthetic workspace is never shared across companies, even for different projects.
    check(!(await db.query(`select 1 from import_sources where company<>$1 and starts_with(upstream,$2)`,
      [company,`fixture://${workspace}/projects/`])).rowCount, "workspace already assigned");
    for (const space of seed.spaces) {
      const scope = [company,space.id];
      await requireOpen(db,company,space.id);
      const matches = (await db.query("select company,name from spaces where id=$1",[space.id])).rows;
      if (existing) {
        check(matches.length===1 && matches[0].company===company && matches[0].name===space.name, "space changed");
      } else {
        check(!matches.length, "space already assigned");
        await db.query("insert into spaces(company,id,name) values($1,$2,$3)",[...scope,space.name]);
      }
      for (const project of space.projects) {
        const {source,upstream} = mapping(workspace,project);
        const args = [...scope,source,upstream];
        if (existing) {
          check((await db.query(`select 1 from import_sources where company=$1 and space=$2 and source=$3
            and upstream=$4 and active`,args)).rowCount, "mapping changed");
        } else {
          await db.query("insert into import_sources values($1,$2,$3,$4,true)",args);
        }
      }
    }
    await db.query(commit ? "commit" : "rollback");
    return { newAccounts:existing ? 0 : 1, spaces:seed.spaces.length, mappings:projects.length, rolledBack:!commit };
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
}

interface Row {
  id:string; uri:string; title:string; body:string; created:string; disposition?:string;
}
interface Snapshot {
  company:string; space:string; workspace:string; project:string;
  projects:Row[]; issues:(Row & {project:string})[];
  references:{from:string; to:string; disposition?:string}[];
}

// One project per batch. Compare unparsed, canonical fixture URIs. No URL
// resolution, redirects, aliases, prefix matching or lookup by display name.
export function classify(snapshot:Snapshot) {
  shape(snapshot,"company space workspace project projects issues references");
  const {company,space,workspace,project,projects,issues,references} = snapshot;
  id(company);
  id(space);
  const {source,upstream} = mapping(workspace,project);
  check(Array.isArray(projects) && Array.isArray(issues) && Array.isArray(references) &&
    projects.length+issues.length <= 500 && references.length <= 500, "invalid snapshot");
  unique([...projects,...issues].map(row => id(row.id)));
  for (const row of projects) {
    shape(row,"id uri title body created disposition");
    check(row.uri === mapping(workspace,row.id).upstream, "project identity mismatch");
  }
  const target = projects.find(row => row.id === project);
  check(target?.disposition === "approved", "missing approved project");
  const names = projects.map(row => label(row.title));
  const report = { sameNameProjects:names.filter(n=>n===label(target.title)).length-1,
    otherProjects:projects.length-1, excluded:0, unmapped:0, plannedReferences:0, unresolvedReferences:0,
    excludedReferences:0 };
  const batch:Candidate[] = [];
  const links = new Map<string,{legacy:string; detail:string}>();
  function include(row:Row, kind:"project"|"issue") {
    const record = "import:"+source+":"+row.id;
    links.set(row.uri,{legacy:`/${kind}s/${row.id}`,
      detail:`/api/v2/accounts/${company}/spaces/${space}/detail?id=${encodeURIComponent(record)}`});
    batch.push({company,space,source,upstream,kind,disposition:"approved",id:row.id,
      title:field(row.title),body:field(row.body,12000),created:row.created,parent:kind==="issue" ? project : undefined});
  }
  include(target,"project");
  for (const row of issues) {
    shape(row,"id uri title body created disposition project");
    check(row.uri === mapping(workspace,row.project).upstream+"/issues/"+row.id, "issue identity mismatch");
    if (row.disposition==="exclude") report.excluded++;
    else if (row.project!==project || row.disposition!=="approved") report.unmapped++;
    else include(row,"issue");
  }
  check(batch.length<=100, "batch too large");
  const edges = [];
  const seen = new Set<string>();
  for (const ref of references) {
    shape(ref,"from to disposition");
    check(typeof ref.from==="string" && typeof ref.to==="string", "invalid reference");
    const pair = JSON.stringify([ref.from,ref.to]);
    check(!seen.has(pair), "duplicate reference");
    seen.add(pair);
    const from = links.get(ref.from), to = links.get(ref.to);
    if (ref.disposition==="exclude") report.excludedReferences++;
    else if (!from || !to || from===to || ref.disposition!=="approved") report.unresolvedReferences++;
    else edges.push({from:from.detail,to:to.detail});
  }
  report.plannedReferences = edges.length;
  return {company,space,source,batch,links,edges,report};
}
