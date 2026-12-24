import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashBoardToken } from "@pm/core";
import { withAccount } from "../src/account-scope.ts";
import { getSql, getSystemSql } from "../src/db.ts";
import { resetIsolationCheckForTests } from "../src/accounts/session.ts";
import worker from "../src/index.ts";
import { loopback } from "./seeded-database.ts";

const appUrl = process.env.PM_ACCOUNTS_APP_URL ?? "";
const adminUrl = process.env.PM_ACCOUNTS_ADMIN_URL ?? "";
const enabled = loopback(appUrl.replace(/:[^:@/]+@/, "@")) && loopback(adminUrl.replace(/:[^:@/]+@/, "@"));
const account = crypto.randomUUID(), foreignAccount = crypto.randomUUID();
const spaceId = crypto.randomUUID(), siblingSpace = crypto.randomUUID(), principalId = crypto.randomUUID(), credentialId = crypto.randomUUID();
const project = "read-service-" + crypto.randomUUID(), sibling = "read-service-" + crypto.randomUUID(), foreign = "read-service-" + crypto.randomUUID();
const ids = Array.from({ length: 3 }, () => "read-service-issue-" + crypto.randomUUID());
const fixtureKey = "pm_space_service_" + Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, "0")).join("");
let nums: number[] = [];
let db: pg.Client;
const origin = "https://projects.example.test";
const base = `/api/v2/accounts/${account}/spaces/${spaceId}/service/projects`;
async function call(path = base, key = fixtureKey, method = "GET") {
  const request = new Request(origin + path, { method, headers: { authorization: "Bearer " + key, origin } });
  return worker.fetch(request, {
    DATABASE_URL: appUrl, SITE_ORIGIN: origin, ACCOUNTS_ENABLED: "true", AUTH_SECRET: "synthetic-fixture-not-a-real-secret",
    PRIVATE_SPACE_METADATA_ENABLED: "true", PRIVATE_SPACE_PROJECTS_ENABLED: "true", PRIVATE_SPACE_NATIVE_TICKETS_ENABLED: "true",
    PRIVATE_SPACE_REHEARSAL_FENCE_ENABLED: "true", PRIVATE_SPACE_SERVICE_READS_ENABLED: "true",
  } as never);
}
function serviceSql() { return getSql(appUrl, { kind:"service", spaceId, credentialId }); }

describe.skipIf(!enabled)("private-space synthetic service credential on restricted PostgreSQL", () => {
  beforeAll(async () => {
    db = new pg.Client(adminUrl);
    await db.connect();
    await db.query("INSERT INTO accounts(id,name) VALUES ($1,'Service fixture A'),($2,'Service fixture B')",[account,foreignAccount]);
    await db.query("INSERT INTO account_spaces(account_id,id,name) VALUES ($1,$2,'A'),($1,$3,'Sibling'),($4,$2,'Foreign')",[account,spaceId,siblingSpace,foreignAccount]);
    await db.query("INSERT INTO space_service_principals(account_id,id,agent_key,label) VALUES ($1,$2,'dot','Synthetic fixture')",[account,principalId]);
    await db.query("INSERT INTO space_service_grants(account_id,space_id,principal_id,capabilities) VALUES ($1,$2,$3,ARRAY['read']),($1,$4,$3,ARRAY['read'])",[account,spaceId,principalId,siblingSpace]);
    await db.query("INSERT INTO space_service_credentials(account_id,id,space_id,principal_id,token_hash,expires_at) VALUES ($1,$2,$3,$4,$5,now()+interval '1 day')",
      [account,credentialId,spaceId,principalId,await hashBoardToken(fixtureKey)]);
    await db.query("INSERT INTO projects(id,name,slug,account_id,raw) VALUES ($1,'Visible','read-service-visible',$4,'{\"hidden\":true}'),($2,'Sibling','read-service-sibling',$4,'{}'),($3,'Foreign','read-service-foreign',$5,'{}')",[project,sibling,foreign,account,foreignAccount]);
    await db.query("INSERT INTO space_project_assignments(account_id,space_id,project_id) VALUES ($1,$2,$3),($1,$4,$5),($6,$2,$7)",[account,spaceId,project,siblingSpace,sibling,foreignAccount,foreign]);
    for (let i=0;i<ids.length;i++) {
      const n=(await db.query("SELECT nextval('native_ticket_number_seq')::int AS n")).rows[0].n as number;
      nums.push(n);
      await db.query("INSERT INTO issues(id,identifier,title,project_id,source_id,source_kind,account_id,raw) VALUES ($1,$2,$3,$4,'projects','projects',$5,'{\"private\":true}')",[ids[i],`PRJ-${n}`,`Fixture ${i}`,i===1?sibling:project,account]);
      await db.query("INSERT INTO native_tickets(issue_id,number,creator_agent,account_id,origin) VALUES ($1,$2,'dot',$3,$4)",[ids[i],n,account,i===2?"github":"api"]);
    }
    resetIsolationCheckForTests();
  });
  afterAll(async () => {
    resetIsolationCheckForTests();
    if (!db) return;
    await db.query("DELETE FROM native_tickets WHERE issue_id=ANY($1::text[])",[ids]);
    await db.query("DELETE FROM issues WHERE id=ANY($1::text[])",[ids]);
    await db.query("DELETE FROM projects WHERE id IN ($1,$2,$3)",[project,sibling,foreign]);
    await db.query("DELETE FROM accounts WHERE id IN ($1,$2)",[account,foreignAccount]); // cascades only fixtures, including keys
    await db.end();
  });

  it("uses actual synthetic key and current single-space mapping; no imported, sibling or foreign rows", async () => {
    const listed=await call();
    expect(listed.status).toBe(200);
    expect(listed.headers.get("cache-control")).toBe("private, no-store");
    const body=await listed.json() as {projects:Record<string,unknown>[]};
    expect(body.projects.map(p=>p.id)).toEqual([project]);
    expect(Object.keys(body.projects[0]!).sort()).toEqual(["id","name","progress","state","updatedAt"].sort());
    const tickets=await call(base+"/"+project+"/tickets");
    expect(tickets.status).toBe(200);
    const data=await tickets.json() as {tickets:Record<string,unknown>[]};
    expect(data.tickets.map(t=>t.key)).toEqual([`PRJ-${nums[0]}`]);
    expect(Object.keys(data.tickets[0]!).sort()).toEqual(["key","title","status","updatedAt"].sort());
    // A principal with two grants still has a key for exactly one space.
    expect((await call(base.replace(spaceId,siblingSpace))).status).toBe(404);
    expect((await call(base.replace(account,foreignAccount))).status).toBe(404);
    expect((await call(base+"/"+sibling+"/tickets")).status).toBe(404);
    expect((await call(base+"/"+foreign+"/tickets")).status).toBe(404);
    expect((await call(base,"pm_space_service_"+"0".repeat(64))).status).toBe(401);
    expect((await call(base+"/"+project+"/tickets",fixtureKey,"PATCH")).status).toBe(503);
    expect((await call("/api/projects")).status).toBe(503);
  });

  it("actual pm_space_service role has no table, verifier, human helper, or write rights", async () => {
    const sql=serviceSql();
    await withAccount(account,async()=>{
      expect((await sql`SELECT current_user AS role`)[0]?.role).toBe("pm_space_service");
      await expect(sql`SELECT * FROM projects`).rejects.toThrow(/permission denied/);
      await expect(sql`SELECT token_hash FROM space_service_credentials`).rejects.toThrow(/permission denied/);
      await expect(sql`SELECT * FROM account_for_space_service_token('fixture')`).rejects.toThrow(/permission denied/);
      await expect(sql`SELECT pm_space_project_allowed(${account}::uuid,${project},false)`).rejects.toThrow(/permission denied/);
      await expect(sql`UPDATE projects SET name='Denied' WHERE id=${project}`).rejects.toThrow(/permission denied/);
      expect((await sql`SELECT id FROM pm_space_service_project_rows(${account}::uuid,${spaceId}::uuid,${credentialId}::uuid,11,0)`).map(r=>r.id)).toEqual([project]);
      expect(await sql`SELECT id FROM pm_space_service_project_rows(${account}::uuid,${siblingSpace}::uuid,${credentialId}::uuid,11,0)`).toEqual([]);
      expect(await sql`SELECT id FROM pm_space_service_project_rows(${account}::uuid,${spaceId}::uuid,${crypto.randomUUID()}::uuid,11,0)`).toEqual([]);
    });
    await withAccount(foreignAccount,async()=>{
      expect(await sql`SELECT id FROM pm_space_service_project_rows(${account}::uuid,${spaceId}::uuid,${credentialId}::uuid,11,0)`).toEqual([]);
    });
    // Same scoped pool returns to its ordinary account role and retains the
    // preexisting account-only behavior; no service role/context survives a
    // transaction boundary.
    await withAccount(account,async()=>{
      const ordinary=getSql(appUrl);
      expect((await ordinary`SELECT current_user AS role`)[0]?.role).toBe("pm_app");
      expect((await ordinary`SELECT id FROM projects WHERE id IN (${project},${sibling}) ORDER BY id`).map(r=>r.id).sort()).toEqual([project,sibling].sort());
    });
    await expect(getSystemSql(appUrl)`SELECT token_hash FROM space_service_credentials`).rejects.toThrow(/permission denied/);
  });

  it("reauthorizes within every read after revocation, expiry, disable, grant change, and mapping removal", async () => {
    const sql=serviceSql();
    async function denied() {
      expect((await call()).status).toBe(401);
      await withAccount(account,async()=>expect(await sql`SELECT id FROM pm_space_service_project_rows(${account}::uuid,${spaceId}::uuid,${credentialId}::uuid,11,0)`).toEqual([]));
    }
    await db.query("UPDATE space_service_credentials SET revoked_at=now() WHERE account_id=$1 AND id=$2",[account,credentialId]);
    await denied();
    await db.query("UPDATE space_service_credentials SET revoked_at=NULL,created_at=now()-interval '2 days',expires_at=now()-interval '1 day' WHERE account_id=$1 AND id=$2",[account,credentialId]);
    await denied();
    await db.query("UPDATE space_service_credentials SET expires_at=now()+interval '1 day' WHERE account_id=$1 AND id=$2",[account,credentialId]);
    await db.query("UPDATE space_service_principals SET disabled_at=now() WHERE account_id=$1 AND id=$2",[account,principalId]);
    await denied();
    await db.query("UPDATE space_service_principals SET disabled_at=NULL WHERE account_id=$1 AND id=$2",[account,principalId]);
    await db.query("UPDATE space_service_grants SET capabilities=ARRAY['write'] WHERE account_id=$1 AND space_id=$2 AND principal_id=$3",[account,spaceId,principalId]);
    await denied();
    await db.query("UPDATE space_service_grants SET capabilities=ARRAY['read'] WHERE account_id=$1 AND space_id=$2 AND principal_id=$3",[account,spaceId,principalId]);
    await db.query("DELETE FROM space_project_assignments WHERE account_id=$1 AND project_id=$2",[account,project]);
    expect((await call(base+"/"+project+"/tickets")).status).toBe(404);
    expect(await (await call()).json()).toEqual({projects:[],nextOffset:null});
    await db.query("DELETE FROM space_service_grants WHERE account_id=$1 AND space_id=$2 AND principal_id=$3",[account,spaceId,principalId]);
    await denied();
    // Deleting a grant cascades only its credential: regranting cannot
    // accidentally resurrect previously issued service access.
    await db.query("INSERT INTO space_service_grants(account_id,space_id,principal_id,capabilities) VALUES ($1,$2,$3,ARRAY['read'])",[account,spaceId,principalId]);
    await denied();
  });
});
