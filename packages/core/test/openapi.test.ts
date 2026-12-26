import { describe, expect, it } from "vitest";
import { API_ENDPOINTS, openApiSpec, operationId } from "../src/api-catalog.ts";
import { API_EXAMPLES, API_REQUEST_BODIES, API_RESPONSES, API_SCHEMAS } from "../src/api-schemas.ts";
import { collectRefs, validateJson } from "../src/api-validate.ts";

const spec = openApiSpec("9.9.9");
type Json = Record<string, any>;
const doc = spec as unknown as Json;
const catalogKeys = new Set(API_ENDPOINTS.map((endpoint) => `${endpoint.method} ${endpoint.path}`));

function resolveExample(example: Json): unknown {
  if (typeof example.$ref === "string") {
    const name = example.$ref.replace("#/components/examples/", "");
    const found = doc.components.examples[name];
    if (!found) throw new Error(`broken example ref ${example.$ref}`);
    return found.value;
  }
  return example.value;
}

function lookup(ref: string): unknown {
  const parts = ref.replace(/^#\//, "").split("/");
  let node: any = doc;
  for (const part of parts) node = node?.[part];
  return node;
}

describe("OpenAPI document (PRJ-634)", () => {
  it("resolves every $ref to a real component", () => {
    const refs = collectRefs(spec);
    expect(refs.length).toBeGreaterThan(300);
    for (const ref of refs) expect(lookup(ref), `broken ref ${ref}`).toBeTruthy();
  });

  it("gives every operation a unique operationId", () => {
    const ids = API_ENDPOINTS.map((endpoint) => operationId(endpoint));
    expect(new Set(ids).size).toBe(ids.length);
    expect(operationId({ method: "GET", path: "/api/tickets/:key/comments/:id" })).toBe("getTicketsByKeyCommentsById");
    expect(spec.paths["/api/tickets/{key}"]?.get).toMatchObject({ operationId: "getTicketsByKey" });
  });

  it("declares every path parameter and uses OpenAPI braces", () => {
    for (const [path, methods] of Object.entries(spec.paths)) {
      expect(path).not.toContain(":");
      const names = [...path.matchAll(/\{([^}]+)\}/g)].map((match) => match[1]);
      for (const [method, operation] of Object.entries(methods as Json)) {
        const declared = ((operation.parameters ?? []) as Json[]).filter((param) => param.in === "path").map((param) => param.name);
        expect(declared.sort(), `${method} ${path}`).toEqual([...names].sort());
        for (const param of operation.parameters ?? []) if (param.in === "path") expect(param.required).toBe(true);
      }
    }
  });

  it("every operation has a success response, an error envelope and security that matches its auth", () => {
    for (const endpoint of API_ENDPOINTS) {
      const path = endpoint.path.replace(/:([A-Za-z_]+)/g, "{$1}");
      const operation = (spec.paths as Json)[path][endpoint.method.toLowerCase()] as Json;
      const statuses = Object.keys(operation.responses);
      expect(statuses.some((status) => status.startsWith("2")), `${endpoint.method} ${endpoint.path}`).toBe(true);
      if (endpoint.auth === "public" || endpoint.auth === "webhook") {
        expect(operation.security).toEqual([]);
        // Only an explicitly documented error (whoami, webhook signatures) may add a 401.
        if (statuses.includes("401")) {
          const custom = API_RESPONSES[`${endpoint.method} ${endpoint.path}`]?.errors ?? {};
          expect(Object.keys(custom).concat(endpoint.auth === "webhook" ? ["401"] : []), `${endpoint.method} ${endpoint.path}`).toContain("401");
        }
      } else {
        expect(operation.security.length).toBeGreaterThan(0);
        expect(statuses).toContain(endpoint.auth === "source-grant" ? "404" : "401");
        expect(statuses).toContain("429");
      }
      if (endpoint.auth === "agent") expect(statuses).toContain("403");
      expect(operation["x-pm-auth"]).toBe(endpoint.auth);
    }
  });

  it("documents the Error envelope and the shared error responses", () => {
    expect(doc.components.schemas.Error.required).toEqual(["error"]);
    for (const name of ["BadRequest", "Unauthorized", "Forbidden", "NotFound", "Conflict", "PayloadTooLarge", "RateLimited", "ServerError", "Unavailable"]) {
      const response = doc.components.responses[name];
      expect(response.content["application/json"].schema.$ref).toBe("#/components/schemas/Error");
      expect(validateJson(response.content["application/json"].examples.default.value, API_SCHEMAS.Error as any, API_SCHEMAS)).toEqual([]);
    }
    const create = (spec.paths as Json)["/api/tickets"].post;
    expect(create.responses["401"].$ref).toBe("#/components/responses/Unauthorized");
    expect(create.responses["503"].$ref).toBe("#/components/responses/Unavailable");
  });

  it("has response schemas (not the generic fallback) for the main resources", () => {
    const named = (path: string, method: string, status = "200") =>
      (spec.paths as Json)[path][method].responses[status].content["application/json"].schema.$ref as string;
    expect(named("/api/tickets", "get")).toBe("#/components/schemas/TicketList");
    expect(named("/api/tickets", "post", "201")).toBe("#/components/schemas/TicketDetail");
    expect(named("/api/tickets/{key}", "get")).toBe("#/components/schemas/TicketDetail");
    expect(named("/api/issues", "get")).toBe("#/components/schemas/IssueList");
    expect(named("/api/issues/{id}", "get")).toBe("#/components/schemas/IssueDetail");
    expect(named("/api/board", "get")).toBe("#/components/schemas/BoardList");
    expect(named("/api/board", "post", "201")).toBe("#/components/schemas/BoardPost");
    expect(named("/api/pings", "post", "201")).toBe("#/components/schemas/PingCreateResult");
    expect(named("/api/agents/{key}/inbox", "get")).toBe("#/components/schemas/AgentInbox");
    expect(named("/api/search", "get")).toBe("#/components/schemas/SearchResult");
    expect(named("/api/blockers", "get")).toBe("#/components/schemas/BlockersReport");
  });

  it("answers 304 on ETag reads, 201/200 on ping sends and text on CSV endpoints", () => {
    const paths = spec.paths as Json;
    expect(paths["/api/tickets"].get.responses["304"]).toBeTruthy();
    expect(paths["/api/tickets"].get.responses["200"].headers.ETag).toBeTruthy();
    expect(paths["/api/tickets/{key}"].get.responses["304"]).toBeUndefined();
    expect(Object.keys(paths["/api/pings"].post.responses)).toEqual(expect.arrayContaining(["200", "201", "409"]));
    expect(paths["/api/issues.csv"].get.responses["200"].content["text/csv; charset=utf-8"]).toBeTruthy();
  });

  it("ships response examples for the key endpoints", () => {
    const keyEndpoints = [
      "GET /api/tickets",
      "POST /api/tickets",
      "GET /api/tickets/:key",
      "PATCH /api/tickets/:key",
      "POST /api/tickets/:key/comments",
      "GET /api/issues",
      "GET /api/issues/:id",
      "GET /api/board",
      "POST /api/board",
      "GET /api/pings",
      "POST /api/pings",
      "GET /api/agents/:key/inbox",
      "GET /api/agents/:key/stats",
      "GET /api/search",
      "GET /api/blockers",
      "GET /api/whoami",
      "GET /api/health",
    ];
    for (const key of keyEndpoints) {
      const response = API_RESPONSES[key];
      expect(response, key).toBeTruthy();
      const success = Object.values(response!.success)[0]!;
      expect(success.example, key).toBeTruthy();
      const [method, path] = key.split(" ") as [string, string];
      const operation = (spec.paths as Json)[path.replace(/:([A-Za-z_]+)/g, "{$1}")][method.toLowerCase()];
      const media = operation.responses[Object.keys(response!.success)[0]!].content["application/json"];
      expect(media.examples.default, key).toBeTruthy();
    }
  });

  it("every example validates against the schema it is attached to", () => {
    let checked = 0;
    for (const [path, methods] of Object.entries(spec.paths)) {
      for (const [method, operation] of Object.entries(methods as Json)) {
        const where = `${method.toUpperCase()} ${path}`;
        const bodies: Json[] = [];
        for (const response of Object.values(operation.responses as Json)) {
          const media = response?.content?.["application/json"];
          if (media) bodies.push(media);
        }
        const request = operation.requestBody?.content?.["application/json"];
        if (request) bodies.push(request);
        for (const media of bodies) {
          for (const example of Object.values((media.examples ?? {}) as Json)) {
            const value = resolveExample(example as Json);
            const problems = validateJson(value, media.schema, API_SCHEMAS);
            expect(problems, `${where} example`).toEqual([]);
            checked++;
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(30);
  });

  it("named examples match their same-named component schema", () => {
    for (const [name, value] of Object.entries(API_EXAMPLES)) {
      if (!API_SCHEMAS[name]) continue;
      expect(validateJson(value, { $ref: `#/components/schemas/${name}` }, API_SCHEMAS), name).toEqual([]);
    }
  });

  it("the validator rejects a wrong example (it is not a rubber stamp)", () => {
    const bad: Json = { ...(API_EXAMPLES.Ticket as Json), priority: "high", status: "wip" };
    delete bad.title;
    const problems = validateJson(bad, { $ref: "#/components/schemas/Ticket" }, API_SCHEMAS);
    expect(problems.join("\n")).toContain('missing required property "title"');
    expect(problems.join("\n")).toContain("$.priority: expected integer");
    expect(problems.join("\n")).toContain("$.status");
  });

  it("request body schemas point at real components and required fields exist", () => {
    for (const [key, body] of Object.entries(API_REQUEST_BODIES)) {
      expect(catalogKeys.has(key), `stale request body ${key}`).toBe(true);
      expect(API_SCHEMAS[body.schema], key).toBeTruthy();
    }
    for (const [name, schema] of Object.entries(API_SCHEMAS)) {
      const properties = Object.keys((schema.properties ?? {}) as object);
      for (const required of (schema.required ?? []) as string[]) {
        expect(properties, `${name}.${required}`).toContain(required);
      }
    }
  });

  it("response table has no stale keys and only references real schemas", () => {
    for (const [key, response] of Object.entries(API_RESPONSES)) {
      expect(catalogKeys.has(key), `API_RESPONSES has ${key} but the catalog does not`).toBe(true);
      for (const success of Object.values(response.success)) {
        if (success.schema) expect(API_SCHEMAS[success.schema], `${key} -> ${success.schema}`).toBeTruthy();
      }
    }
  });

  it("fits in a Worker bundle comfortably", () => {
    // 880 KB since Credential Vault (PRJ-2545..PRJ-2559); the Worker bundle stays well inside the 3 MiB gzip limit.
    // Was 830 780 720 680 600 555 545/535/530/525/520/480/460/450/400 KB.
    expect(JSON.stringify(spec).length).toBeLessThan(880_000);
  });
});

describe("generated docs stay in sync (PRJ-634)", () => {
  it("docs/agent-api-guide.md is the committed output of agentGuideMarkdown (run `node scripts/generate-agent-guide.mjs`)", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve, dirname } = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const { agentGuideMarkdown } = await import("../src/api-guide.ts");
    const { APP_VERSION } = await import("../src/version.ts");
    const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
    const committed = readFileSync(resolve(root, "docs/agent-api-guide.md"), "utf8").replace(/\r\n/g, "\n");
    expect(committed).toBe(agentGuideMarkdown(APP_VERSION));
    expect(committed).toContain("@pm/client");
    expect(readFileSync(resolve(root, "README.md"), "utf8")).toContain("packages/client");
  });
});
