import type pg from "pg";
import { readEnvSecret, verifyGithubSignature, verifyLinearSignature } from "@pm/core";
import type { Env } from "../env.ts";
import { liveGithub, liveLinear } from "../source-record.ts";
import { budget, Denied, field, identifier, requireOpen, tenant } from "./policy.ts";

interface Mapping {
  company: string;
  space: string;
  id: string;
  provider: "linear" | "github";
  binding: string;
  scope: string;
  upstream: string;
}

// Deployment operator pairs an immutable installation ID and dedicated secrets
// with one destination. Tenant admins can pause an existing pair only.
async function resolve(db: pg.PoolClient, env: Env, company: string, space: string, id: string): Promise<Mapping> {
  const mappings: Mapping[] = JSON.parse(env.PRIVATE_SOURCES ?? "[]");
  const matches = mappings.filter(m => m.company === company && m.space === space && m.id === id);
  const map = matches[0];
  if (!map || matches.length !== 1 || !/^[A-Z][A-Z0-9_]{1,50}$/.test(map.binding) || !map.upstream ||
      mappings.some(m => m !== map && (m.binding === map.binding || (m.provider === map.provider && m.upstream === map.upstream)))) throw new Denied();
  const allowed = await db.query(`select 1 from connections where company=$1 and space=$2 and id=$3
    and provider=$4 and binding=$5 and scope=$6 and active for share`,[company,space,id,map.provider,map.binding,map.scope]);
  if (!allowed.rowCount) throw new Denied();
  return map;
}

export async function receive(db: pg.PoolClient, env: Env, path: string, headers: Headers, raw: string) {
  const parts = path.split("/");
  if (parts.length !== 4 || headers.has("cookie") || headers.has("authorization")) throw new Denied();
  const company = identifier(parts[1]);
  const space = identifier(parts[2]);
  const connection = identifier(parts[3]);
  await tenant(db,company,space);
  await requireOpen(db,company,space);
  const map = await resolve(db,env,company,space,connection);
  const secret = readEnvSecret(env,"PRIVATE_HOOK_"+map.binding);
  if (!secret) throw new Denied();
  const signed = map.provider === "github" ?
    await verifyGithubSignature(raw,headers.get("x-hub-signature-256"),secret) :
    await verifyLinearSignature(raw,headers.get("linear-signature"),secret);
  if (!signed) throw new Denied();
  await budget(db,"hook:"+map.id,20);
  const event = JSON.parse(raw);
  let external;
  if (map.provider === "github") {
    if (String(event.repository?.id) !== map.upstream || event.repository?.full_name?.toLowerCase() !== map.scope) throw new Denied();
    external = String(event.issue?.number ?? event.pull_request?.number);
    if (!/^[1-9][0-9]{0,8}$/.test(external)) throw new Denied();
  } else {
    if (event.organizationId !== map.upstream || event.type !== "Issue" || !Number.isFinite(event.webhookTimestamp) ||
      Math.abs(Date.now()-event.webhookTimestamp)>60000) throw new Denied();
    external = field(event.data?.identifier);
  }
  const hash = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(raw));
  const fingerprint = Array.from(new Uint8Array(hash), v => v.toString(16).padStart(2,"0")).join("");
  await db.query(`insert into incoming(company,space,connection,fingerprint,external_id)
    values($1,$2,$3,$4,$5) on conflict do nothing`,[company,space,connection,fingerprint,external]);
  return { accepted:true };
}

export async function source(db: pg.PoolClient, pool: pg.Pool, env: Env, company: string, space: string, id: string, external: string) {
  const map = await resolve(db,env,company,space,id);
  // Record even failed outbound attempts outside the replay transaction.
  await budget(pool,"provider:"+map.id,20);
  const keyName = "PRIVATE_TOKEN_"+map.binding;
  const token = readEnvSecret(env,keyName);
  if (!token) throw new Denied(503);
  if (map.provider === "linear") {
    if (!/^[A-Z][A-Z0-9]*-[1-9][0-9]*$/.test(external) || !/^[a-z0-9-]+$/.test(map.scope)) throw new Denied(400);
    return liveLinear(env,{ id:"linear:"+map.scope, slug:map.scope, name:map.scope, urlKey:map.scope,
      apiKeyEnv:keyName, webhookSecretEnv:"PRIVATE_HOOK_"+map.binding },external,[],{},fetch,map.upstream);
  }
  if (!/^[a-z0-9-]+\/[a-z0-9][a-z0-9_.-]*$/.test(map.scope) || !/^[1-9][0-9]{0,8}$/.test(external)) throw new Denied(400);
  const github = (path: string) => fetch("https://api.github.com/repos/"+map.scope+path,{
    headers: { Authorization: "Bearer "+token, "User-Agent":"Projects" }, redirect:"manual",signal:AbortSignal.timeout(6000),
  });
  const repo = await github("");
  if (!repo.ok) throw new Denied(repo.status === 429 ? 429 : 503);
  const metadata = await repo.json() as { id: number; full_name: string };
  if (String(metadata.id) !== map.upstream || metadata.full_name.toLowerCase() !== map.scope) throw new Denied();
  return liveGithub(map.scope,Number(external),["checks"],{},path => github("/"+path));
}
