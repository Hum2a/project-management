import { readFileSync } from "node:fs";
import { API_ENDPOINTS } from "@pm/core";
import { it, expect } from "vitest";
import worker from "../src/index.ts";
import { operations } from "../src/private/records.ts";

const get = (path:string) => worker.fetch(new Request("https://example.invalid"+path),{} as never);
it("keeps v2 disabled by default across all documented private reads and writes", async ()=>{
  const spec = await (await get("/api/v2/openapi.json")).json();
  const guide = await (await get("/api/v2/guide")).text();
  expect(guide).toContain("/api/v2/openapi.json");
  for (const [path,methods] of Object.entries(spec.paths)) {
    for (const method of Object.keys(methods)) {
      const request = new Request("https://example.invalid/api/v2"+path,{ method });
      const result = await worker.fetch(request,{} as never);
      expect(result.status,path).toBe(503);
      expect(result.headers.get("cache-control")).toContain("no-store");
      expect(result.headers.has("access-control-allow-origin")).toBe(false);
    }
  }
  for (const op of Object.keys(operations)) {
    const [method,name] = op.split(" ");
    expect(spec.paths["/accounts/{company}/spaces/{space}/"+name][method.toLowerCase()]).toBeTruthy();
  }
  expect(API_ENDPOINTS.some(e=>e.path.startsWith("/api/v2"))).toBe(false);
  const inventory = readFileSync(new URL("../../../docs/private-spaces.md",import.meta.url),"utf8");
  for (const endpoint of API_ENDPOINTS) expect(inventory).toContain("`"+endpoint.tag+"`");
});
