/**
 * HTTP routes for the Credential Vault (PRJ-2545..PRJ-2559).
 *
 * Security rules:
 * - Owner session (`owner`/`admin`) or `ADMIN_TOKEN`: full access.
 * - Agent / MCP principal: DENY BY DEFAULT. Access to any key requires an active
 *   per-key, per-agent grant in `secret_grants` with the matching capability.
 * - Owner-only admin endpoints (create, delete, grants, audit, inventory, export,
 *   restore, rewrap, systems) return 403 for non-owner agents.
 * - Decrypted values ALWAYS return `Cache-Control: private, no-store, max-age=0`.
 */
import type { Hono } from "hono";
import {
  SECRET_LIMITS,
  isSecretCategory,
  isSecretEnvironment,
  isVaultExportBundle,
  parseEnvBulkInput,
  parseGrantCreate,
  parseSecretCreate,
  parseSecretInventoryInput,
  parseSecretListQuery,
  parseSecretPatch,
  parseVaultSystemInput,
  type SecretCreateDraft,
} from "@pm/core";
import { adminRequest, principalOf, sessionPrincipal, type Principal } from "./accounts/session.ts";
import { getSql } from "./db.ts";
import type { Env } from "./env.ts";
import { limited, readJsonObject, serverError } from "./http.ts";
import { hashClientIp, secretsEncryptionConfigured } from "./secrets-crypto.ts";
import {
  SecretVaultError,
  bulkImportSecrets,
  createSecret,
  createSecretGrant,
  deleteSecret,
  exportVaultEncrypted,
  getSecretMetadata,
  getVaultHealth,
  importSecretInventory,
  listSecretAuditLog,
  listSecretGrants,
  listSecretVersions,
  listSecrets,
  listVaultSystems,
  readSecretValue,
  recordSecretAudit,
  restoreVaultEncrypted,
  revokeSecret,
  revokeSecretGrant,
  rewrapAllSecretDeks,
  updateSecret,
  upsertVaultSystem,
  type SecretActor,
} from "./secrets.ts";

const NO_STORE = {
  "cache-control": "private, no-store, max-age=0",
  pragma: "no-cache",
  "x-content-type-options": "nosniff",
};

async function resolveVaultActor(request: Request, env: Env): Promise<SecretActor | null> {
  const ipHash = await hashClientIp(request);
  const via: "web" | "api" | "mcp" = request.headers.get("x-projects-origin") === "mcp" ? "mcp" : "api";

  if (adminRequest(request, env)) {
    return { type: "admin", id: "admin", via, ipHash, isOwner: true };
  }

  const principal: Principal | null = principalOf(request) ?? await sessionPrincipal(request, env);
  if (!principal) return null;

  if (principal.kind === "session") {
    if (principal.role === "owner" || principal.role === "admin") {
      return { type: "session", id: principal.email || principal.userId, via: "web", ipHash, isOwner: true };
    }
    return null;
  }

  if (principal.kind === "mcp") {
    const isAdminCap = principal.capabilities.includes("super_admin");
    return { type: "mcp", id: principal.agent, via: "mcp", ipHash, isOwner: isAdminCap };
  }

  return null;
}

function setNoStore(headers: Headers): void {
  for (const [k, v] of Object.entries(NO_STORE)) headers.set(k, v);
}

export function registerSecretRoutes(app: Hono<{ Bindings: Env }>): void {
  // Vault health check (synthetic probe only — zero secret values)
  app.get("/api/secrets/health", async (c) => {
    setNoStore(c.res.headers);
    const actor = await resolveVaultActor(c.req.raw, c.env);
    if (!actor) return c.json({ error: "unauthorized" }, 401);
    if (!actor.isOwner) return c.json({ error: "forbidden: owner only" }, 403);
    if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
    try {
      return c.json(await getVaultHealth(getSql(c.env.DATABASE_URL), c.env));
    } catch (error) {
      return serverError(c, error);
    }
  });

  // Systems catalogue (seeded lazily)
  app.get("/api/secrets/systems", async (c) => {
    setNoStore(c.res.headers);
    const actor = await resolveVaultActor(c.req.raw, c.env);
    if (!actor) return c.json({ error: "unauthorized" }, 401);
    if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
    try {
      return c.json({ systems: await listVaultSystems(getSql(c.env.DATABASE_URL)) });
    } catch (error) {
      return serverError(c, error);
    }
  });

  app.post("/api/secrets/systems", async (c) => {
    setNoStore(c.res.headers);
    const actor = await resolveVaultActor(c.req.raw, c.env);
    if (!actor) return c.json({ error: "unauthorized" }, 401);
    if (!actor.isOwner) return c.json({ error: "forbidden: owner only" }, 403);
    if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
    const body = await readJsonObject(c.req.raw, 16_000);
    if (!body.ok) return c.json({ error: body.error }, body.status ?? 400);
    const parsed = parseVaultSystemInput(body.value);
    if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
    try {
      const system = await upsertVaultSystem(getSql(c.env.DATABASE_URL), parsed.value);
      return c.json({ system }, 201);
    } catch (error) {
      return serverError(c, error);
    }
  });

  // List all grants (owner only)
  app.get("/api/secrets/grants", async (c) => {
    setNoStore(c.res.headers);
    const actor = await resolveVaultActor(c.req.raw, c.env);
    if (!actor) return c.json({ error: "unauthorized" }, 401);
    if (!actor.isOwner) return c.json({ error: "forbidden: owner only" }, 403);
    if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
    try {
      const q = c.req.query();
      const grants = await listSecretGrants(getSql(c.env.DATABASE_URL), {
        secretKey: q.key,
        agentKey: q.agent,
      });
      return c.json({ grants });
    } catch (error) {
      return serverError(c, error);
    }
  });

  // List / search metadata index (owner sees all; agent sees only granted keys or 403)
  app.get("/api/secrets", async (c) => {
    setNoStore(c.res.headers);
    const actor = await resolveVaultActor(c.req.raw, c.env);
    if (!actor) return c.json({ error: "unauthorized" }, 401);
    if (await limited(c.req.raw, c.env, "secrets-read", 120)) return c.json({ error: "rate limited" }, 429);
    if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
    try {
      const sql = getSql(c.env.DATABASE_URL);
      const result = await listSecrets(sql, parseSecretListQuery(c.req.query()), actor);
      const ifNoneMatch = c.req.header("if-none-match");
      if (actor.isOwner && ifNoneMatch && ifNoneMatch === result.etag) {
        return new Response(null, { status: 304, headers: { etag: result.etag, ...NO_STORE } });
      }
      if (actor.isOwner) c.header("etag", result.etag);
      return c.json({
        configured: secretsEncryptionConfigured(c.env),
        total: result.total,
        limit: result.limit,
        offset: result.offset,
        facets: result.facets,
        secrets: result.secrets,
      });
    } catch (error) {
      if (error instanceof SecretVaultError) return c.json({ error: error.message }, error.status);
      return serverError(c, error);
    }
  });

  // Create a secret (owner only)
  app.post("/api/secrets", async (c) => {
    setNoStore(c.res.headers);
    const actor = await resolveVaultActor(c.req.raw, c.env);
    if (!actor) return c.json({ error: "unauthorized" }, 401);
    if (!actor.isOwner) return c.json({ error: "forbidden: owner only" }, 403);
    if (await limited(c.req.raw, c.env, "secrets-write", 60)) return c.json({ error: "rate limited" }, 429);
    if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
    const body = await readJsonObject(c.req.raw, 96_000);
    if (!body.ok) return c.json({ error: body.error }, body.status ?? 400);
    const parsed = parseSecretCreate(body.value);
    if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
    if (parsed.value.valueStatus === "stored" && !secretsEncryptionConfigured(c.env)) {
      return c.json({ error: "SECRETS_ENCRYPTION_KEY or TOKEN_ENCRYPTION_KEY is not configured" }, 503);
    }
    try {
      const created = await createSecret(getSql(c.env.DATABASE_URL), c.env, parsed.value, actor);
      return c.json({ secret: created }, 201);
    } catch (error) {
      if (error instanceof SecretVaultError) return c.json({ error: error.message }, error.status);
      return serverError(c, error);
    }
  });

  // Bulk import from .env text or JSON entries (owner only)
  app.post("/api/secrets/import", async (c) => {
    setNoStore(c.res.headers);
    const actor = await resolveVaultActor(c.req.raw, c.env);
    if (!actor) return c.json({ error: "unauthorized" }, 401);
    if (!actor.isOwner) return c.json({ error: "forbidden: owner only" }, 403);
    if (await limited(c.req.raw, c.env, "secrets-import", 20)) return c.json({ error: "rate limited" }, 429);
    if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
    if (!secretsEncryptionConfigured(c.env)) {
      return c.json({ error: "SECRETS_ENCRYPTION_KEY or TOKEN_ENCRYPTION_KEY is not configured" }, 503);
    }
    const body = await readJsonObject(c.req.raw, 256_000);
    if (!body.ok) return c.json({ error: body.error }, body.status ?? 400);

    const payload = body.value as Record<string, unknown>;
    const mode: "skip" | "overwrite" = payload.mode === "overwrite" ? "overwrite" : "skip";
    const defaultCategory = isSecretCategory(payload.category) ? payload.category : "env";
    const defaultEnv = isSecretEnvironment(payload.environment) ? payload.environment : "shared";
    const defaultSystem = typeof payload.systemSlug === "string" ? payload.systemSlug : undefined;
    const defaultService = typeof payload.service === "string" && payload.service.trim() ? payload.service.trim().slice(0, 80) : null;
    const defaultProject = typeof payload.projectSlug === "string" && payload.projectSlug.trim() ? payload.projectSlug.trim().slice(0, 80) : null;
    const defaultTags = Array.isArray(payload.tags) ? payload.tags.filter((t): t is string => typeof t === "string") : [];

    const entries: SecretCreateDraft[] = [];
    const errors: { line: number; reason: string }[] = [];

    if (typeof payload.envText === "string") {
      const parsed = parseEnvBulkInput(payload.envText, {
        category: defaultCategory,
        systemSlug: defaultSystem,
        environment: defaultEnv,
        service: defaultService,
        projectSlug: defaultProject,
        tags: defaultTags,
      });
      entries.push(...parsed.entries);
      errors.push(...parsed.errors);
    } else if (Array.isArray(payload.entries)) {
      for (let i = 0; i < Math.min(payload.entries.length, SECRET_LIMITS.maxBulkEntries); i += 1) {
        const raw = payload.entries[i];
        const parsed = parseSecretCreate(
          raw && typeof raw === "object"
            ? { category: defaultCategory, systemSlug: defaultSystem, environment: defaultEnv, service: defaultService, projectSlug: defaultProject, tags: defaultTags, ...raw }
            : raw,
        );
        if (parsed.ok) entries.push(parsed.value);
        else errors.push({ line: i + 1, reason: parsed.error });
      }
    } else {
      return c.json({ error: "Provide either envText (string) or entries (array)" }, 400);
    }

    if (entries.length === 0) return c.json({ error: "No valid secrets to import", errors }, 400);

    try {
      const result = await bulkImportSecrets(getSql(c.env.DATABASE_URL), c.env, entries, mode, actor);
      return c.json({ ...result, errors });
    } catch (error) {
      if (error instanceof SecretVaultError) return c.json({ error: error.message }, error.status);
      return serverError(c, error);
    }
  });

  // Inventory import — secret NAMES ONLY (PRJ-2555)
  app.post("/api/secrets/inventory", async (c) => {
    setNoStore(c.res.headers);
    const actor = await resolveVaultActor(c.req.raw, c.env);
    if (!actor) return c.json({ error: "unauthorized" }, 401);
    if (!actor.isOwner) return c.json({ error: "forbidden: owner only" }, 403);
    if (await limited(c.req.raw, c.env, "secrets-inventory", 20)) return c.json({ error: "rate limited" }, 429);
    if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
    const body = await readJsonObject(c.req.raw, 64_000);
    if (!body.ok) return c.json({ error: body.error }, body.status ?? 400);
    const parsed = parseSecretInventoryInput(body.value);
    if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
    try {
      const result = await importSecretInventory(getSql(c.env.DATABASE_URL), c.env, parsed.value, actor);
      return c.json({ ...result, errors: parsed.value.errors }, 201);
    } catch (error) {
      if (error instanceof SecretVaultError) return c.json({ error: error.message }, error.status);
      return serverError(c, error);
    }
  });

  // Re-wrap all DEKs under active master KEK (PRJ-2547)
  app.post("/api/secrets/rewrap", async (c) => {
    setNoStore(c.res.headers);
    const actor = await resolveVaultActor(c.req.raw, c.env);
    if (!actor) return c.json({ error: "unauthorized" }, 401);
    if (!actor.isOwner) return c.json({ error: "forbidden: owner only" }, 403);
    if (await limited(c.req.raw, c.env, "secrets-rewrap", 5)) return c.json({ error: "rate limited" }, 429);
    if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
    if (!secretsEncryptionConfigured(c.env)) return c.json({ error: "encryption key not configured" }, 503);
    try {
      return c.json(await rewrapAllSecretDeks(getSql(c.env.DATABASE_URL), c.env, actor));
    } catch (error) {
      return serverError(c, error);
    }
  });

  // Encrypted backup export (PRJ-2556)
  app.post("/api/secrets/export", async (c) => {
    setNoStore(c.res.headers);
    const actor = await resolveVaultActor(c.req.raw, c.env);
    if (!actor) return c.json({ error: "unauthorized" }, 401);
    if (!actor.isOwner) return c.json({ error: "forbidden: owner only" }, 403);
    if (await limited(c.req.raw, c.env, "secrets-export", 5)) return c.json({ error: "rate limited" }, 429);
    if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
    if (!secretsEncryptionConfigured(c.env)) return c.json({ error: "encryption key not configured" }, 503);
    const body = await readJsonObject(c.req.raw, 8_000);
    if (!body.ok) return c.json({ error: body.error }, body.status ?? 400);
    const passphrase = typeof body.value.passphrase === "string" ? body.value.passphrase : "";
    if (passphrase.length < SECRET_LIMITS.minExportPassphraseLength) {
      return c.json({ error: `passphrase must be at least ${SECRET_LIMITS.minExportPassphraseLength} characters` }, 400);
    }
    try {
      const bundle = await exportVaultEncrypted(getSql(c.env.DATABASE_URL), c.env, passphrase, actor);
      return c.json({ bundle });
    } catch (error) {
      return serverError(c, error);
    }
  });

  // Restore from encrypted backup bundle (PRJ-2556)
  app.post("/api/secrets/restore", async (c) => {
    setNoStore(c.res.headers);
    const actor = await resolveVaultActor(c.req.raw, c.env);
    if (!actor) return c.json({ error: "unauthorized" }, 401);
    if (!actor.isOwner) return c.json({ error: "forbidden: owner only" }, 403);
    if (await limited(c.req.raw, c.env, "secrets-restore", 5)) return c.json({ error: "rate limited" }, 429);
    if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
    if (!secretsEncryptionConfigured(c.env)) return c.json({ error: "encryption key not configured" }, 503);
    const body = await readJsonObject(c.req.raw, 512_000);
    if (!body.ok) return c.json({ error: body.error }, body.status ?? 400);
    const passphrase = typeof body.value.passphrase === "string" ? body.value.passphrase : "";
    if (passphrase.length < SECRET_LIMITS.minExportPassphraseLength) {
      return c.json({ error: `passphrase must be at least ${SECRET_LIMITS.minExportPassphraseLength} characters` }, 400);
    }
    if (!isVaultExportBundle(body.value.bundle)) {
      return c.json({ error: "Invalid vault export bundle format" }, 400);
    }
    const mode: "skip" | "overwrite" = body.value.mode === "overwrite" ? "overwrite" : "skip";
    const dryRun = body.value.dryRun === true;
    try {
      const res = await restoreVaultEncrypted(getSql(c.env.DATABASE_URL), c.env, passphrase, body.value.bundle, { mode, dryRun }, actor);
      return c.json(res);
    } catch (error) {
      if (error instanceof Error && /decrypt|operation|invalid/i.test(error.message)) {
        return c.json({ error: "Failed to decrypt export bundle (wrong passphrase or corrupted file)" }, 400);
      }
      return serverError(c, error);
    }
  });

  // Paginated append-only audit log (owner only)
  app.get("/api/secrets/audit", async (c) => {
    setNoStore(c.res.headers);
    const actor = await resolveVaultActor(c.req.raw, c.env);
    if (!actor) return c.json({ error: "unauthorized" }, 401);
    if (!actor.isOwner) return c.json({ error: "forbidden: owner only" }, 403);
    if (await limited(c.req.raw, c.env, "secrets-audit", 60)) return c.json({ error: "rate limited" }, 429);
    if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
    try {
      const q = c.req.query();
      const rawLimit = Number(q.limit ?? 50);
      const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(200, Math.floor(rawLimit))) : 50;
      const rawOffset = Number(q.offset ?? 0);
      const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.floor(rawOffset)) : 0;
      const result = await listSecretAuditLog(getSql(c.env.DATABASE_URL), {
        key: q.key ?? null,
        action: q.action ?? null,
        actor: q.actor ?? null,
        limit,
        offset,
      });
      return c.json(result);
    } catch (error) {
      return serverError(c, error);
    }
  });

  // Decrypt & pull a secret value (grant-gated & audited)
  app.get("/api/secrets/:key/value", async (c) => {
    setNoStore(c.res.headers);
    const key = decodeURIComponent(c.req.param("key"));
    const actor = await resolveVaultActor(c.req.raw, c.env);
    if (!actor) {
      if (c.env.DATABASE_URL) {
        const ipHash = await hashClientIp(c.req.raw);
        await recordSecretAudit(getSql(c.env.DATABASE_URL), {
          secretId: null,
          secretKey: key,
          action: "denied",
          outcome: "error",
          actor: { type: "agent", id: c.req.header("x-agent") ?? "unknown", via: "api", ipHash, isOwner: false },
        }).catch(() => undefined);
      }
      return c.json({ error: "unauthorized" }, 401);
    }
    if (await limited(c.req.raw, c.env, "secrets-value", 30)) return c.json({ error: "rate limited" }, 429);
    if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
    if (!secretsEncryptionConfigured(c.env)) {
      return c.json({ error: "SECRETS_ENCRYPTION_KEY or TOKEN_ENCRYPTION_KEY is not configured" }, 503);
    }
    const auditAction = c.req.query("copy") === "1" ? "copy" : "read";
    try {
      const secret = await readSecretValue(getSql(c.env.DATABASE_URL), c.env, key, actor, auditAction);
      return c.json(secret);
    } catch (error) {
      if (error instanceof SecretVaultError) return c.json({ error: error.message }, error.status);
      return serverError(c, error);
    }
  });

  // Version history metadata (owner only)
  app.get("/api/secrets/:key/versions", async (c) => {
    setNoStore(c.res.headers);
    const actor = await resolveVaultActor(c.req.raw, c.env);
    if (!actor) return c.json({ error: "unauthorized" }, 401);
    if (!actor.isOwner) return c.json({ error: "forbidden: owner only" }, 403);
    if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
    try {
      const versions = await listSecretVersions(getSql(c.env.DATABASE_URL), decodeURIComponent(c.req.param("key")));
      return c.json({ versions });
    } catch (error) {
      if (error instanceof SecretVaultError) return c.json({ error: error.message }, error.status);
      return serverError(c, error);
    }
  });

  // Per-key grants (owner only)
  app.get("/api/secrets/:key/grants", async (c) => {
    setNoStore(c.res.headers);
    const actor = await resolveVaultActor(c.req.raw, c.env);
    if (!actor) return c.json({ error: "unauthorized" }, 401);
    if (!actor.isOwner) return c.json({ error: "forbidden: owner only" }, 403);
    if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
    try {
      const grants = await listSecretGrants(getSql(c.env.DATABASE_URL), {
        secretKey: decodeURIComponent(c.req.param("key")),
      });
      return c.json({ grants });
    } catch (error) {
      return serverError(c, error);
    }
  });

  app.post("/api/secrets/:key/grants", async (c) => {
    setNoStore(c.res.headers);
    const actor = await resolveVaultActor(c.req.raw, c.env);
    if (!actor) return c.json({ error: "unauthorized" }, 401);
    if (!actor.isOwner) return c.json({ error: "forbidden: owner only" }, 403);
    if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
    const body = await readJsonObject(c.req.raw, 8_000);
    if (!body.ok) return c.json({ error: body.error }, body.status ?? 400);
    const parsed = parseGrantCreate(body.value);
    if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
    try {
      const grant = await createSecretGrant(
        getSql(c.env.DATABASE_URL),
        decodeURIComponent(c.req.param("key")),
        parsed.value,
        actor,
      );
      return c.json({ grant }, 201);
    } catch (error) {
      if (error instanceof SecretVaultError) return c.json({ error: error.message }, error.status);
      return serverError(c, error);
    }
  });

  app.delete("/api/secrets/:key/grants/:grantId", async (c) => {
    setNoStore(c.res.headers);
    const actor = await resolveVaultActor(c.req.raw, c.env);
    if (!actor) return c.json({ error: "unauthorized" }, 401);
    if (!actor.isOwner) return c.json({ error: "forbidden: owner only" }, 403);
    if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
    try {
      await revokeSecretGrant(
        getSql(c.env.DATABASE_URL),
        decodeURIComponent(c.req.param("key")),
        decodeURIComponent(c.req.param("grantId")),
        actor,
      );
      return c.json({ revoked: true });
    } catch (error) {
      if (error instanceof SecretVaultError) return c.json({ error: error.message }, error.status);
      return serverError(c, error);
    }
  });

  // Revoke a secret (grant-gated)
  app.post("/api/secrets/:key/revoke", async (c) => {
    setNoStore(c.res.headers);
    const actor = await resolveVaultActor(c.req.raw, c.env);
    if (!actor) return c.json({ error: "unauthorized" }, 401);
    if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
    try {
      const secret = await revokeSecret(getSql(c.env.DATABASE_URL), decodeURIComponent(c.req.param("key")), actor);
      return c.json({ secret });
    } catch (error) {
      if (error instanceof SecretVaultError) return c.json({ error: error.message }, error.status);
      return serverError(c, error);
    }
  });

  // Single secret metadata (grant-gated; NO value returned)
  app.get("/api/secrets/:key", async (c) => {
    setNoStore(c.res.headers);
    const actor = await resolveVaultActor(c.req.raw, c.env);
    if (!actor) return c.json({ error: "unauthorized" }, 401);
    if (await limited(c.req.raw, c.env, "secrets-read", 120)) return c.json({ error: "rate limited" }, 429);
    if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
    try {
      const secret = await getSecretMetadata(getSql(c.env.DATABASE_URL), decodeURIComponent(c.req.param("key")), actor);
      if (!secret) return c.json({ error: "not found" }, 404);
      return c.json({ secret });
    } catch (error) {
      if (error instanceof SecretVaultError) return c.json({ error: error.message }, error.status);
      return serverError(c, error);
    }
  });

  // Update metadata and/or rotate secret value (grant-gated)
  app.patch("/api/secrets/:key", async (c) => {
    setNoStore(c.res.headers);
    const actor = await resolveVaultActor(c.req.raw, c.env);
    if (!actor) return c.json({ error: "unauthorized" }, 401);
    if (await limited(c.req.raw, c.env, "secrets-write", 60)) return c.json({ error: "rate limited" }, 429);
    if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
    const body = await readJsonObject(c.req.raw, 96_000);
    if (!body.ok) return c.json({ error: body.error }, body.status ?? 400);
    const parsed = parseSecretPatch(body.value);
    if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
    if (parsed.value.value !== undefined && !secretsEncryptionConfigured(c.env)) {
      return c.json({ error: "SECRETS_ENCRYPTION_KEY or TOKEN_ENCRYPTION_KEY is not configured" }, 503);
    }
    try {
      const updated = await updateSecret(
        getSql(c.env.DATABASE_URL),
        c.env,
        decodeURIComponent(c.req.param("key")),
        parsed.value,
        actor,
      );
      return c.json({ secret: updated });
    } catch (error) {
      if (error instanceof SecretVaultError) return c.json({ error: error.message }, error.status);
      return serverError(c, error);
    }
  });

  // Delete secret permanently (owner only)
  app.delete("/api/secrets/:key", async (c) => {
    setNoStore(c.res.headers);
    const actor = await resolveVaultActor(c.req.raw, c.env);
    if (!actor) return c.json({ error: "unauthorized" }, 401);
    if (!actor.isOwner) return c.json({ error: "forbidden: owner only" }, 403);
    if (await limited(c.req.raw, c.env, "secrets-write", 60)) return c.json({ error: "rate limited" }, 429);
    if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
    try {
      await deleteSecret(getSql(c.env.DATABASE_URL), decodeURIComponent(c.req.param("key")), actor);
      return c.json({ deleted: true });
    } catch (error) {
      if (error instanceof SecretVaultError) return c.json({ error: error.message }, error.status);
      return serverError(c, error);
    }
  });
}
