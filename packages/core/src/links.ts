import { githubDisplayId, linearDisplayId } from "./ids.ts";
import type { IssueWrite, TicketLinkType, TicketLinkWrite } from "./types.ts";

export interface TicketRef {
  id: string;
  identifier: string | null;
  displayId: string | null;
  title: string | null;
  url: string | null;
  sourceKind: string | null;
}

export interface DetectedLink {
  to: string;
  linkType: TicketLinkType;
  detectedBy: string;
  confidence: number;
}

const LINEAR_ID = /\b([A-Za-z][A-Za-z0-9]+-\d+)\b/g;
const LINEAR_KEY = /^[A-Za-z]{2,}[A-Za-z0-9]*$/;
const CLOSE_WORD = /(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)/i;

export function normalizeTitle(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, " ");
}

export function linearIdentifiersInText(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(LINEAR_ID)) {
    const ident = match[1]?.toUpperCase();
    const key = ident?.split("-")[0] ?? "";
    if (ident && LINEAR_KEY.test(key)) found.add(ident);
  }
  return [...found];
}

/** `mud-134-fix-x` and `feature/mud-134-login` both yield `MUD-134`. */
export function linearIdentifiersInBranch(branch: string): string[] {
  const found = new Set<string>();
  const pattern = /(?:^|[/_.])([A-Za-z]{2,}[A-Za-z0-9]*)-(\d+)(?=$|[^0-9])/g;
  for (const match of branch.matchAll(pattern)) {
    const key = match[1];
    const number = match[2];
    if (!key || !number || !LINEAR_KEY.test(key)) continue;
    found.add(`${key.toUpperCase()}-${number}`);
  }
  return [...found];
}

function keywordBefore(text: string, index: number): boolean {
  const window = text.slice(Math.max(0, index - 40), index);
  const sentence = window.split(/[.!?\n]/).pop() ?? window;
  return CLOSE_WORD.test(sentence);
}

export interface GithubRef {
  repo: string;
  number: number;
  linkType: "closes" | "references";
  detectedBy: string;
  confidence: number;
}

/**
 * GitHub closing keywords, `owner/repo#n`, bare `#n`, and issue URLs.
 * `defaultRepo` is the pull request's own `owner/repo`.
 */
export function githubReferencesInText(text: string, defaultRepo: string, detectedBy: string): GithubRef[] {
  const found: GithubRef[] = [];
  const seen = new Set<string>();
  const push = (repo: string, number: number, index: number, fromUrl: boolean) => {
    if (!repo || !Number.isFinite(number)) return;
    const closes = keywordBefore(text, index);
    const linkType = closes ? "closes" : "references";
    const key = `${repo}#${number}:${linkType}`;
    if (seen.has(key)) return;
    seen.add(key);
    found.push({
      repo,
      number,
      linkType,
      detectedBy: closes ? "closing_keyword" : detectedBy,
      confidence: closes ? 0.95 : fromUrl ? 0.8 : 0.75,
    });
  };

  const url = /https?:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/issues\/(\d+)/gi;
  for (const match of text.matchAll(url)) {
    if (!match[1] || !match[2]) continue;
    push(match[1], Number(match[2]), match.index ?? 0, true);
  }
  const qualified = /(?:^|[\s(])([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#(\d+)\b/g;
  for (const match of text.matchAll(qualified)) {
    if (!match[1] || !match[2]) continue;
    push(match[1], Number(match[2]), match.index ?? 0, false);
  }
  const bare = /(?:^|[\s(])#(\d+)\b/g;
  for (const match of text.matchAll(bare)) {
    if (!match[1] || !defaultRepo) continue;
    push(defaultRepo, Number(match[1]), match.index ?? 0, false);
  }
  return found;
}

export function makeTicketLink(
  fromTicket: string,
  toTicket: string,
  linkType: string,
  detectedBy: string,
  confidence: number,
): TicketLinkWrite {
  return {
    id: `${fromTicket}|${toTicket}|${linkType}|${detectedBy}`,
    fromTicket,
    toTicket,
    linkType,
    detectedBy,
    confidence,
    manual: false,
    suppressed: false,
  };
}

function linearTarget(identifier: string, known: readonly TicketRef[]): string {
  const upper = identifier.toUpperCase();
  const matches = known.filter(
    (ticket) =>
      (ticket.sourceKind ?? "linear") === "linear" &&
      (ticket.identifier?.toUpperCase() === upper || ticket.displayId?.toUpperCase() === `LINEAR:${upper}`),
  );
  // The original workspace keeps `linear:ENG-15`. A second workspace is `linear:lifesmart:ENG-15`.
  const primary = matches.find((ticket) => ticket.displayId?.toUpperCase() === `LINEAR:${upper}`);
  return (primary ?? matches[0])?.id ?? linearDisplayId(upper);
}

function githubTarget(repo: string, number: number, known: readonly TicketRef[]): string {
  const display = githubDisplayId(repo, number);
  const hit = known.find((ticket) => ticket.displayId === display || ticket.id === display);
  return hit?.id ?? display;
}

export interface PullLinkInput {
  fromId: string;
  repo: string;
  title: string | null;
  body: string | null;
  branch: string | null;
  commitMessages?: readonly string[];
  closingIssues?: readonly { repo: string; number: number }[];
  timeline?: readonly { event: string; repo: string | null; number: number | null }[];
  known?: readonly TicketRef[];
}

export function linksFromPullRequest(input: PullLinkInput): TicketLinkWrite[] {
  const known = input.known ?? [];
  const links: TicketLinkWrite[] = [];
  const add = (to: string, linkType: string, detectedBy: string, confidence: number) => {
    if (!to || to === input.fromId) return;
    links.push(makeTicketLink(input.fromId, to, linkType, detectedBy, confidence));
  };

  const consumeText = (text: string | null, detectedBy: string) => {
    if (!text) return;
    for (const ident of linearIdentifiersInText(text)) {
      const index = text.toUpperCase().indexOf(ident);
      const closes = index >= 0 && keywordBefore(text, index);
      add(linearTarget(ident, known), closes ? "closes" : "references", closes ? "closing_keyword" : detectedBy, closes ? 0.95 : 0.7);
    }
    for (const ref of githubReferencesInText(text, input.repo, detectedBy)) {
      add(githubTarget(ref.repo, ref.number, known), ref.linkType, ref.detectedBy, ref.confidence);
    }
  };

  consumeText(input.title, "pr_title");
  consumeText(input.body, "pr_body");
  for (const message of input.commitMessages ?? []) consumeText(message, "commit_message");
  for (const ident of linearIdentifiersInBranch(input.branch ?? "")) {
    add(linearTarget(ident, known), "implements", "pr_branch", 0.9);
  }
  for (const issue of input.closingIssues ?? []) {
    add(githubTarget(issue.repo, issue.number, known), "closes", "closing_issues_references", 1);
  }
  for (const event of input.timeline ?? []) {
    if (!event.repo || event.number == null) continue;
    const closes = event.event === "connected" || event.event === "closed";
    add(
      githubTarget(event.repo, event.number, known),
      closes ? "closes" : "references",
      "timeline",
      closes ? 0.85 : 0.8,
    );
  }
  return dedupeLinks(links);
}

export interface LinearLinkInput {
  fromId: string;
  branchName: string | null;
  attachmentUrls: readonly string[];
  known?: readonly TicketRef[];
}

export function linksFromLinearIssue(input: LinearLinkInput): TicketLinkWrite[] {
  const known = input.known ?? [];
  const links: TicketLinkWrite[] = [];
  for (const ident of linearIdentifiersInBranch(input.branchName ?? "")) {
    const to = linearTarget(ident, known);
    if (to !== input.fromId) links.push(makeTicketLink(input.fromId, to, "implements", "linear_branch", 0.85));
  }
  for (const url of input.attachmentUrls) {
    const match = /https?:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/(?:pull|issues)\/(\d+)/i.exec(url);
    if (!match?.[1] || !match[2]) continue;
    const kind = /\/pull\//i.test(url) ? "closes" : "references";
    links.push(makeTicketLink(input.fromId, githubTarget(match[1], Number(match[2]), known), kind, "linear_attachment", 0.99));
  }
  return dedupeLinks(links);
}

/** Prefer a closing link over a weaker mention of the same target. */
export function dedupeLinks(links: readonly TicketLinkWrite[]): TicketLinkWrite[] {
  const rank: Record<string, number> = { closes: 4, implements: 3, mirror: 2, references: 1 };
  const best = new Map<string, TicketLinkWrite>();
  for (const link of links) {
    const key = `${link.fromTicket}\0${link.toTicket}\0${link.detectedBy}`;
    const existing = best.get(key);
    if (!existing) {
      best.set(key, link);
      continue;
    }
    const left = rank[existing.linkType] ?? 0;
    const right = rank[link.linkType] ?? 0;
    if (right > left || (right === left && link.confidence > existing.confidence)) best.set(key, link);
  }
  return [...best.values()];
}

function labelNames(issue: IssueWrite): string[] {
  return issue.labels.map((label) => label.name.toLowerCase());
}

/**
 * GitHub issues labelled `linear-pending` are mirrors of a Linear issue when
 * the title matches exactly or the body cites a Linear identifier or URL.
 * The GitHub side is excluded from stats so the work is counted once.
 */
export function planMirrors(
  issues: readonly IssueWrite[],
  known: readonly TicketRef[],
): { links: TicketLinkWrite[]; excludeIds: string[] } {
  const linear = known.filter((ticket) => (ticket.sourceKind ?? "linear") === "linear");
  const links: TicketLinkWrite[] = [];
  const excludeIds: string[] = [];
  for (const issue of issues) {
    if (issue.sourceKind !== "github" || issue.kind === "pull_request") continue;
    if (!labelNames(issue).includes("linear-pending")) continue;
    const blob = `${issue.title ?? ""}\n${issue.description ?? ""}`;
    let matchId: string | null = null;
    let detectedBy = "";
    let confidence = 0;
    const url = blob.match(/https?:\/\/linear\.app\/[^/\s]+\/issue\/([A-Za-z][A-Za-z0-9]+-\d+)/i);
    const identifiers = linearIdentifiersInText(blob);
    const ident = url?.[1]?.toUpperCase() ?? identifiers[0] ?? null;
    if (ident) {
      matchId = linearTarget(ident, linear);
      detectedBy = url ? "url_reference" : "identifier";
      confidence = url ? 0.99 : 0.97;
    }
    if (!ident && issue.title) {
      const title = normalizeTitle(issue.title);
      const titled = linear.filter((ticket) => ticket.title && normalizeTitle(ticket.title) === title);
      if (titled.length === 1 && titled[0]) {
        matchId = titled[0].id;
        detectedBy = "title";
        confidence = 0.9;
      }
    }
    if (!matchId || !detectedBy) continue;
    links.push(makeTicketLink(issue.id, matchId, "mirror", detectedBy, confidence));
    excludeIds.push(issue.id);
  }
  return { links, excludeIds };
}

export function applyMirrorPlan(issues: IssueWrite[], plan: { links: TicketLinkWrite[]; excludeIds: string[] }): void {
  const excluded = new Set(plan.excludeIds);
  for (const issue of issues) {
    if (excluded.has(issue.id)) issue.countsInStats = false;
  }
}
