import { describe, expect, it } from "vitest";
import {
  CONTENT_HEALTH_TABLES,
  contentAccountsHealth,
  contentBudgetHealth,
  contentPipelineHealth,
  contentPlanningHealth,
  contentStorageHealth,
  type ContentAccountHealthInput,
  type ContentBudgetHealthInput,
  type ContentPipelineHealthInput,
  type ContentPlanningHealthInput,
  type ContentStorageHealthInput,
} from "../src/content-health.ts";

const pipeline: ContentPipelineHealthInput = {
  totalItems: 2,
  byStage: { approval: 1, published: 1 },
  dueWithinWeek: 1,
  overdueItems: 0,
  overduePlannedPosts: 0,
  failedPublishingTargets: 0,
  publishedWithoutApproval: 0,
  publishedTargetsMissingUrl: 0,
  publishedTargetsWithoutRecord: 0,
};

const planning: ContentPlanningHealthInput = {
  seriesTracked: 1,
  lateSeries: [],
  campaignsOpen: 1,
  overdueCampaigns: [],
};

const budgets: ContentBudgetHealthInput = {
  providers: 1,
  overBudget: [],
  freeOnlySpend: [],
  nearBudget: [],
  missingCredentialRefs: [],
  totalBudgetPence: 5000,
  spentPence: 1000,
};

const accounts: ContentAccountHealthInput = {
  accounts: 2,
  connected: 1,
  manual: 1,
  notConnected: 0,
  unknown: 0,
  errors: [],
  missingCredentialRefs: [],
};

const storage: ContentStorageHealthInput = {
  uploadsOpen: 0,
  uploadsComplete: 2,
  uploadsCancelled: 0,
  expiredOpenUploads: 0,
  assetsTotal: 3,
  assetsLive: 2,
  assetsArchived: 1,
  assetsR2: 0,
  assetsPostgres: 2,
  assetsLink: 1,
  postgresBytes: 1024,
  postgresQuotaBytes: 250 * 1024 * 1024,
  r2Bound: false,
};

describe("content health", () => {
  it("lists every content phase table", () => {
    expect(CONTENT_HEALTH_TABLES).toContain("content_items");
    expect(CONTENT_HEALTH_TABLES).toContain("content_publications");
    expect(CONTENT_HEALTH_TABLES).toContain("content_uploads");
    expect(CONTENT_HEALTH_TABLES).toContain("content_metrics");
    expect(CONTENT_HEALTH_TABLES).toHaveLength(27);
    expect(new Set(CONTENT_HEALTH_TABLES).size).toBe(CONTENT_HEALTH_TABLES.length);
  });

  it("pipeline is green when healthy and amber for overdue work", () => {
    expect(contentPipelineHealth(pipeline).status).toBe("green");
    expect(contentPipelineHealth(pipeline).summary).toContain("2 live content item(s)");
    const overdueItem = contentPipelineHealth({ ...pipeline, overdueItems: 1 });
    expect(overdueItem.status).toBe("amber");
    expect(overdueItem.summary).toContain("1 item(s) past due");
    expect(contentPipelineHealth({ ...pipeline, overduePlannedPosts: 1 }).status).toBe("amber");
  });

  it("pipeline is red for publication mismatches and failed targets", () => {
    for (const key of ["publishedWithoutApproval", "publishedTargetsMissingUrl", "publishedTargetsWithoutRecord", "failedPublishingTargets"]) {
      const result = contentPipelineHealth({ ...pipeline, [key]: 1 });
      expect(result.status, key).toBe("red");
      expect(result.detail[key as keyof typeof result.detail], key).toBe(1);
    }
  });

  it("planning reports late series and overdue campaigns", () => {
    expect(contentPlanningHealth(planning).status).toBe("green");
    const lateSeries = contentPlanningHealth({ ...planning, lateSeries: [{ name: "Moonpost", nextDueOn: "2026-12-20", daysLate: 2 }] });
    expect(lateSeries.status).toBe("amber");
    expect(lateSeries.summary).toContain("Moonpost");
    const lateCampaign = contentPlanningHealth({ ...planning, overdueCampaigns: [{ name: "Winter push", endsOn: "2026-12-20", remaining: 2 }] });
    expect(lateCampaign.status).toBe("amber");
    expect(lateCampaign.summary).toContain("Winter push");
  });

  it("budgets flag over-budget and free-only spend as red, near budget or missing names as amber", () => {
    expect(contentBudgetHealth(budgets).status).toBe("green");
    expect(contentBudgetHealth({ ...budgets, nearBudget: ["Kling"] }).status).toBe("amber");
    expect(contentBudgetHealth({ ...budgets, missingCredentialRefs: ["KLING_API_KEY"] }).status).toBe("amber");
    const over = contentBudgetHealth({ ...budgets, overBudget: ["Runway"] });
    expect(over.status).toBe("red");
    expect(over.summary).toContain("Runway");
    const free = contentBudgetHealth({ ...budgets, freeOnlySpend: ["Pika"] });
    expect(free.status).toBe("red");
    expect(free.summary).toContain("Pika");
  });

  it("platform accounts surface error state red and missing secret names amber", () => {
    expect(contentAccountsHealth(accounts).status).toBe("green");
    const missing = contentAccountsHealth({ ...accounts, missingCredentialRefs: ["INSTAGRAM_BOUNCE_TOKEN"] });
    expect(missing.status).toBe("amber");
    expect(missing.summary).toContain("INSTAGRAM_BOUNCE_TOKEN");
    const errored = contentAccountsHealth({ ...accounts, errors: ["instagram-bounceyballer"] });
    expect(errored.status).toBe("red");
    expect(errored.summary).toContain("instagram-bounceyballer");
  });

  it("storage reports quota pressure, expired uploads and missing R2 without counting only live bytes", () => {
    expect(contentStorageHealth(storage).status).toBe("green");
    expect(contentStorageHealth(storage).detail).toMatchObject({ postgresBytes: 1024, postgresQuotaPercent: 0 });
    expect(contentStorageHealth({ ...storage, expiredOpenUploads: 1 }).status).toBe("amber");
    expect(contentStorageHealth({ ...storage, assetsR2: 1 }).status).toBe("amber");
    expect(contentStorageHealth({ ...storage, postgresBytes: Math.round(storage.postgresQuotaBytes * 0.85) }).status).toBe("amber");
    expect(contentStorageHealth({ ...storage, postgresBytes: storage.postgresQuotaBytes }).status).toBe("red");
  });
});
