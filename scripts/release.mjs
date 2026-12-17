import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const PACKAGE_FILES = [
  "package.json",
  "apps/web/package.json",
  "apps/worker/package.json",
  "packages/core/package.json",
  "packages/client/package.json",
];

const VERSION_MODULE = "packages/core/src/version.ts";

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

function usage() {
  console.error(
    [
      "Usage: node scripts/release.mjs <patch|minor|major|x.y.z> [--no-commit] [--no-tag] [--push] [--dry-run]",
      "",
      "Examples:",
      "  npm run version:patch",
      "  npm run version:minor",
      "  npm run version:major",
      "  npm run version:set -- 1.0.0",
      "  npm run version:patch -- --push",
    ].join("\n"),
  );
  process.exit(1);
}

function bumpVersion(current, target) {
  if (SEMVER_RE.test(target)) return target;
  const match = current.match(SEMVER_RE);
  if (!match) throw new Error(`Current version "${current}" is not valid semver`);
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (target === "patch") return `${major}.${minor}.${patch + 1}`;
  if (target === "minor") return `${major}.${minor + 1}.0`;
  if (target === "major") return `${major + 1}.0.0`;
  throw new Error(`Invalid bump target "${target}". Use patch, minor, major, or x.y.z.`);
}

function git(args, options = {}) {
  const envArgs = [];
  if (process.env.SSL_CERT_FILE && (args[0] === "push" || args[0] === "fetch")) {
    envArgs.push("-c", "http.sslBackend=openssl", "-c", `http.sslCAInfo=${process.env.SSL_CERT_FILE}`);
  }
  return execFileSync("git", [...envArgs, ...args], {
    cwd: root,
    stdio: options.capture ? ["ignore", "pipe", "pipe"] : "inherit",
    encoding: "utf8",
  });
}

const args = process.argv.slice(2);
const flags = new Set(args.filter((arg) => arg.startsWith("--")));
const positional = args.filter((arg) => !arg.startsWith("--"));
const target = positional[0];

if (!target || flags.has("--help") || flags.has("-h")) usage();

const dryRun = flags.has("--dry-run");
const noCommit = flags.has("--no-commit");
const noTag = flags.has("--no-tag") || noCommit;
const shouldPush = flags.has("--push");

const rootPkgPath = path.join(root, "package.json");
const rootPkg = JSON.parse(await readFile(rootPkgPath, "utf8"));
const currentVersion = String(rootPkg.version ?? "0.0.0");
const nextVersion = bumpVersion(currentVersion, target);
const tagName = `v${nextVersion}`;

console.log(`Version: ${currentVersion} -> ${nextVersion} (tag ${tagName})`);
if (dryRun) {
  console.log("Dry run — no files modified.");
  process.exit(0);
}

for (const rel of PACKAGE_FILES) {
  const full = path.join(root, rel);
  const raw = await readFile(full, "utf8");
  const pkg = JSON.parse(raw);
  pkg.version = nextVersion;
  for (const section of ["dependencies", "devDependencies"]) {
    for (const internal of ["@pm/core", "@pm/client"]) {
      if (pkg[section]?.[internal]) pkg[section][internal] = nextVersion;
    }
  }
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  await writeFile(full, `${JSON.stringify(pkg, null, 2).replace(/\n/g, eol)}${eol}`, "utf8");
  console.log(`Updated ${rel}`);
}

const versionModulePath = path.join(root, VERSION_MODULE);
await writeFile(
  versionModulePath,
  `/** Single source of truth for the deployed application version. Updated by scripts/release.mjs. */\nexport const APP_VERSION = "${nextVersion}";\n`,
  "utf8",
);
console.log(`Updated ${VERSION_MODULE}`);

if (!noCommit) {
  git(["add", ...PACKAGE_FILES, VERSION_MODULE]);
  git(["commit", "-m", `chore(release): ${tagName}`]);
}

if (!noTag) {
  const existing = git(["tag", "-l", tagName], { capture: true }).trim();
  if (existing === tagName) {
    console.log(`Tag ${tagName} already exists locally; skipping tag creation.`);
  } else {
    git(["tag", "-a", tagName, "-m", `Release ${tagName}`]);
    console.log(`Created git tag ${tagName}`);
  }
}

if (shouldPush) {
  git(["push", "origin", "HEAD"]);
  if (!noTag) git(["push", "origin", tagName]);
  console.log(`Pushed branch and tag ${tagName} to origin.`);
} else {
  console.log(`\nNext: git push origin main && git push origin ${tagName}`);
}
