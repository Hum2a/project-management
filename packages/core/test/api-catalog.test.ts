import { describe, expect, it } from "vitest";
import { API_ENDPOINTS, apiIndex, catalogMarkdown, openApiSpec } from "../src/api-catalog.ts";
import { isOpenPath } from "../src/signin.ts";

describe("api catalog", () => {
  it("marks only the open paths public; every other read needs a token or session", () => {
    for (const endpoint of API_ENDPOINTS) {
      const label = `${endpoint.method} ${endpoint.path}`;
      if (endpoint.auth === "public") expect(isOpenPath(endpoint.path), label).toBe(true);
      if (endpoint.auth === "read") {
        expect(isOpenPath(endpoint.path), label).toBe(false);
        expect(endpoint.example, label).toContain("Authorization: Bearer");
      }
    }
    const byKey = new Map(API_ENDPOINTS.map((endpoint) => [`${endpoint.method} ${endpoint.path}`, endpoint.auth]));
    expect(byKey.get("GET /api/issues")).toBe("read");
    expect(byKey.get("GET /api/health")).toBe("public");
    expect(byKey.get("POST /api/auth/link")).toBe("public");
    expect(agentGuideMarkdown("0").includes("reads are public")).toBe(false);
  });

  it("is ridiculously large and has no duplicates", () => {
    expect(API_ENDPOINTS.length).toBeGreaterThanOrEqual(160);
    const keys = API_ENDPOINTS.map((endpoint) => `${endpoint.method} ${endpoint.path}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("every endpoint has a summary, auth and a curl example", () => {
    for (const endpoint of API_ENDPOINTS) {
      expect(endpoint.summary.length, `${endpoint.method} ${endpoint.path}`).toBeGreaterThan(8);
      expect(endpoint.example).toContain("curl -sS");
      if (endpoint.auth === "space-service") {
        expect(endpoint.example).toContain("$REHEARSAL_ORIGIN");
        expect(endpoint.example).toContain("Bearer $SPACE_SERVICE_TOKEN");
        expect(endpoint.example).not.toContain("https://projects.humza.website");
      } else if (endpoint.auth === "space-management") {
        expect(endpoint.example).toContain("$REHEARSAL_ORIGIN");
        expect(endpoint.example).toContain("$REHEARSAL_COOKIE_JAR");
        expect(endpoint.example).not.toContain("https://projects.humza.website");
      } else expect(endpoint.example).toContain("https://projects.humza.website");
      if (endpoint.auth === "agent" || endpoint.auth === "agent-or-admin") {
        expect(endpoint.example).toContain("X-Agent: muse");
      }
    }
  });

  it("discovery index groups sum to the catalog", () => {
    const index = apiIndex("9.9.9");
    expect(index.endpointCount).toBe(API_ENDPOINTS.length);
    const grouped = Object.values(index.groups).reduce((sum, list) => sum + list.length, 0);
    expect(grouped).toBe(API_ENDPOINTS.length);
    expect(index.conventions.pickupRoutine[0]).toContain("/api/agents/:key/work");
    expect(index.conventions.pickupRoutine[1]).toContain("/api/tickets/:key/context");
  });

  it("openapi spec covers every catalog endpoint exactly once", () => {
    const spec = openApiSpec("9.9.9");
    expect(spec.openapi).toBe("3.1.0");
    let operations = 0;
    for (const methods of Object.values(spec.paths)) operations += Object.keys(methods).length;
    expect(operations).toBe(API_ENDPOINTS.length);
    expect(spec.paths["/api/agents/{key}/inbox"]?.get).toBeTruthy();
    expect(spec.paths["/api/tickets/{key}/claim"]?.post).toBeTruthy();
    for (const path of ["/api/v2/accounts/{accountId}/spaces/{spaceId}/service/projects", "/api/v2/accounts/{accountId}/spaces/{spaceId}/service/projects/{projectId}/tickets"]) {
      const operation = spec.paths[path]?.get as { security?: Record<string, string[]>[] } | undefined;
      expect(operation?.security).toEqual([{ SpaceServiceAuth: [] }]);
      expect(spec.paths[path]?.post).toBeUndefined();
    }
  });

  it("llms catalog markdown lists every path", () => {
    const markdown = catalogMarkdown();
    for (const endpoint of API_ENDPOINTS) {
      expect(markdown).toContain(`${endpoint.method} ${endpoint.path}`);
    }
  });
});

import { agentGuideMarkdown } from "../src/api-guide.ts";

describe("agent guide", () => {
  it("covers every endpoint with recipes, freshness and etiquette", () => {
    const guide = agentGuideMarkdown("9.9.9");
    for (const endpoint of API_ENDPOINTS) {
      expect(guide).toContain(`#### \`${endpoint.method} ${endpoint.path}\``);
    }
    for (const needle of [
      "Which endpoint for what I need",
      "/api/agents/$AGENT/work",
      "/api/tickets/PRJ-601/context",
      "originIdentifier",
      "lastSyncAt",
      "Never ping",
      "archive-done",
      "scripts/projects.mjs",
      "Outbound webhooks",
    ]) {
      expect(guide).toContain(needle);
    }
    expect(guide.length).toBeGreaterThan(50_000);
  });
});
