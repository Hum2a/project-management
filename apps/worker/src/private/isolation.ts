import type { Env } from "../env.ts";

// A wiring tripwire, not an alternative to independent database permissions.
// Never pass the private database, mail, auth or provider bindings to v1 jobs.
export function legacyBindings(env:Env):Env {
  const entries = Object.keys(env);
  if (!entries.some(name=>name.startsWith("PRIVATE_"))) return env;
  return { ASSETS:env.ASSETS,...Object.fromEntries(entries.filter(name=>!name.startsWith("PRIVATE_"))
    .map(name=>[name,env[name as keyof Env]])) };
}

export function overlapsArchive(env:Env) {
  if (!env.PRIVATE_DATABASE_URL || !env.DATABASE_URL) return false;
  function endpoint(raw:string) {
    const url = new URL(raw);
    const host = ["localhost","127.0.0.1","[::1]"].includes(url.hostname) ? "localhost" : url.hostname.toLowerCase();
    return JSON.stringify([host,url.port||"5432",decodeURIComponent(url.pathname)]);
  }
  try { return endpoint(env.PRIVATE_DATABASE_URL)===endpoint(env.DATABASE_URL); }
  catch { return true; }
}
