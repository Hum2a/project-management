export interface Env {
  DATABASE_URL?: string;
  LINEAR_API_KEY?: string;
  LINEAR_WEBHOOK_SECRET?: string;
  GITHUB_TOKEN?: string;
  ADMIN_TOKEN?: string;
  DIGEST_ENABLED?: string;
  DIGEST_TO?: string;
  DIGEST_FROM?: string;
  RESEND_API_KEY?: string;
  ASSETS: Fetcher;
}

export function publicError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message
    .replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]")
    .replace(/lin_api_\w+/gi, "[redacted]")
    .replace(/\bre_[A-Za-z0-9]+/g, "[redacted]")
    .slice(0, 400);
}
