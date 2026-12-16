import { describe, expect, it } from "vitest";
import { githubDisplayId, linearDisplayId, parseDisplayId } from "../src/ids.ts";
import { parseCommitActivity, parseGithubPending } from "../src/github.ts";
import {
  githubAgent,
  githubExcludeRepos,
  githubPauseMs,
  githubWebhookChange,
  initialGithubCursor,
  mapGithubIssue,
  parseAgentMap,
  runGithubSlice,
} from "../src/github-sync.ts";
import { hmacSha256Hex, verifyGithubSignature } from "../src/signature.ts";
import { planMirrors } from "../src/links.ts";

describe("display ids", () => {
  it("names the source in a stable identifier", () => {
    expect(linearDisplayId("MUD-134")).toBe("linear:MUD-134");
    expect(linearDisplayId("ENG-15", "lifesmart")).toBe("linear:lifesmart:ENG-15");
    expect(githubDisplayId("Hum2a/kart-party", 42)).toBe("github:Hum2a/kart-party#42");
    expect(parseDisplayId("github:Hum2a/kart-party#42")).toMatchObject({ kind: "github", repo: "Hum2a/kart-party", number: 42 });
    expect(parseDisplayId("linear:mud-134")?.identifier).toBe("MUD-134");
    expect(parseDisplayId("linear:mud-134")?.workspace).toBeUndefined();
    expect(parseDisplayId("linear:lifesmart:ENG-15")).toMatchObject({ kind: "linear", identifier: "ENG-15", workspace: "lifesmart" });
    expect(parseDisplayId("nope")).toBeNull();
  });
});

describe("GitHub mapping", () => {
  it("keeps the raw payload and maps labels, state, and agents", () => {
    const payload = {
      id: 9,
      node_id: "I_9",
      number: 42,
      title: "Party bug",
      body: "See MUD-134",
      state: "open",
      state_reason: "reopened",
      locked: true,
      html_url: "https://github.com/Hum2a/kart-party/issues/42",
      user: { login: "cursor[bot]" },
      labels: [{ name: "agent:muse" }, { name: "linear-pending", color: "ededed" }],
      assignees: [{ login: "Hum2a" }],
      milestone: { number: 3, title: "Launch" },
      created_at: "2026-04-01T00:00:00.000Z",
      updated_at: "2026-04-02T00:00:00.000Z",
      type: { name: "Bug" },
    };
    const mapped = mapGithubIssue(payload, { owner: "Hum2a", name: "kart-party", archived: true }, parseAgentMap("cursor[bot]:cursor"));
    expect(mapped.issue.id).toBe("github:Hum2a/kart-party#42");
    expect(mapped.issue.displayId).toBe("github:Hum2a/kart-party#42");
    expect(mapped.issue.kind).toBe("issue");
    expect(mapped.issue.externalId).toBe("I_9");
    expect(mapped.issue.raw).toBe(payload);
    expect(mapped.issue.agentKey).toBe("muse");
    expect(mapped.issue.stateReason).toBe("reopened");
    expect(mapped.issue.locked).toBe(true);
    expect(mapped.issue.issueType).toBe("Bug");
    expect(mapped.issue.countsInStats).toBe(false);
    expect(mapped.issue.sourceId).toBe("github:Hum2a/kart-party");
    expect(mapped.issue.sourceKind).toBe("github");
    expect(mapped.issue.archivedAt).toBeTruthy();
    expect(mapped.change.githubPending).toHaveLength(1);
    expect(githubAgent([{ name: "bug" }], "copilot", { copilot: "copilot" }).agentKey).toBe("copilot");
  });
});

describe("GitHub pull requests from the issues API", () => {
  it("stores kind pull_request when the payload has a pull_request object", () => {
    const mapped = mapGithubIssue({
      id: 8,
      number: 180,
      title: "Hand-off",
      state: "closed",
      html_url: "https://github.com/Hum2a/postmark-valley/pull/180",
      pull_request: { url: "https://api.github.com/repos/Hum2a/postmark-valley/pulls/180" },
      user: { login: "ada" },
      labels: [],
      created_at: "2026-04-01T00:00:00.000Z",
      updated_at: "2026-04-02T00:00:00.000Z",
    }, { owner: "Hum2a", name: "postmark-valley", archived: false }, {});
    expect(mapped.issue.kind).toBe("pull_request");
    expect(mapped.issue.sourceId).toBe("github:Hum2a/postmark-valley");
    expect(mapped.issue.sourceKind).toBe("github");
  });

  it("keeps the github source id when a detail patch does not repeat it", () => {
    const change = githubWebhookChange("check_run", {
      repository: { name: "postmark-valley", owner: { login: "Hum2a" } },
      check_run: {
        head_sha: "abc",
        conclusion: "success",
        completed_at: "2026-04-02T00:00:00.000Z",
        pull_requests: [{ number: 180 }],
      },
    }, {});
    expect(change.issues[0]).toMatchObject({
      id: "github:Hum2a/postmark-valley#180",
      sourceId: "github:Hum2a/postmark-valley",
      sourceKind: "github",
      scopeKey: "Hum2a/postmark-valley",
    });
    expect(change.issues[0]?.kind).toBeUndefined();
  });
});

describe("excluded repositories", () => {
  it("always excludes Hum2a/26 and skips the list request", async () => {
    expect(githubExcludeRepos("Hum2a/other, Hum2a/26")).toEqual(["Hum2a/26", "Hum2a/other"]);
    let called = false;
    const result = await runGithubSlice({
      token: "ghp_test",
      cursor: initialGithubCursor({ owner: "Hum2a", repo: "26" }),
      maxRequests: 2,
      fetchImpl: async () => {
        called = true;
        return new Response("[]", { status: 200 });
      },
    });
    expect(called).toBe(false);
    expect(result.requests).toBe(0);
    expect(result.change.issues).toHaveLength(0);
    expect(result.cursor.phase).toBe("done");
  });
});

describe("GitHub cursor", () => {
  it("resumes the stored list page and does not advance on a secondary limit", async () => {
    const cursor = initialGithubCursor({ owner: "Hum2a", repo: "kart-party" });
    cursor.listPage = 2;
    let seen = "";
    const limited = await runGithubSlice({
      token: "ghp_test",
      cursor,
      maxRequests: 2,
      fetchImpl: async (input) => {
        seen = String(input);
        return new Response("secondary rate limit", { status: 403, headers: { "retry-after": "30", "x-ratelimit-remaining": "40" } });
      },
    });
    expect(seen).toContain("page=2");
    expect(limited.paused).toBe(true);
    expect(limited.pauseMs).toBe(30_000);
    expect(limited.cursor.listPage).toBe(2);
    expect(limited.cursor.phase).toBe("list");
    expect(githubPauseMs(403, new Headers({ "retry-after": "30" }), "secondary rate limit", 0)).toBe(30_000);

    const resumed = await runGithubSlice({
      token: "ghp_test",
      cursor: { ...limited.cursor, pauseUntil: null },
      maxRequests: 1,
      fetchImpl: async () => new Response(JSON.stringify([{
        id: 1,
        number: 7,
        title: "Next",
        state: "open",
        html_url: "https://github.com/Hum2a/kart-party/issues/7",
        user: { login: "ada" },
        labels: [],
        created_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-01T00:00:00.000Z",
      }]), { status: 200, headers: { etag: "W/\"abc\"" } }),
    });
    expect(resumed.change.issues.map((issue) => issue.id)).toEqual(["github:Hum2a/kart-party#7"]);
    expect(resumed.cursor.listPage).toBe(1);
    expect(resumed.cursor.repoIndex).toBe(1);
  });

  it("sends If-None-Match and treats 304 as an unchanged repo", async () => {
    const cursor = initialGithubCursor({ owner: "Hum2a", repo: "kart-party" });
    cursor.repos[0]!.listEtag = "W/\"same\"";
    let match: string | null = null;
    const result = await runGithubSlice({
      token: "ghp_test",
      cursor,
      maxRequests: 1,
      fetchImpl: async (_input, init) => {
        match = new Headers(init?.headers).get("if-none-match");
        return new Response(null, { status: 304 });
      },
    });
    expect(match).toBe("W/\"same\"");
    expect(result.cursor.repoIndex).toBe(1);
    expect(result.change.issues).toHaveLength(0);
  });
});

describe("GitHub webhook signature", () => {
  it("accepts sha256 HMAC and rejects a bad secret", async () => {
    const body = JSON.stringify({ zen: "keep it secret" });
    const digest = await hmacSha256Hex("hook-secret", body);
    expect(await verifyGithubSignature(body, `sha256=${digest}`, "hook-secret")).toBe(true);
    expect(await verifyGithubSignature(body, `sha256=${digest}`, "other")).toBe(false);
    expect(await verifyGithubSignature(body, null, "hook-secret")).toBe(false);
    expect(await verifyGithubSignature(body, `sha256=${digest}`, "")).toBe(false);
  });
});

describe("commit days and pending labels", () => {
  it("stores each day in a commit-activity week and infers the agent label", () => {
    const days = parseCommitActivity([{ week: 1_767_225_600, days: [0, 2, 0, 0, 0, 0, 1] }], "Hum2a/kart-party");
    expect(days.map((row) => row.commits)).toEqual([0, 2, 0, 0, 0, 0, 1]);
    expect(days.every((row) => row.repo === "Hum2a/kart-party" && /^\d{4}-\d{2}-\d{2}$/.test(row.day))).toBe(true);
    const pending = parseGithubPending({
      total_count: 1,
      items: [{
        number: 4,
        title: "Wait",
        html_url: "https://github.com/Hum2a/kart-party/issues/4",
        state: "open",
        body: "details",
        labels: [{ name: "linear-pending" }, { name: "agent:grok" }, { name: "priority:P1" }],
        updated_at: "2026-04-01T00:00:00.000Z",
      }],
    }, "2026-04-02T00:00:00.000Z");
    expect(pending.items[0]).toMatchObject({ body: "details", agentKey: "grok", labels: ["linear-pending", "agent:grok", "priority:P1"] });
  });
});

describe("check webhooks", () => {
  it("records the conclusion and stamps linked pull requests", () => {
    const change = githubWebhookChange("check_run", {
      repository: { name: "kart-party", owner: { login: "Hum2a" } },
      check_run: {
        head_sha: "abc",
        head_branch: "main",
        conclusion: "success",
        completed_at: "2026-04-02T00:00:00.000Z",
        pull_requests: [{ number: 9 }],
      },
    }, {});
    expect(change.repoCi[0]).toMatchObject({ repo: "Hum2a/kart-party", sha: "abc", conclusion: "success", ref: "main" });
    expect(change.issues[0]).toMatchObject({ id: "github:Hum2a/kart-party#9", ciStatus: "success" });
  });
});

describe("mirror dedupe", () => {
  it("links a linear-pending issue and drops only that side from stats", () => {
    const github = mapGithubIssue({
      id: 3,
      number: 3,
      title: "Same title",
      body: "https://linear.app/humza/issue/MUD-134/same-title",
      state: "open",
      html_url: "https://github.com/Hum2a/kart-party/issues/3",
      user: { login: "ada" },
      labels: [{ name: "linear-pending" }],
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
    }, { owner: "Hum2a", name: "kart-party", archived: false }, {}).issue;
    const plan = planMirrors([github], [{
      id: "lin-1",
      identifier: "MUD-134",
      displayId: "linear:MUD-134",
      title: "Same title",
      url: "https://linear.app/humza/issue/MUD-134",
      sourceKind: "linear",
    }]);
    expect(plan.excludeIds).toEqual(["github:Hum2a/kart-party#3"]);
    expect(plan.links[0]).toMatchObject({ linkType: "mirror", toTicket: "lin-1", detectedBy: "url_reference" });
    expect(plan.excludeIds).not.toContain("lin-1");
  });
});

describe("PR draft field", () => {
  const repo = { owner: "fixture", name: "draft", archived: false };
  it.each([true, false, null])("retains the provider value %s without inferring from the state name", draft => {
    const payload = { number: 1, state: "open", pull_request: {} };
    const mapped = mapGithubIssue(payload, repo, {}, { isPr: true, lifecycle: { draft } });
    expect(mapped.issue.draft).toBe(draft);
  });
});
