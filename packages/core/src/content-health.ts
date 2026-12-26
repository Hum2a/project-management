/**
 * Content health checks (PRJ-1834, phase 11).
 *
 * Pure aggregation over the counts and states the Worker reads from the
 * content tables. These checks are informational and read-only: they never
 * change content, publish anything, spend money or read platform credentials.
 */

import { formatPence } from "./content-costs.ts";

export type ContentHealthStatus = "green" | "amber" | "red";

export interface ContentHealthResult {
  status: ContentHealthStatus;
  summary: string;
  detail: Record<string, unknown>;
}

export interface ContentPipelineHealthInput {
  totalItems: number;
  byStage: Record<string, number>;
  dueWithinWeek: number;
  overdueItems: number;
  overduePlannedPosts: number;
  failedPublishingTargets: number;
  publishedWithoutApproval: number;
  publishedTargetsMissingUrl: number;
  publishedTargetsWithoutRecord: number;
}

export function contentPipelineHealth(input: ContentPipelineHealthInput): ContentHealthResult {
  const waiting = input.byStage.approval ?? 0;
  const blocked = input.byStage.blocked ?? 0;
  const onHold = input.byStage.on_hold ?? 0;
  const detail = {
    totalItems: input.totalItems,
    byStage: input.byStage,
    waitingForApproval: waiting,
    blocked,
    onHold,
    dueWithinWeek: input.dueWithinWeek,
    overdueItems: input.overdueItems,
    overduePlannedPosts: input.overduePlannedPosts,
    failedPublishingTargets: input.failedPublishingTargets,
    publishedWithoutApproval: input.publishedWithoutApproval,
    publishedTargetsMissingUrl: input.publishedTargetsMissingUrl,
    publishedTargetsWithoutRecord: input.publishedTargetsWithoutRecord,
  };
  const integrity = input.publishedWithoutApproval + input.publishedTargetsMissingUrl + input.publishedTargetsWithoutRecord;
  if (integrity > 0 || input.failedPublishingTargets > 0) {
    const problems: string[] = [];
    if (integrity > 0) {
      const reasons: string[] = [];
      if (input.publishedWithoutApproval > 0) reasons.push(`${input.publishedWithoutApproval} post(s) without a matching approved version`);
      if (input.publishedTargetsMissingUrl > 0) reasons.push(`${input.publishedTargetsMissingUrl} target(s) marked published without a URL`);
      if (input.publishedTargetsWithoutRecord > 0) reasons.push(`${input.publishedTargetsWithoutRecord} target(s) marked published without a publish record`);
      problems.push(`${integrity} publication integrity problem(s): ${reasons.join(", ")}`);
    }
    if (input.failedPublishingTargets > 0) problems.push(`${input.failedPublishingTargets} failed publishing target(s)`);
    return { status: "red", summary: `${problems.join("; ")}.`, detail };
  }
  if (input.overdueItems > 0 || input.overduePlannedPosts > 0) {
    const late: string[] = [];
    if (input.overdueItems > 0) late.push(`${input.overdueItems} item(s) past due`);
    if (input.overduePlannedPosts > 0) late.push(`${input.overduePlannedPosts} planned post(s) overdue`);
    return {
      status: "amber",
      summary: `${input.totalItems} live content item(s); ${waiting} waiting for approval; ${late.join(" and ")}.`,
      detail,
    };
  }
  return {
    status: "green",
    summary: `${input.totalItems} live content item(s); ${waiting} waiting for approval; ${input.dueWithinWeek} due within 7 days; no overdue items, planned posts or publication mismatches.`,
    detail,
  };
}

export interface LateSeries {
  name: string;
  nextDueOn: string;
  daysLate: number;
}

export interface OverdueCampaign {
  name: string;
  endsOn: string;
  remaining: number;
}

export interface ContentPlanningHealthInput {
  seriesTracked: number;
  lateSeries: LateSeries[];
  campaignsOpen: number;
  overdueCampaigns: OverdueCampaign[];
}

export function contentPlanningHealth(input: ContentPlanningHealthInput): ContentHealthResult {
  const detail = {
    seriesTracked: input.seriesTracked,
    lateSeries: input.lateSeries,
    openCampaigns: input.campaignsOpen,
    overdueCampaigns: input.overdueCampaigns,
  };
  if (input.lateSeries.length > 0 || input.overdueCampaigns.length > 0) {
    const problems: string[] = [];
    if (input.lateSeries.length > 0) problems.push(`${input.lateSeries.length} of ${input.seriesTracked} series piece(s) late: ${input.lateSeries.map((s) => `${s.name} (${s.daysLate} day(s) late)`).join(", ")}`);
    if (input.overdueCampaigns.length > 0) problems.push(`${input.overdueCampaigns.length} campaign(s) past their end date with work remaining: ${input.overdueCampaigns.map((c) => c.name).join(", ")}`);
    return { status: "amber", summary: `${problems.join("; ")}.`, detail };
  }
  return {
    status: "green",
    summary: `${input.seriesTracked} series with a cadence, none late; ${input.campaignsOpen} open campaign(s), none past their end date with work remaining.`,
    detail,
  };
}

export interface ContentBudgetHealthInput {
  providers: number;
  overBudget: string[];
  freeOnlySpend: string[];
  nearBudget: string[];
  missingCredentialRefs: string[];
  totalBudgetPence: number;
  spentPence: number;
}

export function contentBudgetHealth(input: ContentBudgetHealthInput): ContentHealthResult {
  const detail = {
    providers: input.providers,
    totalBudgetPence: input.totalBudgetPence,
    spentPence: input.spentPence,
    overBudget: input.overBudget,
    freeOnlySpend: input.freeOnlySpend,
    nearBudget: input.nearBudget,
    missingCredentialRefs: input.missingCredentialRefs,
  };
  if (input.freeOnlySpend.length > 0 || input.overBudget.length > 0) {
    const problems: string[] = [];
    if (input.freeOnlySpend.length > 0) problems.push(`spend recorded on free-only provider(s): ${input.freeOnlySpend.join(", ")}`);
    if (input.overBudget.length > 0) problems.push(`over this month's budget: ${input.overBudget.join(", ")}`);
    return {
      status: "red",
      summary: `${problems.join("; ")}. ${formatPence(input.spentPence)} recorded this month against ${formatPence(input.totalBudgetPence)} budgeted.`,
      detail,
    };
  }
  if (input.nearBudget.length > 0 || input.missingCredentialRefs.length > 0) {
    const notes: string[] = [];
    if (input.nearBudget.length > 0) notes.push(`${input.nearBudget.length} provider(s) at 80% or more of budget: ${input.nearBudget.join(", ")}`);
    if (input.missingCredentialRefs.length > 0) notes.push(`credential secret name(s) not configured: ${input.missingCredentialRefs.join(", ")}`);
    return {
      status: "amber",
      summary: `${notes.join("; ")}. ${formatPence(input.spentPence)} recorded this month against ${formatPence(input.totalBudgetPence)} budgeted.`,
      detail,
    };
  }
  return {
    status: "green",
    summary: `${input.providers} active provider(s); ${formatPence(input.spentPence)} recorded this month against ${formatPence(input.totalBudgetPence)} budgeted; no budget or credential-name gaps.`,
    detail,
  };
}

export interface ContentAccountHealthInput {
  accounts: number;
  connected: number;
  manual: number;
  notConnected: number;
  unknown: number;
  errors: string[];
  missingCredentialRefs: string[];
}

export function contentAccountsHealth(input: ContentAccountHealthInput): ContentHealthResult {
  const detail = {
    accounts: input.accounts,
    connected: input.connected,
    manual: input.manual,
    notConnected: input.notConnected,
    unknown: input.unknown,
    errors: input.errors,
    missingCredentialRefs: input.missingCredentialRefs,
  };
  if (input.errors.length > 0) {
    return {
      status: "red",
      summary: `${input.errors.length} platform account(s) in an error state: ${input.errors.join(", ")}.`,
      detail,
    };
  }
  if (input.missingCredentialRefs.length > 0) {
    return {
      status: "amber",
      summary: `${input.missingCredentialRefs.length} platform credential secret name(s) are not configured: ${input.missingCredentialRefs.join(", ")} (names only; values are never read or shown).`,
      detail,
    };
  }
  return {
    status: "green",
    summary: `${input.accounts} active platform account(s): ${input.connected} connected, ${input.manual} manual, ${input.notConnected} not connected, ${input.unknown} unknown; no errors or missing credential names.`,
    detail,
  };
}

export interface ContentStorageHealthInput {
  uploadsOpen: number;
  uploadsComplete: number;
  uploadsCancelled: number;
  expiredOpenUploads: number;
  assetsTotal: number;
  assetsLive: number;
  assetsArchived: number;
  assetsR2: number;
  assetsPostgres: number;
  assetsLink: number;
  postgresBytes: number;
  postgresQuotaBytes: number;
  r2Bound: boolean;
}

export function contentStorageHealth(input: ContentStorageHealthInput): ContentHealthResult {
  const quota = Math.max(1, input.postgresQuotaBytes);
  const ratio = input.postgresBytes / quota;
  const percent = Math.round(ratio * 100);
  const detail = {
    uploads: {
      open: input.uploadsOpen,
      complete: input.uploadsComplete,
      cancelled: input.uploadsCancelled,
      expiredOpen: input.expiredOpenUploads,
    },
    assets: {
      total: input.assetsTotal,
      live: input.assetsLive,
      archived: input.assetsArchived,
      r2: input.assetsR2,
      postgres: input.assetsPostgres,
      link: input.assetsLink,
    },
    postgresBytes: input.postgresBytes,
    postgresQuotaBytes: quota,
    postgresQuotaPercent: percent,
    r2Bound: input.r2Bound,
  };
  if (ratio >= 1) {
    return { status: "red", summary: `Content library Postgres storage is full (${percent}% of the ${Math.round(quota / 1024 / 1024)} MB quota).`, detail };
  }
  const warnings: string[] = [];
  if (ratio >= 0.8) warnings.push(`Postgres storage is at ${percent}% of its ${Math.round(quota / 1024 / 1024)} MB quota`);
  if (input.expiredOpenUploads > 0) warnings.push(`${input.expiredOpenUploads} open upload link(s) expired`);
  if (input.assetsR2 > 0 && !input.r2Bound) warnings.push(`${input.assetsR2} library asset(s) use R2 but the ARCHIVE binding is not present`);
  if (warnings.length > 0) {
    return {
      status: "amber",
      summary: `${warnings.join("; ")}; ${input.uploadsOpen} open upload(s) and ${input.assetsTotal} library asset(s).`,
      detail,
    };
  }
  return {
    status: "green",
    summary: `${input.uploadsOpen} open upload(s), ${input.uploadsComplete} complete, ${input.assetsTotal} library asset(s); Postgres storage ${percent}% of quota.`,
    detail,
  };
}

/** Tables added by the content management phases; all should be present after migrations. */
export const CONTENT_HEALTH_TABLES = [
  "content_items",
  "content_platform_accounts",
  "content_targets",
  "content_ticket_links",
  "content_events",
  "content_assets",
  "content_collections",
  "content_collection_assets",
  "content_characters",
  "content_character_references",
  "content_take_reviews",
  "content_take_choices",
  "content_approvals",
  "content_checks",
  "content_rights_records",
  "content_captions",
  "content_publications",
  "content_series",
  "content_campaigns",
  "content_campaign_items",
  "content_templates",
  "content_prompts",
  "content_prompt_versions",
  "content_providers",
  "content_costs",
  "content_metrics",
  "content_uploads",
] as const;
