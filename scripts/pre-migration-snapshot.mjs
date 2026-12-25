import { spawn } from "node:child_process";
import { chmod, mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const BUCKET = "project-management-archive";
// Raw webhook payloads and the AI cache are about 75% of the database. Neon
// meters data sent, so a dump carries their schema but not their rows.
export const SNAPSHOT_EXCLUDED_DATA = ["public.webhook_receipts", "public.ai_cache"];
const MIGRATIONS = new URL("../apps/worker/migrations/", import.meta.url);
const PGDG_KEY = "https://www.postgresql.org/media/keys/ACCC4CF8.asc";

function spawned(command, args, { env = {}, input, cwd } = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { env: { ...process.env, ...env }, cwd, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const append = (target, chunk) => (target.length > 2_000_000 ? target : target + chunk);
    child.stdout.on("data", (chunk) => { stdout = append(stdout, chunk.toString()); });
    child.stderr.on("data", (chunk) => { stderr = append(stderr, chunk.toString()); });
    child.on("error", (error) => resolve({ ok: false, code: null, stdout, stderr: error.message }));
    child.on("close", (code) => resolve({ ok: code === 0, code: code ?? 1, stdout, stderr }));
    child.stdin.end(input ?? "");
  });
}

function redact(text, secrets) {
  let result = String(text ?? "");
  for (const secret of secrets) {
    if (!secret || secret.length < 4) continue;
    result = result.replaceAll(secret, "[redacted]");
    const decoded = (() => { try { return decodeURIComponent(secret); } catch { return secret; } })();
    if (decoded.length >= 4) result = result.replaceAll(decoded, "[redacted]");
    if (decodeURIComponent(encodeURIComponent(secret)) !== secret) result = result.replaceAll(encodeURIComponent(secret), "[redacted]");
  }
  return result;
}

export function parseDatabaseUrl(databaseUrl) {
  const url = new URL(databaseUrl);
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") throw new Error("unsupported database URL");
  const env = {
    PGHOST: url.hostname,
    PGPORT: url.port || "5432",
    PGUSER: decodeURIComponent(url.username),
    PGDATABASE: decodeURIComponent(url.pathname.replace(/^\//, "")),
  };
  if (url.password) env.PGPASSWORD = decodeURIComponent(url.password);
  for (const key of ["sslmode", "sslrootcert", "sslcert", "sslkey"]) {
    const value = url.searchParams.get(key);
    if (value) env[`PG${key.toUpperCase()}`] = value;
  }
  return env;
}

export function serverMajor(value) {
  const number = Number(String(value ?? "").replace(/[^\d]/g, ""));
  return Number.isInteger(number) && number >= 100000 ? Math.floor(number / 10000) : null;
}

export function pgDumpMajor(versionText) {
  const match = /(\d+)(?:\.\d+)+/.exec(String(versionText ?? ""));
  return match ? Number(match[1]) : null;
}

function versionedClientPath(major, tool) {
  return `/usr/lib/postgresql/${major}/bin/${tool}`;
}

function codenameFromOsRelease(source) {
  const match = /^VERSION_CODENAME="?([a-z0-9-]+)"?$/m.exec(String(source ?? ""));
  return match?.[1] ?? null;
}

export function createDefaultDeps() {
  return {
    platform: process.platform,
    env: process.env,
    now: () => new Date(),
    run: spawned,
    probeServerMajor: async (databaseUrl) => {
      const { neon } = await import("@neondatabase/serverless");
      const local = /^postgres(ql)?:\/\//i.test(databaseUrl) && !databaseUrl.includes("neon.tech");
      if (local) {
        const client = new pg.Client({ connectionString: databaseUrl });
        await client.connect();
        try {
          const result = await client.query("SELECT current_setting('server_version_num') AS version");
          return serverMajor(result.rows[0]?.version);
        } finally {
          await client.end().catch(() => undefined);
        }
      }
      const sql = neon(databaseUrl);
      const rows = await sql`SELECT current_setting('server_version_num') AS version`;
      return serverMajor(rows[0]?.version);
    },
    pendingMigrations: async (databaseUrl) => {
      const files = (await readdir(fileURLToPath(MIGRATIONS))).filter((name) => name.endsWith(".sql"));
      const { neon } = await import("@neondatabase/serverless");
      const rows = await neon(databaseUrl)`SELECT id FROM public.schema_migrations`;
      const applied = new Set(rows.map((row) => String(row.id)));
      return files.filter((name) => !applied.has(name)).length;
    },
    readFile: (file) => readFile(file, "utf8"),
    fetchText: async (url) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.text();
    },
    fetch: (url, init) => fetch(url, init),
    mkdtemp: (prefix) => mkdtemp(prefix),
    chmod,
    stat,
    rm,
  };
}

async function ensurePgDump(major, deps, log) {
  const check = async (tool, pathOrCommand) => {
    const result = await deps.run(pathOrCommand, ["--version"]);
    if (result.ok && pgDumpMajor(result.stdout) === major) return true;
    return false;
  };
  if (await check("pg_dump", "pg_dump")) {
    return { pgDump: "pg_dump", pgRestore: "pg_restore" };
  }
  const versionedDump = versionedClientPath(major, "pg_dump");
  const versionedRestore = versionedClientPath(major, "pg_restore");
  if (await check("pg_dump", versionedDump)) return { pgDump: versionedDump, pgRestore: versionedRestore };
  if (deps.platform !== "linux") return null;

  let codename = null;
  try { codename = codenameFromOsRelease(await deps.readFile("/etc/os-release")); } catch { /* fail below */ }
  if (!codename) return null;
  const sudo = (command, args, options) => deps.run("sudo", [command, ...args], options);
  try {
    log(`Installing PostgreSQL ${major} client from PGDG for the pre-migration dump...`);
    const key = await deps.fetchText(PGDG_KEY);
    await sudo("install", ["-d", "/usr/share/postgresql-common/pgdg"]);
    await sudo("tee", ["/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc"], { input: key });
    await sudo("tee", ["/etc/apt/sources.list.d/pgdg.list"], {
      input: `deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt ${codename}-pgdg main\n`,
    });
    const update = await deps.run("sudo", ["apt-get", "update", "-qq"]);
    if (!update.ok) return null;
    const install = await deps.run("sudo", ["apt-get", "install", "-y", "-qq", `postgresql-client-${major}`]);
    if (!install.ok) return null;
  } catch {
    return null;
  }
  if (await check("pg_dump", versionedDump)) return { pgDump: versionedDump, pgRestore: versionedRestore };
  return null;
}

function summary(stderr, secrets) {
  const text = redact(String(stderr ?? "").trim().replace(/\s+/g, " "), secrets);
  return text.length > 400 ? text.slice(0, 400) + "…" : text;
}

/** Create or verify the pre-migration backup and upload it to private R2.
 * All failures after the Neon branch path warn and continue with the approved
 * atomic migration path (PRJ-749); secrets never enter logs or command args. */
export async function runPreMigrationSnapshot(options = {}) {
  const deps = { ...createDefaultDeps(), ...(options.deps ?? {}) };
  const env = options.env ?? deps.env;
  const verify = Boolean(options.verify);
  const log = options.log ?? ((line) => console.log(line));
  const warning = (message) => log(`::warning::${message}`);
  const databaseUrl = env.DATABASE_URL ?? "";
  const secrets = [databaseUrl, (() => { try { return new URL(databaseUrl).password; } catch { return ""; } })()];
  const stamp = deps.now().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const name = `pre-deploy-${stamp}`;

  if (!verify && env.NEON_API_KEY && env.NEON_PROJECT_ID) {
    let response;
    try {
      response = await deps.fetch(`https://console.neon.tech/api/v2/projects/${encodeURIComponent(env.NEON_PROJECT_ID)}/branches`, {
        method: "POST",
        headers: { authorization: `Bearer ${env.NEON_API_KEY}`, "content-type": "application/json" },
        body: JSON.stringify({ branch: { name } }),
      });
    } catch (error) {
      log(`Neon branch ${name} request failed: ${summary(error instanceof Error ? error.message : String(error), secrets)}`);
      return { status: "neon_failed", exitCode: 1 };
    }
    log(`Neon branch ${name} -> HTTP ${response.status}`);
    if (response.status !== 201) return { status: "neon_failed", exitCode: 1 };
    return { status: "neon_branch", branch: name, exitCode: 0 };
  }

  if (!databaseUrl) {
    warning("DATABASE_URL not set; skipping pre-migration snapshot");
    return { status: "skipped", exitCode: 0 };
  }

  // Nothing to migrate means nothing to snapshot. If the check fails, take the snapshot.
  if (!verify && deps.pendingMigrations) {
    const pending = await deps.pendingMigrations(databaseUrl).catch(() => null);
    if (pending === 0) {
      log("No pending migrations; skipping the pre-migration snapshot");
      return { status: "no_migrations", exitCode: 0 };
    }
  }

  let major;
  try {
    major = await deps.probeServerMajor(databaseUrl);
  } catch (error) {
    warning(`could not determine PostgreSQL server version for pre-migration snapshot (${summary(error instanceof Error ? error.message : String(error), secrets)}); continuing with atomic migrations (PRJ-749)`);
    return { status: "probe_failed", exitCode: 0 };
  }
  if (!major) {
    warning("could not determine PostgreSQL server version for pre-migration snapshot; continuing with atomic migrations (PRJ-749)");
    return { status: "probe_failed", exitCode: 0 };
  }

  let clients = null;
  try {
    clients = await ensurePgDump(major, deps, log);
  } catch (error) {
    log(`PostgreSQL ${major} client setup failed: ${summary(error instanceof Error ? error.message : String(error), secrets)}`);
  }
  if (!clients) {
    warning(`no PostgreSQL ${major}-compatible pg_dump available for the pre-migration snapshot; continuing with atomic migrations (PRJ-749)`);
    return { status: "client_unavailable", major, exitCode: 0 };
  }

  let directory = null;
  try {
    directory = await deps.mkdtemp(path.join(tmpdir(), "pm-pre-migration-"));
    const dumpPath = path.join(directory, `${name}.dump`);
    const pgEnv = parseDatabaseUrl(databaseUrl);
    const dump = await deps.run(clients.pgDump, [
      "--format=custom", "--no-owner", "--no-acl",
      ...SNAPSHOT_EXCLUDED_DATA.map((table) => `--exclude-table-data=${table}`),
      "--file", dumpPath,
    ], { env: pgEnv });
    if (!dump.ok) {
      warning(`pg_dump ${major} failed; continuing with atomic migrations (PRJ-749)${dump.stderr ? `: ${summary(dump.stderr, secrets)}` : ""}`);
      return { status: "dump_failed", major, exitCode: 0 };
    }
    await deps.chmod(dumpPath, 0o600);
    const file = await deps.stat(dumpPath);
    if (!file.isFile() || file.size <= 0) {
      warning("pg_dump created no usable archive; continuing with atomic migrations (PRJ-749)");
      return { status: "dump_failed", major, exitCode: 0 };
    }
    const readback = await deps.run(clients.pgRestore, ["--list", dumpPath]);
    const entries = readback.ok ? readback.stdout.split(/\r?\n/).filter((line) => line.trim() && !line.trim().startsWith(";")).length : 0;
    if (!readback.ok || entries === 0) {
      warning(`pg_dump archive could not be read back; continuing with atomic migrations (PRJ-749)${readback.stderr ? `: ${summary(readback.stderr, secrets)}` : ""}`);
      return { status: "readback_failed", major, exitCode: 0 };
    }
    log(`Pre-migration pg_dump created and verified: ${name}.dump (${file.size} bytes, ${entries} entries, PostgreSQL client ${major})`);
    if (verify) {
      log("Verification mode: archive readback passed; upload skipped");
      return { status: "verified", major, bytes: file.size, entries, exitCode: 0 };
    }
    const key = `pre-migration/${name}-${String(env.GITHUB_SHA ?? "local").slice(0, 7)}.dump`;
    const upload = await deps.run("npx", ["wrangler", "r2", "object", "put", `${BUCKET}/${key}`, "--file", dumpPath, "--remote"], {
      env: {
        CLOUDFLARE_API_TOKEN: env.CLOUDFLARE_API_TOKEN ?? "",
        CLOUDFLARE_ACCOUNT_ID: env.CLOUDFLARE_ACCOUNT_ID ?? "",
      },
    });
    if (!upload.ok) {
      warning(`Could not upload ${key} to R2; continuing with atomic migrations (PRJ-749)`);
      return { status: "upload_failed", major, exitCode: 0 };
    }
    log(`Uploaded pre-migration snapshot to R2: ${BUCKET}/${key}`);
    return { status: "uploaded", major, key, bytes: file.size, entries, exitCode: 0 };
  } catch (error) {
    warning(`pre-migration snapshot error (${summary(error instanceof Error ? error.message : String(error), secrets)}); continuing with atomic migrations (PRJ-749)`);
    return { status: "error", major, exitCode: 0 };
  } finally {
    if (directory) await deps.rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const result = await runPreMigrationSnapshot({ verify: process.argv.includes("--verify") });
  process.exit(result.exitCode ?? 0);
}
