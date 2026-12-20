// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { McpSettingsPage } from "./settings-mcp";

vi.mock("@/lib/session", () => ({
  useSession: () => ({
    session: {
      status: "signed-in",
      user: { id: "u1", email: "owner@example.test", name: "Owner" },
      account: { id: "a1", name: "Projects", role: "owner" },
      accounts: [{ id: "a1", name: "Projects", role: "owner" }],
      siteAdmin: true,
    },
    reload: vi.fn(),
  }),
}));

const payload = {
  enabled: true,
  endpoint: "/api/mcp",
  agents: ["muse", "tepig"],
  encryptionConfigured: true,
  projects: [
    { id: "p-one", name: "Postmark Valley" },
    { id: "p-two", name: "Take Your Day" },
  ],
  credentials: [
    {
      id: "cred-1", source: "account", agent: "muse", label: "laptop",
      projects: [{ id: "p-one", name: "Postmark Valley" }], status: "active",
      createdAt: "2026-12-20T00:00:00Z", createdBy: "owner@example.test",
      lastUsedAt: null, expiresAt: null, copyable: true,
    },
    {
      id: "legacy:dot:0", source: "operator", agent: "dot", label: null,
      projects: [{ id: "p-two", name: "Take Your Day" }], status: "active",
      createdAt: null, createdBy: null, lastUsedAt: null, expiresAt: null, copyable: false,
    },
  ],
};

describe("McpSettingsPage", () => {
  const writeText = vi.fn(async () => undefined);
  const posts: { path: string; body: unknown }[] = [];

  beforeEach(() => {
    writeText.mockClear();
    posts.length = 0;
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => ({
      ok: true,
      json: async () => {
        if (init?.method && init.method !== "GET") {
          posts.push({ path, body: init.body ? JSON.parse(String(init.body)) : null });
        }
        if (path === "/api/account/mcp-credentials" && (!init || !init.method || init.method === "GET")) return payload;
        if (path === "/api/account/mcp-credentials" && init?.method === "POST") {
          return { id: "cred-2", agent: "tepig", token: "pm_mcp_issued_example", copyable: true };
        }
        if (path === "/api/account/mcp-credentials/cred-1/reveal") {
          return { id: "cred-1", agent: "muse", token: "pm_mcp_existing_example" };
        }
        return { ok: true };
      },
    })));
  });

  it("lists grants, copies an existing key, and explains hash-only legacy grants", async () => {
    render(<MemoryRouter><McpSettingsPage /></MemoryRouter>);
    expect(await screen.findByText(/Reads: Postmark Valley/)).toBeInTheDocument();
    expect(screen.getByText(/stored as a hash only, so the existing key cannot be copied/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^copy key$/i }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("pm_mcp_existing_example"));
  });

  it("issues a key for an agent with ticked projects", async () => {
    render(<MemoryRouter><McpSettingsPage /></MemoryRouter>);
    await screen.findByText(/Reads: Postmark Valley/);
    fireEvent.change(screen.getByLabelText(/^agent$/i), { target: { value: "tepig" } });
    fireEvent.click(screen.getAllByLabelText(/take your day/i)[0]!);
    fireEvent.click(screen.getByRole("button", { name: /issue key & copy/i }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("pm_mcp_issued_example"));
    expect(posts).toContainEqual({
      path: "/api/account/mcp-credentials",
      body: { agent: "tepig", projectIds: ["p-two"], capabilities: ["read", "write", "admin", "super_admin"] },
    });
  });
});
