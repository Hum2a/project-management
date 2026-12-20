// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WriteAuthContext, type WriteAuth } from "@/components/write-auth-context";
import { apiCache } from "@/lib/api-cache";
import type { DecisionCard, DeskResponse, DeskUndo, DeskUpdatesResponse } from "@/lib/desk";
import { DeskPage } from "./desk";

const toastMocks = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    success: toastMocks.success,
    error: toastMocks.error,
  },
}));

const sampleUndo: DeskUndo = {
  v: 1,
  action: "approve",
  actor: "humza",
  at: "2026-12-16T01:00:00.000Z",
  expiresAt: "2026-12-17T01:00:00.000Z",
  steps: [{ kind: "comment", commentId: "c-1", ticketKey: "PRJ-984" }],
};

const sampleRedo: DeskUndo = {
  v: 1,
  action: "redo-approve",
  actor: "humza",
  at: "2026-12-16T01:01:00.000Z",
  expiresAt: "2026-12-17T01:01:00.000Z",
  steps: [{ kind: "ticket-status", key: "PRJ-984", from: "in_review", to: "done" }],
};

const sampleCard: DecisionCard = {
  id: "ticket:PRJ-984",
  kind: "decision",
  title: "PRJ-984: Ship human-first My Desk",
  summary: "Confirm the decision-card layout and quick-submit defaults.",
  why: "Assigned to you",
  from: "muse",
  fromLabel: "Muse",
  projectName: "Projects",
  priority: 1,
  createdAt: "2026-12-15T10:00:00.000Z",
  updatedAt: "2026-12-16T00:00:00.000Z",
  dueDate: null,
  href: "/issues/PRJ-984",
  ticket: {
    ref: "PRJ-984",
    title: "Ship human-first My Desk",
    status: "In Review",
    agent: "humza",
    projectName: "Projects",
    blocked: true,
    blockedBy: [{ key: "PRJ-983", title: "Batch 1 backend", agent: "turtwig" }],
    blocks: [{ key: "PRJ-985", title: "Follow-up polish", agent: "muse" }],
    pullRequests: [
      {
        key: "Hum2a/project-management#984",
        title: "Human-first desk",
        url: "https://github.com/Hum2a/project-management/pull/984",
        ciStatus: "success",
      },
    ],
    href: "/issues/PRJ-984",
  },
  recommendedAction: "approve",
  actions: [
    {
      action: "approve",
      label: "Approve",
      primary: true,
      target: { channel: "ticket", ticketRef: "PRJ-984", pingId: null, boardId: null },
    },
    {
      action: "reject",
      label: "Reject",
      primary: false,
      target: { channel: "ticket", ticketRef: "PRJ-984", pingId: null, boardId: null },
    },
    {
      action: "done",
      label: "Done",
      primary: false,
      target: { channel: "ticket", ticketRef: "PRJ-984", pingId: null, boardId: null },
    },
  ],
  sources: ["ticket:projects:PRJ-984"],
};

const dayUpdates: DeskUpdatesResponse = {
  agent: "humza",
  scope: "workspace",
  days: 7,
  groupBy: "day",
  tz: "Europe/London",
  generatedAt: "2026-12-16T01:00:00.000Z",
  total: 1,
  collapsed: 2,
  groups: [
    {
      key: "2026-12-16",
      label: "Today",
      count: 1,
      updates: [
        {
          id: "u-1",
          text: "Turtwig moved PRJ-983 to In Review",
          type: "tickets",
          action: "updated",
          key: "PRJ-983",
          title: "My Desk backend",
          status: "in_review",
          agent: "turtwig",
          agentLabel: "Turtwig",
          projectId: "proj-1",
          projectName: "Projects",
          changedAt: "2026-12-16T00:30:00.000Z",
          href: "/issues/PRJ-983",
          collapsed: 2,
        },
      ],
    },
  ],
};

const projectUpdates: DeskUpdatesResponse = {
  ...dayUpdates,
  groupBy: "project",
  groups: [
    {
      key: "Projects",
      label: "Projects",
      count: 1,
      updates: [
        {
          ...dayUpdates.groups[0]!.updates[0]!,
          id: "u-proj-1",
          text: "Muse commented on PRJ-984",
          collapsed: 0,
        },
      ],
    },
  ],
};

function makeDeskResponse(overrides: Partial<DeskResponse> = {}): DeskResponse {
  return {
    agent: "humza",
    generatedAt: "2026-12-16T01:00:00.000Z",
    lastSyncAt: "2026-12-16T00:58:00.000Z",
    counts: {
      needsDecision: 1,
      decisionCards: 1,
      reviewOpen: 0,
      reviewReady: 0,
      reviewFailing: 0,
      reviewDraft: 0,
      blocked: 0,
      blockedWaitingOnYou: 0,
      unreadPings: 0,
      unreadBoard: 0,
      mentions: 0,
      inbox: 0,
      ciRepos: 2,
      ciFailingRepos: 0,
      watchingStale: 0,
      recentlyCompleted: 0,
    },
    needsDecision: [],
    decisionCards: [sampleCard],
    updates: dayUpdates,
    review: { ready: [], failing: [], draft: [], pending: [] },
    ci: { failing: [], totalRepos: 2 },
    blocked: { waitingOnYou: [], yours: [] },
    inbox: [],
    watching: { stale: [], recentlyCompleted: [] },
    ...overrides,
  };
}

function renderDesk(authOverrides: Partial<WriteAuth> = {}) {
  const auth: WriteAuth = {
    identity: { agent: "humza", login: "Hum2a", via: "board-token", admin: true },
    defaultAgent: "humza",
    signedIn: true,
    headers: () => ({ "content-type": "application/json", authorization: "Bearer test-token" }),
    openSignIn: vi.fn(),
    signOut: vi.fn(),
    ...authOverrides,
  };
  return {
    auth,
    ...render(
      <MemoryRouter>
        <WriteAuthContext.Provider value={auth}>
          <DeskPage />
        </WriteAuthContext.Provider>
      </MemoryRouter>,
    ),
  };
}

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? "OK" : "Error",
    headers: new Headers({ "content-type": "application/json" }),
    json: async () => body,
  };
}

describe("DeskPage", () => {
  beforeEach(() => {
    apiCache.reset();
    toastMocks.success.mockReset();
    toastMocks.error.mockReset();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("renders decision cards with ticket context and grouped recent updates", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/desk?agent=humza")) return jsonResponse(makeDeskResponse());
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    renderDesk();

    expect(await screen.findByText("PRJ-984: Ship human-first My Desk")).toBeInTheDocument();
    expect(screen.getByText("Confirm the decision-card layout and quick-submit defaults.")).toBeInTheDocument();
    expect(screen.getByText("Assigned to you")).toBeInTheDocument();
    expect(screen.getByText("PRJ-983")).toBeInTheDocument();
    expect(screen.getByText("PRJ-985")).toBeInTheDocument();
    expect(screen.getByText("CI success")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Approve$/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve all (1)" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Reject" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Done" })).toBeInTheDocument();

    expect(screen.getByText("Today")).toBeInTheDocument();
    expect(screen.getByText("Turtwig moved PRJ-983 to In Review")).toBeInTheDocument();
    expect(screen.getByText("+2 earlier")).toBeInTheDocument();
  });

  it("executes one-tap action, shows undo toast, and restores card on undo", async () => {
    const calls: { url: string; method: string; body: unknown }[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
      calls.push({ url, method, body });

      if (url.startsWith("/api/desk?agent=humza")) return jsonResponse(makeDeskResponse());
      if (url === "/api/desk/actions" && method === "POST") {
        return jsonResponse({
          ok: true,
          action: "approve",
          message: "Approved — recorded on PRJ-984",
          route: "native-comment",
          recordedOnly: false,
          ticket: null,
          undo: sampleUndo,
        });
      }
      if (url === "/api/desk/actions/undo" && method === "POST") {
        return jsonResponse({
          ok: true,
          undone: "approve",
          message: "Undid approve",
          redo: sampleRedo,
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    renderDesk();

    const approveButton = await screen.findByRole("button", { name: /^Approve$/ });
    fireEvent.click(approveButton);

    // Card is optimistically removed right away.
    await waitFor(() => {
      expect(screen.queryByText("PRJ-984: Ship human-first My Desk")).not.toBeInTheDocument();
    });

    await waitFor(() => {
      expect(toastMocks.success).toHaveBeenCalledWith(
        "Approved — recorded on PRJ-984",
        expect.objectContaining({
          action: expect.objectContaining({ label: "Undo" }),
        }),
      );
    });

    const actionCall = calls.find((entry) => entry.url === "/api/desk/actions");
    expect(actionCall).toEqual({
      url: "/api/desk/actions",
      method: "POST",
      body: {
        action: "approve",
        target: { channel: "ticket", ticketRef: "PRJ-984", pingId: null, boardId: null },
      },
    });

    // Trigger Undo from the toast action callback.
    const toastOptions = toastMocks.success.mock.calls[0]?.[1] as { action: { onClick: () => void } };
    toastOptions.action.onClick();

    await waitFor(() => {
      expect(screen.getByText("PRJ-984: Ship human-first My Desk")).toBeInTheDocument();
    });
    expect(calls.find((entry) => entry.url === "/api/desk/actions/undo")).toEqual({
      url: "/api/desk/actions/undo",
      method: "POST",
      body: { undo: sampleUndo },
    });
    expect(toastMocks.success).toHaveBeenCalledWith(
      "Undid approve",
      expect.objectContaining({
        action: expect.objectContaining({ label: "Redo" }),
      }),
    );
  });

  it("restores the decision card if the one-tap action fails", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/desk?agent=humza")) return jsonResponse(makeDeskResponse());
      if (url === "/api/desk/actions" && init?.method === "POST") {
        return jsonResponse({ error: "Ticket changed concurrently" }, 409);
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    renderDesk();

    fireEvent.click(await screen.findByRole("button", { name: "Done" }));

    await waitFor(() => {
      expect(toastMocks.error).toHaveBeenCalledWith("Ticket changed concurrently");
    });
    expect(screen.getByText("PRJ-984: Ship human-first My Desk")).toBeInTheDocument();
  });

  it("submits quick-submit with optional fields and shows undo toast", async () => {
    const bodies: unknown[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/desk?agent=humza")) return jsonResponse(makeDeskResponse());
      if (url === "/api/desk/quick-submit" && init?.method === "POST") {
        bodies.push(JSON.parse(String(init.body)));
        return jsonResponse(
          {
            ok: true,
            message: "Created PRJ-999 for muse",
            ticket: { key: "PRJ-999", title: "Tidy desk spacing", agent: "muse" },
            undo: {
              ...sampleUndo,
              action: "quick-submit",
              steps: [{ kind: "ticket-created", key: "PRJ-999" }],
            },
          },
          201,
        );
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    renderDesk();

    const titleInput = await screen.findByLabelText("Quick submit task");
    fireEvent.change(titleInput, { target: { value: "Tidy desk spacing" } });
    fireEvent.click(screen.getByRole("button", { name: "Quick submit priority High" }));
    fireEvent.click(screen.getByRole("button", { name: "Note / all agents" }));
    fireEvent.change(screen.getByLabelText("Quick submit note"), { target: { value: "Check mobile 390px" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));

    await waitFor(() => {
      expect(screen.getByText("Open PRJ-999")).toBeInTheDocument();
    });
    expect((titleInput as HTMLInputElement).value).toBe("");
    expect(bodies).toEqual([{ title: "Tidy desk spacing", note: "Check mobile 390px", priority: 2 }]);
    expect(toastMocks.success).toHaveBeenCalledWith(
      "Created PRJ-999 for muse",
      expect.objectContaining({
        action: expect.objectContaining({ label: "Undo" }),
      }),
    );
  });

  it("refetches GET /api/desk/updates when switching update grouping", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/desk?agent=humza")) return jsonResponse(makeDeskResponse());
      if (url === "/api/desk/updates?agent=humza&groupBy=project") return jsonResponse(projectUpdates);
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    renderDesk();

    expect(await screen.findByText("Turtwig moved PRJ-983 to In Review")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Project" }));

    expect(await screen.findByText("Muse commented on PRJ-984")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/api/desk/updates?agent=humza&groupBy=project", expect.anything());
  });

  it("renders calm empty states when there are no pending decisions or updates", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/desk?agent=humza")) {
        return jsonResponse(
          makeDeskResponse({
            counts: {
              ...makeDeskResponse().counts,
              needsDecision: 0,
              decisionCards: 0,
            },
            decisionCards: [],
            updates: { ...dayUpdates, total: 0, collapsed: 0, groups: [] },
          }),
        );
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    renderDesk();

    expect(await screen.findByText("All clear")).toBeInTheDocument();
    expect(screen.getByText("Quiet week")).toBeInTheDocument();
  });

  it("prompts sign-in before executing actions when signed out", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/desk?agent=humza")) return jsonResponse(makeDeskResponse());
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { auth } = renderDesk({ signedIn: false, identity: null });

    fireEvent.click(await screen.findByRole("button", { name: /^Approve$/ }));

    expect(auth.openSignIn).toHaveBeenCalledTimes(1);
    expect(toastMocks.error).toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalledWith("/api/desk/actions", expect.anything());
  });

  it("searches/filters cards and updates, and acts via keyboard shortcuts", async () => {
    const calls: unknown[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/desk?agent=humza")) return jsonResponse(makeDeskResponse());
      if (url === "/api/desk/actions" && init?.method === "POST") {
        calls.push(JSON.parse(String(init.body)));
        return jsonResponse({
          ok: true,
          action: "done",
          message: "PRJ-984 done",
          route: "ticket-status",
          recordedOnly: false,
          ticket: null,
          undo: sampleUndo,
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    renderDesk();
    expect(await screen.findByText("PRJ-984: Ship human-first My Desk")).toBeInTheDocument();
    // Huge one-tap target.
    expect(screen.getByRole("button", { name: "Done" }).className).toContain("min-h-12");
    expect(screen.getByText(/Recommended: Approve/)).toBeInTheDocument();

    // Search filters both cards and updates.
    fireEvent.change(screen.getByLabelText("Search desk"), { target: { value: "no-such-thing" } });
    expect(screen.getByText("Nothing matches")).toBeInTheDocument();
    expect(screen.getByText("No matching updates")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Search desk"), { target: { value: "" } });
    expect(screen.getByText("PRJ-984: Ship human-first My Desk")).toBeInTheDocument();

    // Kind filter.
    fireEvent.click(screen.getByRole("button", { name: /Blocked 0/ }));
    expect(screen.getByText("Nothing matches")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /All 1/ }));

    // Shortcuts help panel, then d = Done on the selected card (not while typing).
    fireEvent.click(screen.getByRole("button", { name: "Keyboard shortcuts help" }));
    expect(screen.getByText("Desk shortcuts")).toBeInTheDocument();
    fireEvent.keyDown(screen.getByLabelText("Quick submit task"), { key: "d" });
    expect(calls).toEqual([]);
    fireEvent.keyDown(window, { key: "d" });
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ action: "done" });
  });

  it("approves every visible card from Approve all and undoes from the toast", async () => {
    const calls: { url: string; method: string; body: unknown }[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
      calls.push({ url, method, body });
      if (url.startsWith("/api/desk?agent=humza")) return jsonResponse(makeDeskResponse());
      if (url === "/api/desk/actions/approve-all" && method === "POST") {
        return jsonResponse({
          ok: true,
          count: 1,
          approved: ["ticket:PRJ-984"],
          keys: ["PRJ-984"],
          results: [
            {
              id: "ticket:PRJ-984",
              key: "PRJ-984",
              ok: true,
              message: "Approved — recorded on PRJ-984",
              route: "native-comment",
              recordedOnly: false,
              undo: sampleUndo,
              error: null,
              status: 200,
            },
          ],
          failed: [],
          remaining: 0,
          skipped: 0,
          message: "Approved 1 item",
        });
      }
      if (url === "/api/desk/actions/undo" && method === "POST") {
        return jsonResponse({ ok: true, undone: "approve", message: "Undid approve", redo: null });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    renderDesk();

    const approveAll = await screen.findByRole("button", { name: "Approve all (1)" });
    expect(approveAll).toBeEnabled();
    fireEvent.click(approveAll);

    await waitFor(() => {
      expect(screen.queryByText("PRJ-984: Ship human-first My Desk")).not.toBeInTheDocument();
    });
    expect(calls.find((entry) => entry.url === "/api/desk/actions/approve-all")).toEqual({
      url: "/api/desk/actions/approve-all",
      method: "POST",
      body: { agent: "humza", kind: "all", cardIds: ["ticket:PRJ-984"] },
    });
    await waitFor(() => {
      expect(toastMocks.success).toHaveBeenCalledWith(
        "Approved 1 item",
        expect.objectContaining({ action: expect.objectContaining({ label: "Undo" }) }),
      );
    });

    const toastOptions = toastMocks.success.mock.calls[0]?.[1] as { action: { onClick: () => void } };
    toastOptions.action.onClick();
    await waitFor(() => {
      expect(screen.getByText("PRJ-984: Ship human-first My Desk")).toBeInTheDocument();
    });
  });

  it("disables Approve all when the queue is empty", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/desk?agent=humza")) {
        return jsonResponse(makeDeskResponse({ decisionCards: [], counts: { ...makeDeskResponse().counts, decisionCards: 0 } }));
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    renderDesk();
    expect(await screen.findByRole("button", { name: "Approve all" })).toBeDisabled();
  });
});
