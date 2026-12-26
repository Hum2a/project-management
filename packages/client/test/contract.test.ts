/**
 * Parity between the four descriptions of the API (PRJ-634):
 *
 *   endpoint catalog (api-catalog.ts)  <->  Worker routes (apps/worker/src/index.ts)
 *        <->  OpenAPI document (openApiSpec)  <->  client methods (createClient)
 *
 * Adding, renaming or re-authing a route without touching the others fails
 * here. A new route in a covered tag fails until the client grows a method
 * for it (or the route is added to EXEMPT_* below with a reason).
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { API_ENDPOINTS, API_REQUEST_BODIES, openApiSpec, operationId } from "@pm/core";
import { describe, expect, it } from "vitest";
import { createClient, expandPath, OPERATIONS, type OperationName } from "../src/index.ts";
import { mockFetch } from "./helpers.ts";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../../..");

/** Tags the typed client deliberately leaves to `client.request()` or the CLI. */
const EXEMPT_TAGS: Record<string, string> = {
  Analytics: "dashboard analytics: wide, unstable shapes, mostly for the web app",
  Reference: "static reference tables",
  Sync: "operator endpoints (admin/webhook driven), not agent workflows",
  Webhooks: "inbound/outbound webhook plumbing, not agent workflows",
  Operations: "PR/CI/repo dashboards (only /api/blockers* are covered)",
  Accounts: "browser sign-in/account settings or synthetic scoped service-only credentials, not generic agent workflows",
  Secrets: "owner-only Credential Vault endpoints with per-key grants and envelope encryption, not generic client SDK methods",
};
/** Individual routes outside the exempt tags that the client does not wrap. */
const EXEMPT_ROUTES: Record<string, string> = {
  "GET /api/agents": "analytics leaderboard",
  "GET /api/agents/:key": "analytics profile",
  "GET /api/agents/:key/standup": "generated digest, expensive and cached",
  "POST /api/tickets/import-pending": "operator import (agent-or-admin)",
  "POST /api/tickets/import-linear": "operator import (agent-or-admin)",
  "POST /api/content/library/upload": "multipart file upload (the web library and curl), not JSON",
  "PUT /api/content/uploads/:token/parts/:part": "raw bytes to a single-use link (curl), not JSON",
  "GET /api/content/library/:id/file": "raw file bytes, not JSON",
};
/** Catalog tags the Operations exemption does not cover. */
const COVERED_OPERATIONS_ROUTES = new Set(["GET /api/blockers", "GET /api/blockers/stats"]);
/** Client members that are not API operations. */
const HELPERS = new Set(["baseUrl", "request"]);

const catalog = new Map(API_ENDPOINTS.map((endpoint) => [`${endpoint.method} ${endpoint.path}`, endpoint]));
const spec = openApiSpec("0.0.0") as unknown as { paths: Record<string, Record<string, any>> };

function isExempt(key: string): boolean {
  const endpoint = catalog.get(key)!;
  if (key in EXEMPT_ROUTES) return true;
  if (endpoint.tag === "Operations") return !COVERED_OPERATIONS_ROUTES.has(key);
  return endpoint.tag in EXEMPT_TAGS;
}

const opRoutes = new Set(Object.values(OPERATIONS).map((operation) => `${operation.method} ${operation.path}`));

function workerRoutes(): string[] {
  const source = ["index.ts", "routes-meta.ts", "routes-comms.ts", "routes-categories.ts", "routes-webhooks.ts", "routes-secrets.ts", "accounts/routes.ts", "routes-spaces.ts", "routes-space-service.ts", "routes-space-service-management.ts", "routes-official-space-key-lifecycle.ts", "health-checks.ts", "content.ts", "content-library.ts", "content-characters.ts", "content-takes.ts", "content-approvals.ts", "content-publishing.ts", "content-planning.ts", "content-costs.ts", "content-analytics.ts", "content-uploads.ts", "content-public.ts"]
    .map((file) => readFileSync(resolve(repo, "apps/worker/src", file), "utf8")).join("\n");
  return [...source.matchAll(/^app\.(get|post|put|patch|delete)\("([^"]+)"/gm)].map((match) => `${match[1]!.toUpperCase()} ${match[2]}`);
}

function openapiOperation(method: string, path: string) {
  return spec.paths[path.replace(/:([A-Za-z_]+)/g, "{$1}")]?.[method.toLowerCase()];
}

describe("client <-> catalog", () => {
  it("every operation exists in the catalog with the same auth and a superset of its query params", () => {
    for (const [name, operation] of Object.entries(OPERATIONS)) {
      const key = `${operation.method} ${operation.path}`;
      const endpoint = catalog.get(key);
      expect(endpoint, `${name}: ${key} is not in the catalog`).toBeTruthy();
      expect(operation.auth, `${name} auth`).toBe(endpoint!.auth);
      const documented = endpoint!.params.filter((param) => param.in === "query").map((param) => param.name);
      const declared = new Set<string>(operation.query);
      for (const param of documented) expect(declared.has(param), `${name} is missing query param "${param}" from the catalog`).toBe(true);
    }
  });

  it("every catalog endpoint is wrapped by the client or explicitly exempt", () => {
    const missing = [...catalog.keys()].filter((key) => !opRoutes.has(key) && !isExempt(key));
    expect(missing, `add a client method (and OPERATIONS row) or an EXEMPT entry for:\n${missing.join("\n")}`).toEqual([]);
  });

  it("exemptions are real and not redundant", () => {
    for (const key of Object.keys(EXEMPT_ROUTES)) {
      expect(catalog.has(key), `stale exemption ${key}`).toBe(true);
      expect(opRoutes.has(key), `${key} is exempt but also wrapped`).toBe(false);
    }
    const tags = new Set(API_ENDPOINTS.map((endpoint) => endpoint.tag));
    for (const tag of Object.keys(EXEMPT_TAGS)) expect(tags.has(tag), `stale exempt tag ${tag}`).toBe(true);
  });
});

describe("client <-> Worker routes", () => {
  it("every operation is a registered Worker route", () => {
    const routes = new Set(workerRoutes());
    for (const [name, operation] of Object.entries(OPERATIONS)) {
      expect(routes.has(`${operation.method} ${operation.path}`), `${name}: Worker has no ${operation.method} ${operation.path}`).toBe(true);
    }
  });

  it("every /api Worker route is wrapped by the client or exempt (a new route cannot be forgotten)", () => {
    const missing = workerRoutes()
      .filter((key) => key.split(" ")[1]!.startsWith("/api") || key.endsWith("/llms.txt"))
      .filter((key) => catalog.has(key))
      .filter((key) => !opRoutes.has(key) && !isExempt(key));
    expect(missing).toEqual([]);
  });
});

describe("client <-> OpenAPI", () => {
  it("every operation is in the OpenAPI document with matching operationId, security and schemas", () => {
    for (const [name, operation] of Object.entries(OPERATIONS)) {
      const key = `${operation.method} ${operation.path}`;
      const openapi = openapiOperation(operation.method, operation.path);
      expect(openapi, `${name}: ${key} missing from OpenAPI`).toBeTruthy();
      expect(openapi.operationId).toBe(operationId(operation));
      expect(openapi["x-pm-auth"]).toBe(operation.auth);

      const status = String(("status" in operation ? operation.status : undefined) ?? 200);
      const response = openapi.responses[status];
      expect(response, `${name}: OpenAPI has no ${status} response`).toBeTruthy();
      if (operation.response === "text" || operation.response === "csv" || operation.response === "binary") {
        const media = Object.keys(response.content).join(" ");
        expect(media, `${name}: OpenAPI does not document a ${operation.response} body`).toMatch(operation.response === "csv" ? /csv/ : operation.response === "binary" ? /octet-stream/ : /text|markdown/);
        // A route that also serves JSON (tickets/export) is selected by a fixed query value, so JSON is allowed beside it.
        if (!("fixedQuery" in operation)) expect(media).not.toContain("application/json");
      } else {
        expect(response.content["application/json"].schema.$ref, name).toBe(`#/components/schemas/${operation.response}`);
      }

      const bodySchema = API_REQUEST_BODIES[key]?.schema;
      const op = operation as { body?: string };
      expect(op.body, `${name} request body`).toBe(bodySchema);
      if (bodySchema) expect(openapi.requestBody.content["application/json"].schema.$ref).toBe(`#/components/schemas/${bodySchema}`);
    }
  });

  it("OpenAPI query parameters are all accepted by the client operation", () => {
    for (const [name, operation] of Object.entries(OPERATIONS)) {
      const openapi = openapiOperation(operation.method, operation.path);
      const declared = new Set<string>(operation.query);
      for (const param of (openapi.parameters ?? []) as Array<{ in: string; name: string }>) {
        if (param.in === "query") expect(declared.has(param.name), `${name}: OpenAPI query "${param.name}" not accepted by client`).toBe(true);
      }
    }
  });
});

describe("client methods <-> operation table", () => {
  type Tree = Record<string, unknown>;
  const { fetch } = mockFetch();
  const client = createClient({ baseUrl: "https://pm.test", fetch }) as unknown as Tree;

  function methods(node: Tree, prefix = ""): string[] {
    return Object.entries(node).flatMap(([key, value]) => {
      const path = prefix ? `${prefix}.${key}` : key;
      if (!prefix && HELPERS.has(key)) return [];
      if (typeof value === "function") return [path];
      if (value && typeof value === "object") return methods(value as Tree, path);
      return [];
    });
  }

  it("every client method is an operation and every operation has a client method", () => {
    const fromClient = methods(client).sort();
    const fromTable = Object.keys(OPERATIONS).sort();
    expect(fromClient).toEqual(fromTable);
  });

  it("calling each method sends exactly the documented method and path", async () => {
    for (const name of Object.keys(OPERATIONS) as OperationName[]) {
      const operation = OPERATIONS[name];
      const recorder = mockFetch({ text: operation.response === "text" || operation.response === "csv" || operation.response === "binary" ? "x" : "{}" });
      const probe = createClient({ baseUrl: "https://pm.test", token: "t", agent: "muse", fetch: recorder.fetch }) as unknown as Tree;
      const fn = name.split(".").reduce<any>((node, part) => node[part], probe) as (...args: unknown[]) => Promise<unknown>;
      const pathArgs = [...operation.path.matchAll(/:([A-Za-z_]+)/g)].map((match) => `${match[1]}-value`);
      await fn(...pathArgs);
      const sent = recorder.calls[0]!;
      expect(`${sent.method} ${new URL(sent.url).pathname}`, name).toBe(`${operation.method} ${expandPath(operation.path, pathArgs)}`);
      if ("fixedQuery" in operation) {
        for (const [key, value] of Object.entries(operation.fixedQuery)) expect(new URL(sent.url).searchParams.get(key), name).toBe(value);
      }
      expect(sent.headers.authorization, name).toBe("Bearer t");
    }
  });
});
