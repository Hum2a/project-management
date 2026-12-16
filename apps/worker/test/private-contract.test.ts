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
  expect(guide).toContain("Private spaces start disabled");
  expect(spec.info.description).toContain("Disabled by default");
  const account = "/accounts/{company}/spaces/{space}/";
  expect(spec.paths[account+"binary"].get.summary).toContain("read + files");
  expect(spec.paths[account+"links"].post.summary).toContain("write + read");
  expect(spec.paths[account+"proposals"].post.summary).toContain("propose + queue");
  expect((await get("/api/v2")).status).toBe(503);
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

it("covers account dispatch and guide examples and returns typed success and error bodies", async () => {
  const {paths} = await (await get("/api/v2/openapi.json")).json();
  const source = readFileSync(new URL("../src/private/control.ts",import.meta.url),"utf8");
  const documented = Object.entries(paths).flatMap(([path,methods]) =>
    Object.keys(methods as object).map(method => method.toUpperCase()+" "+path.split("/").at(-1)));
  for (const [,operation] of source.matchAll(/(?:case |op === )"((?:POST|GET) \w+)"/g)) {
    expect(documented).toContain(operation);
  }
  const guide = await (await get("/api/v2/guide")).text();
  for (const [,operation] of guide.matchAll(/^((?:POST|GET) \w+)/gm)) expect(documented).toContain(operation);
  for (const path of Object.keys(paths)) {
    for (const method of Object.keys(paths[path])) {
      const {responses} = paths[path][method];
      expect(responses[200].content["application/json"].schema.required.length).toBeGreaterThan(0);
      expect(responses[400].content["application/json"].schema.properties.error.type).toBe("string");
    }
  }
});
