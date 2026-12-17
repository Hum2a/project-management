export interface Env {
  LOG_DATABASE_URL?: string;
  LOG_READ_TOKEN?: string;
  PRIVATE_SPACES_ENABLED?: string;
  PRIVATE_DATABASE_URL?: string;
  PRIVATE_AUTH_SECRET?: string;
  PRIVATE_ORIGIN?: string;
  PRIVATE_SOURCES?: string;
  PRIVATE_MAIL?: { deliver(email: string, otp: string): Promise<void> };
  /**
   * Reviewed service binding for invited recipients (not the owner-only
   * PRIVATE_MAIL adapter). Sends only a sign-in link or an invitation notice
   * whose URL starts with PRIVATE_ORIGIN. See apps/private-link-mail.
   */
  PRIVATE_LINK_MAIL?: {
    link(email: string, url: string): Promise<void>;
    invite(email: string, workspace: string, url: string): Promise<void>;
  };
  /** Google OAuth client for "Continue with Google". Secrets, never vars. */
  PRIVATE_GOOGLE_CLIENT_ID?: string;
  PRIVATE_GOOGLE_CLIENT_SECRET?: string;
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
}

export function publicError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message
    .replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]")
    .replace(/lin_api_\w+/gi, "[redacted]")
    .replace(/\bre_[A-Za-z0-9]+/g, "[redacted]")
    .replace(/\b(ghp|github_pat|gho|ghu|ghs)_[A-Za-z0-9_]+/g, "[redacted]")
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .slice(0, 400);
}
