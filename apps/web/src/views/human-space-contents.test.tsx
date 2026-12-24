// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HumanSpaceContents } from "./human-space-contents";

const spaceA = { id: "synthetic-space-a", name: "Synthetic A", role: "reader" };
const spaceB = { id: "synthetic-space-b", name: "Synthetic B", role: "editor" };
const projectA = { id: "project-a", name: "Synthetic Alpha", state: "active", progress: 20, updatedAt: null };
const projectB = { id: "project-b", name: "Synthetic Beta", state: "planned", progress: 0, updatedAt: null };
afterEach(() => vi.unstubAllGlobals());

describe("human private space content switcher", () => {
  it("shows only current explicit memberships and never treats account ownership as membership", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (path: string) => {
      calls.push(path);
      return Response.json({ spaces: [] });
    }));
    render(<HumanSpaceContents account="synthetic-account" user="synthetic-owner" />);
    expect(await screen.findByText(/No explicit private space memberships/)).toBeInTheDocument();
    expect(calls).toEqual(["/api/v2/accounts/synthetic-account/spaces"]);
    expect(screen.queryByLabelText("Your space membership")).not.toBeInTheDocument();
  });

  it("switches between two granted spaces and discards an old pending project response", async () => {
    let finishA: ((response: Response) => void) | undefined;
    let signalA: AbortSignal | undefined;
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn((path: string, init?: RequestInit) => {
      calls.push(path);
      if (path.endsWith("/spaces")) return Promise.resolve(Response.json({ spaces: [spaceA, spaceB] }));
      if (path.includes("/synthetic-space-a/projects")) {
        signalA = init?.signal ?? undefined;
        return new Promise<Response>(resolve => { finishA = resolve; });
      }
      if (path.includes("/synthetic-space-b/projects")) return Promise.resolve(Response.json({ projects: [projectB], nextOffset: null }));
      throw Error("Unexpected route");
    }));
    render(<HumanSpaceContents account="synthetic-account" user="synthetic-member" />);
    const select = await screen.findByLabelText("Your space membership");
    expect(select).toHaveValue(spaceA.id);
    await waitFor(() => expect(signalA).toBeDefined());
    fireEvent.change(select, { target: { value: spaceB.id } });
    expect(await screen.findByText(projectB.name)).toBeInTheDocument();
    expect(screen.getByText(/Current role in this space:/)).toHaveTextContent("editor");
    expect(signalA?.aborted).toBe(true);
    finishA?.(Response.json({ projects: [projectA], nextOffset: null }));
    expect(screen.queryByText(projectA.name)).not.toBeInTheDocument();
    expect(calls.filter(path => path.includes("/projects"))).toEqual([
      "/api/v2/accounts/synthetic-account/spaces/synthetic-space-a/projects?limit=50&offset=0",
      "/api/v2/accounts/synthetic-account/spaces/synthetic-space-b/projects?limit=50&offset=0",
    ]);
  });

  it("removes visible projects when membership is revoked on refresh", async () => {
    let granted = true;
    vi.stubGlobal("fetch", vi.fn(async (path: string) => path.endsWith("/spaces")
      ? Response.json({ spaces: granted ? [spaceA] : [] })
      : Response.json({ projects: [projectA], nextOffset: null })));
    render(<HumanSpaceContents account="synthetic-account" user="synthetic-member" />);
    expect(await screen.findByText(projectA.name)).toBeInTheDocument();
    granted = false;
    fireEvent.click(screen.getByRole("button", { name: "Refresh my memberships" }));
    expect(await screen.findByText(/No explicit private space memberships/)).toBeInTheDocument();
    expect(screen.queryByText(projectA.name)).not.toBeInTheDocument();
  });

  it("clears the old account inventory before showing another account", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (path: string) => {
      calls.push(path);
      if (path === "/api/v2/accounts/synthetic-one/spaces") return Response.json({ spaces: [spaceA] });
      if (path.includes("/synthetic-one/spaces/synthetic-space-a/projects")) return Response.json({ projects: [projectA], nextOffset: null });
      if (path === "/api/v2/accounts/synthetic-two/spaces") return Response.json({ spaces: [] });
      throw Error("Unexpected route");
    }));
    const view = render(<HumanSpaceContents key="synthetic-one" account="synthetic-one" user="synthetic-member" />);
    expect(await screen.findByText(projectA.name)).toBeInTheDocument();
    view.rerender(<HumanSpaceContents key="synthetic-two" account="synthetic-two" user="synthetic-member" />);
    expect(screen.queryByText(projectA.name)).not.toBeInTheDocument();
    expect(await screen.findByText(/No explicit private space memberships/)).toBeInTheDocument();
    expect(calls).toContain("/api/v2/accounts/synthetic-two/spaces");
  });

  it("keeps project controls closed when the project flag is disabled", async () => {
    vi.stubGlobal("fetch", vi.fn(async (path: string) => path.endsWith("/spaces")
      ? Response.json({ spaces: [spaceA] })
      : Response.json({ error: "disabled" }, { status: 503 })));
    render(<HumanSpaceContents account="synthetic-account" user="synthetic-member" />);
    expect(await screen.findByText("Space project reads are disabled.")).toBeInTheDocument();
    expect(screen.queryByText(projectA.name)).not.toBeInTheDocument();
  });
});
