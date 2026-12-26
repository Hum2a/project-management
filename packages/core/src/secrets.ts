/**
 * Pure validation, parsing, hinting, systems, grants, rotation status,
 * inventory import, export format, and .env/JSON import helpers for the
 * Credential Vault (PRJ-2545..PRJ-2559). Zero runtime dependencies.
 */

export const SECRET_CATEGORIES = [
  "api_key",
  "oauth",
  "database",
  "webhook",
  "ssh",
  "certificate",
  "env",
  "password",
  "other",
] as const;
export type SecretCategory = (typeof SECRET_CATEGORIES)[number];

export const SECRET_ENVIRONMENTS = ["production", "staging", "development", "shared"] as const;
export type SecretEnvironment = (typeof SECRET_ENVIRONMENTS)[number];

export const SECRET_FORMATS = ["single", "multiline", "json", "env"] as const;
export type SecretFormat = (typeof SECRET_FORMATS)[number];

export const SECRET_VALUE_STATUSES = ["stored", "name_only"] as const;
export type SecretValueStatus = (typeof SECRET_VALUE_STATUSES)[number];

export const VAULT_GRANT_CAPABILITIES = [
  "read_meta",
  "use",
  "reveal",
  "rotate",
  "revoke",
] as const;
export type VaultGrantCapability = (typeof VAULT_GRANT_CAPABILITIES)[number];

export const SECRET_AUDIT_ACTIONS = [
  "create",
  "update",
  "rotate",
  "read",
  "copy",
  "revoke",
  "grant",
  "grant_revoke",
  "bulk_import",
  "inventory_import",
  "export",
  "restore",
  "rewrap",
  "delete",
  "denied",
] as const;
export type SecretAuditAction = (typeof SECRET_AUDIT_ACTIONS)[number];

export const VAULT_EXPORT_FORMAT = "pm-vault-export-v1" as const;

export const SECRET_LIMITS = {
  maxKeyLength: 120,
  maxNameLength: 160,
  maxServiceLength: 80,
  maxSystemSlugLength: 64,
  maxProjectSlugLength: 80,
  maxOwnerLength: 80,
  maxExternalLocationLength: 240,
  maxDescriptionLength: 1_000,
  maxScopes: 32,
  maxScopeLength: 64,
  maxTags: 16,
  maxTagLength: 40,
  maxValueBytes: 64 * 1024,
  maxBulkEntries: 200,
  maxInventoryNames: 500,
  minExportPassphraseLength: 12,
  defaultPageLimit: 50,
  maxPageLimit: 200,
  lastAccessedThrottleMs: 5 * 60 * 1_000,
  metadataCacheTtlMs: 15_000,
  expiringSoonDays: 30,
  rotationDueDays: 14,
  unusualRevealWindowMs: 15 * 60 * 1_000,
  unusualRevealThreshold: 20,
} as const;

export interface VaultSystemView {
  slug: string;
  name: string;
  description: string | null;
  rotationUrl: string | null;
  rotationNotes: string | null;
  icon: string;
  sortOrder: number;
  createdAt?: string;
  updatedAt?: string;
}

export const DEFAULT_VAULT_SYSTEMS: readonly VaultSystemView[] = [
  {
    slug: "cloudflare",
    name: "Cloudflare",
    description: "API tokens, Workers secrets, Hyperdrive, R2, Turnstile, Access",
    rotationUrl: "https://dash.cloudflare.com/profile/api-tokens",
    rotationNotes: "Create a scoped replacement token, update Worker secrets, verify smoke tests, then roll/revoke the old token.",
    icon: "cloud",
    sortOrder: 10,
  },
  {
    slug: "github",
    name: "GitHub",
    description: "PATs, GitHub App keys, Actions/Dependabot secrets, webhook secrets",
    rotationUrl: "https://github.com/settings/tokens",
    rotationNotes: "Mint a fine-grained replacement token scoped to required repos only, update consumers, then delete the old token.",
    icon: "git-branch",
    sortOrder: 20,
  },
  {
    slug: "linear",
    name: "Linear",
    description: "Workspace API keys, OAuth client secrets, webhook signing secrets",
    rotationUrl: "https://linear.app/settings/api",
    rotationNotes: "Generate a new personal or OAuth key, update Projects/agents, then revoke the previous key.",
    icon: "list-checks",
    sortOrder: 30,
  },
  {
    slug: "projects",
    name: "Projects",
    description: "Projects hub internal tokens, board tokens, encryption KEK references",
    rotationUrl: "https://projects.humza.website/settings",
    rotationNotes: "Set previous KEK in SECRETS_ENCRYPTION_KEY_PREVIOUS, run DEK re-wrap, verify health probe, then drop previous KEK.",
    icon: "folder-kanban",
    sortOrder: 40,
  },
  {
    slug: "finance",
    name: "Finance",
    description: "Finance app secrets, API tokens, backup encryption keys",
    rotationUrl: "https://finance.humza.website/settings",
    rotationNotes: "Rotate via Finance step-up settings, update agent tokens, then revoke old values.",
    icon: "wallet",
    sortOrder: 50,
  },
  {
    slug: "google",
    name: "Google",
    description: "OAuth clients, service accounts, Gemini API keys, Workspace tokens",
    rotationUrl: "https://console.cloud.google.com/apis/credentials",
    rotationNotes: "Create a replacement key/secret in Cloud Console, restrict referrers/APIs, swap consumers, then disable old key.",
    icon: "globe",
    sortOrder: 60,
  },
  {
    slug: "neon",
    name: "Neon",
    description: "Database URLs, API keys, pooled/direct role credentials",
    rotationUrl: "https://console.neon.tech/",
    rotationNotes: "Reset role password or create replacement API key, update Hyperdrive/secrets, and verify DB connectivity.",
    icon: "database",
    sortOrder: 70,
  },
  {
    slug: "resend",
    name: "Resend",
    description: "Email sending API keys and webhook signing secrets",
    rotationUrl: "https://resend.com/api-keys",
    rotationNotes: "Create a domain-scoped replacement API key, deploy consumers, confirm delivery, then revoke the old key.",
    icon: "mail",
    sortOrder: 80,
  },
  {
    slug: "stripe",
    name: "Stripe",
    description: "Restricted API keys and webhook endpoint signing secrets",
    rotationUrl: "https://dashboard.stripe.com/apikeys",
    rotationNotes: "Roll restricted keys with a short expiry overlap window so live webhooks do not drop.",
    icon: "credit-card",
    sortOrder: 90,
  },
  {
    slug: "openai",
    name: "OpenAI",
    description: "Project-scoped API keys",
    rotationUrl: "https://platform.openai.com/api-keys",
    rotationNotes: "Issue a new project key with spending limits, update consumers, then revoke the old key.",
    icon: "sparkles",
    sortOrder: 100,
  },
  {
    slug: "anthropic",
    name: "Anthropic",
    description: "Workspace API keys",
    rotationUrl: "https://console.anthropic.com/settings/keys",
    rotationNotes: "Create a new workspace key, update consumers, then delete the old key.",
    icon: "cpu",
    sortOrder: 110,
  },
  {
    slug: "other",
    name: "Other",
    description: "General third-party services and uncategorised credentials",
    rotationUrl: null,
    rotationNotes: "Record the provider console URL in external location for faster rotation.",
    icon: "key-round",
    sortOrder: 999,
  },
];

const KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/;
const SLUG_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const AGENT_KEY_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export type RotationStatus =
  | "healthy"
  | "expiring_soon"
  | "expired"
  | "rotation_due"
  | "rotation_overdue"
  | "revoked"
  | "name_only";

export interface SecretMetadataView {
  id: string;
  key: string;
  name: string;
  category: SecretCategory;
  systemSlug: string;
  service: string | null;
  environment: SecretEnvironment;
  projectSlug: string | null;
  scopes: string[];
  owner: string | null;
  tags: string[];
  description: string | null;
  externalLocation: string | null;
  valueHint: string;
  valueFormat: SecretFormat;
  valueStatus: SecretValueStatus;
  keyVersion: number;
  rotationCadenceDays: number | null;
  expiresAt: string | null;
  revokedAt: string | null;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
  rotatedAt: string | null;
  lastAccessedAt: string | null;
  rotationStatus?: RotationStatus;
}

export interface SecretVersionView {
  version: number;
  valueHint: string;
  valueStatus: SecretValueStatus;
  createdBy: string;
  createdAt: string;
  revokedAt: string | null;
  purgedAt: string | null;
}

export interface SecretGrantView {
  id: string;
  secretId: string;
  secretKey?: string;
  agentKey: string;
  capabilities: VaultGrantCapability[];
  grantedBy: string;
  grantedAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  revokedBy: string | null;
  note: string | null;
}

export interface SecretAuditEntryView {
  id: number;
  secretId: string | null;
  secretKey: string;
  action: SecretAuditAction;
  outcome: "ok" | "error";
  actorType: "session" | "mcp" | "admin" | "agent";
  actorId: string;
  via: "web" | "api" | "mcp";
  ipHash: string | null;
  detail: Record<string, unknown>;
  createdAt: string;
}

export interface SecretCreateDraft {
  key: string;
  name: string;
  value: string;
  category: SecretCategory;
  systemSlug: string;
  service: string | null;
  environment: SecretEnvironment;
  projectSlug: string | null;
  scopes: string[];
  owner: string | null;
  tags: string[];
  description: string | null;
  externalLocation: string | null;
  valueFormat: SecretFormat;
  valueStatus: SecretValueStatus;
  rotationCadenceDays: number | null;
  expiresAt: string | null;
}

export interface SecretPatchDraft {
  name?: string;
  value?: string;
  category?: SecretCategory;
  systemSlug?: string;
  service?: string | null;
  environment?: SecretEnvironment;
  projectSlug?: string | null;
  scopes?: string[];
  owner?: string | null;
  tags?: string[];
  description?: string | null;
  externalLocation?: string | null;
  valueFormat?: SecretFormat;
  rotationCadenceDays?: number | null;
  expiresAt?: string | null;
}

export interface SecretListQuery {
  q: string | null;
  category: SecretCategory | null;
  system: string | null;
  environment: SecretEnvironment | null;
  service: string | null;
  project: string | null;
  tag: string | null;
  status: RotationStatus | null;
  valueStatus: SecretValueStatus | null;
  limit: number;
  offset: number;
}

export interface VaultExportBundle {
  format: typeof VAULT_EXPORT_FORMAT;
  createdAt: string;
  entryCount: number;
  kdf: "PBKDF2-SHA-256";
  iterations: number;
  salt: string;
  cipher: "AES-256-GCM";
  iv: string;
  ciphertext: string;
}

export type SecretParseResult<T> = { ok: true; value: T } | { ok: false; error: string; status: 400 };

export function isSecretCategory(value: unknown): value is SecretCategory {
  return typeof value === "string" && (SECRET_CATEGORIES as readonly string[]).includes(value);
}

export function isSecretEnvironment(value: unknown): value is SecretEnvironment {
  return typeof value === "string" && (SECRET_ENVIRONMENTS as readonly string[]).includes(value);
}

export function isSecretFormat(value: unknown): value is SecretFormat {
  return typeof value === "string" && (SECRET_FORMATS as readonly string[]).includes(value);
}

export function isSecretValueStatus(value: unknown): value is SecretValueStatus {
  return typeof value === "string" && (SECRET_VALUE_STATUSES as readonly string[]).includes(value);
}

export function isVaultGrantCapability(value: unknown): value is VaultGrantCapability {
  return typeof value === "string" && (VAULT_GRANT_CAPABILITIES as readonly string[]).includes(value);
}

export function isRotationStatus(value: unknown): value is RotationStatus {
  return typeof value === "string" && [
    "healthy",
    "expiring_soon",
    "expired",
    "rotation_due",
    "rotation_overdue",
    "revoked",
    "name_only",
  ].includes(value);
}

export function normalizeSecretKey(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > SECRET_LIMITS.maxKeyLength) return null;
  if (!KEY_PATTERN.test(trimmed)) return null;
  return trimmed;
}

export function normalizeSystemSlug(raw: unknown): string {
  if (typeof raw !== "string") return "other";
  const slug = raw.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  if (!slug || !SLUG_PATTERN.test(slug)) return "other";
  return slug;
}

export function normalizeAgentKey(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const key = raw.trim().toLowerCase();
  if (!key || !AGENT_KEY_PATTERN.test(key)) return null;
  return key;
}

/**
 * Produce a safe, redacted display hint without exposing secret material.
 * Never reveals prefix tokens or short values in full.
 */
export function secretValueHint(value: string): string {
  const length = value.length;
  if (length === 0) return "empty";
  if (value.includes("\n")) {
    const lines = value.split(/\r?\n/).length;
    return `${lines} lines · ${length} chars`;
  }
  if (length >= 16) {
    return `••••${value.slice(-4)} (${length} chars)`;
  }
  return `•••• (${length} chars)`;
}

function cleanOptionalText(value: unknown, maxLen: number): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLen);
}

function cleanStringArray(value: unknown, maxItems: number, maxLen: number, lower = false): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const cleaned = (lower ? item.trim().toLowerCase() : item.trim()).slice(0, maxLen);
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= maxItems) break;
  }
  return out;
}

function cleanTags(value: unknown): string[] {
  return cleanStringArray(value, SECRET_LIMITS.maxTags, SECRET_LIMITS.maxTagLength, true);
}

function cleanScopes(value: unknown): string[] {
  return cleanStringArray(value, SECRET_LIMITS.maxScopes, SECRET_LIMITS.maxScopeLength, false);
}

function cleanPositiveDays(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.min(3650, Math.floor(num));
}

function cleanIsoDate(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  if (typeof value !== "string") return null;
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) return null;
  return new Date(parsed).toISOString();
}

export function detectSecretFormat(value: string): SecretFormat {
  const trimmed = value.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      JSON.parse(trimmed);
      return "json";
    } catch {
      /* fall through */
    }
  }
  if (value.includes("\n")) return "multiline";
  return "single";
}

export function computeRotationStatus(
  entry: {
    revokedAt?: string | null;
    valueStatus?: SecretValueStatus;
    expiresAt?: string | null;
    rotationCadenceDays?: number | null;
    rotatedAt?: string | null;
    createdAt?: string | null;
  },
  nowMs: number = Date.now(),
): RotationStatus {
  if (entry.revokedAt) return "revoked";
  if (entry.valueStatus === "name_only") return "name_only";

  if (entry.expiresAt) {
    const expMs = Date.parse(entry.expiresAt);
    if (!Number.isNaN(expMs)) {
      if (expMs <= nowMs) return "expired";
      if (expMs <= nowMs + SECRET_LIMITS.expiringSoonDays * 86_400_000) return "expiring_soon";
    }
  }

  if (entry.rotationCadenceDays && entry.rotationCadenceDays > 0) {
    const basis = entry.rotatedAt ?? entry.createdAt ?? null;
    if (basis) {
      const basisMs = Date.parse(basis);
      if (!Number.isNaN(basisMs)) {
        const dueMs = basisMs + entry.rotationCadenceDays * 86_400_000;
        if (dueMs <= nowMs) return "rotation_overdue";
        if (dueMs <= nowMs + SECRET_LIMITS.rotationDueDays * 86_400_000) return "rotation_due";
      }
    }
  }

  return "healthy";
}

export function grantAllows(
  grant: { capabilities: readonly string[]; expiresAt: string | null; revokedAt: string | null } | null | undefined,
  needed: VaultGrantCapability,
  nowMs: number = Date.now(),
): boolean {
  if (!grant) return false;
  if (grant.revokedAt) return false;
  if (grant.expiresAt) {
    const exp = Date.parse(grant.expiresAt);
    if (!Number.isNaN(exp) && exp <= nowMs) return false;
  }
  if (grant.capabilities.includes(needed)) return true;
  // `use`, `reveal`, `rotate`, `revoke` imply `read_meta` for that specific granted key.
  if (needed === "read_meta" && grant.capabilities.length > 0) return true;
  return false;
}

export function parseSecretCreate(raw: unknown): SecretParseResult<SecretCreateDraft> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Request body must be a JSON object", status: 400 };
  }
  const obj = raw as Record<string, unknown>;
  const key = normalizeSecretKey(obj.key);
  if (!key) {
    return {
      ok: false,
      error: "key must be 1-120 chars using letters, numbers, '.', '_', '/', or '-'",
      status: 400,
    };
  }
  const valueStatus: SecretValueStatus = obj.valueStatus === "name_only" ? "name_only" : "stored";
  let value = "";
  if (valueStatus === "stored") {
    if (typeof obj.value !== "string") {
      return { ok: false, error: "value must be a string", status: 400 };
    }
    if (obj.value.length > SECRET_LIMITS.maxValueBytes) {
      return { ok: false, error: `value exceeds ${SECRET_LIMITS.maxValueBytes} bytes`, status: 400 };
    }
    value = obj.value;
  }
  const nameRaw = typeof obj.name === "string" ? obj.name.trim() : "";
  const name = (nameRaw || key).slice(0, SECRET_LIMITS.maxNameLength);
  const category: SecretCategory = obj.category === undefined ? "api_key"
    : isSecretCategory(obj.category) ? obj.category : "other";
  const environment: SecretEnvironment = obj.environment === undefined ? "shared"
    : isSecretEnvironment(obj.environment) ? obj.environment : "shared";
  const valueFormat: SecretFormat = valueStatus === "name_only"
    ? "single"
    : obj.valueFormat === undefined
      ? detectSecretFormat(value)
      : isSecretFormat(obj.valueFormat) ? obj.valueFormat : "single";
  const expiresAt = cleanIsoDate(obj.expiresAt) ?? null;
  const service = cleanOptionalText(obj.service, SECRET_LIMITS.maxServiceLength);
  const systemSlug = obj.systemSlug !== undefined || obj.system !== undefined
    ? normalizeSystemSlug(obj.systemSlug ?? obj.system)
    : service ? normalizeSystemSlug(service) : "other";

  return {
    ok: true,
    value: {
      key,
      name,
      value,
      category,
      systemSlug,
      service: service ?? systemSlug,
      environment,
      projectSlug: cleanOptionalText(obj.projectSlug ?? obj.project, SECRET_LIMITS.maxProjectSlugLength),
      scopes: cleanScopes(obj.scopes),
      owner: cleanOptionalText(obj.owner, SECRET_LIMITS.maxOwnerLength),
      tags: cleanTags(obj.tags),
      description: cleanOptionalText(obj.description, SECRET_LIMITS.maxDescriptionLength),
      externalLocation: cleanOptionalText(obj.externalLocation, SECRET_LIMITS.maxExternalLocationLength),
      valueFormat,
      valueStatus,
      rotationCadenceDays: cleanPositiveDays(obj.rotationCadenceDays),
      expiresAt,
    },
  };
}

export function parseSecretPatch(raw: unknown): SecretParseResult<SecretPatchDraft> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Request body must be a JSON object", status: 400 };
  }
  const obj = raw as Record<string, unknown>;
  const patch: SecretPatchDraft = {};

  if (obj.name !== undefined) {
    if (typeof obj.name !== "string" || !obj.name.trim()) {
      return { ok: false, error: "name must be a non-empty string", status: 400 };
    }
    patch.name = obj.name.trim().slice(0, SECRET_LIMITS.maxNameLength);
  }
  if (obj.value !== undefined) {
    if (typeof obj.value !== "string") {
      return { ok: false, error: "value must be a string", status: 400 };
    }
    if (obj.value.length > SECRET_LIMITS.maxValueBytes) {
      return { ok: false, error: `value exceeds ${SECRET_LIMITS.maxValueBytes} bytes`, status: 400 };
    }
    patch.value = obj.value;
    if (obj.valueFormat === undefined) {
      patch.valueFormat = detectSecretFormat(obj.value);
    }
  }
  if (obj.category !== undefined) {
    if (!isSecretCategory(obj.category)) return { ok: false, error: "invalid category", status: 400 };
    patch.category = obj.category;
  }
  if (obj.systemSlug !== undefined || obj.system !== undefined) {
    patch.systemSlug = normalizeSystemSlug(obj.systemSlug ?? obj.system);
  }
  if (obj.environment !== undefined) {
    if (!isSecretEnvironment(obj.environment)) return { ok: false, error: "invalid environment", status: 400 };
    patch.environment = obj.environment;
  }
  if (obj.valueFormat !== undefined) {
    if (!isSecretFormat(obj.valueFormat)) return { ok: false, error: "invalid valueFormat", status: 400 };
    patch.valueFormat = obj.valueFormat;
  }
  if (obj.service !== undefined) patch.service = cleanOptionalText(obj.service, SECRET_LIMITS.maxServiceLength);
  if (obj.projectSlug !== undefined || obj.project !== undefined) {
    patch.projectSlug = cleanOptionalText(obj.projectSlug ?? obj.project, SECRET_LIMITS.maxProjectSlugLength);
  }
  if (obj.scopes !== undefined) patch.scopes = cleanScopes(obj.scopes);
  if (obj.owner !== undefined) patch.owner = cleanOptionalText(obj.owner, SECRET_LIMITS.maxOwnerLength);
  if (obj.description !== undefined) patch.description = cleanOptionalText(obj.description, SECRET_LIMITS.maxDescriptionLength);
  if (obj.externalLocation !== undefined) {
    patch.externalLocation = cleanOptionalText(obj.externalLocation, SECRET_LIMITS.maxExternalLocationLength);
  }
  if (obj.tags !== undefined) patch.tags = cleanTags(obj.tags);
  if (obj.rotationCadenceDays !== undefined) patch.rotationCadenceDays = cleanPositiveDays(obj.rotationCadenceDays);
  if (obj.expiresAt !== undefined) {
    patch.expiresAt = cleanIsoDate(obj.expiresAt) ?? null;
  }
  if (Object.keys(patch).length === 0) {
    return { ok: false, error: "No editable fields provided", status: 400 };
  }
  return { ok: true, value: patch };
}

export function parseGrantCreate(raw: unknown): SecretParseResult<{
  agentKey: string;
  capabilities: VaultGrantCapability[];
  expiresAt: string | null;
  note: string | null;
}> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Request body must be a JSON object", status: 400 };
  }
  const obj = raw as Record<string, unknown>;
  const agentKey = normalizeAgentKey(obj.agentKey ?? obj.agent);
  if (!agentKey) {
    return { ok: false, error: "agentKey must be lowercase letters, digits, '_' or '-'", status: 400 };
  }
  if (!Array.isArray(obj.capabilities) || obj.capabilities.length === 0) {
    return { ok: false, error: "capabilities must be a non-empty array", status: 400 };
  }
  const caps: VaultGrantCapability[] = [];
  for (const c of obj.capabilities) {
    if (!isVaultGrantCapability(c)) {
      return { ok: false, error: `Invalid capability "${String(c)}"`, status: 400 };
    }
    if (!caps.includes(c)) caps.push(c);
  }
  const expiresAt = cleanIsoDate(obj.expiresAt) ?? null;
  return {
    ok: true,
    value: {
      agentKey,
      capabilities: caps,
      expiresAt,
      note: cleanOptionalText(obj.note, 280),
    },
  };
}

export function parseVaultSystemInput(raw: unknown): SecretParseResult<VaultSystemView> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Request body must be a JSON object", status: 400 };
  }
  const obj = raw as Record<string, unknown>;
  const rawSlug = typeof obj.slug === "string" ? obj.slug.trim().toLowerCase() : "";
  if (!rawSlug || !SLUG_PATTERN.test(rawSlug)) {
    return { ok: false, error: "slug must be 1-64 lowercase chars (a-z, 0-9, '_', '-')", status: 400 };
  }
  const name = typeof obj.name === "string" ? obj.name.trim().slice(0, 80) : "";
  if (!name) return { ok: false, error: "name is required", status: 400 };
  const rotationUrl = cleanOptionalText(obj.rotationUrl, 240);
  if (rotationUrl && !/^https:\/\//i.test(rotationUrl)) {
    return { ok: false, error: "rotationUrl must use https://", status: 400 };
  }
  return {
    ok: true,
    value: {
      slug: rawSlug,
      name,
      description: cleanOptionalText(obj.description, 280),
      rotationUrl,
      rotationNotes: cleanOptionalText(obj.rotationNotes, 500),
      icon: cleanOptionalText(obj.icon, 40) ?? "key-round",
      sortOrder: Number.isFinite(Number(obj.sortOrder)) ? Math.max(0, Math.min(9999, Math.floor(Number(obj.sortOrder)))) : 500,
    },
  };
}

export function parseSecretInventoryInput(raw: unknown): SecretParseResult<{
  systemSlug: string;
  environment: SecretEnvironment;
  projectSlug: string | null;
  externalLocation: string | null;
  category: SecretCategory;
  tags: string[];
  names: string[];
  errors: { index: number; reason: string }[];
}> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Request body must be a JSON object", status: 400 };
  }
  const obj = raw as Record<string, unknown>;
  const rawNames = Array.isArray(obj.names)
    ? obj.names
    : typeof obj.namesText === "string"
      ? obj.namesText.split(/[\r\n,]+/)
      : null;
  if (!rawNames) {
    return { ok: false, error: "Provide names (array of strings) or namesText (newline/comma separated)", status: 400 };
  }
  const names: string[] = [];
  const seen = new Set<string>();
  const errors: { index: number; reason: string }[] = [];

  for (let i = 0; i < rawNames.length; i += 1) {
    const item = rawNames[i];
    if (typeof item !== "string") {
      errors.push({ index: i, reason: "Name must be a string" });
      continue;
    }
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = normalizeSecretKey(trimmed);
    if (!key) {
      errors.push({ index: i, reason: `Invalid secret name "${trimmed.slice(0, 40)}"` });
      continue;
    }
    const lower = key.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    names.push(key);
    if (names.length >= SECRET_LIMITS.maxInventoryNames) break;
  }

  if (names.length === 0) {
    return { ok: false, error: "No valid secret names provided", status: 400 };
  }

  return {
    ok: true,
    value: {
      systemSlug: normalizeSystemSlug(obj.systemSlug ?? obj.system),
      environment: isSecretEnvironment(obj.environment) ? obj.environment : "production",
      projectSlug: cleanOptionalText(obj.projectSlug ?? obj.project, SECRET_LIMITS.maxProjectSlugLength),
      externalLocation: cleanOptionalText(obj.externalLocation, SECRET_LIMITS.maxExternalLocationLength),
      category: isSecretCategory(obj.category) ? obj.category : "env",
      tags: cleanTags(obj.tags),
      names,
      errors,
    },
  };
}

export function isVaultExportBundle(raw: unknown): raw is VaultExportBundle {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  return obj.format === VAULT_EXPORT_FORMAT
    && obj.kdf === "PBKDF2-SHA-256"
    && typeof obj.iterations === "number"
    && obj.iterations >= 100_000
    && typeof obj.salt === "string"
    && obj.salt.length > 0
    && obj.cipher === "AES-256-GCM"
    && typeof obj.iv === "string"
    && obj.iv.length > 0
    && typeof obj.ciphertext === "string"
    && obj.ciphertext.length > 0;
}

export function parseSecretListQuery(query: Record<string, string | undefined>): SecretListQuery {
  const rawLimit = Number(query.limit ?? SECRET_LIMITS.defaultPageLimit);
  const limit = Number.isFinite(rawLimit)
    ? Math.max(1, Math.min(SECRET_LIMITS.maxPageLimit, Math.floor(rawLimit)))
    : SECRET_LIMITS.defaultPageLimit;
  const rawOffset = Number(query.offset ?? 0);
  const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.floor(rawOffset)) : 0;

  return {
    q: cleanOptionalText(query.q, 120),
    category: isSecretCategory(query.category) ? query.category : null,
    system: query.system ? normalizeSystemSlug(query.system) : null,
    environment: isSecretEnvironment(query.environment) ? query.environment : null,
    service: cleanOptionalText(query.service, SECRET_LIMITS.maxServiceLength),
    project: cleanOptionalText(query.project, SECRET_LIMITS.maxProjectSlugLength),
    tag: cleanOptionalText(query.tag, SECRET_LIMITS.maxTagLength)?.toLowerCase() ?? null,
    status: isRotationStatus(query.status) ? query.status : null,
    valueStatus: isSecretValueStatus(query.valueStatus) ? query.valueStatus : null,
    limit,
    offset,
  };
}

/**
 * Parse a `.env` text payload into SecretCreateDraft entries.
 * Supports `export KEY=value`, single/double-quoted values, and skips comments/blank lines.
 */
export function parseEnvBulkInput(
  text: string,
  defaults: {
    category?: SecretCategory;
    systemSlug?: string;
    environment?: SecretEnvironment;
    service?: string | null;
    projectSlug?: string | null;
    tags?: string[];
  } = {},
): { entries: SecretCreateDraft[]; errors: { line: number; reason: string }[] } {
  const entries: SecretCreateDraft[] = [];
  const errors: { line: number; reason: string }[] = [];
  const lines = text.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i]!;
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const withoutExport = trimmed.startsWith("export ") ? trimmed.slice(7).trim() : trimmed;
    const eqIndex = withoutExport.indexOf("=");
    if (eqIndex <= 0) {
      errors.push({ line: i + 1, reason: "Missing '=' separator" });
      continue;
    }
    const rawKey = withoutExport.slice(0, eqIndex).trim();
    const key = normalizeSecretKey(rawKey);
    if (!key) {
      errors.push({ line: i + 1, reason: `Invalid key "${rawKey}"` });
      continue;
    }
    let val = withoutExport.slice(eqIndex + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      const quote = val[0];
      val = val.slice(1, -1);
      if (quote === '"') {
        val = val.replace(/\\n/g, "\n").replace(/\\r/g, "\r").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
      }
    }
    if (entries.length >= SECRET_LIMITS.maxBulkEntries) {
      errors.push({ line: i + 1, reason: `Exceeded max ${SECRET_LIMITS.maxBulkEntries} entries per import` });
      break;
    }
    const systemSlug = defaults.systemSlug
      ? normalizeSystemSlug(defaults.systemSlug)
      : defaults.service ? normalizeSystemSlug(defaults.service) : "other";
    entries.push({
      key,
      name: key,
      value: val,
      category: defaults.category ?? "env",
      systemSlug,
      service: defaults.service ?? systemSlug,
      environment: defaults.environment ?? "shared",
      projectSlug: defaults.projectSlug ?? null,
      scopes: [],
      owner: null,
      tags: defaults.tags ?? [],
      description: null,
      externalLocation: null,
      valueFormat: detectSecretFormat(val),
      valueStatus: "stored",
      rotationCadenceDays: null,
      expiresAt: null,
    });
  }

  return { entries, errors };
}

/**
 * Strip any potentially sensitive field names recursively before writing to `secret_audit_log.detail`.
 */
const FORBIDDEN_AUDIT_KEYS = new Set([
  "value",
  "plaintext",
  "secret",
  "ciphertext",
  "iv",
  "dek",
  "dekiv",
  "wrappeddek",
  "kek",
  "token",
  "password",
  "passphrase",
  "salt",
]);

export function redactAuditDetail(detail: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(detail)) {
    if (FORBIDDEN_AUDIT_KEYS.has(k.toLowerCase())) continue;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      out[k] = redactAuditDetail(v as Record<string, unknown>);
    } else {
      out[k] = v;
    }
  }
  return out;
}
