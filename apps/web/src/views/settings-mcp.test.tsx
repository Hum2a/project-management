// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
  agents: ["muse", "tepig", "grok", "slopbot"],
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
      id: "cred-grok", source: "account", agent: "grok", label: null,
      projects: [{ id: "p-one", name: "Postmark Valley" }], status: "active",
      createdAt: "2026-12-20T00:00:00Z", createdBy: "owner@example.test",
      lastUsedAt: null, expiresAt: "2027-01-01T00:00:00Z", copyable: true, capabilities: ["read"],
    },
    {
      id: "legacy:slopbot:0", source: "operator", agent: "slopbot", label: null,
      projects: [{ id: "p-two", name: "Take Your Day" }], status: "active",
      createdAt: null, createdBy: null, lastUsedAt: null, expiresAt: null, copyable: false,
    },
  ],
};

const writeTextShared = vi.fn(async () => undefined);
const postsShared: { path: string; body: unknown }[] = [];
describe("McpSettingsPage", () => {
  const writeText = vi.fn(async () => undefined);
  const posts = postsShared;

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
        if (path === "/api/account/mcp-credentials/grant-all-access") {
          return { product: "Grokbot", updated: [{ id: "cred-grok", agent: "grok" }], converted: [{ id: "cred-slop", agent: "slopbot", token: "pm_mcp_converted_example" }] };
        }
        if (path === "/api/account/mcp-credentials/legacy/convert") {
          return { id: "cred-slop", agent: "slopbot", token: "pm_mcp_converted_example" };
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
    expect((await screen.findAllByText(/Reads: Postmark Valley/)).length).toBeGreaterThan(0);
    expect(screen.getByText(/stored as a hash only, so the existing key cannot be copied or edited/i)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: /^copy key$/i })[0]!);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("pm_mcp_existing_example"));
  });

  it("requires an explicit owner choice to issue account-wide or classify a legacy key", async () => {
    const prior = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (input === "/api/account/mcp-credentials" && !init?.method) {
        return { ok: true, json: async () => ({ ...payload, explicitScopesEnabled: true }) } as Response;
      }
      if (input === "/api/account/mcp-credentials" && init?.method === "GET") {
        return { ok: true, json: async () => ({ ...payload, explicitScopesEnabled: true }) } as Response;
      }
      return prior(input, init);
    });
    render(<MemoryRouter><McpSettingsPage /></MemoryRouter>);
    const scope = await screen.findByLabelText("Credential scope");
    expect(scope).toHaveValue("project-list");
    fireEvent.change(scope, { target: { value: "account-wide" } });
    expect(screen.getByText(/human session and provider webhook endpoints are never granted/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /issue key & copy/i }));
    await waitFor(() => expect(posts).toContainEqual({
      path: "/api/account/mcp-credentials",
      body: { agent: "muse", scopeKind: "account-wide", capabilities: ["read", "write", "admin", "super_admin"] },
    }));
    fireEvent.click(screen.getAllByRole("button", { name: /edit key/i })[0]!);
    const classify = screen.getByLabelText("Classify credential scope");
    expect(classify).toHaveValue("legacy-unclassified");
    fireEvent.change(classify, { target: { value: "project-list" } });
    fireEvent.click(screen.getByRole("button", { name: "Save key" }));
    await waitFor(() => expect(posts).toContainEqual({
      path: "/api/account/mcp-credentials/cred-1",
      body: { scopeKind: "project-list", projectIds: ["p-one"], label: "laptop" },
    }));
  });

  it("issues a key for an agent with ticked projects", async () => {
    render(<MemoryRouter><McpSettingsPage /></MemoryRouter>);
    await screen.findAllByText(/Reads: Postmark Valley/);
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

describe("McpSettingsPage all-access controls", () => {
  it("bulk-grants Grokbot keys only after modal confirm, and edits label/expiry", async () => {
    render(<MemoryRouter><McpSettingsPage /></MemoryRouter>);
    await screen.findByText(/1 Grokbot key to upgrade/);
    fireEvent.click(screen.getByRole("button", { name: /grant all access to all grokbot keys/i }));
    const dialog = await screen.findByRole("dialog", { name: "Grant all access?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Grant all access" }));
    await waitFor(() => expect(screen.getByText("pm_mcp_converted_example")).toBeInTheDocument());
    expect(postsShared).toContainEqual({
      path: "/api/account/mcp-credentials/grant-all-access", body: { product: "Grokbot" },
    });
    // Edit the Grokbot key: label + no expiry + all projects.
    fireEvent.click(screen.getAllByRole("button", { name: /edit key/i })[1]!);
    fireEvent.change(screen.getByLabelText(/^label$/i), { target: { value: "mudkip main" } });
    fireEvent.change(screen.getAllByLabelText(/key expiry/i)[1]!, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: /select all projects/i }));
    fireEvent.click(screen.getByRole("button", { name: /save key/i }));
    await waitFor(() => expect(postsShared).toContainEqual({
      path: "/api/account/mcp-credentials/cred-grok",
      body: { projectIds: ["p-one", "p-two"], label: "mudkip main", expiresInDays: null },
    }));
  });
});
