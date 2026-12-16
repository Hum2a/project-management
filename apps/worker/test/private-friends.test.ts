import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import pg from "pg";
import { parseMagicFragment } from "@pm/core";
import worker from "../src/index.ts";

// Friends' sign-in against a real Postgres with forced RLS (see scripts/private-ci-db.mjs).
// Skips unless PM_TEST_RUNTIME and PM_TEST_OPERATOR point at a loopback database.
let client = 0;
beforeEach(() => { client++; });
afterEach(() => { vi.restoreAllMocks(); });
const origin = "https://test.invalid";
const codes = new Map<string, string>();
const links = new Map<string, string>();
const invites: { email: string; workspace: string; url: string }[] = [];
const runtime = process.env.PM_TEST_RUNTIME;
const operator = process.env.PM_TEST_OPERATOR;
const env = {
  PRIVATE_SPACES_ENABLED: "true",
  PRIVATE_ORIGIN: origin,
  PRIVATE_AUTH_SECRET: crypto.randomUUID() + crypto.randomUUID(),
  PRIVATE_DATABASE_URL: runtime,
  PRIVATE_MAIL: { async deliver(email: string, code: string) { codes.set(email, code); } },
  PRIVATE_LINK_MAIL: {
    async link(email: string, url: string) { links.set(email, url); },
    async invite(email: string, workspace: string, url: string) { invites.push({ email, workspace, url }); },
  },
  PRIVATE_GOOGLE_CLIENT_ID: "test-client.apps.googleusercontent.com",
  PRIVATE_GOOGLE_CLIENT_SECRET: "test-only-not-a-real-secret",
};
const local = (value?: string) => value && ["localhost", "127.0.0.1"].includes(new URL(value).hostname);
const sql = new pg.Pool({ connectionString: operator });
afterAll(() => sql.end());
const address = () => crypto.randomUUID() + "@example.invalid";

const call = (path: string, cookie = "", body?: unknown, extra: Record<string, string> = {}) =>
  worker.fetch(new Request(origin + "/api/v2/" + path, {
    headers: { "cf-connecting-ip": "198.51.100." + client, origin, "content-type": "application/json", ...(cookie ? { cookie } : {}), ...extra },
    method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined, redirect: "manual",
  }), env as never);
const ok = async (path: string, cookie = "", body?: unknown) => {
  const response = await call(path, cookie, body);
  expect(response.status, path).toBe(200);
  return response.json();
};
const sessionCookie = (response: Response) => {
  const cookie = response.headers.getSetCookie().find((value) => value.includes("session_token=") && !/max-age=0/i.test(value));
  expect(cookie, "session cookie").toBeTruthy();
  expect(cookie).toMatch(/httponly/i);
  expect(cookie).toMatch(/secure/i);
  expect(cookie).toMatch(/samesite=strict/i);
  return cookie!.split(";")[0]!;
};

async function codeLogin(email: string) {
  await ok("auth/code", "", { email });
  const response = await call("auth/verify", "", { email, code: codes.get(email) });
  expect(response.status).toBe(200);
  return sessionCookie(response);
}
async function linkLogin(email: string) {
  links.delete(email);
  expect(await ok("auth/link", "", { email, next: "/spaces?from=mail" })).toEqual({ ok: true });
  const url = links.get(email);
  expect(url, "magic link sent").toBeTruthy();
  const parsed = parseMagicFragment(new URL(url!).hash)!;
  expect(new URL(url!).search).toBe("");
  expect(parsed.next).toBe("/spaces?from=mail");
  const response = await call("auth/magic", "", { token: parsed.token });
  expect(response.status).toBe(200);
  return { cookie: sessionCookie(response), token: parsed.token };
}
/** The owner's bootstrap step: one site admin row, inserted by the migration owner. */
async function siteAdmin() {
  const email = address();
  await sql.query("insert into site_access(email, admin, workspaces) values ($1, true, 2)", [email]);
  const cookie = await codeLogin(email);
  return { email, cookie };
}
/** Stands in for the owner's existing workspaces and the eight migrated spaces. */
async function legacyCompany() {
  const id = (await sql.query("insert into companies(name) values('Legacy owner') returning id")).rows[0].id;
  const space = (await sql.query("insert into spaces(company,name) values($1,'Legacy') returning id", [id])).rows[0].id;
  return { id, space };
}

/** Fake Google: answer only the token endpoint with an ID token for the given claims. */
function googleReturns(claims: Record<string, unknown>) {
  const real = globalThis.fetch;
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const idToken = [encode({ alg: "RS256", kid: "test" }), encode({
    iss: "https://accounts.google.com", aud: env.PRIVATE_GOOGLE_CLIENT_ID, sub: crypto.randomUUID(),
    iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 600, ...claims,
  }), "signature"].join(".");
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith("https://oauth2.googleapis.com/token")) {
      return Response.json({ access_token: "test-access", id_token: idToken, token_type: "Bearer", expires_in: 3600, scope: "openid email profile" });
    }
    if (url.startsWith("https://")) throw new Error("unexpected outbound fetch " + url);
    return real(input, init);
  });
}
async function googleLogin(claims: Record<string, unknown>) {
  const start = await call("auth/google", "", { next: "/spaces?via=google" });
  expect(start.status).toBe(200);
  const { url } = await start.json() as { url: string };
  const google = new URL(url);
  expect(google.origin).toBe("https://accounts.google.com");
  expect(google.searchParams.get("redirect_uri")).toBe(origin + "/api/v2/auth/callback/google");
  expect(google.searchParams.get("prompt")).toBe("select_account");
  const state = start.headers.getSetCookie().find((value) => /\.state=/.test(value))!;
  expect(state).toMatch(/samesite=lax/i);
  expect(state).toMatch(/httponly/i);
  googleReturns(claims);
  const back = await call(`auth/callback/google?code=test-code&state=${google.searchParams.get("state")}`, state.split(";")[0]!, undefined, { origin: "" });
  expect(back.status).toBe(302);
  return back;
}

describe.skipIf(!local(runtime) || !local(operator))("friends sign-in", () => {
  it("lists the configured sign-in methods without a session", async () => {
    expect(await ok("auth/methods")).toEqual({ code: true, link: true, google: true });
  });

  it("sends a one-use, expiring magic link only to invited addresses", async () => {
    const admin = await siteAdmin();
    const friend = address();
    const stranger = address();
    expect(await ok("auth/link", "", { email: stranger })).toEqual({ ok: true });
    expect(links.has(stranger)).toBe(false);
    expect((await sql.query(`select 1 from "user" where email=$1`, [stranger])).rowCount).toBe(0);

    await ok("site/invitations", admin.cookie, { email: friend });
    expect(invites.some((invite) => invite.email === friend && invite.url === origin + "/spaces")).toBe(true);
    const { cookie, token } = await linkLogin(friend);
    expect((await ok("me", cookie)).accounts).toEqual([]);
    // A spent token, a guessed token and an expired token all fail.
    expect((await call("auth/magic", "", { token })).status).toBe(401);
    expect((await call("auth/magic", "", { token: "A".repeat(32) })).status).toBe(401);
    links.delete(friend);
    await ok("auth/link", "", { email: friend });
    const stale = parseMagicFragment(new URL(links.get(friend)!).hash)!.token;
    await sql.query(`update verification set "expiresAt"=now()-interval '1 second' where "expiresAt">now() and value like '%' || $1 || '%'`, [friend]);
    expect((await call("auth/magic", "", { token: stale })).status).toBe(401);
    // An expired site invitation no longer lets a new address in.
    const late = address();
    await sql.query("insert into site_access(email, expires) values ($1, now() - interval '1 minute')", [late]);
    await ok("auth/link", "", { email: late });
    expect(links.has(late)).toBe(false);
  });

  it("rate limits sign-in requests per address", async () => {
    const email = address();
    for (let i = 0; i < 8; i++) {
      client++;
      expect((await call("auth/link", "", { email })).status).toBe(200);
    }
    client++;
    expect((await call("auth/link", "", { email })).status).toBe(429);
  });

  it("lets an invited friend create one isolated workspace and nothing more", async () => {
    const legacy = await legacyCompany();
    const admin = await siteAdmin();
    const friend = address();
    await ok("site/invitations", admin.cookie, { email: friend, workspaces: 1 });
    const { cookie } = await linkLogin(friend);
    expect(await ok("site", cookie)).toMatchObject({ canCreate: true, workspaces: 1, used: 0, admin: false });
    const before = Number((await sql.query("select count(*) from companies")).rows[0].count);

    const made = await ok("workspaces", cookie, { name: "  Friend   studio ", space: "Projects" });
    expect(Number((await sql.query("select count(*) from companies")).rows[0].count)).toBe(before + 1);
    const me = await ok("me", cookie);
    expect(me.accounts).toEqual([{ id: made.account, name: "Friend studio", role: "owner" }]);
    const path = `accounts/${made.account}/spaces/${made.space}/`;
    const project = await ok(path + "records", cookie, { title: "First project", body: "Hello", kind: "project" });
    expect((await ok(path + "records?kind=project", cookie)).records.map((r: { id: string }) => r.id)).toEqual([project.id]);

    // Quota, and no way into the owner's or anyone else's workspace.
    expect((await call("workspaces", cookie, { name: "Second" })).status).toBe(403);
    expect((await call(`accounts/${legacy.id}/account`, cookie)).status).toBe(404);
    expect((await call(`accounts/${legacy.id}/spaces/${legacy.space}/records`, cookie)).status).toBe(404);
    expect((await call(`accounts/${legacy.id}/invite`, cookie, { email: friend, role: "owner" })).status).toBe(404);
    expect(JSON.stringify(await ok("me", cookie))).not.toContain(legacy.id);
    // Site administration is not exposed to friends.
    expect((await call("site/invitations", cookie, { email: address() })).status).toBe(403);
    expect((await ok("site", cookie)).invites).toBeUndefined();
  });

  it("keeps agent keys inside the workspace that issued them", async () => {
    const admin = await siteAdmin();
    const one = address();
    const two = address();
    await ok("site/invitations", admin.cookie, { email: one });
    await ok("site/invitations", admin.cookie, { email: two });
    const a = (await linkLogin(one)).cookie;
    const b = (await linkLogin(two)).cookie;
    const wa = await ok("workspaces", a, { name: "A" });
    const wb = await ok("workspaces", b, { name: "B" });
    const agent = (await ok(`accounts/${wa.account}/agents`, a, { name: "Bot" })).id;
    const key = await ok(`accounts/${wa.account}/keys`, a, { agent, environment: "test", task: "qa", grants: [{ space: wa.space, action: "read" }] });
    const bearer = { authorization: "Bearer " + key.secret, origin: "" };
    expect((await call(`accounts/${wa.account}/spaces/${wa.space}/records`, "", undefined, bearer)).status).toBe(200);
    expect((await call(`accounts/${wb.account}/spaces/${wb.space}/records`, "", undefined, bearer)).status).toBe(404);
    expect((await call("workspaces", "", { name: "Via key" }, bearer)).status).toBe(403);
    expect((await call(`accounts/${wb.account}/spaces/${wb.space}/records`, a)).status).toBe(404);
  });

  it("invites a collaborator into one space without letting them create workspaces", async () => {
    const admin = await siteAdmin();
    const owner = address();
    await ok("site/invitations", admin.cookie, { email: owner });
    const ownerCookie = (await linkLogin(owner)).cookie;
    const ws = await ok("workspaces", ownerCookie, { name: "Shared" });
    const hidden = (await ok(`accounts/${ws.account}/spaces`, ownerCookie, { name: "Private" })).id;
    const friend = address();
    await ok(`accounts/${ws.account}/invite`, ownerCookie, { email: friend, role: "member", space: ws.space, access: "editor" });
    expect(invites.at(-1)).toMatchObject({ email: friend, workspace: "Shared" });

    const cookie = (await linkLogin(friend)).cookie;
    const me = await ok("me", cookie);
    expect(me.accounts).toEqual([]);
    expect(me.invitations).toHaveLength(1);
    expect(await ok("accept", cookie, { invite: me.invitations[0].id })).toEqual({ account: ws.account, space: ws.space });
    const spaces = (await ok(`accounts/${ws.account}/account`, cookie)).spaces;
    expect(spaces.find((s: { id: string }) => s.id === ws.space).role).toBe("editor");
    expect(spaces.find((s: { id: string }) => s.id === hidden)).toBeUndefined();
    expect((await call(`accounts/${ws.account}/spaces/${hidden}/records`, cookie)).status).toBe(403);
    await ok(`accounts/${ws.account}/spaces/${ws.space}/records`, cookie, { title: "Collab", body: "Edit" });
    expect(await ok("site", cookie)).toMatchObject({ canCreate: false, workspaces: 0 });
    expect((await call("workspaces", cookie, { name: "Mine" })).status).toBe(403);
    // Members cannot hand out space admin, and an invite cannot target another workspace's space.
    expect((await call(`accounts/${ws.account}/invite`, cookie, { email: address(), role: "member", space: ws.space, access: "admin" })).status).toBe(403);
  });

  it("suspends a person, ends their sessions and blocks every sign-in method", async () => {
    const admin = await siteAdmin();
    const friend = address();
    await ok("site/invitations", admin.cookie, { email: friend });
    const first = (await linkLogin(friend)).cookie;
    const second = await codeLogin(friend);
    await ok("site/suspend", admin.cookie, { email: friend });
    expect((await call("me", first)).status).toBe(401);
    expect((await call("me", second)).status).toBe(401);
    links.delete(friend);
    await ok("auth/link", "", { email: friend });
    expect(links.has(friend)).toBe(false);
    expect((await call("site/suspend", admin.cookie, { email: admin.email })).status).toBe(403);
    await ok("site/restore", admin.cookie, { email: friend });
    await linkLogin(friend);
  });

  it("signs out of every session at once", async () => {
    const admin = await siteAdmin();
    const friend = address();
    await ok("site/invitations", admin.cookie, { email: friend });
    const one = (await linkLogin(friend)).cookie;
    const two = (await linkLogin(friend)).cookie;
    await ok("auth/logout-all", one, {});
    expect((await call("me", one)).status).toBe(401);
    expect((await call("me", two)).status).toBe(401);
  });

  it("signs in with Google only for invited, Google-verified addresses", async () => {
    const admin = await siteAdmin();
    const friend = address();
    await ok("site/invitations", admin.cookie, { email: friend });
    const back = await googleLogin({ email: friend, email_verified: true, name: "Friend" });
    expect(back.headers.get("location")).toBe(origin + "/spaces?via=google");
    const cookie = sessionCookie(back);
    expect((await ok("site", cookie)).canCreate).toBe(true);

    const stranger = address();
    const refused = await googleLogin({ email: stranger, email_verified: true });
    expect(refused.headers.get("location")).toBe(origin + "/spaces?signin=failed");
    expect((await sql.query(`select 1 from "user" where email=$1`, [stranger])).rowCount).toBe(0);

    const unverified = address();
    await ok("site/invitations", admin.cookie, { email: unverified });
    const blocked = await googleLogin({ email: unverified, email_verified: false });
    expect(blocked.headers.get("location")).toBe(origin + "/spaces?signin=failed");
  });

  it("links Google to an existing person only when both sides verified the same address", async () => {
    const admin = await siteAdmin();
    const friend = address();
    await ok("site/invitations", admin.cookie, { email: friend });
    await linkLogin(friend);
    const user = (await sql.query(`select id from "user" where email=$1`, [friend])).rows[0].id;
    const refused = await googleLogin({ email: friend, email_verified: false });
    expect(refused.headers.get("location")).toBe(origin + "/spaces?signin=failed");
    expect((await sql.query(`select 1 from account where "userId"=$1 and "providerId"='google'`, [user])).rowCount).toBe(0);
    const linked = await googleLogin({ email: friend, email_verified: true });
    expect(linked.headers.get("location")).toBe(origin + "/spaces?via=google");
    const accounts = await sql.query(`select "accessToken" from account where "userId"=$1 and "providerId"='google'`, [user]);
    expect(accounts.rowCount).toBe(1);
    expect(accounts.rows[0].accessToken).not.toBe("test-access");
  });

  it("refuses unsafe Google return paths and keeps the callback on this origin", async () => {
    const start = await call("auth/google", "", { next: "https://evil.example/" });
    const google = new URL((await start.json() as { url: string }).url);
    const state = start.headers.getSetCookie().find((value) => /\.state=/.test(value))!;
    const tampered = await call(`auth/callback/google?code=x&state=${google.searchParams.get("state")}`, "", undefined, { origin: "" });
    expect(tampered.headers.get("location")).toBe(origin + "/spaces?signin=failed");
    expect(tampered.headers.getSetCookie().some((value) => value.includes("session_token=") && !/max-age=0/i.test(value))).toBe(false);
    expect(state).toBeTruthy();
  });
});
