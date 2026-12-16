// Offline planning only. No fetch, DB, credential, grant or write interface.
// The review and the read transport must be independent inputs.
import { checksum } from "./archive.ts";
import { manifest, sourceKey, stageCheckpoint, type Project, type Source } from "./stage-projects.ts";
import { uuid } from "./policy.ts";

type Row = Project["records"][number];
type Stub = Pick<Row,"id"|"upstream"|"kind">;
export type Observation = {
  row:Row|Stub; revision:string; original:string|null;
};
export type Page = {
  source:Source; snapshot:string; cursor:string|null; next:string|null; hasMore:boolean;
  total:number; errors:unknown[]; items:Observation[];
};
export type ReadPage = (source:Readonly<Source>,cursor:string|null)=>Promise<Page>;
export type Decision = {
  id:string; revision:string; digest:string; disposition:"curated"|"exclude"|"restricted"|"unsupported";
};
export type Target = {
  source:Source; space:string; intent:"tentative"|"classification-only";
} | {
  source:Source; space:string; intent:"review"; snapshot:string; decisions:Decision[];
  audience:{readers:[string,string][]; agentGrants:number};
};
export type Review = { company:string; owner:string; targets:Target[] };

function check(ok:unknown,reason:string): asserts ok {
  if (!ok) throw Error(reason);
}
function exact(value:object,allowed:string) {
  check(value && typeof value==="object" && !Array.isArray(value) &&
    Object.keys(value).every(key=>allowed.split(" ").includes(key)),"unexpected fields");
}
const token = (s:string)=>typeof s==="string" && /^[A-Za-z0-9._:-]{1,128}$/.test(s);
const canonical = (s:string)=>typeof s==="string" && uuid.test(s);
const supported = ["project","issue","comment","history"];
const unsupported = ["attachment","assignment","link"] as const;
type Unsupported = typeof unsupported[number];

function pin(s:Source) {
  exact(s,"provider authority scope project");
  const key=sourceKey(s);
  check(s.provider==="github" ? s.project==="repository:"+s.authority :
    s.provider==="linear" ? canonical(s.project) : /^projects:project:[a-z0-9][a-z0-9-]*$/.test(s.project),
    "invalid project identity");
  return key;
}

function recordId(s:Source,row:Stub) {
  if (row.kind==="project") return row.id===s.project;
  if (s.provider==="linear") return canonical(row.id);
  if (s.provider==="github") return new RegExp("^"+row.kind+":[1-9][0-9]{0,19}$").test(row.id);
  if (row.kind==="issue") return /^projects:PRJ-[1-9][0-9]*$/.test(row.id);
  const prefix=row.kind==="comment" ? "projects:comment:" : "projects:event:";
  return row.id.startsWith(prefix) && canonical(row.id.slice(prefix.length));
}

// Canonical lexical aliases only. Never resolve, redirect or request a URL.
function alias(source:Source,row:Stub,value:string) {
  check(typeof value==="string" && value.length<=512,"invalid alias");
  const prefix=source.provider==="github" ? "https://github.com/"+source.scope+"/" :
    source.provider==="linear" ? "https://linear.app/"+source.scope+"/" : "/";
  if (source.provider==="github" && row.kind==="project") {
    check(value===prefix.slice(0,-1),"wrong repository URL");
    return value;
  }
  check(value.startsWith(prefix),"wrong alias scope");
  const path=value.slice(prefix.length);
  if (source.provider==="github") {
    check(row.kind==="issue" && /^(issues|pull)\/[1-9][0-9]*$/.test(path),"invalid GitHub alias");
    // Issues and PRs share one number sequence.
    return prefix+path.split("/")[1];
  }
  if (source.provider==="linear") {
    check(path.startsWith(row.kind+"/") &&
      /^(issue|project)\/[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)?$/.test(path),"invalid Linear alias");
    return prefix+path.split("/").slice(0,2).join("/").toLowerCase();
  }
  const route=row.kind==="issue" ? "issues/" : "projects/";
  const short=row.id.slice(row.id.lastIndexOf(":")+1);
  check((row.kind==="project" || row.kind==="issue") &&
    (path===route+row.id || path===route+short),"wrong native alias");
  return route+short.toLowerCase();
}

export function observationDigest(item:Observation) {
  const r=item.row as Partial<Row>;
  return checksum(["inventory.v1",r.upstream,r.id,r.kind,r.parent,r.created,r.title,r.body,item.revision,item.original]);
}

type Approved = Extract<Target,{intent:"review"}>;
function validate(review:Review) {
  exact(review,"company owner targets");
  check(canonical(review.company) && token(review.owner) && Array.isArray(review.targets) &&
    review.targets.length>0 && review.targets.length<=2000,"invalid review");
  const sources=new Set<string>(), names=new Map<string,string>(), scopes=new Map<string,string>();
  for (const t of review.targets) {
    exact(t,t.intent==="review" ? "space source intent snapshot decisions audience" : "space source intent");
    const key=pin(t.source);
    const authority=t.source.provider+":"+t.source.authority;
    const scope=t.source.scope;
    check(canonical(t.space) && !sources.has(key) && (!names.has(scope) || names.get(scope)===authority) &&
      (!scopes.has(authority) || scopes.get(authority)===scope),"conflicting mappings");
    sources.add(key); names.set(scope,authority); scopes.set(authority,scope);
    if (t.intent!=="review") {
      check(t.intent==="tentative" || t.intent==="classification-only","unreviewed mapping");
      continue;
    }
    exact(t.audience,"readers agentGrants");
    check(t.audience.agentGrants===0 && JSON.stringify(t.audience.readers)===JSON.stringify([[review.owner,"admin"]]),
      "owner-only review required");
    check(token(t.snapshot) && Array.isArray(t.decisions) && t.decisions.length>0 && t.decisions.length<=2000 &&
      new Set(t.decisions.map(d=>d.id)).size===t.decisions.length,"incomplete review");
    check(t.decisions.some(d=>d.id===t.source.project && d.disposition==="curated"),"missing project approval");
    for (const d of t.decisions) {
      exact(d,"id revision digest disposition");
      check(token(d.id) && token(d.revision) && typeof d.digest==="string" && /^[a-f0-9]{64}$/.test(d.digest) &&
        ["curated","exclude","restricted","unsupported"].includes(d.disposition),"invalid classification");
    }
  }
}

async function readAll(t:Approved,read:ReadPage) {
  const pages = new Set<string|null>();
  const decisions=new Map(t.decisions.map(d=>[d.id,d]));
  const observations:Observation[]=[];
  let cursor:string|null=null;
  const upstream=pin(t.source);
  do {
    check(!pages.has(cursor) && pages.size<2000,"pagination cycle");
    pages.add(cursor);
    const page:Page=structuredClone(await read(Object.freeze({...t.source}),cursor));
    exact(page,"source snapshot cursor next hasMore total errors items");
    check(pin(page.source)===upstream && page.source.scope===t.source.scope &&
      page.snapshot===t.snapshot && Array.isArray(page.errors) && page.errors.length===0,"source changed or incomplete");
    check(page.cursor===cursor && (page.next===null || token(page.next)) && page.hasMore===(page.next!==null) &&
      page.total===t.decisions.length && Array.isArray(page.items) && page.items.length>0 &&
      page.items.length<=100 && page.items.length<=decisions.size,"incomplete pagination");
    for (const item of page.items) {
      exact(item,"row revision original");
      const row=item.row;
      const decision=decisions.get(row.id);
      check(decision && row.upstream===upstream && item.revision===decision.revision,"unexpected record or revision");
      decisions.delete(row.id);
      if (decision.disposition==="curated") {
        exact(row,"upstream id kind title body parent created");
        check(supported.includes(row.kind) && recordId(t.source,row),"unsupported record");
      } else {
        // No titles, bodies, attachment paths, link destinations or assignees on omissions.
        exact(row,"upstream id kind");
        check(item.original===null && (decision.disposition==="unsupported" ?
          unsupported.includes(row.kind as Unsupported) : supported.includes(row.kind) && recordId(t.source,row)),
          "invalid omission");
      }
      check(await observationDigest(item)===decision.digest,"record changed");
      observations.push(item);
    }
    cursor=page.next;
    check(page.hasMore===(decisions.size>0),"incomplete pagination");
  } while (cursor!==null);
  return observations;
}

// An out-of-band review pins the complete input (including destinations,
// classifications and audience). A hash detects drift, it cannot grant access.
async function inspect(review:Review,pinnedReview:string,read:ReadPage,expected?:string) {
  validate(review);
  check(await checksum(review)===pinnedReview,"review drift");
  const projects:Project[]=[];
  const omissions={tentative:0,"classification-only":0,exclude:0,restricted:0,attachment:0,assignment:0,link:0};
  const originals:{upstream:string;id:string;url:string}[]=[];
  const aliases=new Set<string>(), ids=new Set<string>();
  const approved:Approved[]=[];
  let records=0, bytes=2;
  for (const t of review.targets) {
    if (t.intent!=="review") { omissions[t.intent]++; continue; }
    approved.push(t);
    const project:Project={...t.source,company:review.company,space:t.space,records:[],errors:[],links:[]};
    const decisions=new Map(t.decisions.map(d=>[d.id,d]));
    for (const {row,original} of await readAll(t,read)) {
      const key=JSON.stringify([t.source.provider,t.source.authority,row.id]);
      check(!ids.has(key),"record belongs to multiple projects");
      ids.add(key);
      const action=decisions.get(row.id)!.disposition;
      if (action!=="curated") {
        omissions[action==="unsupported" ? row.kind as Unsupported : action]++;
        continue;
      }
      if (original!==null) {
        const name=alias(t.source,row,original);
        check(!aliases.has(name),"conflicting original URLs");
        aliases.add(name);
        originals.push({upstream:row.upstream,id:row.id,url:original});
      }
      project.records.push(row as Row);
      records++;
    }
    bytes+=new TextEncoder().encode(JSON.stringify(project)).length+(projects.length?1:0);
    check(bytes<=32_000_000,"manifest too large");
    projects.push(project);
  }
  // A second complete pass catches late edits, removals and changed scopes.
  // It cannot establish a provider-side atomic snapshot or export entitlement.
  for (const t of approved) await readAll(t,read);

  const plans=projects.length ? await manifest(projects) : [];
  const checkpoint=plans.length ? await stageCheckpoint(plans) : null;
  check(expected===undefined || checkpoint===expected,"stage checkpoint mismatch");
  const report={mode:"owner-review",projects:projects.length,records,originals:originals.length,omissions,checkpoint,
    reviewDigest:pinnedReview,exportAuthorized:false,retentionAuthorized:false};
  // Ordinary serialization must never emit the private manifest or crosswalk.
  return {report,privateReview:()=>structuredClone({projects,originals})};
}

export async function planInventory(review:Review,pinnedReview:string,read:ReadPage,expected?:string) {
  try { return await inspect(structuredClone(review),pinnedReview,read,expected); }
  catch { throw Error("Inventory blocked. Check scope, audience, classification, revisions, pagination and checkpoint."); }
}
