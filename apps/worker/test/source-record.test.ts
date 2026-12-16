import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index.ts";
import { sourceRecord } from "../src/source-record.ts";

const scope = "github:example/service";
const link = "https://github.com/example/service/pull/7";
const sha = "a".repeat(40);
const issue = { title: "Fix", state: "open", html_url: link, pull_request: {} };
const env = { SOURCE_READ_GRANTS: JSON.stringify({ [scope]: ["*"], "linear:lifesmart": ["muse"] }), ADMIN_TOKEN: "admin", GITHUB_TOKEN: "private-provider" };
function req(id = scope + "#7", opts = "freshness=required", token = "fixture-board") {
  return new Request("https://projects.test/api/source-record?id=" + encodeURIComponent(id) + "&" + opts, {
    headers: { authorization: "Bearer " + token, "X-Agent": "muse" },
  });
}
const verified = () => vi.fn().mockResolvedValue([{ agent: "dot" }]) as never;
const noDb = () => { throw Error("unexpected database access"); };
afterEach(() => vi.unstubAllGlobals());
describe("source record", () => {
  it("returns checks on the observed head and a partial section through the Worker", async () => {
    const send = vi.fn().mockResolvedValueOnce(Response.json(issue))
      .mockResolvedValueOnce(Response.json({ ...issue, draft: true, head: { sha } }))
      .mockResolvedValueOnce(Response.json({ check_runs: [{ head_sha: sha, name: "tests", status: "completed", conclusion: "success" }] }))
      .mockResolvedValueOnce(new Response(null, { status: 429 }));
    vi.stubGlobal("fetch", send);
    const res = await sourceRecord(req(undefined, "freshness=required&include=checks,comments,relations"), env as never, verified, send);
    expect(res.status).toBe(200);

    expect(await res.json()).toMatchObject({ draft: true, headSha: sha, sourceUrl: link, includes: {
      checks: { status: "ok", items: [{ name: "tests" }] }, comments: { status: "rate_limited" }, relations: { status: "unsupported" },
    } });
    expect(send.mock.calls[2][0]).toContain("/commits/" + sha + "/check-runs");
    for (const [, init] of send.mock.calls) expect(init.headers.Authorization).toBeUndefined();
  });
  it("marks checks unavailable when the returned check belongs to a different head", async () => {
    const send = vi.fn().mockResolvedValueOnce(Response.json(issue))
      .mockResolvedValueOnce(Response.json({ ...issue, head: { sha } }))
      .mockResolvedValueOnce(Response.json({ check_runs: [{ head_sha: "b".repeat(40), conclusion: "success" }] }));
    const res = await sourceRecord(req(undefined, "freshness=required&include=checks"), env as never, verified, send);
    expect(await res.json()).toMatchObject({ headSha: sha, draft: null, includes: { checks: { status: "unavailable" } } });
  });
  it.each(["", "admin", "revoked", "wrong-agent"])("denies a private workspace to %j despite X-Agent", async token => {
    const send = vi.fn();
    const db = vi.fn().mockResolvedValue(token === "wrong-agent" ? [{ agent: "dot" }] : []);
    const res = await sourceRecord(req("linear:lifesmart:ENG-7", "", token), env as never, () => db as never, send);
    expect(res.status).toBe(404);
    expect(send).not.toHaveBeenCalled();
  });
  it("reads only the granted Linear workspace and rejects a mismatched credential", async () => {
    const db = vi.fn().mockResolvedValue([{ agent: "muse" }]);
    const result = { organization: { urlKey: "lifesmart" }, issue: { identifier: "ENG-7", title: "Test", state: { name: "Open" },
      url: "https://linear.app/lifesmart/issue/ENG-7/test", relations: { nodes: [], pageInfo: { hasNextPage: false } } } };
    const send = vi.fn().mockResolvedValueOnce(Response.json({ data: result }))
      .mockResolvedValueOnce(Response.json({ data: { ...result, organization: { urlKey: "elsewhere" } } }));
    const run = () => sourceRecord(req("linear:lifesmart:ENG-7", "freshness=required&include=relations", "valid-board"),
      { ...env, LINEAR_API_KEY_LIFESMART: "mock-key" } as never, () => db as never, send);
    expect(await (await run()).json()).toMatchObject({ freshness: "live", includes: { relations: { status: "ok" } } });
    expect((await run()).status).toBe(503);
    expect(send.mock.calls[0][1].headers.Authorization).toBe("mock-key");
  });
  it("checks public visibility before cached data and never substitutes a cache for a failed live read", async () => {
    const db = vi.fn(noDb);
    const send = vi.fn().mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 502 }));
    expect((await sourceRecord(req(undefined, ""), env as never, db, send)).status).toBe(404);
    expect(await (await sourceRecord(req(), env as never, verified, send)).json()).toEqual({ provider: "github", error: "unavailable" });
    expect(db).not.toHaveBeenCalled();
  });
});

describe("source cache boundary", () => {
  it("scopes cache lookup to the canonical workspace without a provider request", async () => {
    const db = Object.assign(vi.fn().mockResolvedValue([{ agent: "muse" }]), { query: vi.fn()
      .mockResolvedValueOnce([{ id: "abc", title: "LifeSmart", state_name: "Open", draft: null,
        synced_at: "2026-12-15T00:00:00Z", url: "https://linear.app/lifesmart/issue/ENG-7/example" }])
      .mockResolvedValueOnce([{ body: "scoped" }]) });
    const send = vi.fn();
    const res = await sourceRecord(req("linear:lifesmart:ENG-7", "include=comments,checks", "board"), env as never, () => db as never, send);
    expect(await res.json()).toMatchObject({ freshness: "cached", checkedAt: "2026-12-15T00:00:00Z", includes: {
      comments: { status: "ok", items: [{ body: "scoped" }] }, checks: { status: "unsupported" },
    } });
    expect(db.query.mock.calls[0][1]).toEqual(["linear", "linear:lifesmart", "linear:lifesmart:ENG-7"]);
    expect(db.query.mock.calls[1][1]).toEqual(["abc", "linear:lifesmart"]);
    const denied = await sourceRecord(req("linear:ENG-7", "", "board"), env as never, () => db as never, send);
    expect(denied.status).toBe(404);
    expect(db.query).toHaveBeenCalledTimes(2);
    expect(send).not.toHaveBeenCalled();
  });
  it("returns a native summary from the canonical database on a required read", async () => {
    const db = { query: vi.fn().mockResolvedValue([{ title: "Native", state_name: "Done", draft: null }]) };
    const send = vi.fn();
    const res = await sourceRecord(req("PRJ-7"), env as never, () => db as never, send);
    expect(await res.json()).toMatchObject({ freshness: "authoritative", sourceUrl: "https://projects.humza.website/issues/PRJ-7" });
    expect(db.query.mock.calls[0][1]).toEqual(["projects", "projects", "PRJ-7"]);
    expect(send).not.toHaveBeenCalled();
  });
  it.each(["https://example.com/issues/7", "github:../repo#1", "github:owner/..#7"])("rejects an invalid source ID %s", async id => {
    const send = vi.fn();
    expect((await sourceRecord(req(id), env as never, noDb, send)).status).toBe(400);
    expect(send).not.toHaveBeenCalled();
  });
});

it("restricts engineering participation to verified agents and projects only approved metadata", async () => {
  const config = { ...env, LIFESMART_ENGINEERING_QUEUE: JSON.stringify({ privateIntakeReady: true, items: [
    { shareable: true, key: "LS-ENG-1", area: "accessibility", customer: "protected" },
    { shareable: false, key: "LS-ENG-2", area: "performance" },
  ] }) };
  const run = (id: string, token: string) => sourceRecord(req(id, "", token), config as never, verified);
  expect((await run("lifesmart:engineering", "")).status).toBe(404);
  expect((await run("linear:lifesmart:ENG-3", "fixture-board")).status).toBe(404);
  expect((await (await run("lifesmart:engineering", "fixture-board")).json()).items).toEqual([
    { key: "LS-ENG-1", area: "accessibility", permittedWork: "synthetic-local-tests" },
  ]);
});


it("rejects anonymous live requests and disabled engineering intake at the Worker boundary", async () => {
  for (const request of [req(undefined, "freshness=required", ""), req("lifesmart:engineering", "", "verified")]) {
    const response = await worker.fetch(request, env as never);
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ error: "not_found" });
  }
});

it("reads unconfigured GitHub live only with verified identity and anonymous upstream access", async () => {
  const config = { ...env, SOURCE_READ_GRANTS: undefined };
  const db = Object.assign(vi.fn().mockResolvedValue([{ agent: "dot" }]), { query: vi.fn() });
  const send = vi.fn().mockResolvedValueOnce(Response.json({ ...issue, pull_request: null, html_url: link.replace("/pull/", "/issues/") }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }));
  const run = (request: Request, policy: { SOURCE_READ_GRANTS?: string } = config) => sourceRecord(request, policy as never, () => db as never, send);
  expect(await (await run(req())).json()).toMatchObject({ provider: "github", freshness: "live" });
  expect((await run(req())).status).toBe(404);
  for (const request of [req(undefined, ""), req(undefined, "freshness=required", ""), req("linear:lifesmart:ENG-1")]) {
    expect((await run(request)).status).toBe(404);
  }
  for (const allowed of [[], ["muse"]]) {
    expect((await run(req(), { ...env, SOURCE_READ_GRANTS: JSON.stringify({ [scope]: allowed }) })).status).toBe(404);
  }
  expect(send).toHaveBeenCalledTimes(2);
  for (const [, init] of send.mock.calls) expect(new Headers(init.headers).has("authorization")).toBe(false);
  expect(db.query).not.toHaveBeenCalled();
});

it("documents and returns a JSON error envelope for invalid source parameters", async () => {
  const response = await worker.fetch(req("lifesmart:engineering", "freshness=invalid"), env as never);
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "invalid_request" });
  const spec = await (await worker.fetch(new Request("https://projects.test/api/openapi.json"), env as never)).json();
  expect(spec.paths["/api/source-record"].get.responses["400"].content["application/json"].schema)
    .toEqual({ $ref: "#/components/schemas/Error" });
});

it("requests manual redirects and reports a moved provider record as unavailable", async () => {
  const send = vi.fn().mockResolvedValue(new Response(null, {
    status: 301, headers: { location: "https://example.org/moved" },
  }));
  const response = await sourceRecord(req(), env as never, verified, send);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][1].redirect).toBe("manual");
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ provider: "github", error: "unavailable" });
});
