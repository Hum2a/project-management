import { expect, test, type Page } from "@playwright/test";
import pg from "pg";
import { localMail } from "./local-mail.ts";
import { review,fixture } from "../../worker/test/archive-fixture.ts";
import { stage } from "../../worker/src/private/stage-projects.ts";
import worker from "../../worker/src/index.ts";

const runtime = process.env.PM_TEST_RUNTIME;
const operator = process.env.PM_TEST_OPERATOR;
const local = (url?: string) => url && ["localhost","127.0.0.1"].includes(new URL(url).hostname);
test.use({ viewport:{width:390,height:844},trace:"off",screenshot:"off",video:"off" });

test("disabled release links to the public guide without accepting credentials", async ({page})=>{
  await page.goto("/help");
  await page.getByRole("link",{name:/Private spaces/}).click();
  await expect(page).toHaveURL(/\/spaces$/);
  await expect(page.getByRole("alert")).toContainText("Private spaces are disabled");
  await expect(page.getByLabel("Invited email")).toHaveCount(0);
  await page.getByRole("link",{name:"Private API guide"}).click();
  await expect(page.locator("body")).toContainText("/api/v2/openapi.json");
});

async function signIn(page:Page,baseURL:string|undefined,email:string) {
  const mail = await localMail(email);
  const env = { PRIVATE_SPACES_ENABLED:"true", PRIVATE_ORIGIN:baseURL, PRIVATE_AUTH_SECRET:crypto.randomUUID()+crypto.randomUUID(),
    PRIVATE_DATABASE_URL:runtime, PRIVATE_MAIL:mail.binding };
  const errors:string[]=[];
  page.on("pageerror",e=>errors.push(e.name));
  await page.route("**/api/v2/**", async route=>{
    const req = route.request();
    const response = await worker.fetch(new Request(req.url(),{
      method:req.method(),headers:await req.allHeaders(),body:req.postData(),
    }),env as never);
    await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
  });
  const button = (name:string) => page.getByRole("button",{name,exact:true});
  try {
    await expect(mail.binding.deliver("other@example.invalid","12345678")).rejects.toThrow("Delivery rejected");
    await page.goto("/spaces");
    await page.getByLabel("Invited email").fill(email);
    await page.keyboard.press("Enter");
    const code = page.getByLabel(/Eight-digit/);
    await expect(code).toBeVisible();
    await code.fill(mail.take());
    expect(()=>mail.take()).toThrow("No delivery");
  } finally { await mail.close(); }
  await button("Verify code").click();
  return {button,errors};
}

test("invited owner signs in, moves a project, switches spaces and rotates and revokes scoped keys", async ({page,baseURL})=>{
  test.skip(!local(runtime) || !local(operator) || !local(process.env.PM_TEST_IMPORT),"Needs disposable private PostgreSQL");
  const email = crypto.randomUUID()+"@example.invalid";
  const db = new pg.Client(operator);
  await db.connect();
  try {
    await db.query(`with c as (insert into companies(name) values('Mobile') returning id)
      insert into invitations(company,email,role) select id,$1,'owner' from c`,[email]);
  } finally { await db.end(); }
  const {button,errors} = await signIn(page,baseURL,email);
  await button("Accept invitation").click();
  await page.getByRole("combobox",{name:"Workspace",exact:true}).selectOption({label:"Mobile"});
  const space = page.getByRole("combobox",{name:"Space",exact:true});
  for (const name of ["First","Second"]) {
    await page.getByLabel("Space name").fill(name);
    await button("Create space").click();
    await expect(space.locator("option")).toContainText(["Choose a space","First",...(name==="Second"?["Second"]:[])]);
  }
  await space.selectOption({label:"First"});
  await page.getByLabel("Title",{exact:true}).fill("First only");
  await page.getByLabel("Description").fill("Private fixture");
  await button("Create issue").click();
  await expect(page.getByText("First only")).toBeVisible();
  await space.selectOption({label:"Second"});
  await expect(page.getByText("No records in this space.")).toBeVisible();
  await expect(page.getByText("First only")).toHaveCount(0);
  await page.getByLabel("Record type").selectOption("project");
  await page.getByLabel("Title",{exact:true}).fill("Mobile project");
  await page.getByLabel("Description").fill("Move fixture");
  await button("Create project").click();
  await page.getByLabel("Project on this page").selectOption({index:1});
  await page.getByLabel("Title",{exact:true}).fill("Direct child");
  await page.getByLabel("Description").fill("Associated fixture");
  await button("Create issue").click();
  await expect(page.getByRole("article",{name:"Direct child"})).toBeVisible();
  const move = button("Move project");
  await move.press("Enter");
  const picker = page.getByLabel("Destination space");
  await expect(picker).toBeFocused();
  await expect(picker.locator("option")).toHaveCount(2);
  await picker.press("ArrowDown");
  await button("Preview move").press("Enter");
  await expect(page.getByRole("status")).toContainText("1 direct issue");
  await expect(page.getByRole("status")).toContainText("provider connections");
  await button("Cancel").press("Enter");
  await expect(move).toBeFocused();
  await move.press("Enter");
  await expect(picker.locator("option")).toHaveCount(2);
  await picker.press("ArrowDown");
  await button("Preview move").press("Enter");
  await expect(button("Confirm move")).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await button("Confirm move").press("Enter");
  await expect(page.getByRole("status")).toContainText("to First");
  await expect(page.getByRole("status")).toBeFocused();
  await expect(move).toHaveCount(0);
  await space.selectOption({label:"First"});
  await expect(page.getByRole("article",{name:"Mobile project"})).toBeVisible();
  await expect(page.getByRole("article",{name:"Direct child"})).toBeVisible();
  await space.selectOption({label:"Second"});
  await expect(page.getByText("No records in this space.")).toBeVisible();
  // Load a synthetic Linear snapshot through the offline role. The UI
  // cannot grant source access to itself or confirm a blocked preview.
  const account = await page.getByRole("combobox",{name:"Workspace",exact:true}).inputValue();
  const person = await page.evaluate(async ()=>(await (await fetch("/api/v2/me")).json()).who);
  const project = fixture(account,await space.inputValue(),601);
  const reviewer = new pg.Client(operator);
  const loader = new pg.Client(process.env.PM_TEST_IMPORT);
  await reviewer.connect();
  await loader.connect();
  try {
    await review(reviewer,project,person);
    const plan = await stage(loader,[project]);
    await stage(loader,[project],plan.checkpoint);
    await page.getByLabel("Show projects only").check();
    await move.press("Enter");
    await expect(picker.locator("option")).toHaveCount(2);
    await picker.press("ArrowDown");
    const target = await picker.inputValue();
    await button("Preview move").press("Enter");
    await expect(page.getByRole("status")).toContainText("current source review");
    await expect(button("Confirm move")).toHaveCount(0);
    await button("Cancel").press("Enter");
    await review(reviewer,project,person,target);
  } finally { await loader.end(); await reviewer.end(); }
  await move.press("Enter");
  await expect(picker.locator("option")).toHaveCount(2);
  await picker.press("ArrowDown");
  await button("Preview move").press("Enter");
  await expect(page.getByRole("status")).toContainText("2 comments and history entries · 2 internal references");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await button("Confirm move").press("Enter");
  await expect(page.getByRole("status")).toContainText("Synthetic project 601");
  await expect(page.getByRole("status")).toBeFocused();
  await space.selectOption({label:"First"});
  await expect(page.getByRole("article",{name:"Synthetic project 601"})).toBeVisible();
  await space.selectOption({label:"Second"});
  await expect(page.getByText("No records in this space.")).toBeVisible();
  await page.getByText("Engineering queue",{exact:true}).click();
  await page.getByLabel("Queue title").fill("Synthetic task");
  await page.getByLabel("Sanitized task").fill("Test the empty state");
  await page.getByLabel(/I approve sharing/).check();
  await button("Approve queue item").click();
  await page.getByLabel("Proposal title").fill("Review fixture");
  await page.getByLabel("Proposed change").fill("Add a local fixture");
  await button("Send private proposal").click();
  await expect(page.getByText("Add a local fixture",{exact:true})).toBeVisible();
  await page.getByLabel("Agent name").fill("Runner");
  await button("Add agent").click();
  await page.getByLabel("Environment").fill("local");
  await page.getByLabel("Task",{exact:true}).fill("demo");
  await page.getByRole("group",{name:"Second"}).getByLabel("read",{exact:true}).check();
  await button("Issue key").click();
  await expect(button("Hide key")).toBeVisible();
  const secret = await page.locator("code").innerText();
  const company = await page.getByRole("combobox",{name:"Workspace",exact:true}).inputValue();
  const selected = await space.inputValue();
  const read = (key:string) => page.evaluate(async ({key,company,selected})=>{
    const result = await fetch("/api/v2/accounts/"+company+"/spaces/"+selected+"/records",{
      credentials:"omit",headers:{authorization:"Bearer "+key},
    });
    return result.status;
  },{key,company,selected});
  expect(await read(secret)).toBe(200);
  await button("Hide key").click();
  await button("Rotate").click();
  await expect(button("Hide key")).toBeVisible();
  const replacement = await page.locator("code").innerText();
  expect(replacement !== secret).toBe(true);
  expect(await read(replacement)).toBe(200);
  expect(await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]).includes("pm2_"))).toBe(false);
  await button("Hide key").click();
  await button("Revoke").first().click();
  await expect(page.getByText("Revoked",{exact:true})).toBeVisible();
  expect([await read(secret),await read(replacement)].sort()).toEqual([200,404]);
  await page.getByText("Recent account activity").click();
  await expect(page.getByText(/POST revoke/)).toBeVisible();
  await expect(page.getByText(/project\.move/)).toHaveCount(2);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await button("Sign out").click();
  await expect(page.getByLabel("Invited email")).toBeVisible();
  expect(errors).toEqual([]);
});

test("one sign-in switches between independent owner accounts without sharing space access",async({page,baseURL})=>{
  test.skip(!local(runtime) || !local(operator),"Needs disposable private PostgreSQL");
  const email=crypto.randomUUID()+"@example.invalid";
  const db=new pg.Client(operator);
  const [a,b,other,restricted]=Array.from({length:4},()=>crypto.randomUUID());
  await db.connect();
  try {
    await db.query("insert into companies(id,name) values($1,'North'),($2,'South'),($3,'Uninvited')",[a,b,other]);
    await db.query("insert into invitations(company,email,role) values($1,$3,'owner'),($2,$3,'owner')",[a,b,email]);
    await db.query("insert into spaces(company,id,name) values($1,$2,'No membership')",[b,restricted]);
  } finally { await db.end(); }
  const {button,errors}=await signIn(page,baseURL,email);
  const account=page.getByRole("combobox",{name:"Workspace",exact:true});
  const space=page.getByRole("combobox",{name:"Space",exact:true});
  await expect(button("Accept invitation")).toHaveCount(2);
  await button("Accept invitation").first().click();
  await expect(button("Accept invitation")).toHaveCount(1);
  await button("Accept invitation").click();
  await expect(account.locator("option")).toHaveText(["Choose an account","North","South"]);
  const who=()=>page.evaluate(async()=>(await (await fetch("/api/v2/me")).json()).who);
  const person=await who();
  expect(person).toBeTruthy();
  async function create(company:string,label:string) {
    await account.selectOption(company);
    await expect(space).toHaveValue("");
    await page.getByLabel("Space name").fill("Same");
    await button("Create space").click();
    await space.selectOption({label:"Same"});
    await expect(page.getByText("No records in this space.")).toBeVisible();
    await page.getByLabel("Record type").selectOption("project");
    await page.getByLabel("Title",{exact:true}).fill(label);
    await page.getByLabel("Description").fill("Generated");
    await button("Create project").click();
    await expect(page.getByRole("article",{name:label})).toBeVisible();
    return space.inputValue();
  }
  const first=await create(a,"North only");
  const second=await create(b,"South only");
  await expect(page.getByText("North only",{exact:true})).toHaveCount(0);
  await space.selectOption(restricted);
  await expect(page.getByRole("article")).toHaveCount(0);
  await expect(button("Create issue")).toHaveCount(0);
  await account.selectOption(a);
  await expect(space).toHaveValue("");
  await space.selectOption(first);
  await expect(page.getByRole("article",{name:"North only"})).toBeVisible();
  await expect(page.getByText("South only",{exact:true})).toHaveCount(0);
  await button("Move project").press("Enter");
  await expect(page.getByText("No other eligible spaces.")).toBeVisible();
  expect(await who()).toBe(person);
  const statuses=await page.evaluate(async({a,b,other,restricted,first,second})=>{
    const prefix=(company:string,id:string)=>"/api/v2/accounts/"+company+"/spaces/"+id+"/";
    const src=prefix(a,first);
    const id=(await (await fetch(src+"records")).json()).records[0].id;
    const post=(body:object)=>({method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
    return [
      (await fetch("/api/v2/accounts/"+other+"/account")).status,
      (await fetch(prefix(b,restricted)+"records")).status,
      (await fetch(prefix(a,second)+"records")).status,
      (await fetch(prefix(b,second)+"detail?id="+id)).status,
      (await fetch(src+"previewMove",post({id,destination:second}))).status,
      (await fetch(src+"move",post({id,destination:second,approved:true,checkpoint:"stale"}))).status,
    ];
  },{a,b,other,restricted,first,second});
  expect(statuses).toEqual([404,404,404,404,404,404]);
  await button("Sign out").click();
  await expect(page.getByLabel("Invited email")).toBeVisible();
  expect(errors).toEqual([]);
});
