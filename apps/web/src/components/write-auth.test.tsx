// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WriteAuthProvider } from "@/components/write-auth";
import { SignInPrompt, useWriteAuth, type WriteAuth } from "@/components/write-auth-context";

const sessionRef = vi.hoisted(() => ({
  current: {
    status: "signed-in",
    user: { id: "u1", email: "member@example.test", name: "Member" },
    account: { id: "a1", name: "Projects", role: "member" },
    accounts: [{ id: "a1", name: "Projects", role: "member" }],
    siteAdmin: false,
  } as Record<string, unknown>,
}));

vi.mock("@/lib/session", () => ({
  useSession: () => ({ session: sessionRef.current, reload: vi.fn() }),
}));

let latest: WriteAuth | null = null;
function Probe() {
  latest = useWriteAuth();
  return <SignInPrompt action="create tickets" />;
}

describe("WriteAuthProvider with a signed-in account (PRJ-1831)", () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    latest = null;
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ authenticated: true, agent: "muse" }), { status: 200 })));
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("counts the account session as signed in and writes via cookies without a token prompt", () => {
    sessionRef.current = {
      status: "signed-in",
      user: { id: "u1", email: "member@example.test", name: "Member" },
      account: { id: "a1", name: "Projects", role: "member" },
      accounts: [{ id: "a1", name: "Projects", role: "member" }],
      siteAdmin: false,
    };
    render(
      <MemoryRouter>
        <WriteAuthProvider>
          <Probe />
        </WriteAuthProvider>
      </MemoryRouter>,
    );
    expect(latest?.signedIn).toBe(true);
    expect(latest?.identity).toEqual({
      agent: "humza",
      login: "member@example.test",
      via: "session",
      admin: false,
    });
    expect(latest?.defaultAgent).toBe("humza");
    expect(latest?.headers()).toEqual({ "content-type": "application/json" });
    expect(screen.queryByText(/not signed in to write/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sign in to write" })).not.toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("still prompts when signed out with no token", () => {
    sessionRef.current = { status: "signed-out" };
    render(
      <MemoryRouter>
        <WriteAuthProvider>
          <Probe />
        </WriteAuthProvider>
      </MemoryRouter>,
    );
    expect(latest?.signedIn).toBe(false);
    expect(screen.getByText(/not signed in to write/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign in to write" })).toBeInTheDocument();
  });

  it("prefers a verified stored agent token when one is present", async () => {
    sessionRef.current = {
      status: "signed-in",
      user: { id: "u1", email: "owner@example.test", name: "Owner" },
      account: { id: "a1", name: "Projects", role: "owner" },
      accounts: [{ id: "a1", name: "Projects", role: "owner" }],
      siteAdmin: true,
    };
    sessionStorage.setItem("pm-agent-token", "stored-token");
    sessionStorage.setItem("pm-agent-key", "muse");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      authenticated: true,
      agent: "muse",
      login: "Hum2a",
      via: "board-token",
    }), { status: 200 })));
    render(
      <MemoryRouter>
        <WriteAuthProvider>
          <Probe />
        </WriteAuthProvider>
      </MemoryRouter>,
    );
    await vi.waitFor(() => expect(latest?.identity?.agent).toBe("muse"));
    expect(latest?.headers()).toMatchObject({
      authorization: "Bearer stored-token",
      "x-agent": "muse",
    });
  });
});
