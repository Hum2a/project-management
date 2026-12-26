import { expect, test } from "@playwright/test";

const account = { id: "fixture-account", name: "Synthetic account", role: "owner" };
const base = "/api/v2/accounts/fixture-account";
const principal = { id:"fixture-principal",agentKey:"dot",label:"Synthetic bot",disabledAt:null };
const key = { id:"fixture-key",principalId:principal.id,expiresAt:"2099-01-01T00:00:00Z",revokedAt:null };
const token = "pm_space_service_synthetic_fixture_not_a_real_credential";

test("mobile owner console confirms issuance, reveals once, clears key on close and scope change", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion:"reduce", colorScheme:"dark" });
  let writes=0;
  let issued=false;
  const paths:string[]=[];
  await page.route("**/api/**", async route => {
    const path=new URL(route.request().url()).pathname;
    paths.push(path);
    if(path==="/api/auth/me") return route.fulfill({json:{enabled:true,user:{id:"fixture-user",name:"Owner",email:"owner@example.test"},account,accounts:[account],siteAdmin:false}});
    if(path===base+"/spaces")return route.fulfill({json:{spaces:[]}});
    if(path===base+"/service-management/status")return route.fulfill({json:{enabled:true,accountId:account.id}});
    if(path===base+"/spaces/manage")return route.fulfill({json:{spaces:[{id:"space-a",name:"Space A"},{id:"space-b",name:"Space B"}]}});
    if(path===base+"/spaces/space-a/service/manage")return route.fulfill({json:{principals:[principal],grants:[{principalId:principal.id,capabilities:["read"]}],credentials:issued?[key]:[],audit:[],nextOffset:null}});
    if(path===base+"/spaces/space-a/service/credentials"){
      expect(route.request().method()).toBe("POST");
      expect(route.request().postDataJSON()).toEqual({principalId:principal.id,expiresInDays:30});
      writes++;issued=true;
      return route.fulfill({status:201,json:{credential:key,token}});
    }
    if(path===base+"/spaces/space-b/service/manage")return route.fulfill({json:{principals:[],grants:[],credentials:[],audit:[],nextOffset:null}});
    return route.fulfill({status:404,json:{error:"unexpected fixture route"}});
  });
  await page.goto("/settings/spaces");
  await expect(page.getByRole("heading",{name:"Private spaces",exact:true})).toBeVisible();
  await page.getByLabel("Read-granted principal").selectOption(principal.id);
  await page.getByRole("button",{name:"Issue rehearsal key",exact:true}).click();
  await expect(page.getByRole("dialog")).toContainText("Issue rehearsal key?");
  await page.getByRole("button",{name:"Cancel",exact:true}).click();
  expect(writes).toBe(0);
  await page.getByRole("button",{name:"Issue rehearsal key",exact:true}).click();
  await page.getByRole("button",{name:"Continue",exact:true}).click();
  await expect(page.getByRole("dialog")).toContainText("Key issued once");
  await expect(page.getByLabel("New rehearsal key")).toHaveAttribute("type","password");
  await page.getByRole("button",{name:"Reveal key",exact:true}).click();
  await expect(page.getByLabel("New rehearsal key")).toHaveValue(token);
  await page.getByRole("button",{name:"Done",exact:true}).click();
  await expect(page.getByLabel("New rehearsal key")).toHaveCount(0);
  expect(writes).toBe(1);
  await page.getByLabel("Private space",{exact:true}).selectOption("space-b");
  await expect(page.getByRole("button",{name:"Issue rehearsal key",exact:true})).toBeDisabled();
  await expect(page.getByText("Synthetic bot",{exact:true})).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  expect(await page.evaluate(token=>[localStorage,sessionStorage].some(s=>Object.values(s).some(v=>String(v).includes(token))),token)).toBe(false);
  expect(paths.filter(p=>!p.startsWith(base))).toEqual(["/api/auth/me"]);
});

test("nonowners and unavailable owners never query space data or enable writes", async ({ page }) => {
  const requests:string[]=[];
  let role="member";
  await page.route("**/api/**", async route=>{
    const path=new URL(route.request().url()).pathname;
    requests.push(path);
    if(path==="/api/auth/me") return route.fulfill({json:{enabled:true,user:{id:"fixture-user",name:"Member",email:"member@example.test"},account:{...account,role},accounts:[{...account,role}],siteAdmin:false}});
    if(path===base+"/spaces")return route.fulfill({status:503,json:{error:"disabled"}});
    if(path===base+"/service-management/status")return route.fulfill({status:503,json:{error:"disabled"}});
    return route.fulfill({status:404,json:{}});
  });
  await page.goto("/settings/spaces");
  await expect(page.getByText(/Private space content is disabled/)).toBeVisible();
  expect(requests).toEqual(["/api/auth/me",base+"/spaces"]);
  role="owner";
  await page.reload();
  await expect(page.getByText(/not enabled for this account and database/)).toBeVisible();
  await expect(page.getByRole("button",{name:"Issue rehearsal key",exact:true})).toHaveCount(0);
  expect(requests.filter(path=>path===base+"/service-management/status")).toHaveLength(1);
  expect(requests.filter(path=>path===base+"/spaces")).toHaveLength(2);
});

test("human member switches two synthetic spaces without account-wide content requests", async ({ page }) => {
  await page.setViewportSize({ width:390, height:844 });
  await page.emulateMedia({ reducedMotion:"reduce" });
  const paths:string[]=[];
  await page.route("**/api/**", async route => {
    const path=new URL(route.request().url()).pathname;
    paths.push(path);
    expect(route.request().method()).toBe("GET");
    if(path==="/api/auth/me")return route.fulfill({json:{enabled:true,user:{id:"fixture-member",name:"Member",email:"member@example.test"},account:{...account,role:"member"},accounts:[{...account,role:"member"}],siteAdmin:false}});
    if(path===base+"/spaces")return route.fulfill({json:{spaces:[{id:"space-a",name:"Synthetic A",role:"reader"},{id:"space-b",name:"Synthetic B",role:"editor"}]}});
    if(path===base+"/spaces/space-a/projects")return route.fulfill({json:{projects:[{id:"a",name:"Alpha only",state:"active",progress:0.5,updatedAt:null}],nextOffset:null}});
    if(path===base+"/spaces/space-b/projects")return route.fulfill({json:{projects:[{id:"b",name:"Beta only",state:"planned",progress:0,updatedAt:null}],nextOffset:null}});
    return route.fulfill({status:404,json:{error:"unexpected fixture route"}});
  });
  await page.goto("/settings/spaces");
  await expect(page.getByText("Alpha only")).toBeVisible();
  await page.getByLabel("Your space membership").selectOption("space-b");
  await expect(page.getByText("Beta only")).toBeVisible();
  await expect(page.getByText("Alpha only")).toHaveCount(0);
  await expect(page.getByText(/Current role in this space:/)).toContainText("editor");
  expect(paths.filter(path=>path!=="/api/auth/me")).toEqual([base+"/spaces",base+"/spaces/space-a/projects",base+"/spaces/space-b/projects"]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});

test("mobile human native summary selection clears stale pages and makes only scoped read requests", async ({ page }) => {
  await page.setViewportSize({ width:375, height:812 });
  await page.emulateMedia({ reducedMotion:"reduce" });
  const ticketPaths:string[]=[];
  let denyBeta=false;
  await page.route("**/api/**", async route => {
    const url=new URL(route.request().url()), path=url.pathname;
    expect(route.request().method()).toBe("GET");
    if(path==="/api/auth/me")return route.fulfill({json:{enabled:true,user:{id:"fixture-member",name:"Member",email:"member@example.test"},account:{...account,role:"member"},accounts:[{...account,role:"member"}],siteAdmin:false}});
    if(path===base+"/spaces")return route.fulfill({json:{spaces:[{id:"space-a",name:"Synthetic A",role:"reader"},{id:"space-b",name:"Synthetic B",role:"editor"}]}});
    if(path===base+"/spaces/space-a/projects")return route.fulfill({json:{projects:[{id:"a",name:"Alpha only",state:"active"}],nextOffset:null}});
    if(path===base+"/spaces/space-b/projects")return route.fulfill({json:{projects:[{id:"b",name:"Beta only",state:"active"}],nextOffset:null}});
    if(path.includes("/tickets")){
      ticketPaths.push(path+url.search);
      expect(url.searchParams.get("rehearsal")).toBe("human-summary");
      if(path===base+"/spaces/space-a/projects/a/tickets"){
        if(url.searchParams.get("offset")==="50")return route.fulfill({json:{tickets:[{key:"PRJ-2",title:"Alpha second page",status:"done",updatedAt:null}],nextOffset:null}});
        return route.fulfill({json:{tickets:[{key:"PRJ-1",title:"Alpha native summary",status:"todo",updatedAt:null,description:"Hidden fixture description",raw:{private:"Hidden fixture payload"}}],nextOffset:50}});
      }
      if(path===base+"/spaces/space-b/projects/b/tickets"){
        if(denyBeta)return route.fulfill({status:404,json:{error:"not found"}});
        return route.fulfill({json:{tickets:[{key:"PRJ-3",title:"Beta native summary",status:"todo",updatedAt:null}],nextOffset:null}});
      }
    }
    return route.fulfill({status:404,json:{error:"unexpected fixture route"}});
  });
  await page.goto("/settings/spaces");
  await expect(page.getByText("Alpha only")).toBeVisible();
  expect(ticketPaths).toEqual([]);
  const alpha=page.getByRole("button",{name:"View ticket summaries for Alpha only"});
  await expect(alpha).toBeVisible();
  expect((await alpha.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await alpha.focus();await page.keyboard.press("Enter");
  await expect(page.getByText("Alpha native summary")).toBeVisible();
  await expect(page.getByText(/Hidden fixture/)).toHaveCount(0);
  await page.getByRole("button",{name:"Load more ticket summaries"}).click();
  await expect(page.getByText("Alpha second page")).toBeVisible();
  await page.getByLabel("Your space membership").selectOption("space-b");
  await expect(page.getByText("Beta only")).toBeVisible();
  await expect(page.getByText("Alpha native summary")).toHaveCount(0);
  await expect(page.getByText("Alpha second page")).toHaveCount(0);
  await page.getByRole("button",{name:"View ticket summaries for Beta only"}).click();
  await expect(page.getByText("Beta native summary")).toBeVisible();
  denyBeta=true;
  await page.getByRole("button",{name:"Refresh ticket summaries"}).click();
  await expect(page.getByRole("alert")).toContainText("no longer available");
  await expect(page.getByText("Beta native summary")).toHaveCount(0);
  expect(ticketPaths).toEqual([
    base+"/spaces/space-a/projects/a/tickets?rehearsal=human-summary&limit=50&offset=0",
    base+"/spaces/space-a/projects/a/tickets?rehearsal=human-summary&limit=50&offset=50",
    base+"/spaces/space-b/projects/b/tickets?rehearsal=human-summary&limit=50&offset=0",
    base+"/spaces/space-b/projects/b/tickets?rehearsal=human-summary&limit=50&offset=0",
  ]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});

test("mobile human native ticket detail selection aborts old detail and clears on space change", async ({ page }) => {
  await page.setViewportSize({ width:375,height:812 });
  await page.emulateMedia({ reducedMotion:"reduce" });
  const detailPaths:string[]=[];
  let firstStarted=false, releaseFirst:(()=>void)|undefined;
  const detail=(key:string,title:string)=>({ticket:{key,title,status:"todo",updatedAt:"2026-12-24T12:00:00.000Z",
    type:"bug",priority:2,estimate:7,dueDate:"2027-01-03",createdAt:"2026-12-20T12:00:00.000Z",completedAt:null,
    description:"Excluded private freeform",raw:{secret:"Excluded private raw"},attachments:["Excluded attachment"]}});
  await page.route("**/api/**",async route=>{
    const url=new URL(route.request().url()),path=url.pathname;
    expect(route.request().method()).toBe("GET");
    if(path==="/api/auth/me")return route.fulfill({json:{enabled:true,user:{id:"fixture-member",name:"Member",email:"member@example.test"},account:{...account,role:"member"},accounts:[{...account,role:"member"}],siteAdmin:false}});
    if(path===base+"/spaces")return route.fulfill({json:{spaces:[{id:"space-a",name:"Synthetic A",role:"reader"},{id:"space-b",name:"Synthetic B",role:"reader"}]}});
    if(path===base+"/spaces/space-a/projects")return route.fulfill({json:{projects:[{id:"a",name:"Alpha only",state:"active"}],nextOffset:null}});
    if(path===base+"/spaces/space-b/projects")return route.fulfill({json:{projects:[{id:"b",name:"Beta only",state:"active"}],nextOffset:null}});
    if(path===base+"/spaces/space-a/projects/a/tickets"){
      expect(url.searchParams.get("rehearsal")).toBe("human-summary");
      return route.fulfill({json:{tickets:[{key:"PRJ-20",title:"First native summary",status:"todo",updatedAt:null},{key:"PRJ-21",title:"Second native summary",status:"todo",updatedAt:null}],nextOffset:null}});
    }
    if(path===base+"/spaces/space-a/projects/a/tickets/PRJ-20"){
      detailPaths.push(path+url.search);expect(url.searchParams.get("rehearsal")).toBe("human-detail");
      firstStarted=true;await new Promise<void>(resolve=>{releaseFirst=resolve;});
      await route.fulfill({json:detail("PRJ-20","Stale first detail")}).catch(()=>undefined);return;
    }
    if(path===base+"/spaces/space-a/projects/a/tickets/PRJ-21"){
      detailPaths.push(path+url.search);expect(url.searchParams.get("rehearsal")).toBe("human-detail");
      return route.fulfill({json:detail("PRJ-21","Current second detail")});
    }
    return route.fulfill({status:404,json:{error:"unexpected fixture route"}});
  });
  await page.goto("/settings/spaces");
  await page.getByRole("button",{name:"View ticket summaries for Alpha only"}).click();
  await expect(page.getByText("First native summary")).toBeVisible();
  expect(detailPaths).toEqual([]);
  const first=page.getByRole("button",{name:"View details for PRJ-20"});
  await expect(first).toBeVisible();
  expect((await first.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await first.focus();await page.keyboard.press("Enter");
  await expect.poll(()=>firstStarted).toBe(true);
  try{
    await page.getByRole("button",{name:"View details for PRJ-21"}).click();
    const panel=page.getByRole("region",{name:"Selected native ticket details"});
    await expect(panel.getByText("Current second detail")).toBeVisible();
    await expect(panel.getByText("2027-01-03")).toBeVisible();
    await expect(panel.getByText("7",{exact:true})).toBeVisible();
    await expect(page.getByText(/Excluded private|Excluded attachment/)).toHaveCount(0);
    releaseFirst?.();
    await expect(panel.getByText("Stale first detail")).toHaveCount(0);
    await page.getByLabel("Your space membership").selectOption("space-b");
    await expect(page.getByText("Beta only")).toBeVisible();
    await expect(panel).toHaveCount(0);
    await expect(page.getByText("Current second detail")).toHaveCount(0);
    expect(detailPaths).toEqual([
      base+"/spaces/space-a/projects/a/tickets/PRJ-20?rehearsal=human-detail",
      base+"/spaces/space-a/projects/a/tickets/PRJ-21?rehearsal=human-detail",
    ]);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  } finally {releaseFirst?.();}
});

test("mobile scoped native comments are explicit, inert, bounded and cleared on denied or scope change", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const commentPaths: string[] = [];
  let revoked = false;
  const inert = "<img src='https://example.invalid/fixture.png'/> <script>fixture</script> [link](https://example.invalid/fixture)";
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url()), path = url.pathname, marker = url.searchParams.get("rehearsal");
    expect(route.request().method()).toBe("GET");
    if (path === "/api/auth/me") return route.fulfill({ json: { enabled: true, user: { id: "fixture-member", name: "Member", email: "member@example.test" }, account: { ...account, role: "member" }, accounts: [{ ...account, role: "member" }], siteAdmin: false } });
    if (path === base + "/spaces") return route.fulfill({ json: { spaces: [{ id: "space-a", name: "Synthetic A", role: "reader" }, { id: "space-b", name: "Synthetic B", role: "reader" }] } });
    if (path === base + "/spaces/space-a/projects") return route.fulfill({ json: { projects: [{ id: "a", name: "Alpha only", state: "active" }], nextOffset: null } });
    if (path === base + "/spaces/space-b/projects") return route.fulfill({ json: { projects: [{ id: "b", name: "Beta only", state: "active" }], nextOffset: null } });
    if (path === base + "/spaces/space-a/projects/a/tickets") return route.fulfill({ json: { tickets: [{ key: "PRJ-20", title: "Comment native summary", status: "todo", updatedAt: null }], nextOffset: null } });
    if (path === base + "/spaces/space-a/projects/a/tickets/PRJ-20" && marker === "human-detail") return route.fulfill({ json: { ticket: { key: "PRJ-20", title: "Comment metadata", status: "todo", updatedAt: null, type: "task", priority: 1, estimate: null, dueDate: null, createdAt: null, completedAt: null } } });
    if (path === base + "/spaces/space-a/projects/a/tickets/PRJ-20/comments" && marker === "human-comments") {
      commentPaths.push(path + url.search);
      if (revoked) return route.fulfill({ status: 404, json: { error: "not found" } });
      return route.fulfill({ json: { comments: [{ authorName: "Synthetic Author", authorAgent: "dot", body: inert, truncated: true, createdAt: "2027-01-02T03:04:05.000Z" }], nextOffset: null } });
    }
    return route.fulfill({ status: 404, json: { error: "unexpected fixture route" } });
  });
  await page.goto("/settings/spaces");
  await page.getByRole("button", { name: "View ticket summaries for Alpha only" }).click();
  await page.getByRole("button", { name: "View details for PRJ-20" }).click();
  await expect(page.getByText("Comment metadata")).toBeVisible();
  expect(commentPaths).toEqual([]);
  const show = page.getByRole("button", { name: "Show native comments" });
  expect((await show.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await show.click();
  const panel = page.getByRole("region", { name: "Selected native ticket comments" });
  await expect(panel).toContainText(inert);
  await expect(panel.locator("a,img,script")).toHaveCount(0);
  await expect(panel).toContainText("Showing the first 2,000 characters of this comment.");
  revoked = true;
  await page.getByRole("button", { name: "Refresh native comments" }).click();
  await expect(panel.getByRole("alert")).toContainText("no longer available");
  await expect(panel.getByText(inert)).toHaveCount(0);
  await page.getByLabel("Your space membership").selectOption("space-b");
  await expect(panel).toHaveCount(0);
  expect(commentPaths).toEqual([
    base + "/spaces/space-a/projects/a/tickets/PRJ-20/comments?rehearsal=human-comments&limit=20&offset=0",
    base + "/spaces/space-a/projects/a/tickets/PRJ-20/comments?rehearsal=human-comments&limit=20&offset=0",
  ]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("mobile scoped native relations are explicit, inert, bounded and cleared on denied or scope change", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const relationPaths: string[] = [];
  let revoked = false;
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url()), path = url.pathname, marker = url.searchParams.get("rehearsal");
    expect(route.request().method()).toBe("GET");
    if (path === "/api/auth/me") return route.fulfill({ json: { enabled: true, user: { id: "fixture-member", name: "Member", email: "member@example.test" }, account: { ...account, role: "member" }, accounts: [{ ...account, role: "member" }], siteAdmin: false } });
    if (path === base + "/spaces") return route.fulfill({ json: { spaces: [{ id: "space-a", name: "Synthetic A", role: "reader" }, { id: "space-b", name: "Synthetic B", role: "reader" }] } });
    if (path === base + "/spaces/space-a/projects") return route.fulfill({ json: { projects: [{ id: "a", name: "Alpha only", state: "active" }], nextOffset: null } });
    if (path === base + "/spaces/space-b/projects") return route.fulfill({ json: { projects: [{ id: "b", name: "Beta only", state: "active" }], nextOffset: null } });
    if (path === base + "/spaces/space-a/projects/a/tickets") return route.fulfill({ json: { tickets: [{ key: "PRJ-20", title: "Relation native summary", status: "todo", updatedAt: null }], nextOffset: null } });
    if (path === base + "/spaces/space-a/projects/a/tickets/PRJ-20" && marker === "human-detail") return route.fulfill({ json: { ticket: { key: "PRJ-20", title: "Relation metadata", status: "todo", updatedAt: null, type: "task", priority: 1, estimate: null, dueDate: null, createdAt: null, completedAt: null } } });
    if (path === base + "/spaces/space-a/projects/a/tickets/PRJ-20/relations" && marker === "human-relations") {
      relationPaths.push(path + url.search);
      if (revoked) return route.fulfill({ status: 404, json: { error: "not found" } });
      return route.fulfill({ json: { key: "PRJ-20", relations: [{ key: "PRJ-21", kind: "blockedBy", raw: "must not display" }], nextOffset: null } });
    }
    return route.fulfill({ status: 404, json: { error: "unexpected fixture route" } });
  });
  await page.goto("/settings/spaces");
  await page.getByRole("button", { name: "View ticket summaries for Alpha only" }).click();
  await page.getByRole("button", { name: "View details for PRJ-20" }).click();
  await expect(page.getByText("Relation metadata")).toBeVisible();
  expect(relationPaths).toEqual([]);
  const show = page.getByRole("button", { name: "Show native relations" });
  expect((await show.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await show.click();
  const panel = page.getByRole("region", { name: "Selected native ticket relations" });
  await expect(panel).toContainText("Blocked by · PRJ-21");
  await expect(panel.locator("a,img,script")).toHaveCount(0);
  await expect(panel).not.toContainText("must not display");
  revoked = true;
  await page.getByRole("button", { name: "Refresh native relations" }).click();
  await expect(panel.getByRole("alert")).toContainText("no longer available");
  await expect(panel.getByText("PRJ-21")).toHaveCount(0);
  await page.getByLabel("Your space membership").selectOption("space-b");
  await expect(panel).toHaveCount(0);
  expect(relationPaths).toEqual([
    base + "/spaces/space-a/projects/a/tickets/PRJ-20/relations?rehearsal=human-relations&limit=20&offset=0",
    base + "/spaces/space-a/projects/a/tickets/PRJ-20/relations?rehearsal=human-relations&limit=20&offset=0",
  ]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("mobile scoped native description is explicit, inert, bounded and discarded when ticket scope changes", async ({ page }) => {
  await page.setViewportSize({ width:375,height:812 });
  await page.emulateMedia({ reducedMotion:"reduce" });
  const bodyPaths:string[]=[];
  let externalRequests=0, firstStarted=false, releaseFirst:(()=>void)|undefined, revoked=false;
  const inert="<img src='https://example.invalid/fixture.png'/> <script>fixture</script> [link](https://example.invalid/fixture)";
  await page.route("https://example.invalid/**",async route=>{externalRequests++;await route.abort();});
  const metadata=(key:string)=>({ticket:{key,title:"Metadata "+key,status:"todo",updatedAt:null,type:"task",priority:1,
    estimate:null,dueDate:null,createdAt:null,completedAt:null}});
  await page.route("**/api/**",async route=>{
    const url=new URL(route.request().url()),path=url.pathname,marker=url.searchParams.get("rehearsal");
    expect(route.request().method()).toBe("GET");
    if(path==="/api/auth/me")return route.fulfill({json:{enabled:true,user:{id:"fixture-member",name:"Member",email:"member@example.test"},account:{...account,role:"member"},accounts:[{...account,role:"member"}],siteAdmin:false}});
    if(path===base+"/spaces")return route.fulfill({json:{spaces:[{id:"space-a",name:"Synthetic A",role:"reader"},{id:"space-b",name:"Synthetic B",role:"reader"}]}});
    if(path===base+"/spaces/space-a/projects")return route.fulfill({json:{projects:[{id:"a",name:"Alpha only",state:"active"}],nextOffset:null}});
    if(path===base+"/spaces/space-b/projects")return route.fulfill({json:{projects:[{id:"b",name:"Beta only",state:"active"}],nextOffset:null}});
    if(path===base+"/spaces/space-a/projects/a/tickets"){
      expect(marker).toBe("human-summary");
      return route.fulfill({json:{tickets:[{key:"PRJ-20",title:"First native summary",status:"todo",updatedAt:null},{key:"PRJ-21",title:"Second native summary",status:"todo",updatedAt:null}],nextOffset:null}});
    }
    if(path===base+"/spaces/space-a/projects/a/tickets/PRJ-20"&&marker==="human-detail")return route.fulfill({json:metadata("PRJ-20")});
    if(path===base+"/spaces/space-a/projects/a/tickets/PRJ-21"&&marker==="human-detail")return route.fulfill({json:metadata("PRJ-21")});
    if(path===base+"/spaces/space-a/projects/a/tickets/PRJ-20"&&marker==="human-body"){
      bodyPaths.push(path+url.search);firstStarted=true;
      await new Promise<void>(resolve=>{releaseFirst=resolve;});
      await route.fulfill({json:{ticket:{key:"PRJ-20",body:"Stale first body",truncated:false}}}).catch(()=>undefined);return;
    }
    if(path===base+"/spaces/space-a/projects/a/tickets/PRJ-21"&&marker==="human-body"){
      bodyPaths.push(path+url.search);
      if(revoked)return route.fulfill({status:404,json:{error:"not found"}});
      return route.fulfill({json:{ticket:{key:"PRJ-21",body:inert,truncated:true,raw:"Excluded raw",attachments:["Excluded attachment"]}}});
    }
    return route.fulfill({status:404,json:{error:"unexpected fixture route"}});
  });
  await page.goto("/settings/spaces");
  await page.getByRole("button",{name:"View ticket summaries for Alpha only"}).click();
  await page.getByRole("button",{name:"View details for PRJ-20"}).click();
  await expect(page.getByText("Metadata PRJ-20")).toBeVisible();
  expect(bodyPaths).toEqual([]);
  const show=page.getByRole("button",{name:"Show native description"});
  await expect(show).toBeVisible();expect((await show.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await show.focus();await page.keyboard.press("Enter");
  await expect.poll(()=>firstStarted).toBe(true);
  try {
    await page.getByRole("button",{name:"View details for PRJ-21"}).click();
    await expect(page.getByText("Metadata PRJ-21")).toBeVisible();
    await page.getByRole("button",{name:"Show native description"}).click();
    const panel=page.getByRole("region",{name:"Selected native ticket description"});
    await expect(panel).toContainText(inert);
    await expect(panel.locator("a,img,script")).toHaveCount(0);
    await expect(panel.getByText(/Showing the first 4,000 characters/)).toBeVisible();
    await expect(page.getByText(/Excluded raw|Excluded attachment/)).toHaveCount(0);
    expect(externalRequests).toBe(0);
    releaseFirst?.();await expect(panel.getByText("Stale first body")).toHaveCount(0);
    revoked=true;
    await page.getByRole("button",{name:"Refresh native description"}).click();
    await expect(panel.getByRole("alert")).toContainText("no longer available");
    await expect(panel.getByText(inert)).toHaveCount(0);
    await page.getByLabel("Your space membership").selectOption("space-b");
    await expect(page.getByText("Beta only")).toBeVisible();
    await expect(panel).toHaveCount(0);
    expect(bodyPaths).toEqual([
      base+"/spaces/space-a/projects/a/tickets/PRJ-20?rehearsal=human-body",
      base+"/spaces/space-a/projects/a/tickets/PRJ-21?rehearsal=human-body",
      base+"/spaces/space-a/projects/a/tickets/PRJ-21?rehearsal=human-body",
    ]);
    expect(externalRequests).toBe(0);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  }finally{releaseFirst?.();}
});
