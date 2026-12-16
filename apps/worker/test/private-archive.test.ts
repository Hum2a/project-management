import { it, expect } from "vitest";
import { githubExcludeRepos } from "@pm/core";
import { manifest, prepare } from "../src/private/stage-projects.ts";
import { fixture } from "./archive-fixture.ts";

const sample = () => fixture(crypto.randomUUID(),crypto.randomUUID(),900);

it("uses immutable project and row IDs, independent of labels, ordering and location",async()=>{
  const p = sample();
  const {archive,entries,linkHash} = await prepare(p);
  const reordered = await prepare({...p,records:[...p.records].reverse(),links:[...p.links].reverse()});
  expect(reordered.archive).toEqual(archive);
  expect(reordered.entries).toEqual(entries);
  expect(reordered.linkHash).toEqual(linkHash);
  const changed = await prepare({...p,records:p.records.map(row=>({...row,title:"Same"}))});
  expect(changed.archive.root).toBe(archive.root);
  expect(changed.archive.digest).not.toBe(archive.digest);
  const other = await prepare({...p,space:crypto.randomUUID()});
  expect(other.archive.digest).toBe(archive.digest);
  await expect(manifest([p,{...p,space:crypto.randomUUID()}])).rejects.toThrow();
  await expect(manifest([p,sample()])).rejects.toThrow();
});

it("drops unresolved and private edges, deduplicates approved references and binds omitted links to the plan",async()=>{
  const p = sample();
  const first = await prepare(p);
  expect(first).toMatchObject({withheld:3,duplicates:1});
  expect(first.edges).toHaveLength(2);
  const changed = await prepare({...p,links:p.links.map(l=>l.to==="absent"?{...l,to:"undisclosed"}:l)});
  expect(changed.archive.digest).toBe(first.archive.digest);
  expect(changed.linkHash).not.toBe(first.linkHash);
  expect(JSON.stringify(changed)).not.toMatch(/undisclosed|another-workspace/);
});

it("rejects excluded or ambiguous scopes, classification-only entries and malformed history",async()=>{
  const p = sample();
  for (const scope of [...githubExcludeRepos(undefined).map(s=>s.toLowerCase()),"org/name.git","org/name.",
      "org/%2e","ORG/repo","org/repo?x","https://example.invalid/org/repo"])
    await expect(prepare({...p,scope})).rejects.toThrow();
  for (const invalid of [{errors:["incomplete"]},{errors:undefined},{authority:"01"},{disposition:"classification-only"},
      {records:[...p.records,p.records[0]]},{records:p.records.map(r=>({...r,assignee:"example"}))},
      {records:p.records.map(r=>({...r,upstream:"github:1/other"}))},
      {records:p.records.map(r=>r.kind==="history"?{...r,parent:"absent"}:r)}])
    await expect(prepare({...p,...invalid} as typeof p)).rejects.toThrow();
  const linear=fixture(p.company,p.space,901);
  await expect(prepare({...linear,authority:"fixture-901"})).rejects.toThrow();
});
