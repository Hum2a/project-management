import type pg from "pg";
import { prepare, type Project } from "../src/private/stage-projects.ts";

export function fixture(company:string,space:string,n:number,size=1):Project {
  const provider = n%3===0 ? "github" : n%3===1 ? "linear" : "native";
  const authority = provider==="github" ? String(940000000+n) : crypto.randomUUID();
  const scope = provider==="github" ? "fixture-org/demo-"+n : provider==="linear" ? "fixture-"+n : authority;
  const project = "example-"+n;
  const upstream = provider+":"+authority+"/"+project;
  const common = {upstream,created:"2025-05-05T01:02:03.000Z",body:"Curated synthetic entry"};
  const entries = Array.from({length:size},(_,i)=>({...common,id:"issue-"+i,kind:"issue",title:"Example issue "+i,parent:project}));
  const link = {from:project,to:"issue-0",upstream,type:"references",approved:true};
  return {company,space,provider,authority,scope,project,errors:[],records:[
    {...common,id:project,kind:"project",title:"Synthetic project "+n},...entries,
    {...common,id:"reply",kind:"comment",title:"Example comment",parent:"issue-0"},
    {...common,id:"change",kind:"history",title:"Example history",parent:"issue-0"},
  ],links:[link,link,{...link,to:"absent"},{...link,upstream:"another-workspace"},
    {...link,to:"change",approved:false},{...link,from:"issue-0",to:"change"}]};
}

// Synthetic operator attestation. Inputs contain no grants. Only the operator
// can write these rows after independently checking the audience and source.
export async function review(db:pg.ClientBase|pg.Pool,p:Project,person:string,destination=p.space) {
  const {archive:a} = await prepare(p);
  const authority = p.provider+":"+p.authority;
  await db.query(`insert into archive_authorities(authority,scope,company) values($1,$2,$3)
    on conflict do nothing`,[authority,p.scope,p.company]);
  await db.query(`insert into archive_reviews(company,space,authority,scope,upstream,digest,readers,verified,expires,active,initial)
    values($1,$2,$3,$4,$5,$6,$7,now(),now()+interval '1 hour',true,$8)`,
    [p.company,destination,authority,p.scope,a.upstream,a.digest,JSON.stringify([[person,"admin"]]),destination===p.space]);
  return a;
}
