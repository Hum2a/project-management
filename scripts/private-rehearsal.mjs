// No external database URL accepted. A fresh, password-protected loopback cluster
// lives only for this process. Run with local initdb and pg_ctl on PATH.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";

const root = mkdtempSync(join(tmpdir(),"projects-rehearsal-"));
const data = join(root,"data");
const pass = join(root,"password");
const env = Object.fromEntries(Object.entries(process.env).filter(([key])=>
  !/^(PG|PM_TEST_|PM_STAGE_|PRIVATE_|DATABASE_URL|NEON_|NODE_OPTIONS)/.test(key)));
const listener = createServer();
await new Promise((resolve,reject)=>listener.once("error",reject).listen(0,"127.0.0.1",resolve));
const {port} = listener.address();
await new Promise(resolve=>listener.close(resolve));
const url = (name,password,database="pm_rehearsal") =>
  `postgresql://${name}:${password}@127.0.0.1:${port}/${database}`;
const admin = crypto.randomUUID();
function tool(cmd,...args) {
  execFileSync(cmd,args,{env,stdio:["ignore","ignore","inherit"]});
}
function run(...args) {
  if (spawnSync("npm",args,{env,stdio:"inherit"}).status!==0) throw Error("Rehearsal step failed");
}
let started = false;
try {
  writeFileSync(pass,admin,{mode:0o600});
  tool("initdb","-D",data,"-U","postgres","-A","scram-sha-256","--pwfile="+pass,"--no-locale","-E","UTF8");
  tool("pg_ctl","-D",data,"-l",join(root,"postgres.log"),"-o",`-h 127.0.0.1 -p ${port} -k ''`,"-w","start");
  started = true;
  const setup = new pg.Client(url("postgres",admin,"postgres"));
  await setup.connect();
  try {
    await setup.query("create database pm_rehearsal");
    await setup.query("create database pm_public_fixture");
    for (const role of ["runtime","import","job"]) {
      const password = crypto.randomUUID();
      await setup.query(`create role pm_${role} login password '${password}'`);
      env["PM_TEST_"+role.toUpperCase()] = url("pm_"+role,password);
    }
  } finally { await setup.end(); }
  env.PM_TEST_OPERATOR = url("postgres",admin);
  env.DATABASE_URL = url("postgres",admin,"pm_public_fixture");
  const db = new pg.Client(env.PM_TEST_OPERATOR);
  await db.connect();
  try {
    await db.query("begin");
    for (const file of ["001-auth","002-spaces","003-projections","004-lifecycle","005-project-moves","006-archive","007-friends"]) {
      await db.query(readFileSync("apps/worker/private-db/"+file+".sql","utf8"));
    }
    await db.query("commit");
  } finally { await db.end(); }
  run("run","db:migrate");
  run("run","db:seed");
  run("run","test","-w","@pm/worker","--","private","--no-file-parallelism");
  if (process.argv.includes("--browser")) {
    run("run","build");
    run("run","test:e2e","-w","@pm/web","--","private.spec.ts");
  }
} finally {
  if (started) tool("pg_ctl","-D",data,"-m","fast","-w","stop");
  rmSync(root,{recursive:true,force:true});
}
