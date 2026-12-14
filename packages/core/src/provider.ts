import type { TicketRef } from "./links.ts";
import type { ChangeSet, LabelRef } from "./types.ts";

/**
 * One platform behind the archive. A new tracker (HiveMind, Jira, …) implements
 * this interface and is registered in `providers`. Mapping into {@link ChangeSet}
 * happens inside the provider; the worker only stores that changeset.
 */
export interface SourceSnapshot {
  id: string;
  kind: string;
  name: string;
  config: Record<string, unknown>;
}

export interface ProviderInput {
  source: SourceSnapshot;
  cursor: unknown;
  credentials: { token?: string | null; apiKey?: string | null; webhookSecret?: string | null };
  catalog?: readonly LabelRef[];
  /** Lower-cased login or bot name → agent key. */
  agentMap?: Record<string, string>;
  knownTickets?: readonly TicketRef[];
  fetchImpl?: typeof fetch;
  now?: () => number;
  maxRequests?: number;
  /** `owner/repo` values skipped while expanding GitHub sources. */
  excludeRepos?: readonly string[];
}

export interface ProviderPage {
  change: ChangeSet;
  cursor: unknown;
  done: boolean;
  paused: boolean;
  pauseMs: number;
  requests: number;
  /** Repo sources discovered while expanding an owner. */
  discovered?: SourceSnapshot[];
  error?: string;
}

export interface HeaderBag {
  get(name: string): string | null;
}

export interface TicketProvider {
  kind: string;
  fetchBackfillPage(input: ProviderInput): Promise<ProviderPage>;
  fetchIncremental(input: ProviderInput): Promise<ProviderPage>;
  verifyWebhook(rawBody: string, headers: HeaderBag, secret: string): Promise<boolean>;
  handleWebhook(rawBody: string, headers: HeaderBag, input: ProviderInput): Promise<ChangeSet>;
}

export const LINEAR_SOURCE_ID = "linear";
