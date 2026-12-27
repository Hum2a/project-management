/**
 * Credential Vault service layer (PRJ-2545..PRJ-2559).
 *
 * Design priorities:
 * - Zero plaintext in DB or audit logs (`secret_values` holds v3 envelope-encrypted ciphertext).
 * - Owner-only by default: per-key, per-agent capability grants in `secret_grants`.
 * - Low DB churn:
 *   1. Listing/searching reads only `secrets` (never joins `secret_values`).
 *   2. Per-isolate 15s metadata index cache invalidated on any write for that account.
 *   3. `last_accessed_at` is updated at most once every 5 minutes per secret.
 *   4. Bulk & inventory imports run cleanly with dedupe.
 */
import {
  DEFAULT_VAULT_SYSTEMS,
  SECRET_LIMITS,
  computeRotationStatus,
  grantAllows,
  redactAuditDetail,
  secretValueHint,
  type SecretAuditAction,
  type SecretAuditEntryView,
  type SecretCreateDraft,
  type SecretGrantView,
  type SecretListQuery,
  type SecretMetadataView,
  type SecretPatchDraft,
  type SecretValueStatus,
  type SecretVersionView,
  type VaultExportBundle,
  type VaultGrantCapability,
  type VaultSystemView,
} from "@pm/core";
import { currentAccount } from "./account-scope.ts";
import { text, type Sql } from "./db.ts";
import type { Env } from "./env.ts";
import {
  activeKeyId,
  decryptSecretValue,
  decryptVaultExport,
  encryptSecretValue,
  encryptVaultExport,
  rewrapSecretDek,
  runVaultCryptoProbe,
  secretsEncryptionConfigured,
  usingDedicatedSecretsKey,
  type SecretAadContext,
} from "./secrets-crypto.ts";

export interface SecretActor {
  type: "session" | "mcp" | "admin" | "agent";
  id: string;
  via: "web" | "api" | "mcp";
  ipHash: string | null;
  isOwner: boolean;
}

/**
 * MCP agents are NEVER vault owners — not even with the `super_admin` MCP
 * capability. Their only route to a key is an active per-key grant in
 * `secret_grants` (see checkSecretPermission). Owner access is reserved for
 * a signed-in owner/admin session and the ADMIN_TOKEN break-glass path.
 */
export function mcpVaultActor(agent: string, ipHash: string | null = null): SecretActor {
  return { type: "mcp", id: agent, via: "mcp", ipHash, isOwner: false };
}

/** Structural subset of the session Principal the vault cares about. */
export type VaultPrincipal =
  | { kind: "session"; role: string; email: string; userId: string }
  | { kind: "mcp"; agent: string; capabilities: string[] }
  | { kind: string };

/**
 * Map an authenticated principal to a vault actor. Session owner/admin is
 * the owner; every MCP principal (super_admin included) is grant-gated only;
 * anything else gets no vault access.
 */
export function vaultActorFromPrincipal(
  principal: VaultPrincipal | null | undefined,
  ipHash: string | null,
): SecretActor | null {
  if (!principal) return null;
  if (principal.kind === "session") {
    const session = principal as Extract<VaultPrincipal, { kind: "session" }>;
    if (session.role === "owner" || session.role === "admin") {
      return { type: "session", id: session.email || session.userId, via: "web", ipHash, isOwner: true };
    }
    return null;
  }
  if (principal.kind === "mcp") {
    return mcpVaultActor((principal as Extract<VaultPrincipal, { kind: "mcp" }>).agent, ipHash);
  }
  return null;
}

export type BulkImportDecision = "create" | "fill" | "update" | "skip";

/**
 * What bulk import does with one entry.
 * - No existing key: create.
 * - mode=overwrite: update the existing key (unchanged behaviour).
 * - mode=skip + existing name_only + incoming stored value: fill — this is
 *   how pasting a .env completes the names-only inventory. The stored value
 *   is never overwritten in skip mode, and a name_only incoming entry
 *   (no value) never fills anything.
 */
export function bulkImportDecision(
  existingValueStatus: SecretValueStatus | null,
  draft: Pick<SecretCreateDraft, "value" | "valueStatus">,
  mode: "skip" | "overwrite",
): BulkImportDecision {
  if (existingValueStatus === null) return "create";
  if (mode === "overwrite") return "update";
  if (existingValueStatus === "name_only" && draft.valueStatus === "stored" && draft.value) return "fill";
  return "skip";
}

export class SecretVaultError extends Error {
  readonly status: 400 | 403 | 404 | 409 | 503;
  constructor(message: string, status: 400 | 403 | 404 | 409 | 503) {
    super(message);
    this.status = status;
  }
}

type Row = Record<string, unknown>;

interface CacheEntry {
  expiresAt: number;
  etag: string;
  items: SecretMetadataView[];
}

const metadataCache = new Map<string, CacheEntry>();

export function invalidateSecretsCache(accountId: string = currentAccount()): void {
  metadataCache.delete(accountId);
}

function isoOrNull(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function rowToSystem(row: Row): VaultSystemView {
  return {
    slug: String(row.slug),
    name: String(row.name),
    description: text(row.description),
    rotationUrl: text(row.rotation_url),
    rotationNotes: text(row.rotation_notes),
    icon: String(row.icon ?? "key-round"),
    sortOrder: Number(row.sort_order ?? 500),
    createdAt: isoOrNull(row.created_at) ?? undefined,
    updatedAt: isoOrNull(row.updated_at) ?? undefined,
  };
}

function rowToMetadata(row: Row): SecretMetadataView {
  const valueStatus = String(row.value_status ?? "stored") === "name_only" ? "name_only" : "stored";
  const expiresAt = isoOrNull(row.expires_at);
  const revokedAt = isoOrNull(row.revoked_at);
  const rotatedAt = isoOrNull(row.rotated_at);
  const createdAt = isoOrNull(row.created_at) ?? new Date().toISOString();
  const rotationCadenceDays = row.rotation_cadence_days === null || row.rotation_cadence_days === undefined
    ? null
    : Number(row.rotation_cadence_days);
  return {
    id: String(row.id),
    key: String(row.key),
    name: String(row.name),
    category: String(row.category) as SecretMetadataView["category"],
    systemSlug: String(row.system_slug ?? "other"),
    service: text(row.service),
    environment: String(row.environment) as SecretMetadataView["environment"],
    projectSlug: text(row.project_slug),
    scopes: Array.isArray(row.scopes) ? row.scopes.map((s) => String(s)) : [],
    owner: text(row.owner),
    tags: Array.isArray(row.tags) ? row.tags.map((t) => String(t)) : [],
    description: text(row.description),
    externalLocation: text(row.external_location),
    valueHint: String(row.value_hint ?? ""),
    valueFormat: String(row.value_format ?? "single") as SecretMetadataView["valueFormat"],
    valueStatus,
    keyVersion: Number(row.key_version ?? 1),
    rotationCadenceDays,
    expiresAt,
    revokedAt,
    createdBy: String(row.created_by ?? ""),
    updatedBy: String(row.updated_by ?? ""),
    createdAt,
    updatedAt: isoOrNull(row.updated_at) ?? new Date().toISOString(),
    rotatedAt,
    lastAccessedAt: isoOrNull(row.last_accessed_at),
    rotationStatus: computeRotationStatus({
      revokedAt,
      valueStatus,
      expiresAt,
      rotationCadenceDays,
      rotatedAt,
      createdAt,
    }),
  };
}

function rowToGrant(row: Row): SecretGrantView {
  return {
    id: String(row.id),
    secretId: String(row.secret_id),
    secretKey: text(row.secret_key) ?? undefined,
    agentKey: String(row.agent_key),
    capabilities: Array.isArray(row.capabilities)
      ? row.capabilities.map((c) => String(c) as VaultGrantCapability)
      : [],
    grantedBy: String(row.granted_by),
    grantedAt: isoOrNull(row.granted_at) ?? new Date().toISOString(),
    expiresAt: isoOrNull(row.expires_at),
    revokedAt: isoOrNull(row.revoked_at),
    revokedBy: text(row.revoked_by),
    note: text(row.note),
  };
}

function rowToVersion(row: Row): SecretVersionView {
  return {
    version: Number(row.version),
    valueHint: String(row.value_hint ?? ""),
    valueStatus: String(row.value_status ?? "stored") === "name_only" ? "name_only" : "stored",
    createdBy: String(row.created_by),
    createdAt: isoOrNull(row.created_at) ?? new Date().toISOString(),
    revokedAt: isoOrNull(row.revoked_at),
    purgedAt: isoOrNull(row.purged_at),
  };
}

function rowToAudit(row: Row): SecretAuditEntryView {
  const rawDetail = row.detail;
  const detail = rawDetail && typeof rawDetail === "object" && !Array.isArray(rawDetail)
    ? redactAuditDetail(rawDetail as Record<string, unknown>)
    : {};
  return {
    id: Number(row.id),
    secretId: text(row.secret_id),
    secretKey: String(row.secret_key),
    action: String(row.action) as SecretAuditAction,
    outcome: String(row.outcome) === "error" ? "error" : "ok",
    actorType: String(row.actor_type) as SecretAuditEntryView["actorType"],
    actorId: String(row.actor_id),
    via: String(row.via) as SecretAuditEntryView["via"],
    ipHash: text(row.ip_hash),
    detail,
    createdAt: isoOrNull(row.created_at) ?? new Date().toISOString(),
  };
}

export async function recordSecretAudit(
  sql: Sql,
  entry: {
    secretId: string | null;
    secretKey: string;
    action: SecretAuditAction;
    outcome?: "ok" | "error";
    actor: SecretActor;
    detail?: Record<string, unknown>;
  },
): Promise<void> {
  const safeDetail = redactAuditDetail(entry.detail ?? {});
  await sql`INSERT INTO secret_audit_log
      (account_id, secret_id, secret_key, action, outcome, actor_type, actor_id, via, ip_hash, detail)
    VALUES
      (${currentAccount()}::uuid, ${entry.secretId}, ${entry.secretKey}, ${entry.action},
       ${entry.outcome ?? "ok"}, ${entry.actor.type}, ${entry.actor.id}, ${entry.actor.via},
       ${entry.actor.ipHash}, ${JSON.stringify(safeDetail)}::jsonb)`.catch(() => undefined);
}

/**
 * Seed default systems lazily and idempotently on read.
 */
export async function listVaultSystems(sql: Sql): Promise<VaultSystemView[]> {
  const account = currentAccount();
  let rows = await sql`
    SELECT slug, name, description, rotation_url, rotation_notes, icon, sort_order, created_at, updated_at
    FROM vault_systems
    WHERE account_id = ${account}::uuid
    ORDER BY sort_order ASC, name ASC
  `;
  if (rows.length === 0) {
    for (const sys of DEFAULT_VAULT_SYSTEMS) {
      await sql`
        INSERT INTO vault_systems (account_id, slug, name, description, rotation_url, rotation_notes, icon, sort_order)
        VALUES (${account}::uuid, ${sys.slug}, ${sys.name}, ${sys.description}, ${sys.rotationUrl}, ${sys.rotationNotes}, ${sys.icon}, ${sys.sortOrder})
        ON CONFLICT (account_id, slug) DO NOTHING
      `;
    }
    rows = await sql`
      SELECT slug, name, description, rotation_url, rotation_notes, icon, sort_order, created_at, updated_at
      FROM vault_systems
      WHERE account_id = ${account}::uuid
      ORDER BY sort_order ASC, name ASC
    `;
  }
  return rows.map((r) => rowToSystem(r as Row));
}

export async function upsertVaultSystem(
  sql: Sql,
  system: VaultSystemView,
): Promise<VaultSystemView> {
  const account = currentAccount();
  const rows = await sql`
    INSERT INTO vault_systems (account_id, slug, name, description, rotation_url, rotation_notes, icon, sort_order, updated_at)
    VALUES (${account}::uuid, ${system.slug}, ${system.name}, ${system.description}, ${system.rotationUrl}, ${system.rotationNotes}, ${system.icon}, ${system.sortOrder}, now())
    ON CONFLICT (account_id, slug) DO UPDATE SET
      name = EXCLUDED.name,
      description = EXCLUDED.description,
      rotation_url = EXCLUDED.rotation_url,
      rotation_notes = EXCLUDED.rotation_notes,
      icon = EXCLUDED.icon,
      sort_order = EXCLUDED.sort_order,
      updated_at = now()
    RETURNING slug, name, description, rotation_url, rotation_notes, icon, sort_order, created_at, updated_at
  `;
  return rowToSystem(rows[0] as Row);
}

/**
 * Check whether an actor has the required capability for a specific secret.
 * Owners always pass; non-owner agents require an active, unexpired grant row.
 */
export async function checkSecretPermission(
  sql: Sql,
  secretId: string,
  actor: SecretActor,
  needed: VaultGrantCapability,
): Promise<boolean> {
  if (actor.isOwner) return true;
  const account = currentAccount();
  const rows = await sql`
    SELECT capabilities, expires_at, revoked_at
    FROM secret_grants
    WHERE account_id = ${account}::uuid
      AND secret_id = ${secretId}
      AND lower(agent_key) = lower(${actor.id})
      AND revoked_at IS NULL
  `;
  return rows.some((r) =>
    grantAllows(
      {
        capabilities: Array.isArray(r.capabilities) ? r.capabilities.map(String) : [],
        expiresAt: isoOrNull(r.expires_at),
        revokedAt: isoOrNull(r.revoked_at),
      },
      needed,
    ),
  );
}

export async function listGrantedSecretIdsForAgent(sql: Sql, agentKey: string): Promise<Set<string>> {
  const account = currentAccount();
  const rows = await sql`
    SELECT secret_id, capabilities, expires_at, revoked_at
    FROM secret_grants
    WHERE account_id = ${account}::uuid
      AND lower(agent_key) = lower(${agentKey})
      AND revoked_at IS NULL
  `;
  const allowed = new Set<string>();
  for (const r of rows) {
    if (
      grantAllows(
        {
          capabilities: Array.isArray(r.capabilities) ? r.capabilities.map(String) : [],
          expiresAt: isoOrNull(r.expires_at),
          revokedAt: isoOrNull(r.revoked_at),
        },
        "read_meta",
      )
    ) {
      allowed.add(String(r.secret_id));
    }
  }
  return allowed;
}

async function computeEtag(items: SecretMetadataView[]): Promise<string> {
  let maxUpdated = "";
  for (const item of items) {
    if (item.updatedAt > maxUpdated) maxUpdated = item.updatedAt;
  }
  const source = `${items.length}:${maxUpdated}`;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
  const short = Array.from(new Uint8Array(digest))
    .slice(0, 8)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `"sec-${short}"`;
}

async function loadMetadataIndex(sql: Sql): Promise<{ etag: string; items: SecretMetadataView[] }> {
  const account = currentAccount();
  const cached = metadataCache.get(account);
  if (cached && cached.expiresAt > Date.now()) {
    return { etag: cached.etag, items: cached.items };
  }
  const rows = await sql`
    SELECT id, key, name, category, system_slug, service, environment, project_slug,
           scopes, owner, tags, description, external_location, value_hint, value_format,
           value_status, key_version, rotation_cadence_days, expires_at, revoked_at,
           created_by, updated_by, created_at, updated_at, rotated_at, last_accessed_at
    FROM secrets
    WHERE account_id = ${account}::uuid
    ORDER BY system_slug ASC, environment ASC, lower(key) ASC
    LIMIT 1000
  `;
  const items = rows.map((r) => rowToMetadata(r as Row));
  const etag = await computeEtag(items);
  metadataCache.set(account, { etag, items, expiresAt: Date.now() + SECRET_LIMITS.metadataCacheTtlMs });
  return { etag, items };
}

export async function listSecrets(
  sql: Sql,
  query: SecretListQuery,
  actor: SecretActor,
): Promise<{
  etag: string;
  total: number;
  limit: number;
  offset: number;
  secrets: SecretMetadataView[];
  facets: {
    systems: Record<string, number>;
    categories: Record<string, number>;
    environments: Record<string, number>;
    projects: Record<string, number>;
    tags: Record<string, number>;
    expiringSoon: number;
    overdueRotation: number;
    nameOnly: number;
    revoked: number;
  };
}> {
  const { etag, items: allItems } = await loadMetadataIndex(sql);
  let items = allItems;
  if (!actor.isOwner) {
    const allowedIds = await listGrantedSecretIdsForAgent(sql, actor.id);
    if (allowedIds.size === 0) {
      throw new SecretVaultError("No active vault grants for this agent", 403);
    }
    items = allItems.filter((item) => allowedIds.has(item.id));
  }

  const needle = query.q?.toLowerCase() ?? null;
  const serviceNeedle = query.service?.toLowerCase() ?? null;
  const projectNeedle = query.project?.toLowerCase() ?? null;

  const systems: Record<string, number> = {};
  const categories: Record<string, number> = {};
  const environments: Record<string, number> = {};
  const projects: Record<string, number> = {};
  const tags: Record<string, number> = {};
  let expiringSoon = 0;
  let overdueRotation = 0;
  let nameOnly = 0;
  let revoked = 0;

  for (const item of items) {
    systems[item.systemSlug] = (systems[item.systemSlug] ?? 0) + 1;
    categories[item.category] = (categories[item.category] ?? 0) + 1;
    environments[item.environment] = (environments[item.environment] ?? 0) + 1;
    if (item.projectSlug) projects[item.projectSlug] = (projects[item.projectSlug] ?? 0) + 1;
    for (const tag of item.tags) tags[tag] = (tags[tag] ?? 0) + 1;
    if (item.rotationStatus === "expiring_soon" || item.rotationStatus === "expired") expiringSoon += 1;
    if (item.rotationStatus === "rotation_due" || item.rotationStatus === "rotation_overdue") overdueRotation += 1;
    if (item.valueStatus === "name_only") nameOnly += 1;
    if (item.revokedAt) revoked += 1;
  }

  const filtered = items.filter((item) => {
    if (query.category && item.category !== query.category) return false;
    if (query.system && item.systemSlug !== query.system) return false;
    if (query.environment && item.environment !== query.environment) return false;
    if (serviceNeedle && (item.service ?? "").toLowerCase() !== serviceNeedle) return false;
    if (projectNeedle && (item.projectSlug ?? "").toLowerCase() !== projectNeedle) return false;
    if (query.tag && !item.tags.includes(query.tag)) return false;
    if (query.status && item.rotationStatus !== query.status) return false;
    if (query.valueStatus && item.valueStatus !== query.valueStatus) return false;
    if (needle) {
      const hay = `${item.key} ${item.name} ${item.systemSlug} ${item.service ?? ""} ${item.projectSlug ?? ""} ${item.description ?? ""} ${item.scopes.join(" ")} ${item.tags.join(" ")}`.toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });

  return {
    etag,
    total: filtered.length,
    limit: query.limit,
    offset: query.offset,
    secrets: filtered.slice(query.offset, query.offset + query.limit),
    facets: { systems, categories, environments, projects, tags, expiringSoon, overdueRotation, nameOnly, revoked },
  };
}

export async function getSecretMetadata(
  sql: Sql,
  key: string,
  actor?: SecretActor,
): Promise<SecretMetadataView | null> {
  const account = currentAccount();
  const rows = await sql`
    SELECT id, key, name, category, system_slug, service, environment, project_slug,
           scopes, owner, tags, description, external_location, value_hint, value_format,
           value_status, key_version, rotation_cadence_days, expires_at, revoked_at,
           created_by, updated_by, created_at, updated_at, rotated_at, last_accessed_at
    FROM secrets
    WHERE account_id = ${account}::uuid AND lower(key) = lower(${key})
    LIMIT 1
  `;
  if (!rows[0]) return null;
  const meta = rowToMetadata(rows[0] as Row);
  if (actor && !actor.isOwner) {
    const allowed = await checkSecretPermission(sql, meta.id, actor, "read_meta");
    if (!allowed) {
      await recordSecretAudit(sql, {
        secretId: meta.id,
        secretKey: meta.key,
        action: "denied",
        outcome: "error",
        actor,
        detail: { needed: "read_meta" },
      });
      throw new SecretVaultError("Forbidden: no active grant for this secret", 403);
    }
  }
  return meta;
}

function aadFromMeta(accountId: string, meta: {
  id: string;
  systemSlug: string;
  projectSlug: string | null;
  environment: string;
}): SecretAadContext {
  return {
    accountId,
    secretId: meta.id,
    systemSlug: meta.systemSlug,
    projectSlug: meta.projectSlug,
    environment: meta.environment,
  };
}

export async function createSecret(
  sql: Sql,
  env: Env,
  draft: SecretCreateDraft,
  actor: SecretActor,
): Promise<SecretMetadataView> {
  const account = currentAccount();
  const existing = await sql`
    SELECT id FROM secrets WHERE account_id = ${account}::uuid AND lower(key) = lower(${draft.key}) LIMIT 1
  `;
  if (existing.length > 0) {
    throw new SecretVaultError(`Secret key "${draft.key}" already exists`, 409);
  }
  const id = crypto.randomUUID();
  const hint = draft.valueStatus === "name_only" ? "name only — value not imported" : secretValueHint(draft.value);

  const inserted = await sql`
    INSERT INTO secrets
      (account_id, id, key, name, category, system_slug, service, environment, project_slug,
       scopes, owner, tags, description, external_location, value_hint, value_format,
       value_status, key_version, rotation_cadence_days, expires_at, created_by, updated_by)
    VALUES
      (${account}::uuid, ${id}, ${draft.key}, ${draft.name}, ${draft.category}, ${draft.systemSlug},
       ${draft.service}, ${draft.environment}, ${draft.projectSlug}, ${draft.scopes}::text[],
       ${draft.owner}, ${draft.tags}::text[], ${draft.description}, ${draft.externalLocation},
       ${hint}, ${draft.valueFormat}, ${draft.valueStatus}, 1, ${draft.rotationCadenceDays},
       ${draft.expiresAt}, ${actor.id}, ${actor.id})
    RETURNING id, key, name, category, system_slug, service, environment, project_slug,
              scopes, owner, tags, description, external_location, value_hint, value_format,
              value_status, key_version, rotation_cadence_days, expires_at, revoked_at,
              created_by, updated_by, created_at, updated_at, rotated_at, last_accessed_at
  `;

  if (draft.valueStatus === "stored") {
    const encrypted = await encryptSecretValue(
      env,
      draft.value,
      aadFromMeta(account, {
        id,
        systemSlug: draft.systemSlug,
        projectSlug: draft.projectSlug,
        environment: draft.environment,
      }),
    );
    await sql`
      INSERT INTO secret_values
        (account_id, secret_id, ciphertext, iv, wrapped_dek, dek_iv, aad_version, key_id, enc_version)
      VALUES
        (${account}::uuid, ${id}, ${encrypted.ciphertext}, ${encrypted.iv},
         ${encrypted.wrappedDek}, ${encrypted.dekIv}, ${encrypted.aadVersion},
         ${encrypted.keyId}, ${encrypted.encVersion})
    `;
  }

  await sql`
    INSERT INTO secret_versions (account_id, secret_id, version, value_hint, value_status, created_by)
    VALUES (${account}::uuid, ${id}, 1, ${hint}, ${draft.valueStatus}, ${actor.id})
  `;

  invalidateSecretsCache(account);
  await recordSecretAudit(sql, {
    secretId: id,
    secretKey: draft.key,
    action: "create",
    actor,
    detail: {
      system: draft.systemSlug,
      category: draft.category,
      environment: draft.environment,
      valueStatus: draft.valueStatus,
      keyVersion: 1,
    },
  });
  return rowToMetadata(inserted[0] as Row);
}

export async function readSecretValue(
  sql: Sql,
  env: Env,
  key: string,
  actor: SecretActor,
  auditAction: "read" | "copy" = "read",
): Promise<{
  id: string;
  key: string;
  name: string;
  value: string;
  valueHint: string;
  valueFormat: string;
  systemSlug: string;
  category: string;
  environment: string;
  keyVersion: number;
  rotatedAt: string | null;
  expiresAt: string | null;
}> {
  const account = currentAccount();
  const rows = await sql`
    SELECT s.id, s.key, s.name, s.value_hint, s.value_format, s.value_status,
           s.system_slug, s.project_slug, s.category, s.environment,
           s.key_version, s.rotated_at, s.expires_at, s.revoked_at, s.last_accessed_at,
           v.ciphertext, v.iv, v.wrapped_dek, v.dek_iv, v.aad_version, v.key_id, v.enc_version
    FROM secrets s
    LEFT JOIN secret_values v
      ON v.account_id = s.account_id AND v.secret_id = s.id
    WHERE s.account_id = ${account}::uuid AND lower(s.key) = lower(${key})
    LIMIT 1
  `;
  const row = rows[0] as Row | undefined;
  if (!row) {
    await recordSecretAudit(sql, {
      secretId: null,
      secretKey: key,
      action: auditAction,
      outcome: "error",
      actor,
      detail: { reason: "not_found" },
    });
    throw new SecretVaultError(`Secret "${key}" not found`, 404);
  }
  const secretId = String(row.id);
  const secretKey = String(row.key);

  if (!actor.isOwner) {
    const canReveal = await checkSecretPermission(sql, secretId, actor, "reveal");
    const canUse = await checkSecretPermission(sql, secretId, actor, "use");
    if (!canReveal && !canUse) {
      await recordSecretAudit(sql, {
        secretId,
        secretKey,
        action: "denied",
        outcome: "error",
        actor,
        detail: { needed: "reveal|use" },
      });
      throw new SecretVaultError("Forbidden: no active reveal/use grant for this secret", 403);
    }
  }

  if (row.revoked_at) {
    throw new SecretVaultError(`Secret "${secretKey}" is revoked`, 409);
  }
  if (String(row.value_status ?? "stored") === "name_only" || !row.ciphertext || !row.iv) {
    throw new SecretVaultError(`Secret "${secretKey}" is inventory-only (no value stored yet)`, 409);
  }

  const plaintext = await decryptSecretValue(
    env,
    {
      ciphertext: String(row.ciphertext),
      iv: String(row.iv),
      wrappedDek: text(row.wrapped_dek),
      dekIv: text(row.dek_iv),
      aadVersion: row.aad_version === null ? null : Number(row.aad_version),
      keyId: String(row.key_id ?? "primary"),
      encVersion: Number(row.enc_version ?? 3),
    },
    aadFromMeta(account, {
      id: secretId,
      systemSlug: String(row.system_slug ?? "other"),
      projectSlug: text(row.project_slug),
      environment: String(row.environment),
    }),
  );

  // Throttle last_accessed_at writes to once every 5 minutes per secret.
  const prevAccess = isoOrNull(row.last_accessed_at);
  if (!prevAccess || Date.now() - Date.parse(prevAccess) > SECRET_LIMITS.lastAccessedThrottleMs) {
    await sql`
      UPDATE secrets SET last_accessed_at = now()
      WHERE account_id = ${account}::uuid AND id = ${secretId}
    `.catch(() => undefined);
  }

  await recordSecretAudit(sql, {
    secretId,
    secretKey,
    action: auditAction,
    actor,
    detail: { keyVersion: Number(row.key_version ?? 1) },
  });

  return {
    id: secretId,
    key: secretKey,
    name: String(row.name),
    value: plaintext,
    valueHint: String(row.value_hint ?? ""),
    valueFormat: String(row.value_format ?? "single"),
    systemSlug: String(row.system_slug ?? "other"),
    category: String(row.category),
    environment: String(row.environment),
    keyVersion: Number(row.key_version ?? 1),
    rotatedAt: isoOrNull(row.rotated_at),
    expiresAt: isoOrNull(row.expires_at),
  };
}

export async function updateSecret(
  sql: Sql,
  env: Env,
  key: string,
  patch: SecretPatchDraft,
  actor: SecretActor,
): Promise<SecretMetadataView> {
  const account = currentAccount();
  const existing = await getSecretMetadata(sql, key);
  if (!existing) throw new SecretVaultError(`Secret "${key}" not found`, 404);

  if (!actor.isOwner) {
    const needed: VaultGrantCapability = patch.value !== undefined ? "rotate" : "use";
    const allowed = await checkSecretPermission(sql, existing.id, actor, needed);
    if (!allowed) {
      await recordSecretAudit(sql, {
        secretId: existing.id,
        secretKey: existing.key,
        action: "denied",
        outcome: "error",
        actor,
        detail: { needed },
      });
      throw new SecretVaultError(`Forbidden: no active ${needed} grant for this secret`, 403);
    }
  }

  const rotating = patch.value !== undefined;
  const newSystemSlug = patch.systemSlug ?? existing.systemSlug;
  const newProjectSlug = patch.projectSlug === undefined ? existing.projectSlug : patch.projectSlug;
  const newEnvironment = patch.environment ?? existing.environment;
  const aadChanged = newSystemSlug !== existing.systemSlug
    || newProjectSlug !== existing.projectSlug
    || newEnvironment !== existing.environment;

  const nextVersion = rotating ? existing.keyVersion + 1 : existing.keyVersion;
  const nextHint = rotating ? secretValueHint(patch.value!) : existing.valueHint;
  const nextValueStatus: SecretValueStatus = rotating ? "stored" : existing.valueStatus;
  const nextRotatedAt = rotating ? new Date().toISOString() : existing.rotatedAt;
  const nextRevokedAt = rotating ? null : existing.revokedAt;

  // If AAD fields changed without a new value, re-encrypt under the new AAD so decrypt stays valid.
  if (rotating) {
    const encrypted = await encryptSecretValue(
      env,
      patch.value!,
      aadFromMeta(account, {
        id: existing.id,
        systemSlug: newSystemSlug,
        projectSlug: newProjectSlug,
        environment: newEnvironment,
      }),
    );
    await sql`
      INSERT INTO secret_values
        (account_id, secret_id, ciphertext, iv, wrapped_dek, dek_iv, aad_version, key_id, enc_version, updated_at)
      VALUES
        (${account}::uuid, ${existing.id}, ${encrypted.ciphertext}, ${encrypted.iv},
         ${encrypted.wrappedDek}, ${encrypted.dekIv}, ${encrypted.aadVersion},
         ${encrypted.keyId}, ${encrypted.encVersion}, now())
      ON CONFLICT (account_id, secret_id) DO UPDATE SET
        ciphertext = EXCLUDED.ciphertext,
        iv = EXCLUDED.iv,
        wrapped_dek = EXCLUDED.wrapped_dek,
        dek_iv = EXCLUDED.dek_iv,
        aad_version = EXCLUDED.aad_version,
        key_id = EXCLUDED.key_id,
        enc_version = EXCLUDED.enc_version,
        updated_at = now()
    `;
    await sql`
      UPDATE secret_versions SET revoked_at = COALESCE(revoked_at, now()), purged_at = now()
      WHERE account_id = ${account}::uuid AND secret_id = ${existing.id} AND version = ${existing.keyVersion}
    `;
    await sql`
      INSERT INTO secret_versions (account_id, secret_id, version, value_hint, value_status, created_by)
      VALUES (${account}::uuid, ${existing.id}, ${nextVersion}, ${nextHint}, 'stored', ${actor.id})
    `;
  } else if (aadChanged && existing.valueStatus === "stored") {
    const oldRows = await sql`
      SELECT ciphertext, iv, wrapped_dek, dek_iv, aad_version, key_id, enc_version
      FROM secret_values WHERE account_id = ${account}::uuid AND secret_id = ${existing.id} LIMIT 1
    `;
    const oldRow = oldRows[0] as Row | undefined;
    if (oldRow) {
      const plaintext = await decryptSecretValue(
        env,
        {
          ciphertext: String(oldRow.ciphertext),
          iv: String(oldRow.iv),
          wrappedDek: text(oldRow.wrapped_dek),
          dekIv: text(oldRow.dek_iv),
          aadVersion: oldRow.aad_version === null ? null : Number(oldRow.aad_version),
          keyId: String(oldRow.key_id ?? "primary"),
          encVersion: Number(oldRow.enc_version ?? 3),
        },
        aadFromMeta(account, existing),
      );
      const reencrypted = await encryptSecretValue(
        env,
        plaintext,
        aadFromMeta(account, {
          id: existing.id,
          systemSlug: newSystemSlug,
          projectSlug: newProjectSlug,
          environment: newEnvironment,
        }),
      );
      await sql`
        UPDATE secret_values SET
          ciphertext = ${reencrypted.ciphertext},
          iv = ${reencrypted.iv},
          wrapped_dek = ${reencrypted.wrappedDek},
          dek_iv = ${reencrypted.dekIv},
          aad_version = ${reencrypted.aadVersion},
          key_id = ${reencrypted.keyId},
          enc_version = ${reencrypted.encVersion},
          updated_at = now()
        WHERE account_id = ${account}::uuid AND secret_id = ${existing.id}
      `;
    }
  }

  const updated = await sql`
    UPDATE secrets SET
      name = ${patch.name ?? existing.name},
      category = ${patch.category ?? existing.category},
      system_slug = ${newSystemSlug},
      service = ${patch.service === undefined ? existing.service : patch.service},
      environment = ${newEnvironment},
      project_slug = ${newProjectSlug},
      scopes = ${(patch.scopes ?? existing.scopes)}::text[],
      owner = ${patch.owner === undefined ? existing.owner : patch.owner},
      tags = ${(patch.tags ?? existing.tags)}::text[],
      description = ${patch.description === undefined ? existing.description : patch.description},
      external_location = ${patch.externalLocation === undefined ? existing.externalLocation : patch.externalLocation},
      value_format = ${patch.valueFormat ?? existing.valueFormat},
      value_status = ${nextValueStatus},
      value_hint = ${nextHint},
      key_version = ${nextVersion},
      rotation_cadence_days = ${patch.rotationCadenceDays === undefined ? existing.rotationCadenceDays : patch.rotationCadenceDays},
      expires_at = ${patch.expiresAt === undefined ? existing.expiresAt : patch.expiresAt},
      revoked_at = ${nextRevokedAt},
      rotated_at = ${nextRotatedAt},
      updated_by = ${actor.id},
      updated_at = now()
    WHERE account_id = ${account}::uuid AND id = ${existing.id}
    RETURNING id, key, name, category, system_slug, service, environment, project_slug,
              scopes, owner, tags, description, external_location, value_hint, value_format,
              value_status, key_version, rotation_cadence_days, expires_at, revoked_at,
              created_by, updated_by, created_at, updated_at, rotated_at, last_accessed_at
  `;

  invalidateSecretsCache(account);
  await recordSecretAudit(sql, {
    secretId: existing.id,
    secretKey: existing.key,
    action: rotating ? "rotate" : "update",
    actor,
    detail: { keyVersion: nextVersion, fields: Object.keys(patch).filter((k) => k !== "value") },
  });
  return rowToMetadata(updated[0] as Row);
}

export async function revokeSecret(
  sql: Sql,
  key: string,
  actor: SecretActor,
): Promise<SecretMetadataView> {
  const account = currentAccount();
  const existing = await getSecretMetadata(sql, key);
  if (!existing) throw new SecretVaultError(`Secret "${key}" not found`, 404);
  if (!actor.isOwner) {
    const allowed = await checkSecretPermission(sql, existing.id, actor, "revoke");
    if (!allowed) {
      await recordSecretAudit(sql, {
        secretId: existing.id,
        secretKey: existing.key,
        action: "denied",
        outcome: "error",
        actor,
        detail: { needed: "revoke" },
      });
      throw new SecretVaultError("Forbidden: no active revoke grant for this secret", 403);
    }
  }
  const updated = await sql`
    UPDATE secrets SET revoked_at = now(), updated_by = ${actor.id}, updated_at = now()
    WHERE account_id = ${account}::uuid AND id = ${existing.id}
    RETURNING id, key, name, category, system_slug, service, environment, project_slug,
              scopes, owner, tags, description, external_location, value_hint, value_format,
              value_status, key_version, rotation_cadence_days, expires_at, revoked_at,
              created_by, updated_by, created_at, updated_at, rotated_at, last_accessed_at
  `;
  await sql`
    UPDATE secret_versions SET revoked_at = COALESCE(revoked_at, now())
    WHERE account_id = ${account}::uuid AND secret_id = ${existing.id} AND version = ${existing.keyVersion}
  `;
  invalidateSecretsCache(account);
  await recordSecretAudit(sql, {
    secretId: existing.id,
    secretKey: existing.key,
    action: "revoke",
    actor,
    detail: { keyVersion: existing.keyVersion },
  });
  return rowToMetadata(updated[0] as Row);
}

export async function deleteSecret(
  sql: Sql,
  key: string,
  actor: SecretActor,
): Promise<void> {
  const account = currentAccount();
  const existing = await getSecretMetadata(sql, key);
  if (!existing) throw new SecretVaultError(`Secret "${key}" not found`, 404);
  await sql`DELETE FROM secrets WHERE account_id = ${account}::uuid AND id = ${existing.id}`;
  invalidateSecretsCache(account);
  await recordSecretAudit(sql, {
    secretId: existing.id,
    secretKey: existing.key,
    action: "delete",
    actor,
  });
}

export async function listSecretVersions(sql: Sql, key: string): Promise<SecretVersionView[]> {
  const account = currentAccount();
  const existing = await getSecretMetadata(sql, key);
  if (!existing) throw new SecretVaultError(`Secret "${key}" not found`, 404);
  const rows = await sql`
    SELECT version, value_hint, value_status, created_by, created_at, revoked_at, purged_at
    FROM secret_versions
    WHERE account_id = ${account}::uuid AND secret_id = ${existing.id}
    ORDER BY version DESC
  `;
  return rows.map((r) => rowToVersion(r as Row));
}

// ---------- Per-key Agent Grants (PRJ-2551) ----------

export async function listSecretGrants(
  sql: Sql,
  opts: { secretKey?: string; agentKey?: string } = {},
): Promise<SecretGrantView[]> {
  const account = currentAccount();
  let rows: Row[];
  if (opts.secretKey) {
    rows = await sql`
      SELECT g.id, g.secret_id, s.key AS secret_key, g.agent_key, g.capabilities,
             g.granted_by, g.granted_at, g.expires_at, g.revoked_at, g.revoked_by, g.note
      FROM secret_grants g
      JOIN secrets s ON s.account_id = g.account_id AND s.id = g.secret_id
      WHERE g.account_id = ${account}::uuid AND lower(s.key) = lower(${opts.secretKey})
      ORDER BY g.granted_at DESC
    `;
  } else if (opts.agentKey) {
    rows = await sql`
      SELECT g.id, g.secret_id, s.key AS secret_key, g.agent_key, g.capabilities,
             g.granted_by, g.granted_at, g.expires_at, g.revoked_at, g.revoked_by, g.note
      FROM secret_grants g
      JOIN secrets s ON s.account_id = g.account_id AND s.id = g.secret_id
      WHERE g.account_id = ${account}::uuid AND lower(g.agent_key) = lower(${opts.agentKey})
      ORDER BY g.granted_at DESC
    `;
  } else {
    rows = await sql`
      SELECT g.id, g.secret_id, s.key AS secret_key, g.agent_key, g.capabilities,
             g.granted_by, g.granted_at, g.expires_at, g.revoked_at, g.revoked_by, g.note
      FROM secret_grants g
      JOIN secrets s ON s.account_id = g.account_id AND s.id = g.secret_id
      WHERE g.account_id = ${account}::uuid
      ORDER BY g.revoked_at IS NOT NULL ASC, g.granted_at DESC
      LIMIT 500
    `;
  }
  return rows.map((r) => rowToGrant(r as Row));
}

export async function createSecretGrant(
  sql: Sql,
  secretKey: string,
  grant: {
    agentKey: string;
    capabilities: VaultGrantCapability[];
    expiresAt: string | null;
    note: string | null;
  },
  actor: SecretActor,
): Promise<SecretGrantView> {
  const account = currentAccount();
  const existing = await getSecretMetadata(sql, secretKey);
  if (!existing) throw new SecretVaultError(`Secret "${secretKey}" not found`, 404);
  const id = crypto.randomUUID();
  const rows = await sql`
    INSERT INTO secret_grants
      (account_id, id, secret_id, agent_key, capabilities, granted_by, expires_at, note)
    VALUES
      (${account}::uuid, ${id}, ${existing.id}, ${grant.agentKey},
       ${grant.capabilities}::text[], ${actor.id}, ${grant.expiresAt}, ${grant.note})
    RETURNING id, secret_id, agent_key, capabilities, granted_by, granted_at, expires_at, revoked_at, revoked_by, note
  `;
  await recordSecretAudit(sql, {
    secretId: existing.id,
    secretKey: existing.key,
    action: "grant",
    actor,
    detail: { agentKey: grant.agentKey, capabilities: grant.capabilities, expiresAt: grant.expiresAt },
  });
  return { ...rowToGrant(rows[0] as Row), secretKey: existing.key };
}

export async function revokeSecretGrant(
  sql: Sql,
  secretKey: string,
  grantId: string,
  actor: SecretActor,
): Promise<void> {
  const account = currentAccount();
  const existing = await getSecretMetadata(sql, secretKey);
  if (!existing) throw new SecretVaultError(`Secret "${secretKey}" not found`, 404);
  const updated = await sql`
    UPDATE secret_grants
    SET revoked_at = now(), revoked_by = ${actor.id}
    WHERE account_id = ${account}::uuid AND secret_id = ${existing.id} AND id = ${grantId} AND revoked_at IS NULL
    RETURNING agent_key
  `;
  if (updated.length === 0) throw new SecretVaultError("Grant not found or already revoked", 404);
  await recordSecretAudit(sql, {
    secretId: existing.id,
    secretKey: existing.key,
    action: "grant_revoke",
    actor,
    detail: { grantId, agentKey: String(updated[0]!.agent_key) },
  });
}

// ---------- Bulk & Inventory Imports (PRJ-2555) ----------

export async function bulkImportSecrets(
  sql: Sql,
  env: Env,
  entries: SecretCreateDraft[],
  mode: "skip" | "overwrite",
  actor: SecretActor,
): Promise<{ created: number; updated: number; filled: number; skipped: number; keys: string[] }> {
  const account = currentAccount();
  let created = 0;
  let updated = 0;
  let filled = 0;
  let skipped = 0;
  const keys: string[] = [];

  for (const draft of entries) {
    const existing = await getSecretMetadata(sql, draft.key);
    const decision = bulkImportDecision(existing?.valueStatus ?? null, draft, mode);
    if (decision === "skip") {
      skipped += 1;
      continue;
    }
    if (decision === "create") {
      await createSecret(sql, env, draft, actor);
      created += 1;
      keys.push(draft.key);
      continue;
    }
    if (decision === "fill") {
      // Fill a names-only inventory entry with the real value. Value only:
      // the inventory metadata (system/project/external location) stays.
      await updateSecret(sql, env, existing!.key, { value: draft.value }, actor);
      filled += 1;
      keys.push(existing!.key);
      continue;
    }
    await updateSecret(
      sql,
      env,
      existing!.key,
      {
        value: draft.value,
        category: draft.category,
        systemSlug: draft.systemSlug,
        service: draft.service,
        environment: draft.environment,
        projectSlug: draft.projectSlug,
        tags: draft.tags,
      },
      actor,
    );
    updated += 1;
    keys.push(existing!.key);
  }

  invalidateSecretsCache(account);
  await recordSecretAudit(sql, {
    secretId: null,
    secretKey: `bulk:${entries.length}`,
    action: "bulk_import",
    actor,
    detail: { mode, created, updated, filled, skipped },
  });
  return { created, updated, filled, skipped, keys };
}

export async function importSecretInventory(
  sql: Sql,
  env: Env,
  input: {
    systemSlug: string;
    environment: SecretCreateDraft["environment"];
    projectSlug: string | null;
    externalLocation: string | null;
    category: SecretCreateDraft["category"];
    tags: string[];
    names: string[];
  },
  actor: SecretActor,
): Promise<{ created: number; skipped: number; keys: string[] }> {
  let created = 0;
  let skipped = 0;
  const keys: string[] = [];

  for (const name of input.names) {
    const existing = await getSecretMetadata(sql, name);
    if (existing) {
      skipped += 1;
      continue;
    }
    await createSecret(
      sql,
      env,
      {
        key: name,
        name,
        value: "",
        category: input.category,
        systemSlug: input.systemSlug,
        service: input.systemSlug,
        environment: input.environment,
        projectSlug: input.projectSlug,
        scopes: [],
        owner: actor.id,
        tags: [...input.tags, "inventory"],
        description: "Imported name only — value has not been entered yet.",
        externalLocation: input.externalLocation,
        valueFormat: "single",
        valueStatus: "name_only",
        rotationCadenceDays: null,
        expiresAt: null,
      },
      actor,
    );
    created += 1;
    keys.push(name);
  }

  await recordSecretAudit(sql, {
    secretId: null,
    secretKey: `inventory:${input.systemSlug}`,
    action: "inventory_import",
    actor,
    detail: { systemSlug: input.systemSlug, environment: input.environment, created, skipped },
  });
  return { created, skipped, keys };
}

// ---------- Master Key Re-wrap (PRJ-2547) ----------

export async function rewrapAllSecretDeks(
  sql: Sql,
  env: Env,
  actor: SecretActor,
): Promise<{ rewrapped: number; skipped: number; targetKeyId: string }> {
  const account = currentAccount();
  const targetKeyId = activeKeyId(env);
  const rows = await sql`
    SELECT secret_id, wrapped_dek, dek_iv, key_id, enc_version
    FROM secret_values
    WHERE account_id = ${account}::uuid AND wrapped_dek IS NOT NULL AND dek_iv IS NOT NULL
  `;
  let rewrapped = 0;
  let skipped = 0;
  for (const row of rows) {
    const currentKeyId = String(row.key_id ?? "primary");
    if (currentKeyId === targetKeyId && Number(row.enc_version) === 3) {
      skipped += 1;
      continue;
    }
    const next = await rewrapSecretDek(
      env,
      {
        wrappedDek: String(row.wrapped_dek),
        dekIv: String(row.dek_iv),
        keyId: currentKeyId,
        encVersion: Number(row.enc_version ?? 3),
      },
      account,
      String(row.secret_id),
    );
    await sql`
      UPDATE secret_values SET
        wrapped_dek = ${next.wrappedDek},
        dek_iv = ${next.dekIv},
        key_id = ${next.keyId},
        enc_version = ${next.encVersion},
        updated_at = now()
      WHERE account_id = ${account}::uuid AND secret_id = ${String(row.secret_id)}
    `;
    rewrapped += 1;
  }
  await recordSecretAudit(sql, {
    secretId: null,
    secretKey: `rewrap:${targetKeyId}`,
    action: "rewrap",
    actor,
    detail: { rewrapped, skipped, targetKeyId },
  });
  return { rewrapped, skipped, targetKeyId };
}

// ---------- Encrypted Export / Restore (PRJ-2556) ----------

export async function exportVaultEncrypted(
  sql: Sql,
  env: Env,
  passphrase: string,
  actor: SecretActor,
): Promise<VaultExportBundle> {
  const account = currentAccount();
  const rows = await sql`
    SELECT s.id, s.key, s.name, s.category, s.system_slug, s.service, s.environment,
           s.project_slug, s.scopes, s.owner, s.tags, s.description, s.external_location,
           s.value_format, s.value_status, s.rotation_cadence_days, s.expires_at,
           v.ciphertext, v.iv, v.wrapped_dek, v.dek_iv, v.aad_version, v.key_id, v.enc_version
    FROM secrets s
    LEFT JOIN secret_values v
      ON v.account_id = s.account_id AND v.secret_id = s.id
    WHERE s.account_id = ${account}::uuid AND s.revoked_at IS NULL
    ORDER BY lower(s.key) ASC
  `;
  const exported: Record<string, unknown>[] = [];
  for (const row of rows) {
    const valueStatus = String(row.value_status ?? "stored") === "name_only" ? "name_only" : "stored";
    let value = "";
    if (valueStatus === "stored" && row.ciphertext && row.iv) {
      value = await decryptSecretValue(
        env,
        {
          ciphertext: String(row.ciphertext),
          iv: String(row.iv),
          wrappedDek: text(row.wrapped_dek),
          dekIv: text(row.dek_iv),
          aadVersion: row.aad_version === null ? null : Number(row.aad_version),
          keyId: String(row.key_id ?? "primary"),
          encVersion: Number(row.enc_version ?? 3),
        },
        aadFromMeta(account, {
          id: String(row.id),
          systemSlug: String(row.system_slug ?? "other"),
          projectSlug: text(row.project_slug),
          environment: String(row.environment),
        }),
      );
    }
    exported.push({
      key: String(row.key),
      name: String(row.name),
      value,
      valueStatus,
      category: String(row.category),
      systemSlug: String(row.system_slug ?? "other"),
      service: text(row.service),
      environment: String(row.environment),
      projectSlug: text(row.project_slug),
      scopes: Array.isArray(row.scopes) ? row.scopes.map(String) : [],
      owner: text(row.owner),
      tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
      description: text(row.description),
      externalLocation: text(row.external_location),
      valueFormat: String(row.value_format ?? "single"),
      rotationCadenceDays: row.rotation_cadence_days === null ? null : Number(row.rotation_cadence_days),
      expiresAt: isoOrNull(row.expires_at),
    });
  }
  const bundle = await encryptVaultExport(passphrase, exported);
  await recordSecretAudit(sql, {
    secretId: null,
    secretKey: `export:${exported.length}`,
    action: "export",
    actor,
    detail: { entryCount: exported.length, format: bundle.format },
  });
  return bundle;
}

export async function restoreVaultEncrypted(
  sql: Sql,
  env: Env,
  passphrase: string,
  bundle: VaultExportBundle,
  opts: { mode: "skip" | "overwrite"; dryRun: boolean },
  actor: SecretActor,
): Promise<{ dryRun: boolean; total: number; created: number; updated: number; filled: number; skipped: number }> {
  const entries = (await decryptVaultExport(passphrase, bundle)) as SecretCreateDraft[];
  if (opts.dryRun) {
    let wouldCreate = 0;
    let wouldUpdate = 0;
    let wouldFill = 0;
    let wouldSkip = 0;
    for (const entry of entries) {
      const existing = await getSecretMetadata(sql, entry.key);
      const decision = bulkImportDecision(existing?.valueStatus ?? null, entry, opts.mode);
      if (decision === "create") wouldCreate += 1;
      else if (decision === "update") wouldUpdate += 1;
      else if (decision === "fill") wouldFill += 1;
      else wouldSkip += 1;
    }
    return { dryRun: true, total: entries.length, created: wouldCreate, updated: wouldUpdate, filled: wouldFill, skipped: wouldSkip };
  }
  const result = await bulkImportSecrets(sql, env, entries, opts.mode, actor);
  await recordSecretAudit(sql, {
    secretId: null,
    secretKey: `restore:${entries.length}`,
    action: "restore",
    actor,
    detail: { mode: opts.mode, created: result.created, updated: result.updated, filled: result.filled, skipped: result.skipped },
  });
  return { dryRun: false, total: entries.length, created: result.created, updated: result.updated, filled: result.filled, skipped: result.skipped };
}

// ---------- Audit Log & Health (PRJ-2553, PRJ-2559) ----------

export async function listSecretAuditLog(
  sql: Sql,
  opts: { key?: string | null; action?: string | null; actor?: string | null; limit: number; offset: number },
): Promise<{ total: number; limit: number; offset: number; entries: SecretAuditEntryView[]; unusualRevealAlert: boolean }> {
  const account = currentAccount();
  const rows = await sql`
    SELECT id, secret_id, secret_key, action, outcome, actor_type, actor_id, via, ip_hash, detail, created_at
    FROM secret_audit_log
    WHERE account_id = ${account}::uuid
    ORDER BY created_at DESC, id DESC
    LIMIT 1000
  `;
  const keyNeedle = opts.key?.trim().toLowerCase() ?? null;
  const actionNeedle = opts.action?.trim().toLowerCase() ?? null;
  const actorNeedle = opts.actor?.trim().toLowerCase() ?? null;

  const filtered = rows
    .map((r) => rowToAudit(r as Row))
    .filter((entry) => {
      if (keyNeedle && entry.secretKey.toLowerCase() !== keyNeedle) return false;
      if (actionNeedle && entry.action !== actionNeedle) return false;
      if (actorNeedle && !entry.actorId.toLowerCase().includes(actorNeedle)) return false;
      return true;
    });

  const windowCutoff = Date.now() - SECRET_LIMITS.unusualRevealWindowMs;
  const recentReveals = rows.filter((r) => {
    const act = String(r.action);
    const ts = isoOrNull(r.created_at);
    return (act === "read" || act === "copy") && ts && Date.parse(ts) >= windowCutoff;
  }).length;

  return {
    total: filtered.length,
    limit: opts.limit,
    offset: opts.offset,
    entries: filtered.slice(opts.offset, opts.offset + opts.limit),
    unusualRevealAlert: recentReveals >= SECRET_LIMITS.unusualRevealThreshold,
  };
}

export async function getVaultHealth(
  sql: Sql,
  env: Env,
): Promise<{
  ok: boolean;
  configured: boolean;
  dedicatedKey: boolean;
  keyId: string;
  encVersion: number;
  decryptProbeOk: boolean;
  decryptProbeError?: string;
  auditWritable: boolean;
  counts: {
    total: number;
    nameOnly: number;
    revoked: number;
    expiringSoon: number;
    overdueRotation: number;
    recentDenied: number;
    recentReveals: number;
  };
}> {
  const account = currentAccount();
  const configured = secretsEncryptionConfigured(env);
  const probe = await runVaultCryptoProbe(env);
  const { items } = await loadMetadataIndex(sql);
  const cutoff = new Date(Date.now() - 24 * 3_600_000).toISOString();
  const recentRows = await sql`
    SELECT action, count(*)::int AS cnt
    FROM secret_audit_log
    WHERE account_id = ${account}::uuid AND created_at >= ${cutoff}::timestamptz
      AND action IN ('denied', 'read', 'copy')
    GROUP BY action
  `;
  let recentDenied = 0;
  let recentReveals = 0;
  for (const r of recentRows) {
    if (String(r.action) === "denied") recentDenied = Number(r.cnt);
    if (String(r.action) === "read" || String(r.action) === "copy") recentReveals += Number(r.cnt);
  }
  const counts = {
    total: items.length,
    nameOnly: items.filter((i) => i.valueStatus === "name_only").length,
    revoked: items.filter((i) => Boolean(i.revokedAt)).length,
    expiringSoon: items.filter((i) => i.rotationStatus === "expiring_soon" || i.rotationStatus === "expired").length,
    overdueRotation: items.filter((i) => i.rotationStatus === "rotation_due" || i.rotationStatus === "rotation_overdue").length,
    recentDenied,
    recentReveals,
  };
  return {
    ok: configured && probe.ok,
    configured,
    dedicatedKey: usingDedicatedSecretsKey(env),
    keyId: activeKeyId(env),
    encVersion: 3,
    decryptProbeOk: probe.ok,
    decryptProbeError: probe.error,
    auditWritable: true,
    counts,
  };
}
