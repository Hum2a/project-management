import type pg from "pg";
import type { Env } from "../env.ts";
import type { Actor, Auth } from "./auth.ts";
import { audit, Denied, field, identifier, noImport, permissions, tenant } from "./policy.ts";

export const controls = ["spaces","invite","cancel","remove","membership","agents","keys","rotate","revoke","ungrant","disable"];
export const keyActions = ["read","write","queue","propose","source","export","files","digest"];

export type Input = Record<string, unknown>;
export function email(value: unknown) {
  const address = field(value, 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw new Denied(400);
  return address;
}

// A space that is quarantined or holds verified snapshots cannot gain members.
async function canExpand(db: pg.PoolClient, company: string, space: string) {
  await noImport(db, company);
  await tenant(db, company, space);
  if ((await db.query("select 1 from recovery_policy where company=$1 and space=$2 and quarantined", [company, space])).rowCount) return false;
  return !(await db.query("select 1 from import_sources where company=$1 and space=$2 and archive_root is not null limit 1",
    [company, space])).rowCount;
}

export async function control(db: pg.PoolClient, auth: Auth, actor: Actor, company: string, op: string, input: Input, env?: Env) {
  if (actor.key !== null) throw new Denied();
  const who = actor.id;
  if (op === "GET me") {
    const accounts = await db.query(`select c.id,c.name,p.role from companies c join people p on p.company=c.id
      where p.person=$1 order by c.name`, [who]);
    const invites = await db.query(`select i.id,c.name,i.role from invitations i join companies c on c.id=i.company
      where email=$1 and expires>now()`, [actor.email]);
    return { who, accounts: accounts.rows, invitations: invites.rows };
  }
  if (op === "POST accept") {
    const result = await db.query(`delete from invitations where id=$1 and email=$2 and expires>now() returning company,role,space,access`,
      [identifier(input.invite),actor.email]);
    if (!result.rowCount) throw new Denied();
    const { company: account, role, space, access } = result.rows[0];
    await db.query("insert into people values($1,$2,$3)",[account,who,role]);
    // The invitation's space role applies only if that space can still take members.
    let granted: string | null = null;
    if (space && access && await canExpand(db, account, space)) {
      await db.query("insert into memberships values($1,$2,$3,$4)",[account,space,who,access]);
      granted = space;
    }
    await audit(db,actor,account,granted,"accept",who);
    return { account, space: granted };
  }
  // Serialize changes to ownership, grants and rotation in each account.
  const { rows } = await db.query(`select p.role from companies c join people p on c.id=p.company
    where c.id=$1 and p.person=$2 for update of c,p`, [company,who]);
  if (!rows.length) throw new Denied();
  async function preventExpansion(space:string) {
    await noImport(db,company);
    await tenant(db,company,space);
    if ((await db.query("select 1 from import_sources where company=$1 and space=$2 and archive_root is not null limit 1",
      [company,space])).rowCount) throw new Denied(409);
  }
  const owner = rows[0].role === "owner";
  const manager = owner || rows[0].role === "admin";
  if (op === "GET account") {
    const spaces = await db.query(`select s.id,s.name,m.role from spaces s left join memberships m
      on m.company=s.company and m.space=s.id and m.person=$2 where s.company=$1 and ($3 or m.person is not null) order by s.name`,
      [company,who,manager]);
    if (!manager) return { spaces: spaces.rows };
    const agents = await db.query("select id,name,active from agents where company=$1",[company]);
    const people = await db.query('select p.person,p.role,u.email from people p join "user" u on u.id=p.person where company=$1',[company]);
    const keys = await db.query(`select k.id,k.agent,k.environment,k.task,k.cutoff,k.revoked,b.start,b."lastRequest",
      (select json_agg(json_build_object('space',space,'action',action)) from key_permissions where credential=k.id and company=k.company) grants
      from credentials k left join apikey b on b.id=k.id where k.company=$1`,[company]);
    const pending = await db.query("select id,email,role,expires from invitations where company=$1 and expires>now()",[company]);
    const members = await db.query("select person,space,role from memberships where company=$1",[company]);
    return { spaces: spaces.rows, agents: agents.rows, people: people.rows, keys: keys.rows, pending: pending.rows, members: members.rows };
  }
  if (!manager) throw new Denied(403);
  if (op === "GET audit") {
    if (!owner) throw new Denied(403);
    return { events: (await db.query("select * from events where company=$1 order by occurred desc limit 100",[company])).rows };
  }
  let target: string;
  let secret;
  let scope: string | null = null;
  switch (op) {
    case "POST spaces":
      target = (await db.query("insert into spaces(company,name) values($1,$2) returning id",[company,field(input.name)])).rows[0].id;
      await db.query("insert into memberships values($1,$2,$3,'admin')",[company,target,who]);
      break;
    case "POST invite": {
      const role = field(input.role);
      if (!["owner","member","admin"].includes(role) || (!owner && role !== "member")) throw new Denied(403);
      const address = email(input.email);
      // Optional: one explicit space role, granted when the invitation is accepted.
      const invitedSpace = input.space == null || input.space === "" ? null : identifier(input.space);
      const access = invitedSpace ? field(input.access) : null;
      if (invitedSpace) {
        if (!["reader","editor","admin"].includes(access!)) throw new Denied(400);
        if (access === "admin" && !owner) throw new Denied(403);
        if (!(await permissions(db,actor,company,invitedSpace)).has("admin")) throw new Denied(403);
        await preventExpansion(invitedSpace);
        scope = invitedSpace;
      }
      if ((await db.query(`select 1 from people p join "user" u on u.id=p.person
        where p.company=$1 and u.email=$2`,[company,address])).rowCount) throw new Denied(409);
      // Renew an expired invitation with a different ID. A stale link cannot accept it.
      await db.query("delete from invitations where company=$1 and email=$2 and expires<=now()",[company,address]);
      target = (await db.query(`insert into invitations(company,email,role,space,access,invited_by) values($1,$2,$3,$4,$5,$6) returning id`,
        [company,address,role,invitedSpace,access,who])).rows[0].id;
      if (env?.PRIVATE_LINK_MAIL) {
        const name = (await db.query("select name from companies where id=$1",[company])).rows[0].name;
        await env.PRIVATE_LINK_MAIL.invite(address, name, env.PRIVATE_ORIGIN + "/spaces");
      }
      break;
    }
    case "POST cancel":
      target = identifier(input.invite);
      if (!owner || !(await db.query("delete from invitations where company=$1 and id=$2",[company,target])).rowCount) throw new Denied();
      break;
    case "POST remove":
      target = field(input.person);
      if (!owner || target === who) throw new Denied(403);
      await db.query(`delete from invitations i using "user" u
        where i.company=$1 and i.email=u.email and u.id=$2`,[company,target]);
      if (!(await db.query("delete from people where company=$1 and person=$2",[company,target])).rowCount) throw new Denied();
      break;
    case "POST membership": {
      target = field(input.person);
      scope = identifier(input.space);
      if (!owner && !(await permissions(db,actor,company,scope)).has("admin")) throw new Denied(403);
      const role = field(input.role);
      if (!["none","admin","reader","editor"].includes(role)) throw new Denied(400);
      const member = await db.query(`select p.role, m.role as access from people p
        join spaces s on s.company=p.company and s.id=$2
        left join memberships m on m.company=p.company and m.space=s.id and m.person=p.person
        where p.company=$1 and p.person=$3`,[company,scope,target]);
      if (!member.rowCount) throw new Denied();
      if (!owner && (role === "admin" || member.rows[0].role !== "member" || member.rows[0].access === "admin")) {
        throw new Denied(403);
      }
      const levels = ["none","reader","editor","admin"];
      if (levels.indexOf(role)>levels.indexOf(member.rows[0].access ?? "none")) await preventExpansion(scope);
      await db.query("delete from memberships where company=$1 and space=$2 and person=$3",[company,scope,target]);
      if (role !== "none") await db.query("insert into memberships values($1,$2,$3,$4)",[company,scope,target,role]);
      break;
    }
    case "POST agents":
      target = (await db.query("insert into agents(company,name) values($1,$2) returning id",[company,field(input.name)])).rows[0].id;
      break;
    case "POST disable":
      target = identifier(input.agent);
      if (!(await db.query("update agents set active=false where company=$1 and id=$2",[company,target])).rowCount) throw new Denied();
      await db.query("update credentials set revoked=true where company=$1 and agent=$2",[company,target]);
      break;
    case "POST revoke":
      target = field(input.key);
      if (!(await db.query("update credentials set revoked=true where company=$1 and id=$2",[company,target])).rowCount) throw new Denied();
      break;
    case "POST ungrant":
      if (!owner) throw new Denied(403);
      target = identifier(input.agent);
      scope = identifier(input.space);
      await db.query("delete from agent_permissions where company=$1 and agent=$2 and space=$3",[company,target,scope]);
      break;
    case "POST rotate":
    case "POST keys": {
      if (!owner) throw new Denied(403);
      const agent = identifier(input.agent);
      if (!(await db.query("select 1 from agents where company=$1 and id=$2 and active",[company,agent])).rowCount) throw new Denied();
      let grants = input.grants;
      let environment = input.environment;
      let task = input.task;
      if (op === "POST rotate") {
        const old = field(input.key);
        const replaced = await db.query(`update credentials set cutoff=least(cutoff,now()+interval '5 minutes')
          where company=$1 and agent=$2 and id=$3 and not revoked and cutoff>now() returning environment,task`,[company,agent,old]);
        if (!replaced.rowCount) throw new Denied();
        ({ environment, task } = replaced.rows[0]);
        grants = (await db.query("select space,action from key_permissions where company=$1 and agent=$2 and credential=$3",[company,agent,old])).rows;
      }
      if (!Array.isArray(grants) || !grants.length || grants.length > 48) throw new Denied(400);
      environment = field(environment);
      task = field(task);
      const distinct = new Set<string>();
      for (const grant of grants) {
        if (!grant || !keyActions.includes(grant.action)) throw new Denied(400);
        if (distinct.has(grant.space + ":" + grant.action)) throw new Denied(400);
        distinct.add(grant.space + ":" + grant.action);
        const space = identifier(grant.space);
        if (!(await permissions(db,actor,company,space)).has("admin")) throw new Denied(403);
        await preventExpansion(space);
        await db.query("insert into agent_permissions values($1,$2,$3,$4) on conflict do nothing",[company,space,agent,field(grant.action)]);
      }
      const key = await auth.api.createApiKey({ body: { configId: "projects", userId: agent, expiresIn: 30 * 86400 } });
      target = key.id;
      secret = key.key;
      await db.query("insert into credentials(company,agent,id,environment,task,cutoff) values($1,$2,$3,$4,$5,$6)",
        [company,agent,target,field(environment),field(task),key.expiresAt]);
      for (const grant of grants) {
        await db.query("insert into key_permissions values($1,$2,$3,$4,$5)",[company,grant.space,agent,grant.action,target]);
      }
      break;
    }
    default: throw new Denied();
  }
  await audit(db,actor,company,scope,op,target);
  return { id: target, secret };
}
