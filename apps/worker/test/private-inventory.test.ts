import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect,it,vi } from "vitest";
import { checksum } from "../src/private/archive.ts";
import { observationDigest,planInventory,type Page,type Target } from "../src/private/inventory.ts";
import { inventoryFixture } from "./inventory-fixture.ts";

type Approved=Extract<Target,{intent:"review"}>;
it("plans curated rows, retains private originals and never reads classification-only or tentative sources",async()=>{
  const {review,pinned,read}=await inventoryFixture();
  const transport=vi.fn(read);
  const result=await planInventory(review,pinned,transport);
  expect(transport).toHaveBeenCalledTimes(12);
  expect(result.report).toMatchObject({projects:3,records:9,originals:3,exportAuthorized:false,retentionAuthorized:false,
    omissions:{attachment:3,assignment:3,link:3,restricted:2,exclude:1,tentative:1,"classification-only":1}});
  const {projects,originals}=result.privateReview();
  expect(projects.map(p=>p.provider)).toEqual(["github","linear","native"]);
  expect(projects.flatMap(p=>p.records.map(r=>r.kind))).toEqual(Array(3).fill(["project","issue","history"]).flat());
  expect(originals.map(o=>o.url)).toEqual(["https://github.com/example-fixture/repo-0/issues/1",
    "https://linear.app/fixture-team/issue/DEMO-70001","/issues/PRJ-70002"]);
  for (const value of [review.company,review.owner,review.targets[0]!.space,"Synthetic","Same label","PRJ-","github.com"])
    expect(JSON.stringify(result)).not.toContain(value);
  const only={...review,targets:review.targets.slice(-2)};
  transport.mockClear();
  expect((await planInventory(only,await checksum(only),transport)).report.checkpoint).toBeNull();
  expect(transport).not.toHaveBeenCalled();
});

it("rejects mapping, audience and classification drift before reading any provider",async()=>{
  const {review,pinned,read}=await inventoryFixture();
  const transport=vi.fn(read);
  for (const edit of [
    (t:Approved)=>{t.space=crypto.randomUUID();},(t:Approved)=>{t.source.scope="example-fixture/other";},
    (t:Approved)=>{t.decisions[0]!.disposition="exclude";},
  ]) {
    const changed=structuredClone(review);
    edit(changed.targets[0] as Approved);
    await expect(planInventory(changed,pinned,transport)).rejects.toThrow("Inventory blocked");
  }
  await expect(planInventory({...review,company:crypto.randomUUID()},pinned,transport)).rejects.toThrow();
  for (const edit of [
    (t:Approved)=>{t.audience.readers.push(["someone","reader"]);},
    (t:Approved)=>{t.audience.agentGrants=1;},
    (t:Approved)=>{t.audience.readers=[];},
    (t:Approved)=>{t.source.authority="123";},
    (t:Approved)=>{t.source.project="Same label";},
    (t:Approved)=>{t.decisions.push(t.decisions[0]!);},
  ]) {
    const changed=structuredClone(review);
    edit(changed.targets[0] as Approved);
    await expect(planInventory(changed,await checksum(changed),transport)).rejects.toThrow();
  }
  for (const n of [1,2]) {
    const changed=structuredClone(review);
    changed.targets[n]!.source.project="same-label";
    await expect(planInventory(changed,await checksum(changed),transport)).rejects.toThrow();
  }
  const clash=structuredClone(review);
  clash.targets[3]!.source.scope=clash.targets[0]!.source.scope;
  await expect(planInventory(clash,await checksum(clash),transport)).rejects.toThrow();
  expect(transport).not.toHaveBeenCalled();
});

it("blocks drift, duplicate rows, skipped pages, loops, stale counts and partial provider errors",async()=>{
  const {review,pinned,read}=await inventoryFixture();
  const changes:((p:Page)=>void)[]=[
    p=>{p.next=null;p.hasMore=false;},p=>{p.hasMore=false;},p=>{p.next="lost";},
    p=>{p.cursor="wrong";},p=>{p.total--;},p=>{p.items=[];},
    p=>{p.items[1]=p.items[0]!;},p=>{p.items[1]!.row.upstream="other";},
    p=>{p.errors=["sensitive upstream error"];},p=>{p.snapshot="later";},
    p=>{p.source.scope="another/repo";},p=>{p.items[0]!.revision="future";},
    p=>{Object.assign(p.items[0]!.row,{body:"silent edit"});},
    p=>{Object.assign(p.items[0]!.row,{assignee:"unapproved"});},
  ];
  for (const change of changes) {
    await expect(planInventory(review,pinned,async(s,c)=>{
      const p=await read(s,c);
      change(p);
      return p;
    })).rejects.toThrow(/^Inventory blocked\.[^.]*\.$/);
  }
  await expect(planInventory(review,pinned,async(s,c)=>{
    const p=await read(s,c);
    if (c) {p.items=p.items.slice(0,1);p.hasMore=true;p.next=c;}
    return p;
  })).rejects.toThrow();
  for (const provider of ["github","linear","native"]) {
    let reads=0;
    await expect(planInventory(review,pinned,async(s,c)=>{
      const p=await read(s,c);
      if (s.provider===provider && ++reads===3) p.source.authority=crypto.randomUUID();
      return p;
    })).rejects.toThrow();
  }
  await expect(planInventory(review,pinned,async()=>{throw Error("private transport detail");}))
    .rejects.toThrow(/^Inventory blocked\.[^.]*\.$/);
});

it("refuses competing aliases, unreviewed hosts and raw fields even with matching observation hashes",async()=>{
  for (const original of ["https://github.com/example-fixture/repo-0/issues/1",
    "https://example.invalid/secret","https://github.com/example-fixture/repo-0/issues/1?query",null]) {
    const {review,pages,read}=await inventoryFixture();
    const p=[...pages.values()][0]![1]!;
    const index=original===null ? 2 : 0;
    const item=p.items[index]!;
    item.original=original;
    if (original===null) Object.assign(item.row,{body:"attachment data"});
    (review.targets[0] as Approved).decisions[index+2]!.digest=await observationDigest(item);
    await expect(planInventory(review,await checksum(review),read)).rejects.toThrow();
  }
});

it("prints only the deterministic generated report and fails closed on checkpoint mismatch",()=>{
  const script=fileURLToPath(new URL("../../../scripts/private-inventory.mjs",import.meta.url));
  const run=(...args:string[])=>spawnSync(process.execPath,["--experimental-strip-types",script,...args],{encoding:"utf8"});
  const first=run();
  expect(first.status).toBe(0);
  const report=JSON.parse(first.stdout);
  expect(report).toMatchObject({projects:120,records:360,originals:120,exportAuthorized:false});
  // Derived independently with the original #221 manifest at 31d430c.
  expect(report.checkpoint).toBe("092ed206a6625fd5c9977bb5c2b67758a83de1f448bcddb55a383bf1b5f2903c");
  expect(run(report.checkpoint).stdout).toBe(first.stdout);
  expect(first.stdout).not.toMatch(/fixture-user|Same label|PRJ-|https:|example-fixture|Synthetic/);
  const error=run("a".repeat(64));
  expect(error.status).toBe(1);
  expect(error.stdout).toBe("");
  expect(error.stderr).not.toContain("a".repeat(64));
},30000);

it("treats GitHub pull and issue paths and renamed Linear slugs as conflicting aliases",async()=>{
  for (const provider of ["github","linear"]) {
    const {review,read,pages}=await inventoryFixture();
    const n=provider==="github" ? 0 : 1;
    const [first,second]=[...pages.values()][n]!;
    const item=second!.items[0]!;
    const existing=first!.items[1]!;
    item.row={...existing.row,id:n===0?"issue:999999":crypto.randomUUID()};
    item.original=n===0?existing.original!.replace("/issues/","/pull/"):existing.original+"/renamed";
    (review.targets[n] as Approved).decisions[2]={id:item.row.id,revision:item.revision,
      disposition:"curated",digest:await observationDigest(item)};
    await expect(planInventory(review,await checksum(review),read)).rejects.toThrow("Inventory blocked");
  }
});

it("reconciles more than a hundred records across opaque pages and rejects a truncated last page",async()=>{
  const {review,pages,read}=await inventoryFixture(undefined,undefined,undefined,1);
  const [one,two]=[...pages.values()][0]!;
  const target=review.targets[0] as Approved;
  for (let n=0;n<98;n++) {
    const item=structuredClone(one!.items[1]!);
    item.row.id="issue:"+(990000+n);
    item.original=null;
    one!.items.push(item);
    target.decisions.push({id:item.row.id,revision:item.revision,disposition:"curated",digest:await observationDigest(item)});
  }
  one!.total=two!.total=target.decisions.length;
  const pinned=await checksum(review);
  const result=await planInventory(review,pinned,read);
  expect(result.report).toMatchObject({projects:1,records:101});
  two!.items.pop();
  await expect(planInventory(review,pinned,read)).rejects.toThrow();
});
