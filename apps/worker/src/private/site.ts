import { DEFAULT_WORKSPACE_QUOTA, MAX_WORKSPACE_QUOTA, workspaceName } from "@pm/core";
import type pg from "pg";
import type { Env } from "../env.ts";
import type { Actor } from "./auth.ts";
import { email, type Input } from "./control.ts";
import { Denied } from "./policy.ts";

/**
 * Invite-only launch. Site access says who may sign in and create their own
 * workspaces; it never grants anything inside an existing workspace.
 *
 *   GET  site               your access, quota and (site admins) the invite list
 *   POST site/invitations   {email, workspaces?}   site admins only
 *   POST site/suspend       {email}                site admins only; ends their sessions
 *   POST site/restore       {email}                site admins only
 *   POST workspaces         {name, space?}         create your own workspace
 */
export const siteOps = ["site/invitations", "site/suspend", "site/restore"];

async function access(db: pg.PoolClient, actor: Actor & { key: null }) {
  const { rows } = await db.query(
    `select status, admin, workspaces from site_access where email=$1 and person=$2 and status='active'`,
    [actor.email.toLowerCase(), actor.id],
  );
  return rows[0] as { status: string; admin: boolean; workspaces: number } | undefined;
}

export async function site(db: pg.PoolClient, env: Env, actor: Actor, op: string, input: Input) {
  if (actor.key !== null) throw new Denied();
  const me = await access(db, actor);
  const used = Number((await db.query("select count(*)::int as n from companies where created_by=$1", [actor.id])).rows[0].n);

  if (op === "GET site") {
    const base = { canCreate: Boolean(me && used < me.workspaces), workspaces: me?.workspaces ?? 0, used, admin: Boolean(me?.admin) };
    if (!me?.admin) return base;
    const invites = await db.query(
      `select email, status, admin, workspaces, created, expires, accepted from site_access order by created desc limit 200`,
    );
    return { ...base, invites: invites.rows };
  }

  if (op === "POST workspaces") {
    const name = workspaceName(input.name);
    const space = input.space == null || input.space === "" ? "Projects" : workspaceName(input.space);
    if (!name || !space) throw new Denied(400);
    if (!me || used >= me.workspaces) throw new Denied(403);
    try {
      const { rows } = await db.query("select company, space from create_workspace($1,$2,$3)", [actor.id, name, space]);
      return { account: rows[0].company, space: rows[0].space };
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "42501") throw new Denied(403);
      throw error;
    }
  }

  if (!me?.admin) throw new Denied(403);
  const address = email(input.email);
  switch (op) {
    case "POST site/invitations": {
      const quota = input.workspaces == null ? DEFAULT_WORKSPACE_QUOTA : Number(input.workspaces);
      if (!Number.isInteger(quota) || quota < 0 || quota > MAX_WORKSPACE_QUOTA) throw new Denied(400);
      // Renew an expired invite; never downgrade, reactivate or overwrite an active or suspended person.
      const { rowCount } = await db.query(
        `insert into site_access(email, workspaces, invited_by) values ($1,$2,$3)
           on conflict (email) do update set workspaces=excluded.workspaces, invited_by=excluded.invited_by,
             created=now(), expires=now() + interval '7 days'
           where site_access.status='invited'`,
        [address, quota, actor.id],
      );
      if (!rowCount) throw new Denied(409);
      if (env.PRIVATE_LINK_MAIL) await env.PRIVATE_LINK_MAIL.invite(address, "Projects", `${env.PRIVATE_ORIGIN}/spaces`);
      return { email: address, ok: true };
    }
    case "POST site/suspend": {
      if (address === actor.email.toLowerCase()) throw new Denied(403);
      const result = await db.query(
        `update site_access set status='suspended' where email=$1 and status<>'suspended' returning person`, [address],
      );
      if (!result.rowCount) {
        // Suspending an address that was never invited still blocks it.
        await db.query(`insert into site_access(email, status, workspaces, invited_by) values ($1,'suspended',0,$2)
          on conflict (email) do nothing`, [address, actor.id]);
      }
      // End every live session for that address now, not at expiry.
      await db.query(`delete from "session" where "userId" in (select id from "user" where email=$1)`, [address]);
      return { email: address, ok: true };
    }
    case "POST site/restore": {
      const result = await db.query(
        `update site_access set status=case when person is null then 'invited' else 'active' end,
           expires=case when person is null then now() + interval '7 days' else expires end
         where email=$1 and status='suspended'`, [address],
      );
      if (!result.rowCount) throw new Denied();
      return { email: address, ok: true };
    }
    default:
      throw new Denied();
  }
}
