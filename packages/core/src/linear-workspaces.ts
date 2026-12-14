/**
 * Linear workspaces synced into one archive.
 * The original workspace stays source id `linear` and display id `linear:MUD-134`.
 * Another workspace is `linear:<slug>` and `linear:<slug>:ENG-15`.
 * Secret values are never stored here — only the env var names that hold them.
 */

export interface LinearWorkspaceSpec {
  id: string;
  /** Null for the original workspace so its display ids stay `linear:IDENT`. */
  slug: string | null;
  name: string;
  /** First path segment on linear.app, used to tell stored webhooks apart. */
  urlKey: string | null;
  apiKeyEnv: string;
  webhookSecretEnv: string;
}

export interface PlannedLinearSource {
  id: string;
  name: string;
  config: Record<string, unknown>;
  apiKey: string | null;
}

const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,40})$/;
const URL_KEY = /^[a-z0-9][a-z0-9-]{0,60}$/;

export const PRIMARY_LINEAR_WORKSPACE: LinearWorkspaceSpec = {
  id: "linear",
  slug: null,
  name: "Linear",
  urlKey: "mudkips-army",
  apiKeyEnv: "LINEAR_API_KEY",
  webhookSecretEnv: "LINEAR_WEBHOOK_SECRET",
};

/** Built in so a missing JSON config still syncs LifeSmart when its secret is set. */
export const BUILTIN_LINEAR_WORKSPACES: readonly LinearWorkspaceSpec[] = [
  {
    id: "linear:lifesmart",
    slug: "lifesmart",
    name: "LifeSmart",
    urlKey: "lifesmart",
    apiKeyEnv: "LINEAR_API_KEY_LIFESMART",
    webhookSecretEnv: "LINEAR_WEBHOOK_SECRET_LIFESMART",
  },
];

export function envNameForSlug(prefix: "LINEAR_API_KEY" | "LINEAR_WEBHOOK_SECRET", slug: string): string {
  return `${prefix}_${slug.toUpperCase().replace(/-/g, "_")}`;
}

export function readEnvSecret(env: object, name: string): string | undefined {
  const value = (env as Record<string, unknown>)[name];
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/** True when LINEAR_WORKSPACES is set but is not a JSON array. The value is not logged. */
export function linearWorkspacesConfigIgnored(extraJson?: string | null): boolean {
  if (!extraJson || !extraJson.trim()) return false;
  try {
    return !Array.isArray(JSON.parse(extraJson));
  } catch {
    return true;
  }
}

export function linearWorkspaceSpecs(extraJson?: string | null): LinearWorkspaceSpec[] {
  const extras: LinearWorkspaceSpec[] = [...BUILTIN_LINEAR_WORKSPACES];
  for (const item of parseExtraWorkspaces(extraJson)) {
    if (extras.some((row) => row.slug === item.slug)) continue;
    extras.push(item);
  }
  return [PRIMARY_LINEAR_WORKSPACE, ...extras];
}

export function linearWorkspaceBySlug(slug: string, extraJson?: string | null): LinearWorkspaceSpec | null {
  const normalized = slug.trim().toLowerCase();
  if (!normalized) return null;
  return linearWorkspaceSpecs(extraJson).find((spec) => spec.slug === normalized) ?? null;
}

/**
 * Sources to register. The original workspace is always included.
 * An extra workspace whose API key secret is missing is omitted, so sync skips it
 * without an error and a deploy does not depend on that secret.
 */
export function planLinearSources(env: object, extraJson?: string | null): PlannedLinearSource[] {
  const plans: PlannedLinearSource[] = [];
  for (const spec of linearWorkspaceSpecs(extraJson)) {
    const apiKey = readEnvSecret(env, spec.apiKeyEnv) ?? null;
    if (spec.slug && !apiKey) continue;
    plans.push({
      id: spec.id,
      name: spec.name,
      config: spec.slug ? { workspace: spec.slug, urlKey: spec.urlKey } : {},
      apiKey,
    });
  }
  return plans;
}

/** Workspace named by a linear.app URL in a webhook body. Null when it is not one of ours. */
export function linearWorkspaceFromPayload(body: unknown, extraJson?: string | null): LinearWorkspaceSpec | null {
  const record = asObject(body);
  if (!record) return null;
  const data = asObject(record.data);
  const urls = [record.url, data?.url].filter((item): item is string => typeof item === "string");
  const specs = linearWorkspaceSpecs(extraJson);
  for (const url of urls) {
    const key = linearUrlKey(url);
    if (!key) continue;
    const match = specs.find((spec) => spec.urlKey === key);
    if (match) return match;
  }
  return null;
}

function parseExtraWorkspaces(extraJson?: string | null): LinearWorkspaceSpec[] {
  if (!extraJson || !extraJson.trim() || linearWorkspacesConfigIgnored(extraJson)) return [];
  const value = JSON.parse(extraJson) as unknown[];
  const specs: LinearWorkspaceSpec[] = [];
  for (const item of value) {
    const record = asObject(item);
    if (!record) continue;
    const slug = typeof record.slug === "string" ? record.slug.trim().toLowerCase() : "";
    if (!SLUG.test(slug)) continue;
    const name = typeof record.name === "string" && record.name.trim() ? record.name.trim().slice(0, 80) : slug;
    const urlKeyRaw = typeof record.urlKey === "string" && record.urlKey.trim() ? record.urlKey.trim().toLowerCase() : slug;
    if (!URL_KEY.test(urlKeyRaw)) continue;
    const apiKeyEnv = envName(record.apiKeyEnv, "LINEAR_API_KEY", slug);
    const webhookSecretEnv = envName(record.webhookSecretEnv, "LINEAR_WEBHOOK_SECRET", slug);
    specs.push({
      id: `linear:${slug}`,
      slug,
      name,
      urlKey: urlKeyRaw,
      apiKeyEnv,
      webhookSecretEnv,
    });
  }
  return specs;
}

function envName(value: unknown, prefix: "LINEAR_API_KEY" | "LINEAR_WEBHOOK_SECRET", slug: string): string {
  const pattern = prefix === "LINEAR_API_KEY" ? /^LINEAR_API_KEY_[A-Z0-9_]+$/ : /^LINEAR_WEBHOOK_SECRET_[A-Z0-9_]+$/;
  if (typeof value === "string" && pattern.test(value)) return value;
  return envNameForSlug(prefix, slug);
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function linearUrlKey(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.hostname !== "linear.app" && !parsed.hostname.endsWith(".linear.app")) return null;
    const segment = parsed.pathname.split("/").filter(Boolean)[0]?.toLowerCase() ?? "";
    return segment || null;
  } catch {
    return null;
  }
}
