// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiCache } from "@/lib/api-cache";
import type { SwarmOverviewResponse, SwarmProjectsResponse, SwarmResponse } from "@/lib/swarm";
import { SwarmPage } from "./swarm";

const toastMocks = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: toastMocks.success, error: toastMocks.error } }));

const projectsBody: SwarmProjectsResponse = {
  generatedAt: "2026-12-20T11:00:00.000Z",
  lastSyncAt: "2026-12-20T11:00:00.000Z",
  total: 2,
  projects: [
    {
      id: "p-life", name: "Lifesmart", slug: "lifesmart", state: "started", url: null, archivedAt: null,
      repo: "Hum2a/lifesmart",
      counts: { open: 4, ready: 2, blocked: 1, inProgress: 1, inReview: 0, backlog: 0, unassignedReady: 0 },
    },
    {
      id: "p-kart", name: "Kart Party", slug: "kart-party", state: "started", url: null, archivedAt: null,
      repo: null,
      counts: { open: 1, ready: 0, blocked: 1, inProgress: 0, inReview: 0, backlog: 0, unassignedReady: 0 },
    },
  ],
};

const overviewBody: SwarmOverviewResponse = {
  generatedAt: "2026-12-20T11:00:00.000Z",
  lastSyncAt: "2026-12-20T11:00:00.000Z",
  filters: { q: null, category: null, agent: null, product: null },
  totals: { open: 5, ready: 2, blocked: 2, inProgress: 1, inReview: 0, backlog: 0, unassignedReady: 0, assigned: 5, claimed: 1, projects: 2, agents: 2 },
  categories: [
    { id: "cat-webapps", name: "Webapps", slug: "webapps", colour: null, icon: null, sortOrder: 6, projectCount: 1,
      counts: { open: 4, ready: 2, blocked: 1, inProgress: 1, inReview: 0, backlog: 0, unassignedReady: 0, assigned: 4, claimed: 1 },
      agents: [{ agentKey: "claude", assigned: 3, claimed: 1 }] },
    { id: "cat-games", name: "Games", slug: "games", colour: null, icon: null, sortOrder: 5, projectCount: 1,
      counts: { open: 1, ready: 0, blocked: 1, inProgress: 0, inReview: 0, backlog: 0, unassignedReady: 0, assigned: 1, claimed: 0 },
      agents: [{ agentKey: "grok", assigned: 1, claimed: 0 }] },
  ],
  agents: [
    { key: "claude", product: "Claude", nickname: "Claude", displayName: "Claude",
      counts: { assigned: 3, ready: 2, claimed: 1, blocked: 0, inProgress: 1, inReview: 0, backlog: 0 }, projectCount: 1,
      projects: [{ projectId: "p-life", slug: "lifesmart", name: "Lifesmart", categories: ["Webapps"],
        counts: { assigned: 3, ready: 2, claimed: 1, blocked: 0, inProgress: 1, inReview: 0, backlog: 0 } }] },
    { key: "grok", product: "Grokbot", nickname: "Mudkip", displayName: "Mudkip (Grokbot)",
      counts: { assigned: 1, ready: 0, claimed: 0, blocked: 1, inProgress: 0, inReview: 0, backlog: 0 }, projectCount: 1,
      projects: [{ projectId: "p-kart", slug: "kart-party", name: "Kart Party", categories: ["Games"],
        counts: { assigned: 1, ready: 0, claimed: 0, blocked: 1, inProgress: 0, inReview: 0, backlog: 0 } }] },
  ],
  projects: [
    { id: "p-life", name: "Lifesmart", slug: "lifesmart", state: "started", url: null, archivedAt: null, repo: "Hum2a/lifesmart",
      categories: [{ id: "cat-webapps", name: "Webapps", slug: "webapps", colour: null, icon: null, sortOrder: 6 }],
      counts: { open: 4, ready: 2, blocked: 1, inProgress: 1, inReview: 0, backlog: 0, unassignedReady: 0, assigned: 4, claimed: 1, unassigned: 1 },
      agents: [{ projectId: "p-life", agentKey: "claude",
        counts: { assigned: 3, ready: 2, claimed: 1, blocked: 0, inProgress: 1, inReview: 0, backlog: 0 } }] },
    { id: "p-kart", name: "Kart Party", slug: "kart-party", state: "started", url: null, archivedAt: null, repo: null,
      categories: [{ id: "cat-games", name: "Games", slug: "games", colour: null, icon: null, sortOrder: 5 }],
      counts: { open: 1, ready: 0, blocked: 1, inProgress: 0, inReview: 0, backlog: 0, unassignedReady: 0, assigned: 1, claimed: 0, unassigned: 0 },
      agents: [{ projectId: "p-kart", agentKey: "grok",
        counts: { assigned: 1, ready: 0, claimed: 0, blocked: 1, inProgress: 0, inReview: 0, backlog: 0 } }] },
  ],
  cells: [],
};

function swarmBody(agent: string): SwarmResponse {
  const identity =
    agent === "dot"
      ? { key: "dot", product: "GPT", nickname: "Dot", displayName: "Dot (GPT)" }
      : agent === "claude"
        ? { key: "claude", product: "Claude", nickname: "Claude", displayName: "Claude" }
        : { key: "muse", product: "Muse", nickname: "Turtwig", displayName: "Turtwig (Muse)" };
  return {
    generatedAt: "2026-12-20T11:00:00.000Z",
    lastSyncAt: "2026-12-20T11:00:00.000Z",
    project: { id: "p-life", name: "Lifesmart", slug: "lifesmart", state: "started", url: null, archivedAt: null, repo: "Hum2a/lifesmart" },
    agent: identity,
    restriction: { restricted: false, allowedAgents: [], agentAllowed: true },
    counts: { open: 4, ready: 2, blocked: 1, inProgress: 1, inReview: 0, backlog: 0, unassignedReady: 0 },
    queue: [
      {
        id: "projects:PRJ-42", key: "PRJ-42", title: "Wire the thing", sourceKind: "projects",
        stateName: "Todo", stateType: "unstarted", status: "todo", priority: 2, priorityLabel: "High",
        agentKey: "grok", claimedBy: null, blocked: false, unblocks: 1,
        createdAt: "2026-12-01T09:00:00.000Z", updatedAt: null, startedAt: null, pickedUpAt: null,
        url: null, href: "/issues/PRJ-42",
        origin: { identifier: "MUD-42", repo: null, number: null, url: null },
      },
      {
        id: "projects:PRJ-45", key: "PRJ-45", title: "Unassigned thing", sourceKind: "projects",
        stateName: "Todo", stateType: "unstarted", status: "todo", priority: 3, priorityLabel: "Medium",
        agentKey: null, claimedBy: null, blocked: false, unblocks: 0,
        createdAt: "2026-12-02T09:00:00.000Z", updatedAt: null, startedAt: null, pickedUpAt: null,
        url: null, href: "/issues/PRJ-45", origin: null,
      },
    ],
    claimed: [
      {
        id: "projects:PRJ-43", key: "PRJ-43", title: "Already going", sourceKind: "projects",
        stateName: "In Progress", stateType: "started", status: "in_progress", priority: 3, priorityLabel: "Medium",
        agentKey: "claude", claimedBy: "claude", blocked: false, unblocks: 0,
        createdAt: null, updatedAt: null, startedAt: "2026-12-19T09:00:00.000Z", pickedUpAt: null,
        url: null, href: "/issues/PRJ-43", origin: null,
      },
    ],
    truncated: false,
    fetchTruncated: false,
    limit: 20,
    prompt: `Start prompt for ${identity.displayName}: work PRJ-42. Copying claimed nothing.`,
  };
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    statusText: status === 200 ? "OK" : "Error",
    headers: { "content-type": "application/json" },
  });
}

describe("SwarmPage (PRJ-988)", () => {
  beforeEach(() => {
    apiCache.reset();
    toastMocks.success.mockReset();
    toastMocks.error.mockReset();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("picks a project and any agent, shows the queue, copies the prompt without claiming", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url === "/api/swarm/overview") return jsonResponse(overviewBody);
      if (url === "/api/swarm/projects") return jsonResponse(projectsBody);
      if (url.startsWith("/api/swarm?")) {
        const agent = new URLSearchParams(url.split("?")[1]).get("agent") ?? "muse";
        return jsonResponse(swarmBody(agent));
      }
      return jsonResponse({}, 404);
    }));
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });

    render(
      <MemoryRouter initialEntries={["/swarm"]}>
        <SwarmPage />
      </MemoryRouter>,
    );

    // Overview matrix (PRJ-989): who has tickets where, category filter,
    // tap a cell to open that project + agent. Use the exact heading role;
    // the loading copy also contains the heading text (PRJ-1831).
    expect(await screen.findByRole("heading", { name: /^Who has tickets where$/ })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /^Claude on Lifesmart: 3 assigned, 1 claimed/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Games 1" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /^Claude on Lifesmart/ })).not.toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: /All categories/ }));
    fireEvent.click(await screen.findByRole("button", { name: /^Claude on Lifesmart: 3 assigned, 1 claimed/ }));
    expect(await screen.findByText("Wire the thing")).toBeInTheDocument();
    expect(calls).toContain("/api/swarm/overview");

    // Project picker with ready counts + agent chips; search narrows it.
    expect(screen.getAllByText("Lifesmart").length).toBeGreaterThan(0);
    expect(screen.getAllByText("2 ready").length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText("Search projects"), { target: { value: "kart" } });
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /^Claude on Lifesmart/ })).not.toBeInTheDocument(),
    );
    fireEvent.change(screen.getByLabelText("Search projects"), { target: { value: "" } });

    // Queue + claimed + prompt for the cell-tapped agent.
    expect(await screen.findByText("Wire the thing")).toBeInTheDocument();
    expect(screen.getByText("Unblocks 1")).toBeInTheDocument();
    expect(screen.getByText("origin MUD-42")).toBeInTheDocument();
    expect(screen.getByText(/Claimed by Claude/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Start prompt for Claude/)).toHaveValue(
      "Start prompt for Claude: work PRJ-42. Copying claimed nothing.",
    );

    // Any agent can take it: switch to Dot and the prompt refetches for Dot.
    fireEvent.click(screen.getByRole("button", { name: "Start Dot (GPT)" }));
    await waitFor(() =>
      expect(screen.getByLabelText(/Start prompt for Dot/)).toHaveValue(
        "Start prompt for Dot (GPT): work PRJ-42. Copying claimed nothing.",
      ),
    );
    expect(calls).toContain("/api/swarm?project=lifesmart&agent=dot");

    // One-tap copy; no claim/write call is made.
    fireEvent.click(screen.getByRole("button", { name: /Copy start prompt/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining("Dot (GPT)")));
    expect(toastMocks.success).toHaveBeenCalledWith(expect.stringContaining("Nothing is claimed yet"));
    expect(calls.every((url) => url.startsWith("/api/swarm"))).toBe(true);
  });

  it("keeps the exact matrix heading unambiguous while loading and waits for the matrix (PRJ-1831)", async () => {
    let releaseOverview!: (response: Response) => void;
    const overviewPending = new Promise<Response>((resolve) => {
      releaseOverview = resolve;
    });
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/swarm/overview") return overviewPending;
      if (url === "/api/swarm/projects") return jsonResponse(projectsBody);
      if (url.startsWith("/api/swarm?")) return jsonResponse(swarmBody("muse"));
      return jsonResponse({}, 404);
    }));
    render(
      <MemoryRouter initialEntries={["/swarm"]}>
        <SwarmPage />
      </MemoryRouter>,
    );
    // The loading copy and card title share words, but the exact heading role
    // is unique and the matrix cell is not assumed until it renders.
    expect(await screen.findByText("Loading who has tickets where…")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /^Who has tickets where$/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Claude on Lifesmart/ })).not.toBeInTheDocument();
    await act(async () => {
      releaseOverview(jsonResponse(overviewBody));
    });
    expect(await screen.findByRole("button", { name: /^Claude on Lifesmart: 3 assigned, 1 claimed/ })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("Loading who has tickets where…")).not.toBeInTheDocument());
  });

  it("filters unassigned, selects, assigns to the picked agent and undoes (PRJ-991)", async () => {
    const posts: { url: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/swarm/assign" && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        posts.push({ url, body });
        const assignments = (body.assignments as { id: string; agent: string | null }[] | undefined)
          ?? (body.ticketIds as string[]).map((id) => ({ id, agent: null }));
        return jsonResponse({
          project: swarmBody("dot").project,
          agent: body.agent ?? null,
          updated: assignments.map((row) => ({
            id: row.id, key: row.id.replace("projects:", ""), from: null, to: body.agent ?? row.agent,
          })),
          unchanged: [],
          undo: { project: "lifesmart", assignments },
        });
      }
      if (url === "/api/swarm/overview") return jsonResponse(overviewBody);
      if (url === "/api/swarm/projects") return jsonResponse(projectsBody);
      if (url.startsWith("/api/swarm?")) {
        const agent = new URLSearchParams(url.split("?")[1]).get("agent") ?? "muse";
        return jsonResponse(swarmBody(agent));
      }
      return jsonResponse({}, 404);
    }));

    render(
      <MemoryRouter initialEntries={["/swarm?project=lifesmart&agent=dot"]}>
        <SwarmPage />
      </MemoryRouter>,
    );

    // Both ready tickets show, the unassigned one labelled.
    expect(await screen.findByText("Unassigned thing")).toBeInTheDocument();
    expect(screen.getByText("Wire the thing")).toBeInTheDocument();
    expect(screen.getByText("Unassigned", { selector: "span,div" })).toBeInTheDocument();

    // Filter to unassigned only, select all visible, assign to Dot.
    fireEvent.click(screen.getByRole("button", { name: "Unassigned 1" }));
    await waitFor(() => expect(screen.queryByText("Wire the thing")).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Select all visible" }));
    const assignButton = await screen.findByRole("button", { name: /Assign 1 to Dot/ });
    fireEvent.click(assignButton);
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]?.body).toEqual({
      project: "lifesmart",
      agent: "dot",
      ticketIds: ["projects:PRJ-45"],
    });
    expect(toastMocks.success).toHaveBeenCalledWith(
      expect.stringContaining("Assigned 1 ticket to Dot"),
      expect.anything(),
    );

    // Undo button re-POSTs the previous assignments.
    fireEvent.click(await screen.findByRole("button", { name: "Undo assignment" }));
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts[1]?.body).toEqual({
      project: "lifesmart",
      assignments: [{ id: "projects:PRJ-45", agent: null }],
    });

    // Checkbox selection + unassign path.
    fireEvent.click(screen.getByRole("button", { name: "All 2" }));
    fireEvent.click(await screen.findByLabelText(/Select PRJ-42/));
    fireEvent.click(await screen.findByRole("button", { name: "Unassign 1" }));
    await waitFor(() => expect(posts).toHaveLength(3));
    expect(posts[2]?.body).toEqual({
      project: "lifesmart",
      agent: null,
      ticketIds: ["projects:PRJ-42"],
    });
  });
});
