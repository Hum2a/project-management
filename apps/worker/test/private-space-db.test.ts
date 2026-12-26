import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withAccount } from "../src/account-scope.ts";
import { rememberPrincipal, type Principal } from "../src/accounts/session.ts";
import { getSql } from "../src/db.ts";
import worker from "../src/index.ts";
import { loopback } from "./seeded-database.ts";

const appUrl = process.env.PM_ACCOUNTS_APP_URL ?? "";
const adminUrl = process.env.PM_ACCOUNTS_ADMIN_URL ?? "";
const enabled = loopback(appUrl.replace(/:[^:@/]+@/, "@")) && loopback(adminUrl.replace(/:[^:@/]+@/, "@"));
const account = crypto.randomUUID();
const otherAccount = crypto.randomUUID();
const space = crypto.randomUUID();
const otherSpace = crypto.randomUUID();
const user = `space-test-${crypto.randomUUID()}`;
const project = `space-project-${crypto.randomUUID()}`;
const sibling = `space-sibling-${crypto.randomUUID()}`;
const foreignProject = `space-foreign-${crypto.randomUUID()}`;
const issue = `space-issue-${crypto.randomUUID()}`;
const otherIssue = `space-issue-${crypto.randomUUID()}`;
const importedIssue = `space-import-${crypto.randomUUID()}`;
const commentVisible = `space-comment-${crypto.randomUUID()}`;
const commentLong = `space-comment-${crypto.randomUUID()}`;
const commentSibling = `space-comment-${crypto.randomUUID()}`;
const commentDeleted = `space-comment-${crypto.randomUUID()}`;
let number = 0;
let otherNumber = 0;
let importedNumber = 0;
let db: pg.Client;

const principal: Principal = { kind: "session", account, sessionId: "verified-space-fixture",
  userId: user, email: "space-fixture@example.test", name: "Space fixture", role: "owner",
  accounts: [{ id: account, name: "Space fixture", role: "owner" }] };
async function route(path: string, method = "GET", body?: object, rehearsal = false) {
  const origin = "https://projects.example.test";
  const request = new Request(origin + path, { method,
    headers: { origin, "content-type": "application/json" }, body: body && JSON.stringify(body) });
  rememberPrincipal(request, principal);
  return worker.fetch(request, { DATABASE_URL: appUrl, SITE_ORIGIN: origin,
    PRIVATE_SPACE_METADATA_ENABLED: "true", PRIVATE_SPACE_PROJECTS_ENABLED: "true",
    PRIVATE_SPACE_NATIVE_TICKETS_ENABLED: "true", PRIVATE_SPACE_REHEARSAL_FENCE_ENABLED: rehearsal ? "true" : undefined } as never);
}
const path = (spaceId: string, projectId = project) => `/api/v2/accounts/${account}/spaces/${spaceId}/projects/${projectId}`;

describe.skipIf(!enabled)("private-space restricted PostgreSQL runtime", () => {
  beforeAll(async () => {
    db = new pg.Client(adminUrl);
    await db.connect();
    await db.query("INSERT INTO auth_user (id,name,email,\"emailVerified\") VALUES ($1,'Fixture',$2,true)", [user, `${user}@example.test`]);
    await db.query("INSERT INTO accounts (id,name,owner_user) VALUES ($1,'Space fixture',$3),($2,'Other fixture',NULL)", [account, otherAccount, user]);
    await db.query("INSERT INTO account_members(account_id,user_id,role) VALUES ($1,$2,'owner'),($3,$2,'member')", [account,user,otherAccount]);
    await db.query("INSERT INTO account_spaces(account_id,id,name) VALUES ($1,$2,'A'),($1,$3,'B'),($4,$2,'Foreign')", [account,space,otherSpace,otherAccount]);
    await db.query("INSERT INTO space_memberships(account_id,space_id,user_id,role) VALUES ($1,$2,$3,'editor')", [account,space,user]);
    await db.query("INSERT INTO projects(id,name,slug,account_id) VALUES ($1,'Visible','visible',$4),($2,'Sibling','sibling',$4),($3,'Foreign','foreign',$5)", [project,sibling,foreignProject,account,otherAccount]);
    await db.query("INSERT INTO space_project_assignments(account_id,space_id,project_id) VALUES ($1,$2,$3),($1,$4,$5),($6,$2,$7)", [account,space,project,otherSpace,sibling,otherAccount,foreignProject]);
    const nums = await db.query("SELECT nextval('native_ticket_number_seq')::int AS n, nextval('native_ticket_number_seq')::int AS other_n, nextval('native_ticket_number_seq')::int AS imported_n");
    number = nums.rows[0].n; otherNumber = nums.rows[0].other_n; importedNumber = nums.rows[0].imported_n;
    await db.query("INSERT INTO issues(id,identifier,title,project_id,source_id,source_kind,account_id) VALUES ($1,$2,'Visible ticket',$3,'projects','projects',$7),($4,$5,'Hidden ticket',$6,'projects','projects',$7)",
      [issue,`PRJ-${number}`,project,otherIssue,`PRJ-${otherNumber}`,sibling,account]);
    await db.query("INSERT INTO native_tickets(issue_id,number,creator_agent,account_id) VALUES ($1,$2,'dot',$5),($3,$4,'dot',$5)", [issue,number,otherIssue,otherNumber,account]);
    await db.query("INSERT INTO issues(id,identifier,title,project_id,source_id,source_kind,account_id) VALUES ($1,$2,'Imported ticket',$3,'projects','projects',$4)",
      [importedIssue,`PRJ-${importedNumber}`,project,account]);
    await db.query("INSERT INTO native_tickets(issue_id,number,creator_agent,origin,account_id) VALUES ($1,$2,'dot','linear',$3)",
      [importedIssue,importedNumber,account]);
    await db.query(`INSERT INTO comments(id,account_id,issue_id,body,user_name,author_agent,author_login,url,raw,created_at,deleted_at) VALUES
      ($1,$4,$5,'Synthetic first comment','Synthetic Author','dot','excluded-login','https://example.invalid/private','{"private":"excluded"}'::jsonb,'2027-01-02T03:04:05Z',NULL),
      ($2,$4,$5,$6,NULL,'muse','excluded-login-2','https://example.invalid/private-2','{}'::jsonb,'2027-01-02T04:00:00Z',NULL),
      ($3,$4,$7,'Synthetic sibling comment','Sibling Author','dot',NULL,NULL,'{}'::jsonb,'2027-01-02T05:00:00Z',NULL)`,
      [commentVisible, commentLong, commentSibling, account, issue, "y".repeat(2001), otherIssue]);
    await db.query("INSERT INTO comments(id,account_id,issue_id,body,user_name,author_agent,created_at,deleted_at) VALUES ($1,$2,$3,'Synthetic deleted comment','Deleted Author','dot','2027-01-02T06:00:00Z','2027-01-03T00:00:00Z')",
      [commentDeleted, account, issue]);
  });
  afterAll(async () => {
    if (!db) return;
    await db.query("DELETE FROM comments WHERE id IN ($1,$2,$3,$4)", [commentVisible,commentLong,commentSibling,commentDeleted]);
    await db.query("DELETE FROM native_tickets WHERE issue_id IN ($1,$2,$3)", [issue,otherIssue,importedIssue]);
    await db.query("DELETE FROM issue_events WHERE issue_id IN ($1,$2,$3)", [issue,otherIssue,importedIssue]);
    await db.query("DELETE FROM issues WHERE id IN ($1,$2,$3)", [issue,otherIssue,importedIssue]);
    await db.query("DELETE FROM projects WHERE id IN ($1,$2,$3)", [project,sibling,foreignProject]);
    await db.query("DELETE FROM account_spaces WHERE account_id IN ($1,$2)", [account,otherAccount]);
    await db.query("DELETE FROM account_members WHERE user_id=$1", [user]);
    await db.query("DELETE FROM accounts WHERE id IN ($1,$2)", [account,otherAccount]);
    await db.query("DELETE FROM auth_user WHERE id=$1", [user]);
    await db.end();
  });

  it("runs the actual v2 project and ticket routes as the restricted role", async () => {
    expect((await route(path(space))).status).toBe(200);
    expect((await route(`${path(space)}/tickets/PRJ-${number}`)).status).toBe(200);
    expect((await route(path(otherSpace,sibling))).status).toBe(404);
    expect((await route(`${path(space)}/tickets/PRJ-${otherNumber}`)).status).toBe(404);
    const sql = getSql(appUrl, { spaceId: space, userId: user });
    await withAccount(account, async () => {
      expect((await sql`SELECT current_user AS role`)[0]?.role).toBe("pm_space_app");
      expect((await sql`SELECT id FROM projects ORDER BY id`).map((r) => r.id)).toEqual([project]);
      expect((await sql`SELECT id FROM issues`).map((r) => r.id)).toEqual([issue]);
      expect((await sql`SELECT issue_id FROM native_tickets`).map((r) => r.issue_id)).toEqual([issue]);
      expect((await sql`SELECT id FROM comments ORDER BY id`).map((r) => r.id)).toEqual([commentVisible, commentLong, commentDeleted].sort());
      expect(await sql`UPDATE issues SET title='Forbidden' WHERE id=${otherIssue} RETURNING id`).toEqual([]);
      expect(await sql`UPDATE issues SET title='Forbidden' WHERE id=${importedIssue} RETURNING id`).toEqual([]);
      await expect(sql`SELECT * FROM attachments`).rejects.toThrow(/permission denied/);
      await expect(sql`INSERT INTO account_audit(account_id,action) VALUES (${otherAccount}::uuid,'forged')`).rejects.toThrow(/permission denied/);
    });
  });

  it("read-only human summaries expose only native projected metadata for a current explicit reader", async () => {
    await db.query("UPDATE space_memberships SET role='reader' WHERE account_id=$1 AND space_id=$2 AND user_id=$3",[account,space,user]);
    const suffix="/tickets?rehearsal=human-summary&limit=50&offset=0";
    try {
      const own=await route(path(space)+suffix,"GET",undefined,true);
      expect(own.status).toBe(200);
      expect(own.headers.get("cache-control")).toBe("private, no-store");
      const data=await own.json() as {tickets:Record<string,unknown>[];nextOffset:number|null};
      expect(data.tickets.map(t=>t.key)).toEqual([`PRJ-${number}`]);
      expect(Object.keys(data.tickets[0]!).sort()).toEqual(["key","status","title","updatedAt"]);
      expect(data.nextOffset).toBeNull();
      for (const guessed of [path(otherSpace,sibling),path(space,sibling),path(space,foreignProject),path(space,"nonexistent"),path(space,project).replace(account,otherAccount)]) {
        const denied=await route(guessed+suffix,"GET",undefined,true);
        expect(denied.status).toBe(404);
        expect(await denied.json()).toEqual({error:"not found"});
      }
      // Existing direct route is unchanged; the explicit summary view requires the fence.
      expect((await route(path(space)+suffix)).status).toBe(503);
      expect((await route(path(space)+"/tickets")).status).toBe(200);
      // Revocation takes effect on the next scoped query, not just the UI.
      await db.query("DELETE FROM space_memberships WHERE account_id=$1 AND space_id=$2 AND user_id=$3",[account,space,user]);
      expect((await route(path(space)+suffix,"GET",undefined,true)).status).toBe(404);
    } finally {
      await db.query("INSERT INTO space_memberships(account_id,space_id,user_id,role) VALUES($1,$2,$3,'editor') ON CONFLICT(account_id,space_id,user_id) DO UPDATE SET role='editor'",[account,space,user]);
    }
  });
  it("native detail projection rechecks explicit reader scope and refuses guessed same-looking IDs across accounts/spaces", async () => {
    await db.query("UPDATE space_memberships SET role='reader' WHERE account_id=$1 AND space_id=$2 AND user_id=$3",[account,space,user]);
    await db.query("UPDATE issues SET ticket_type='bug',priority=2,estimate=3,due_date='2027-01-03',description='Synthetic private freeform excluded',raw=$2::jsonb WHERE id=$1",[issue,JSON.stringify({private:"Synthetic raw excluded"})]);
    const suffix=`/tickets/PRJ-${number}?rehearsal=human-detail`;
    try {
      const own=await route(path(space)+suffix,"GET",undefined,true);
      expect(own.status).toBe(200);expect(own.headers.get("cache-control")).toBe("private, no-store");
      const data=await own.json() as {ticket:Record<string,unknown>};
      expect(data.ticket).toMatchObject({key:`PRJ-${number}`,title:"Visible ticket",status:"todo",type:"bug",priority:2,estimate:3,dueDate:"2027-01-03"});
      expect(Object.keys(data.ticket).sort()).toEqual(["key","title","status","updatedAt","type","priority","estimate","dueDate","createdAt","completedAt"].sort());
      expect(JSON.stringify(data).includes("Synthetic private freeform excluded")).toBe(false);
      expect(JSON.stringify(data).includes("Synthetic raw excluded")).toBe(false);
      // Native numbers are globally unique. Guessing the same existing key in
      // the foreign account with the same-looking space UUID, or sibling
      // project, is the meaningful cross-scope collision attempt.
      for(const guessed of [path(otherSpace,sibling)+suffix,path(space,sibling)+suffix,path(space,foreignProject)+suffix,
        path(space)+suffix.replace(`PRJ-${number}`,`PRJ-${otherNumber}`),path(space)+suffix.replace(`PRJ-${number}`,`PRJ-${importedNumber}`),
        path(space)+suffix.replace(`PRJ-${number}`,"PRJ-2147483647"),path(space).replace(account,otherAccount)+suffix]){
        const denied=await route(guessed,"GET",undefined,true);
        expect(denied.status).toBe(404);expect(await denied.json()).toEqual({error:"not found"});
      }
      expect((await route(path(space)+suffix)).status).toBe(503);
      const old=await route(path(space)+`/tickets/PRJ-${number}`);
      expect(Object.keys((await old.json() as {ticket:object}).ticket).sort()).toEqual(["key","status","title","updatedAt"]);
      await db.query("DELETE FROM space_memberships WHERE account_id=$1 AND space_id=$2 AND user_id=$3",[account,space,user]);
      expect((await route(path(space)+suffix,"GET",undefined,true)).status).toBe(404);
    } finally {
      await db.query("INSERT INTO space_memberships(account_id,space_id,user_id,role) VALUES($1,$2,$3,'editor') ON CONFLICT(account_id,space_id,user_id) DO UPDATE SET role='editor'",[account,space,user]);
    }
  });
  it("confidential native body read is bounded and denied for provider-linked, imported, foreign, unmapped or revoked targets", async () => {
    await db.query("UPDATE space_memberships SET role='reader' WHERE account_id=$1 AND space_id=$2 AND user_id=$3",[account,space,user]);
    const synthetic="🟦".repeat(4000)+"Synthetic remainder";
    await db.query("UPDATE issues SET description=$2,raw=$3::jsonb WHERE id=$1",[issue,synthetic,JSON.stringify({private:"Synthetic raw excluded"})]);
    await db.query("UPDATE issues SET description='Synthetic sibling body' WHERE id=$1",[otherIssue]);
    await db.query("UPDATE issues SET description='Synthetic imported body' WHERE id=$1",[importedIssue]);
    const suffix=`/tickets/PRJ-${number}?rehearsal=human-body`;
    try {
      const own=await route(path(space)+suffix,"GET",undefined,true);
      expect(own.status).toBe(200);expect(own.headers.get("cache-control")).toBe("private, no-store");
      const data=await own.json() as {ticket:{key:string;body:string;truncated:boolean}};
      expect(data.ticket.key).toBe(`PRJ-${number}`);expect(data.ticket.truncated).toBe(true);
      expect(Array.from(data.ticket.body).length).toBe(4000);expect(data.ticket.body==="🟦".repeat(4000)).toBe(true);
      expect(Object.keys(data.ticket).sort()).toEqual(["body","key","truncated"]);
      for(const guessed of [path(otherSpace,sibling)+suffix,path(space,sibling)+suffix,path(space,foreignProject)+suffix,
        path(space)+suffix.replace(`PRJ-${number}`,`PRJ-${otherNumber}`),path(space)+suffix.replace(`PRJ-${number}`,`PRJ-${importedNumber}`),
        path(space).replace(account,otherAccount)+suffix]){
        const denied=await route(guessed,"GET",undefined,true);
        expect(denied.status).toBe(404);expect(await denied.json()).toEqual({error:"not found"});
      }
      expect((await route(path(space)+suffix)).status).toBe(503);
      const legacy=await route(path(space)+`/tickets/PRJ-${number}`);
      expect(Object.keys((await legacy.json() as {ticket:object}).ticket).sort()).toEqual(["key","status","title","updatedAt"]);
      const metadata=await route(path(space)+`/tickets/PRJ-${number}?rehearsal=human-detail`,"GET",undefined,true);
      expect(Object.hasOwn((await metadata.json() as {ticket:object}).ticket,"body")).toBe(false);
      // An API-origin row carrying a repository scope is still ineligible.
      await db.query("UPDATE issues SET scope_key='synthetic/repo' WHERE id=$1",[issue]);
      expect((await route(path(space)+suffix,"GET",undefined,true)).status).toBe(404);
      await db.query("UPDATE issues SET scope_key=NULL,description=NULL WHERE id=$1",[issue]);
      const empty=await route(path(space)+suffix,"GET",undefined,true);
      expect(await empty.json()).toEqual({ticket:{key:`PRJ-${number}`,body:"",truncated:false}});
      await db.query("DELETE FROM space_project_assignments WHERE account_id=$1 AND space_id=$2 AND project_id=$3",[account,space,project]);
      expect((await route(path(space)+suffix,"GET",undefined,true)).status).toBe(404);
      await db.query("INSERT INTO space_project_assignments(account_id,space_id,project_id) VALUES($1,$2,$3)",[account,space,project]);
      await db.query("DELETE FROM space_memberships WHERE account_id=$1 AND space_id=$2 AND user_id=$3",[account,space,user]);
      expect((await route(path(space)+suffix,"GET",undefined,true)).status).toBe(404);
    } finally {
      await db.query("UPDATE issues SET scope_key=NULL WHERE id=$1",[issue]);
      await db.query("INSERT INTO space_project_assignments(account_id,space_id,project_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",[account,space,project]);
      await db.query("INSERT INTO space_memberships(account_id,space_id,user_id,role) VALUES($1,$2,$3,'editor') ON CONFLICT(account_id,space_id,user_id) DO UPDATE SET role='editor'",[account,space,user]);
    }
  });
  it("native comments projection is reader-scoped, bounded and excludes deleted and raw provider fields", async () => {
    await db.query("UPDATE space_memberships SET role='reader' WHERE account_id=$1 AND space_id=$2 AND user_id=$3",[account,space,user]);
    const suffix=`/tickets/PRJ-${number}/comments?rehearsal=human-comments&limit=20&offset=0`;
    try {
      const own=await route(path(space)+suffix,"GET",undefined,true);
      expect(own.status).toBe(200);expect(own.headers.get("cache-control")).toBe("private, no-store");
      const data=await own.json() as {comments:Record<string,unknown>[];nextOffset:number|null};
      expect(data.comments).toHaveLength(2);
      expect(data.comments[0]).toEqual({authorName:"Synthetic Author",authorAgent:"dot",body:"Synthetic first comment",truncated:false,createdAt:"2027-01-02T03:04:05.000Z"});
      expect(data.comments[1]).toEqual({authorName:null,authorAgent:"muse",body:"y".repeat(2000),truncated:true,createdAt:"2027-01-02T04:00:00.000Z"});
      expect(Object.keys(data.comments[0]!).sort()).toEqual(["authorAgent","authorName","body","createdAt","truncated"]);
      const text=JSON.stringify(data);
      expect(text).not.toContain("Synthetic deleted comment");
      expect(text).not.toContain("Synthetic sibling comment");
      expect(text).not.toContain("excluded-login");
      expect(text).not.toContain("example.invalid/private");
      expect(text).not.toContain('"private":"excluded"');
      expect(data.nextOffset).toBeNull();
      for(const guessed of [path(otherSpace,sibling)+suffix,path(space,sibling)+suffix,path(space,foreignProject)+suffix,
        path(space)+suffix.replace(`PRJ-${number}`,`PRJ-${otherNumber}`),path(space)+suffix.replace(`PRJ-${number}`,`PRJ-${importedNumber}`),
        path(space)+suffix.replace(`PRJ-${number}`,"PRJ-2147483647"),path(space).replace(account,otherAccount)+suffix]){
        const denied=await route(guessed,"GET",undefined,true);
        expect(denied.status).toBe(404);expect(await denied.json()).toEqual({error:"not found"});
      }
      expect((await route(`${path(space)}/tickets/PRJ-${number}/comments`,"GET",undefined,true)).status).toBe(404);
      expect((await route(path(space)+suffix)).status).toBe(503);
      await db.query("DELETE FROM space_memberships WHERE account_id=$1 AND space_id=$2 AND user_id=$3",[account,space,user]);
      expect((await route(path(space)+suffix,"GET",undefined,true)).status).toBe(404);
    } finally {
      await db.query("INSERT INTO space_memberships(account_id,space_id,user_id,role) VALUES($1,$2,$3,'editor') ON CONFLICT(account_id,space_id,user_id) DO UPDATE SET role='editor'",[account,space,user]);
    }
  });
  it("scopes both ends of native relation edges, excludes hidden peers before paging, and denies raw reads/writes", async () => {
    const peer = `space-peer-${crypto.randomUUID()}`;
    const peerNumber = (await db.query("SELECT nextval('native_ticket_number_seq')::int AS n")).rows[0].n as number;
    const relation = `space-relation-${crypto.randomUUID()}`;
    const ids = ["blocked","reverse","related","duplicate","import","sibling","provider","missing"].map(s => relation+"-"+s);
    const suffix=`/tickets/PRJ-${number}/relations?rehearsal=human-relations`;
    try {
      await db.query("UPDATE space_memberships SET role='reader' WHERE account_id=$1 AND space_id=$2 AND user_id=$3",[account,space,user]);
      await db.query("INSERT INTO issues(id,identifier,title,project_id,source_id,source_kind,account_id) VALUES ($1,$2,'Visible peer',$3,'projects','projects',$4)", [peer,`PRJ-${peerNumber}`,project,account]);
      await db.query("INSERT INTO native_tickets(issue_id,number,creator_agent,account_id) VALUES ($1,$2,'dot',$3)",[peer,peerNumber,account]);
      await db.query(`INSERT INTO issue_relations(id,issue_id,related_issue_id,type,direction,raw,account_id) VALUES
        ($1,$9,$10,'blocks','incoming','{"native":true}',$13),
        ($2,$10,$9,'blocks','outgoing','{"native":true}',$13),
        ($3,$9,$10,'related','outgoing','{"native":true}',$13),
        ($4,$10,$9,'duplicate','outgoing','{"native":true}',$13),
        ($5,$9,$11,'blocks','incoming','{"native":true}',$13),
        ($6,$9,$12,'related','outgoing','{"native":true}',$13),
        ($7,$9,$10,'duplicate','outgoing','{"native":false,"secret":"excluded"}',$13),
        ($8,$9,NULL,'related','outgoing','{"native":true}',$13)`,[...ids,issue,peer,importedIssue,otherIssue,account]);
      const own=await route(path(space)+suffix,"GET",undefined,true);
      expect(own.status).toBe(200);
      expect(own.headers.get("cache-control")).toBe("private, no-store");
      expect(await own.json()).toEqual({key:`PRJ-${number}`,relations:[
        {key:`PRJ-${peerNumber}`,kind:"blockedBy"},{key:`PRJ-${peerNumber}`,kind:"duplicates"},{key:`PRJ-${peerNumber}`,kind:"related"},
      ],nextOffset:null});
      for(const [offset,kind,nextOffset] of [[0,"blockedBy",1],[1,"duplicates",2],[2,"related",null]] as const) {
        const res=await route(path(space)+suffix+`&limit=1&offset=${offset}`,"GET",undefined,true);
        expect(await res.json()).toEqual({key:`PRJ-${number}`,relations:[{key:`PRJ-${peerNumber}`,kind}],nextOffset});
      }
      const sql=getSql(appUrl,{spaceId:space,userId:user});
      await withAccount(account,async()=>{
        expect((await sql`SELECT issue_id FROM issue_relations`)).toHaveLength(4);
        await expect(sql`SELECT raw FROM issue_relations`).rejects.toThrow(/permission denied/);
        await expect(sql`UPDATE issue_relations SET type='duplicate'`).rejects.toThrow(/permission denied/);
      });
      // A visible sibling project must not turn a cross-project edge into an API result.
      await db.query("DELETE FROM space_project_assignments WHERE account_id=$1 AND space_id=$2 AND project_id=$3",[account,otherSpace,sibling]);
      await db.query("INSERT INTO space_project_assignments(account_id,space_id,project_id) VALUES($1,$2,$3)",[account,space,sibling]);
      const across=await route(path(space)+suffix,"GET",undefined,true);
      expect(await across.json()).toEqual({key:`PRJ-${number}`,relations:[
        {key:`PRJ-${peerNumber}`,kind:"blockedBy"},{key:`PRJ-${peerNumber}`,kind:"duplicates"},{key:`PRJ-${peerNumber}`,kind:"related"},
      ],nextOffset:null});
      expect((await route(path(otherSpace,sibling)+suffix,"GET",undefined,true)).status).toBe(404);
      expect((await route(path(space)+suffix.replace(`PRJ-${number}`,`PRJ-${importedNumber}`),"GET",undefined,true)).status).toBe(404);
      expect((await route(path(space).replace(account,otherAccount)+suffix,"GET",undefined,true)).status).toBe(404);
      await db.query("UPDATE native_tickets SET deleted_at=now() WHERE issue_id=$1",[peer]);
      const afterDelete=await route(path(space)+suffix,"GET",undefined,true);
      expect(await afterDelete.json()).toEqual({key:`PRJ-${number}`,relations:[],nextOffset:null});
      await db.query("DELETE FROM space_memberships WHERE account_id=$1 AND space_id=$2 AND user_id=$3",[account,space,user]);
      const revoked=await route(path(space)+suffix,"GET",undefined,true);
      expect(revoked.status).toBe(404);
    } finally {
      await db.query("DELETE FROM issue_relations WHERE id=ANY($1::text[])",[ids]);
      await db.query("DELETE FROM native_tickets WHERE issue_id=$1",[peer]);
      await db.query("DELETE FROM issues WHERE id=$1",[peer]);
      await db.query("DELETE FROM space_project_assignments WHERE account_id=$1 AND space_id=$2 AND project_id=$3",[account,space,sibling]);
      await db.query("INSERT INTO space_project_assignments(account_id,space_id,project_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",[account,otherSpace,sibling]);
      await db.query("INSERT INTO space_memberships(account_id,space_id,user_id,role) VALUES($1,$2,$3,'editor') ON CONFLICT(account_id,space_id,user_id) DO UPDATE SET role='editor'",[account,space,user]);
    }
  });
  it("denies missing scope, foreign account, and revoked membership on the next query", async () => {
    const sql = getSql(appUrl, { spaceId: space, userId: user });
    await withAccount(otherAccount, async () => expect(await sql`SELECT id FROM projects`).toEqual([]));
    const missing = getSql(appUrl, { spaceId: otherSpace, userId: user });
    await withAccount(account, async () => expect(await missing`SELECT id FROM projects`).toEqual([]));
    await db.query("DELETE FROM space_memberships WHERE account_id=$1 AND space_id=$2 AND user_id=$3", [account,space,user]);
    await withAccount(account, async () => expect(await sql`SELECT id FROM projects`).toEqual([]));
    expect((await route(path(space))).status).toBe(404);
  });
});
