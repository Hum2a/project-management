/**
 * Pure helpers behind the /api-docs request explorer: sample values, path and
 * query substitution, curl generation, header assembly and a fetch wrapper.
 *
 * Token rules (PRJ-633, PRJ-1831): credentials live in React state only.
 * Nothing in this module persists them: the only storage access is the
 * explicit legacy prefill helper, kept out of the default UI path. Real
 * tokens only ever reach the `fetch` headers. curl output uses
 * `$PLACEHOLDER` variables and anything shown on screen is masked or redacted.
 * A signed-in browser session uses same-origin cookies instead of tokens.
 */

export interface ExplorerParam {
  name: string;
  in: "query" | "path";
  required?: boolean;
  description?: string;
}

export interface ExplorerBodyField {
  name: string;
  type: string;
  description?: string;
}

export interface ExplorerEndpoint {
  method: string;
  /** OpenAPI-style path, e.g. `/api/tickets/{key}`. */
  path: string;
  params: ExplorerParam[];
  bodyFields: ExplorerBodyField[];
}

export type AuthMode = "none" | "agent" | "admin";

export interface ExplorerCredentials {
  mode: AuthMode;
  /** Board token or GitHub token (sent as `Authorization: Bearer`). */
  agentToken: string;
  /** Sent as `X-Agent` alongside a GitHub token; not a secret. */
  agentKey: string;
  adminToken: string;
}

export const EMPTY_CREDENTIALS: ExplorerCredentials = { mode: "none", agentToken: "", agentKey: "", adminToken: "" };

const MUTATING = new Set(["POST", "PATCH", "PUT", "DELETE"]);
const BODY_METHODS = new Set(["POST", "PATCH", "PUT", "DELETE"]);

export function isMutating(method: string): boolean {
  return MUTATING.has(method.toUpperCase());
}

export function supportsBody(method: string): boolean {
  return BODY_METHODS.has(method.toUpperCase());
}

/** Names of `{placeholders}` in an OpenAPI path, in order. */
export function pathParamNames(path: string): string[] {
  return [...path.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map((match) => match[1] as string);
}

/** Sensible sample for a path parameter, keyed on the route it sits in. */
export function samplePathValue(path: string, name: string): string {
  switch (name) {
    case "key":
      return path.startsWith("/api/agents") ? "muse" : "PRJ-601";
    case "id":
      if (path.startsWith("/api/projects")) return "project-management";
      if (path.startsWith("/api/issues")) return "PRJ-601";
      return "1";
    case "owner":
      return "Hum2a";
    case "repo":
      return "project-management";
    case "week":
      return "2026-12-14";
    case "year":
      return "2026";
    case "slug":
      return "lifesmart";
    default:
      return "1";
  }
}

export function defaultPathValues(endpoint: Pick<ExplorerEndpoint, "path">): Record<string, string> {
  return Object.fromEntries(pathParamNames(endpoint.path).map((name) => [name, samplePathValue(endpoint.path, name)]));
}

/** Query params start empty except `limit`, which is kept small so Try it stays fast. */
export function defaultQueryValues(endpoint: Pick<ExplorerEndpoint, "params">): Record<string, string> {
  const values: Record<string, string> = {};
  for (const param of endpoint.params) {
    if (param.in !== "query") continue;
    values[param.name] = param.name === "limit" ? "5" : "";
  }
  return values;
}

function sampleFieldValue(field: ExplorerBodyField): unknown {
  switch (field.type) {
    case "integer":
    case "number":
      return 1;
    case "boolean":
      return true;
    case "array":
      return [];
    case "object":
      return {};
    default: {
      // Descriptions list enums as `a|b|c`; take the first option as the sample.
      const options = field.description?.match(/(?:^|[\s:(])([\w-]+(?:\|[\w-]+)+)/)?.[1];
      if (options) return options.split("|")[0];
      return `<${field.name}>`;
    }
  }
}

/** Body prefill: required fields plus the first few, mirroring the catalog's curl examples. */
export function sampleBody(fields: ExplorerBodyField[]): string {
  if (fields.length === 0) return "";
  const required = fields.filter((field) => /\brequired\b/i.test(field.description ?? ""));
  const chosen = required.length > 0 ? required : fields.slice(0, 3);
  const body: Record<string, unknown> = {};
  for (const field of chosen) body[field.name] = sampleFieldValue(field);
  return JSON.stringify(body, null, 2);
}

/** Replace `{name}` placeholders with URL-encoded values; blank values stay as `{name}`. */
export function substitutePath(path: string, values: Record<string, string>): string {
  return path.replace(/\{([A-Za-z0-9_]+)\}/g, (placeholder, name: string) => {
    const value = values[name]?.trim();
    return value ? encodeURIComponent(value) : placeholder;
  });
}

export function buildQueryString(values: Record<string, string>): string {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(values)) {
    const trimmed = value.trim();
    if (trimmed) search.append(name, trimmed);
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

/** Path plus query, relative to an origin (no host). */
export function buildRequestPath(
  endpoint: Pick<ExplorerEndpoint, "path">,
  pathValues: Record<string, string>,
  queryValues: Record<string, string>,
): string {
  return `${substitutePath(endpoint.path, pathValues)}${buildQueryString(queryValues)}`;
}

/** Required path/query params that are still blank. */
export function missingRequired(
  endpoint: Pick<ExplorerEndpoint, "path" | "params">,
  pathValues: Record<string, string>,
  queryValues: Record<string, string>,
): string[] {
  const missing = pathParamNames(endpoint.path).filter((name) => !pathValues[name]?.trim());
  for (const param of endpoint.params) {
    if (param.in === "query" && param.required && !queryValues[param.name]?.trim()) missing.push(param.name);
  }
  return missing;
}

export type BodyCheck = { ok: true; text: string } | { ok: false; error: string };

/** Blank body is fine (no body sent); otherwise it must be valid JSON. Returned text is compacted. */
export function checkBody(raw: string): BodyCheck {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, text: "" };
  try {
    return { ok: true, text: JSON.stringify(JSON.parse(trimmed)) };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Invalid JSON" };
  }
}

export interface RequestPlan {
  method: string;
  /** Path + query, relative to the origin. */
  path: string;
  /** Compact JSON body, or empty for none. */
  body: string;
  credentials: ExplorerCredentials;
}

/** Real headers for `fetch`. This is the only place tokens are turned into header values. */
export function buildFetchHeaders(plan: Pick<RequestPlan, "body" | "credentials">): Record<string, string> {
  const headers: Record<string, string> = { accept: "application/json, text/plain, */*" };
  const { mode, agentToken, agentKey, adminToken } = plan.credentials;
  if (mode === "agent") {
    if (agentToken.trim()) headers.authorization = `Bearer ${agentToken.trim()}`;
    if (agentKey.trim()) headers["x-agent"] = agentKey.trim();
  } else if (mode === "admin") {
    if (adminToken.trim()) headers.authorization = `Bearer ${adminToken.trim()}`;
  }
  if (plan.body) headers["content-type"] = "application/json";
  return headers;
}

/** Header names (and masked values) that the current inputs will send, for the "will send" label. */
export function describeSentHeaders(
  plan: Pick<RequestPlan, "body" | "credentials">,
  options: { signedIn?: boolean } = {},
): string[] {
  const lines: string[] = [];
  const { mode, agentToken, agentKey, adminToken } = plan.credentials;
  if (mode === "agent") {
    if (agentToken.trim()) lines.push(`Authorization: Bearer ${maskToken(agentToken)}`);
    if (agentKey.trim()) lines.push(`X-Agent: ${agentKey.trim()}`);
  } else if (mode === "admin" && adminToken.trim()) {
    lines.push(`Authorization: Bearer ${maskToken(adminToken)}`);
  } else if (mode === "none" && options.signedIn) {
    lines.push("Cookie: signed-in account session (same-origin)");
  }
  if (plan.body) lines.push("Content-Type: application/json");
  return lines;
}

/**
 * Never render a token in full: show bullets and at most the last 4 characters,
 * and only for tokens long enough that 4 characters reveal little.
 */
export function maskToken(token: string): string {
  const value = token.trim();
  if (!value) return "";
  if (value.length < 16) return "\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022";
  return `\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022${value.slice(-4)}`;
}

/** Strip any occurrence of a secret from text that is about to be displayed. */
export function redactSecrets(text: string, secrets: string[]): string {
  let out = text;
  for (const secret of secrets) {
    const value = secret.trim();
    if (value.length >= 8) out = out.split(value).join("[redacted]");
  }
  return out;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** curl for the current inputs. Auth values are `$VARIABLE` placeholders, never real tokens. */
export function buildCurlCommand(baseUrl: string, plan: RequestPlan): string {
  const base = baseUrl.replace(/\/+$/, "");
  const lines = [`curl -sS${plan.method !== "GET" ? ` -X ${plan.method}` : ""} "${base}${plan.path}"`];
  const { mode, agentToken, agentKey, adminToken } = plan.credentials;
  if (mode === "agent") {
    if (agentToken.trim()) lines.push('  -H "Authorization: Bearer $GITHUB_TOKEN"');
    if (agentKey.trim()) lines.push(`  -H "X-Agent: ${agentKey.trim().replace(/["\\$`]/g, "")}"`);
  } else if (mode === "admin" && adminToken.trim()) {
    lines.push('  -H "Authorization: Bearer $ADMIN_TOKEN"');
  }
  if (plan.body) {
    lines.push('  -H "Content-Type: application/json"');
    lines.push(`  -d ${shellQuote(plan.body)}`);
  }
  return lines.join(" \\\n");
}

export interface ExplorerResult {
  status: number;
  statusText: string;
  durationMs: number;
  sizeBytes: number;
  headers: [string, string][];
  /** Pretty-printed when JSON, otherwise raw; secrets redacted. */
  body: string;
  truncated: boolean;
  isJson: boolean;
  error?: string;
}

export const MAX_RENDERED_BODY = 100_000;

export function prettyBody(text: string): { text: string; isJson: boolean } {
  try {
    return { text: JSON.stringify(JSON.parse(text), null, 2), isJson: true };
  } catch {
    return { text, isJson: false };
  }
}

function utf8Size(text: string): number {
  return new TextEncoder().encode(text).length;
}

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/** No explicit token chosen: use this browser's sign-in session for reads and writes. */
export function usesBrowserSession(plan: RequestPlan): boolean {
  return plan.credentials.mode === "none";
}

/** @deprecated use usesBrowserSession; retained for older imports. */
export function readsAsSignedIn(plan: RequestPlan): boolean {
  return usesBrowserSession(plan);
}

/**
 * Send the planned request same-origin and measure it. Tokens go into the
 * request headers only; the returned result is redacted so it is safe to render.
 * With no token chosen, both reads and writes use this browser's same-origin
 * signed-in session cookie; explicit token modes never send cookies.
 */
export async function executeRequest(
  plan: RequestPlan,
  fetchImpl: FetchLike,
  options: { signal?: AbortSignal; now?: () => number } = {},
): Promise<ExplorerResult> {
  const now = options.now ?? (() => performance.now());
  const secrets = [plan.credentials.agentToken, plan.credentials.adminToken];
  const started = now();
  try {
    const response = await fetchImpl(plan.path, {
      method: plan.method,
      headers: buildFetchHeaders(plan),
      body: plan.body && supportsBody(plan.method) ? plan.body : undefined,
      credentials: usesBrowserSession(plan) ? "same-origin" : "omit",
      cache: "no-store",
      signal: options.signal,
    });
    const text = await response.text();
    const durationMs = Math.max(0, Math.round(now() - started));
    const safe = redactSecrets(text, secrets);
    const pretty = prettyBody(safe);
    const truncated = pretty.text.length > MAX_RENDERED_BODY;
    return {
      status: response.status,
      statusText: response.statusText,
      durationMs,
      sizeBytes: utf8Size(text),
      headers: [...response.headers.entries()].map(([name, value]) => [name, redactSecrets(value, secrets)] as [string, string]),
      body: truncated ? pretty.text.slice(0, MAX_RENDERED_BODY) : pretty.text,
      truncated,
      isJson: pretty.isJson,
    };
  } catch (error) {
    const aborted = error instanceof DOMException && error.name === "AbortError";
    return {
      status: 0,
      statusText: "",
      durationMs: Math.max(0, Math.round(now() - started)),
      sizeBytes: 0,
      headers: [],
      body: "",
      truncated: false,
      isJson: false,
      error: aborted ? "Request cancelled" : redactSecrets(error instanceof Error ? error.message : "Request failed", secrets),
    };
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Prefill from the sign-in the app already holds (see lib/agent-auth.ts and
 * lib/api.ts). Read-only: this never writes to any storage.
 */
export function readSessionCredentials(storage: Pick<Storage, "getItem"> | null): Pick<ExplorerCredentials, "agentToken" | "agentKey" | "adminToken"> {
  const read = (key: string) => {
    try {
      return storage?.getItem(key) ?? "";
    } catch {
      return "";
    }
  };
  return { agentToken: read("pm-agent-token"), agentKey: read("pm-agent-key"), adminToken: read("pm-admin-token") };
}

/**
 * Dummy credentials used only to make `buildCurlCommand` emit the placeholder
 * auth lines for an endpoint's static recipe. The value is never sent or shown.
 */
export const PLACEHOLDER_CREDENTIALS: ExplorerCredentials = { mode: "agent", agentToken: "placeholder", agentKey: "muse", adminToken: "placeholder" };

/** The slice of an OpenAPI/JSON Schema the explorer reads to build a sample request body. */
export interface ExplorerSchema {
  $ref?: string;
  type?: string | string[];
  description?: string;
  enum?: unknown[];
  properties?: Record<string, ExplorerSchema>;
  required?: string[];
  oneOf?: ExplorerSchema[];
  allOf?: ExplorerSchema[];
}

function resolveSchema(schema: ExplorerSchema, components: Record<string, ExplorerSchema>, depth = 0): ExplorerSchema {
  if (schema.$ref && depth < 8) {
    const target = components[schema.$ref.replace("#/components/schemas/", "")];
    if (target) return resolveSchema({ ...target, description: schema.description ?? target.description }, components, depth + 1);
  }
  return schema;
}

function primaryType(schema: ExplorerSchema, components: Record<string, ExplorerSchema>): string {
  const resolved = resolveSchema(schema, components);
  if (Array.isArray(resolved.type)) return resolved.type.find((type) => type !== "null") ?? "string";
  if (resolved.type) return resolved.type;
  const branch = resolved.oneOf?.[0];
  return branch ? primaryType(branch, components) : "string";
}

/**
 * Body fields for an operation's request schema. The API's OpenAPI document
 * references component schemas (`$ref`), so resolve those, merge `allOf`, and
 * fold enums and required-ness into the description the sample builder reads.
 */
export function bodyFieldsFromSchema(
  schema: ExplorerSchema | undefined,
  components: Record<string, ExplorerSchema> = {},
): ExplorerBodyField[] {
  if (!schema) return [];
  const resolved = resolveSchema(schema, components);
  const parts = resolved.allOf ? resolved.allOf.map((part) => resolveSchema(part, components)) : [resolved];
  const fields: ExplorerBodyField[] = [];
  for (const part of parts) {
    const required = new Set(part.required ?? []);
    for (const [name, raw] of Object.entries(part.properties ?? {})) {
      const property = resolveSchema(raw, components);
      const options = (property.enum ?? []).filter((value): value is string => typeof value === "string");
      const description = [
        property.description,
        options.length > 1 ? options.join("|") : undefined,
        required.has(name) && !/\brequired\b/i.test(property.description ?? "") ? "required" : undefined,
      ]
        .filter(Boolean)
        .join(" ");
      fields.push({ name, type: primaryType(raw, components), ...(description ? { description } : {}) });
    }
  }
  return fields;
}
