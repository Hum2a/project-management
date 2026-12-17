import { execFileSync } from "node:child_process";

const KEEP = "main";

const args = new Set(process.argv.slice(2));
const dryRun = args.has("--dry-run");
const mergedOnly = args.has("--merged-only");

function git(...gitArgs) {
  return execFileSync("git", gitArgs, { encoding: "utf8" }).trim();
}

const current = git("branch", "--show-current");
if (current !== KEEP) {
  console.log(`Switching from ${current || "(detached HEAD)"} to ${KEEP}...`);
  if (!dryRun) execFileSync("git", ["checkout", KEEP], { stdio: "inherit" });
}

const branches = git("branch", "--format=%(refname:short)")
  .split("\n")
  .map((b) => b.trim())
  .filter((b) => b && b !== KEEP);

if (branches.length === 0) {
  console.log(`No local branches to delete besides ${KEEP}.`);
  process.exit(0);
}

const flag = mergedOnly ? "-d" : "-D";
let deleted = 0;
const skipped = [];

for (const branch of branches) {
  if (dryRun) {
    console.log(`[dry-run] would delete ${branch}`);
    continue;
  }
  try {
    execFileSync("git", ["branch", flag, branch], { stdio: "pipe" });
    console.log(`Deleted ${branch}`);
    deleted++;
  } catch {
    skipped.push(branch);
  }
}

if (!dryRun) {
  console.log(`\nDeleted ${deleted} branch(es).`);
  if (skipped.length) {
    console.log(`Skipped ${skipped.length} unmerged branch(es): ${skipped.join(", ")}`);
  }
}
