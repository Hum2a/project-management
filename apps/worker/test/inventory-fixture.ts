import { checksum } from "../src/private/archive.ts";
import { observationDigest, type Decision, type Page, type ReadPage, type Review, type Target } from "../src/private/inventory.ts";
import { sourceKey, type Source } from "../src/private/stage-projects.ts";

const id=(n:number)=>"00000000-0000-4000-8000-"+n.toString().padStart(12,"0");

function source(n:number):Source {
  if (n%3===0) {
    const authority=String(920000000+n);
    return {provider:"github",authority,project:"repository:"+authority,scope:"example-fixture/repo-"+n};
  }
  if (n%3===1) return {provider:"linear",authority:id(11),project:id(10000+n),scope:"fixture-team"};
  return {provider:"native",authority:id(12),project:"projects:project:example-"+n,scope:id(12)};
}

// Synthetic generator emulates two independent inputs. Freeze the decisions
// before tests inject changes in the paged observation stream.
export async function inventoryFixture(company=id(1),spaces=[id(2)],owner="fixture-user",count=3) {
  const targets:Target[]=[];
  const pages=new Map<string,Page[]>();
  for (let n=0;n<count;n++) {
    const s=source(n), upstream=sourceKey(s), snapshot="freeze-"+n;
    const github=s.provider==="github", linear=s.provider==="linear";
    const number=70000+n;
    const issue=github?"issue:"+number:linear?id(number):"projects:PRJ-"+number;
    const original=github?"https://github.com/"+s.scope+"/issues/1":
      linear?"https://linear.app/"+s.scope+"/issue/DEMO-"+number:"/issues/PRJ-"+number;
    const text={upstream,created:"2025-01-01T12:00:00.000Z",body:"Synthetic reviewed text"};
    const rows=[
      {...text,kind:"project",id:s.project,title:"Same label"},
      {...text,kind:"issue",id:issue,parent:s.project,title:"Sample item"},
      {...text,kind:"history",id:github?"history:"+number:linear?id(number+10000):"projects:event:"+id(number),
        parent:issue,title:"Example edit"},
      {upstream,kind:"issue",id:github?"issue:"+(number+10000):linear?id(number+20000):"projects:PRJ-"+(number+10000)},
      ...["attachment","assignment","link"].map(kind=>({upstream,kind,id:kind+"-"+n})),
    ];
    const items=rows.map((row,i)=>({row,revision:"rev-"+i,original:i===1?original:null}));
    const decisions:Decision[]=await Promise.all(items.map(async (item,i)=>({
      id:item.row.id,revision:item.revision,digest:await observationDigest(item),
      disposition:i<3?"curated":i===3?(n%2?"exclude":"restricted"):"unsupported",
    })));
    targets.push({source:structuredClone(s),intent:"review",space:spaces[n%spaces.length]!,snapshot,decisions,
      audience:{readers:[[owner,"admin"]],agentGrants:0}});
    const base={source:s,snapshot,total:items.length,errors:[]};
    pages.set(upstream,[
      {...base,cursor:null,next:"second",hasMore:true,items:items.slice(0,2)},
      {...base,cursor:"second",next:null,hasMore:false,items:items.slice(2)},
    ]);
  }
  targets.push({source:source(count),space:spaces[0]!,intent:"tentative"},
    {source:source(count+1),space:spaces[0]!,intent:"classification-only"});
  const review:Review={company,owner,targets};
  const read:ReadPage=async (s,cursor)=>{
    const page=pages.get(sourceKey(s))?.find(p=>p.cursor===cursor);
    if (!page) throw Error("No generated page");
    return structuredClone(page);
  };
  return {review,read,pages,pinned:await checksum(review)};
}
