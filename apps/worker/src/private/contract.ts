import { controls, keyActions } from "./control.ts";
import { operations } from "./records.ts";

const account = "/accounts/{company}/";
const space = account + "spaces/{space}/";
const fields: Record<string,string[]> = {
  code:["email"],verify:["email","code"],link:["email"],magic:["token"],accept:["invite"],spaces:["name"],agents:["name"],
  workspaces:["name"],invitations:["email"],suspend:["email"],restore:["email"],
  invite:["email","role"],cancel:["invite"],remove:["person"],membership:["person","space","role"],
  keys:["agent","environment","task","grants"],rotate:["agent","key"],revoke:["key"],ungrant:["agent","space"],disable:["agent"],
  binary:["title","payload"],records:["title","body"],queue:["title","body","approved"],proposals:["title","body","parent"],
  publish:["id","summary","approved"],withdraw:["id"],links:["from","to"],source:["connection","external"],
  previewMove:["id","destination"],move:["id","destination","checkpoint","approved"],
  replay:["connection","fingerprint"],pause:["connection"],
};

function successSchema(method:string,action:string) {
  const text = {type:"string"};
  const object = (properties:Record<string,unknown>) => ({type:"object",required:Object.keys(properties),properties});
  const list = (items:unknown) => ({type:"array",items});
  const content = {id:text,title:text,body:text};
  const parent = {type:["string","null"]};
  const record = {...content,created:{type:"string",format:"date-time"},kind:text};
  const named = {id:text,name:text};
  if (action==="binary") return object(method==="GET" ? {id:text,payload:{type:"string",contentEncoding:"base64"},sha256:text} : {id:text});
  if (action==="methods") return object({code:{type:"boolean"},link:{type:"boolean"},google:{type:"boolean"}});
  if (action==="site") return object({canCreate:{type:"boolean"},workspaces:{type:"integer"},used:{type:"integer"},admin:{type:"boolean"}});
  if (action==="workspaces") return object({account:text,space:text});
  if (["invitations","suspend","restore"].includes(action)) return object({email:text,ok:{type:"boolean"}});
  if (action==="google" && method==="POST") return object({url:{...text,description:"Navigate the browser here. Google returns to /api/v2/auth/callback/google."}});
  if (action==="me") return object({who:text,accounts:list(object({...named,role:text})),invitations:list(object({...named,role:text}))});
  if (action==="destinations") return object({spaces:list(object(named))});
  if (action==="previewMove") return object({checkpoint:text,issues:{type:"integer"},related:{type:"integer"},links:{type:"integer"},imported:{type:"boolean"},blockers:list(text)});
  if (action==="move") return object({id:text,destination:text,issues:{type:"integer"}});
  if (action==="account") return object({spaces:list(object({...named,role:parent}))});
  if (action==="audit") return object({events:list(object({actor:text,operation:text,occurred:text,space:parent,target:parent,credential:parent}))});
  if (action==="published") return object({items:list(object({slug:text,summary:text}))});
  if (action==="accept") return object({account:text,space:parent});
  if (action==="keys" || action==="rotate") return object({id:text,secret:{...text,description:"Returned once. Never log the response."}});
  if (action==="publish") return object({slug:text});
  if (action==="detail" || action==="download") {
    const detail = object({...record,author:text,parent,links:list(text)});
    if (action==="detail") detail.properties.movedTo = {type:"string",format:"uuid"};
    return detail;
  }
  if (action==="counts") return object({groups:list(object({kind:text,count:{type:"integer"}}))});
  if (action==="source" || action==="replay") return object({provider:text,id:text,freshness:{const:"live"},sourceUrl:text,checkedAt:text,includes:{type:"object"}});
  if (action==="receipts") return object({items:list(object({connection:text,fingerprint:text,received:text,processed:parent}))});
  if (method==="GET" && ["queue","proposals"].includes(action)) return object({items:list(object({...content,parent}))});
  if (method==="GET" && ["records","export","search"].includes(action)) return object({records:list(object(record)),next:parent});
  if (controls.includes(action) || ["queue","proposals","records"].includes(action)) return object({id:text});
  if (action==="{connection}") return object({accepted:{const:true}});
  return object({ok:{type:"boolean"}});
}

export function privateSpec() {
  const paths: Record<string,Record<string,unknown>> = {};
  function add(method:string,path:string,access:string) {
    const action = path.split("/").at(-1)!;
    const required = fields[action] ?? [];
    const optional: Record<string,string[]> = {records:["kind","parent","recipient"],invite:["space","access"],
      link:["next"],google:["next"],workspaces:["space"],invitations:["workspaces"]};
    const inputs = [...required,...(optional[action] ?? [])];
    const query = ["detail","download","binary"].includes(action) ? ["id"] :
      action === "search" ? ["q","after"] : action === "records" ? ["after","kind"] : action==="export" ? ["after"] : [];
    const parameters = Array.from(path.matchAll(/\{(\w+)\}/g),m=>({
      name:m[1], in:"path", required:true, schema:{type:"string",format:"uuid"},
    }));
    const responses: Record<string,unknown> = Object.fromEntries([200,400,401,403,404,409,413,429,503].map(code=>[code,{
      description:code === 200 ? "Success" : "Request rejected",
      content:{"application/json":{schema:code === 200 ? successSchema(method,action) :
        {type:"object",properties:{error:{type:"string"}}}}},
    }]));
    const operation = {
      summary:method+" "+action+" · "+access,
      security:access === "public" ? [] : access === "hook" ? [{GitHub:[]},{Linear:[]}] :
        access === "human" || access === "admin" ? [{Session:[]}] : [{Session:[]},{Agent:[]}],
      parameters:[...parameters,...(method === "GET" ? query.map(name=>({ name,in:"query",required:name!=="after" && name!=="kind",schema:name==="kind" ? {type:"string",enum:["project"]} : {type:"string"} })) : [])],
      ...(method === "POST" ? { requestBody:{required:true,content:{"application/json":{schema:{
        type:"object",required,properties:Object.fromEntries(inputs.map(name=>[name,
          name==="payload" ? {type:"string",contentEncoding:"base64",maxLength:21848} : name==="approved" ? {const:true} : name==="grants" ? {
            type:"array",minItems:1,maxItems:48,items:{type:"object",required:["space","action"],
              properties:{space:{type:"string",format:"uuid"},action:{enum:keyActions}}},
          } : {type:"string"}])),
      }}}} } : {}),
      responses,
    };
    if (action==="google" && method==="GET") {
      responses[302] = {description:"Redirect to /spaces with the session cookie, or /spaces?signin=failed"};
    }
    (paths[path] ??= {})[method.toLowerCase()] = operation;
  }
  add("GET","/auth/methods","public");
  for (const name of ["code","verify","link","magic","google","logout","logout-all"]) {
    add("POST","/auth/"+name,name.startsWith("logout")?"human":"public");
  }
  add("GET","/auth/callback/google","public");
  add("GET","/me","human");
  add("GET","/site","human");
  add("POST","/workspaces","human");
  for (const op of ["invitations","suspend","restore"]) add("POST","/site/"+op,"human");
  add("POST","/accept","human");
  add("GET","/published","public");
  add("GET",account+"account","human");
  add("GET",account+"audit","human");
  for (const op of controls) add("POST",account+op,"human");
  add("GET",space+"destinations","human");
  add("POST",space+"previewMove","human");
  add("POST",space+"move","human");
  for (const [op,action] of Object.entries(operations)) {
    const [method,name] = op.split(" ");
    add(method!,space+name,action.join(" + "));
  }
  add("POST","/hooks/{company}/{space}/{connection}","hook");
  return { openapi:"3.1.0",info:{title:"Projects private spaces",version:"2.0.0",description:"Disabled by default. Configured routes return 503 until private access is activated. Browser writes require an exact Origin header and JSON."},servers:[{url:"/api/v2"}],
    components:{securitySchemes:{
      Session:{type:"apiKey",in:"cookie",name:"__Secure-pm-private.session_token"},
      Agent:{type:"http",scheme:"bearer"},
      GitHub:{type:"apiKey",in:"header",name:"X-Hub-Signature-256"},
      Linear:{type:"apiKey",in:"header",name:"Linear-Signature"},
    }},paths };
}

export const guide = `# Private spaces API v2

Private spaces start disabled. The /spaces page, this guide and the OpenAPI
schema are available for review. Until the operator enables a dedicated
installation, sign-in, summaries and private requests return 503. Existing
board, admin and provider tokens never grant v2 access.

Sign-in is invite-only. Either a site admin invites your exact email, which
lets you create your own workspace, or a workspace owner invites you into
theirs. GET /api/v2/auth/methods lists what this installation offers:
an emailed sign-in link that works once within 15 minutes, Continue with
Google (Google must report the same verified address), or an eight-digit code.
Signing in never opens anyone else's workspace: you see only workspaces you
created or whose invitation you accepted. Link scanners cannot spend a sign-in
link; you press Continue on the page it opens.

Create your own workspace and its first space in one step, then add projects:

POST workspaces  {"name":"My studio","space":"Projects"}

Invite collaborators from Workspace access. An invitation can carry one space
role that is granted when they accept. On the same installation you can sign
in once and accept separate invitations for that email. Choose Workspace,
then Space. Switching workspaces clears the previous selection. Roles and
space access are independent in every workspace. Sign out everywhere ends
every session for your login at once.
An account owner can see space names without having access to their records.
A category assignment grants no access or permission to copy data.
Sign out to invalidate the session. Write requests from browsers use same-origin
JSON and the HttpOnly session cookie. Never enter an agent credential here.

Owners manage people and keys. Account admins can create spaces and agents
and invite members. Space access is explicit. Readers can read, editors can
also create records, and space admins can export, publish and review proposals.
A new space grants its creator space admin. Owners can set space membership.

Use /spaces for eligible moves within an account. No script is needed.
You cannot move projects across companies. Choose the account and space. Select
Show projects only and use Next records to find the correct ID. Choose Move
project, a destination, then Preview move. Review counts and blockers before
Confirm move. Only an account owner who administers both spaces can move it.
Both spaces need identical members and roles, no agent grants and no retention
policies. Files, public summaries and destination conflicts block a move.

Native projects can take up to 49 direct human-created issues without links
or nested records. An imported snapshot can move only when a current operator
review covers the source, content and full audience in both spaces. Review the
issue, comment and history counts and internal references. Changed snapshots,
other imports and external links block the move. Ask the operator to reconcile
them. Spaces holding these snapshots block adding people, raising roles and
issuing agent grants. Removing access remains possible.

Memberships, credentials, provider connections and visibility stay in place.
Old detail URLs require access to both spaces and include movedTo when resolved
elsewhere. Reverse with a new preview from the destination. Legacy v1 data and
URLs stay unchanged. This console does not start imports or contact providers.

GET destinations
POST previewMove {"id":"{project}","destination":"{space}"}
POST move        {"id":"{project}","destination":"{space}","checkpoint":"{preview checkpoint}","approved":true}

A blocked preview returns blockers. A stale or blocked confirmation returns
409. Check Recent account activity before retrying an interrupted request.

Create an agent, select an environment and task, and choose only the required
actions in spaces you administer. Save the key immediately in a secret store.
The UI shows it once. Rotation allows five minutes of overlap, bounded by expiry.
Revoke compromised keys immediately. Disable an agent to stop all its keys.
Use queue and propose for curated engineering tasks. Submit a private proposal
with its queue item ID as parent. Only space admins see proposals. Open
Engineering queue in the selected space to approve a sanitized task, or to
submit a change. Account owners can review Recent account activity and
remove all agent grants in one space. Linking records or setting a parent
requires both read and write. Use export only for approved transfers. A source
grant works only with a separately paired and active provider connection.

GET /api/v2/openapi.json describes request fields. Substitute issued UUIDs in
/api/v2/accounts/{company}/spaces/{space}/. Agents send the key as a bearer
header from a server. Never mix cookies and bearer credentials. Try these requests.

GET records
GET records?kind=project
POST records    {"title":"Synthetic example","body":"Review this test"}
GET search?q=Synthetic
GET detail?id={record}
GET queue
POST binary     {"title":"Synthetic bytes","payload":"AAH/"}
GET binary?id={record}
POST proposals  {"parent":"{queueItem}","title":"Test case","body":"Local fixtures"}

Records, search and export return records and next. Pass next as after.
Record pages return up to 50 rows. Public GET /api/v2/published shows only
separately approved summaries. The legacy dashboard uses a separate archive.

Binary files use base64 JSON, at most 16 KiB of decoded data. Check the
returned sha256 after decoding. No public file URLs are issued. Humans use
their space read and write roles. Agents also need files for either operation.
Record lists and exports carry metadata only. Treat downloaded bytes as untrusted.

Only the local rehearsal runs hourly issue counts. The job needs read and
digest on the same key in one space. No production scheduler or upstream
import is enabled. Historical imports require approved source provenance.
On compromise revoke the key, notify the owner and pause affected sources.
In the local drill, containment withdraws summaries and blocks access. Recovery keeps the
space quarantined. A legal hold blocks retention deletion. Operators can
rehearse these steps with node scripts/private-rehearsal.mjs on synthetic data.

401 means sign in again or replace the credential. For 403 request the action
on the relevant space. For 404 check the account, space and item with the owner.
429 means slow down. For 503 contact the operator. Private access starts disabled.
`;
