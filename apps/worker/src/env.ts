export interface Env {
  MCP_ENABLED?: string;
  /** Off by default; permits an owner explicitly classifying/new-issuing MCP
   * credentials. Stored restrictions always apply regardless of this flag. */
  MCP_EXPLICIT_SCOPES?: string;
  /** Off by default: explicit private-space metadata routes only, no content or provider cutover. */
  PRIVATE_SPACE_METADATA_ENABLED?: string;
  /** Off by default; staged project assignment + minimal member-scoped metadata only. */
  PRIVATE_SPACE_PROJECTS_ENABLED?: string;
  PRIVATE_SPACE_NATIVE_TICKETS_ENABLED?: string;
  /** Default off. Closed synthetic rehearsal only; blocks unsafe legacy HTTP
   * and scheduled paths for the entire worker. Never use as data migration. */
  PRIVATE_SPACE_REHEARSAL_FENCE_ENABLED?: string;
  /** Off by default, and usable only in the closed synthetic rehearsal.
   * Explicit hashed service credentials, read-only fixed summaries. */
  PRIVATE_SPACE_SERVICE_READS_ENABLED?: string;
  /** Synthetic owner key/grant lifecycle; additionally requires a loopback DB
   * and the closed rehearsal. Never enabled on a shared/production database. */
  PRIVATE_SPACE_SERVICE_MANAGEMENT_ENABLED?: string;
  /** Off by default; dedicated loopback-only single-space read MCP transport. */
  PRIVATE_SPACE_SERVICE_MCP_ENABLED?: string;
  /** Default-off loopback-only official plugin verifier; no issuance route. */
  PRIVATE_SPACE_BETTER_AUTH_KEYS_ENABLED?: string;
  PRIVATE_SPACE_BETTER_AUTH_LIFECYCLE_ENABLED?: string;
  /** Explicit account/project grants for dedicated MCP credentials. Never log. */
  MCP_READ_GRANTS?: string;
  /** Optional named, explicit project lists shared by grants in one account. Never log. */
  MCP_READ_PROJECT_SETS?: string;
  LOG_DATABASE_URL?: string;
  LOG_READ_TOKEN?: string;
  /**
   * "true" turns on sign-in: every API route then needs a session or an
   * account-scoped token, and / sends signed-out visitors to /login.
   * Unset: the site behaves exactly as before, as the owner's account.
   */
  ACCOUNTS_ENABLED?: string;
  /** Secret, at least 32 characters. Signs session cookies. */
  AUTH_SECRET?: string;
  /**
   * Secret, at least 32 characters. AES-256-GCM key material for agent
   * board token ciphertext. Auth still uses the SHA-256 hash. Never a var.
   */
  TOKEN_ENCRYPTION_KEY?: string;
  /**
   * Optional dedicated encryption key for the Secrets & Credentials Vault.
   * Falls back to TOKEN_ENCRYPTION_KEY when unset. Never a var.
   */
  SECRETS_ENCRYPTION_KEY?: string;
  SECRETS_ENCRYPTION_KEY_PREVIOUS?: string;
  SECRETS_ENCRYPTION_KEY_ID?: string;
  /** Exact site origin, e.g. https://projects.humza.website (var). */
  SITE_ORIGIN?: string;
  /** Secret. The owner's sign-in address; joins the original account on first sign-in. */
  OWNER_EMAIL?: string;
  /** Var. From address for sign-in mail, on a domain verified in Resend. */
  SIGNIN_MAIL_FROM?: string;
  /** Optional reply-to address for sign-in mail (must be a monitored address on the verified domain). */
  SIGNIN_MAIL_REPLY_TO?: string;
  /**
   * Test override for sign-in mail. In production it is unset and
   * accounts/mail.ts sends through Resend with RESEND_API_KEY.
   */
  LINK_MAIL?: {
    link(email: string, url: string, code: string): Promise<void>;
    invite(email: string, account: string, url: string): Promise<void>;
  };
  /** Google OAuth client for "Continue with Google". Secrets, never vars. */
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  LIFESMART_ENGINEERING_QUEUE?: string;
  SOURCE_READ_GRANTS?: string;
  DATABASE_URL?: string;
  LINEAR_API_KEY?: string;
  LINEAR_WEBHOOK_SECRET?: string;
  /**
   * LifeSmart workspace (linear.app/lifesmart). Optional.
   * When unset, that workspace is skipped and deploy still succeeds.
   */
  LINEAR_API_KEY_LIFESMART?: string;
  LINEAR_WEBHOOK_SECRET_LIFESMART?: string;
  /**
   * Optional JSON array of extra workspaces. Names env vars; never put a key in it.
   * Example: [{"slug":"acme","name":"Acme","urlKey":"acme"}]
   * reads LINEAR_API_KEY_ACME and LINEAR_WEBHOOK_SECRET_ACME.
   */
  LINEAR_WORKSPACES?: string;
  GITHUB_TOKEN?: string;
  GITHUB_SOURCES?: string;
  /** Extra `owner/repo` values to skip. Hum2a/26 is always skipped. */
  GITHUB_EXCLUDE_REPOS?: string;
  GITHUB_WEBHOOK_SECRET?: string;
  GITHUB_AGENT_MAP?: string;
  ADMIN_TOKEN?: string;
  /** "true" also imports Done/Cancelled Linear history (default: open only). */
  LINEAR_IMPORT_INCLUDE_CLOSED?: string;
  /** "true" pauses the automatic Linear import (admin route still works). */
  LINEAR_IMPORT_DISABLED?: string;
  DIGEST_ENABLED?: string;
  DIGEST_TO?: string;
  DIGEST_FROM?: string;
  RESEND_API_KEY?: string;
  /** Secret. Weekly digest email sends only when this is the string "true". */
  WEEKLY_EMAIL_ENABLED?: string;
  /** Workers AI binding. No API key. Absent in local runs that have not bound it. */
  AI?: {
    run(model: string, inputs: Record<string, unknown>): Promise<unknown>;
  };
  ASSETS: Fetcher;
  /**
   * Optional R2 bucket for the nightly JSONL archive.
   * Leave it unbound until the bucket exists; the cron skips the upload.
   */
  ARCHIVE?: R2Bucket;
  /** Cloudflare rate limiting bindings, one per limit tier (PRJ-727). */
  RATE_LIMIT_10?: RateLimit;
  RATE_LIMIT_30?: RateLimit;
  RATE_LIMIT_60?: RateLimit;
  RATE_LIMIT_120?: RateLimit;
  RATE_LIMIT_300?: RateLimit;
}

export function publicError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message
    .replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]")
    .replace(/\bpm_mcp_[a-f0-9]+/gi, "[redacted]")
    .replace(/lin_api_\w+/gi, "[redacted]")
    .replace(/\bre_[A-Za-z0-9]+/g, "[redacted]")
    .replace(/\b(ghp|github_pat|gho|ghu|ghs)_[A-Za-z0-9_]+/g, "[redacted]")
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .slice(0, 400);
}
