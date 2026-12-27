import { describe, expect, it } from "vitest";
import { bulkImportDecision, mcpVaultActor, vaultActorFromPrincipal } from "../src/secrets.ts";

describe("bulk import decision (filling name-only inventory)", () => {
  const storedDraft = { value: "example-value", valueStatus: "stored" as const };
  const nameOnlyDraft = { value: "", valueStatus: "name_only" as const };

  it("creates when the key does not exist yet, in either mode", () => {
    expect(bulkImportDecision(null, storedDraft, "skip")).toBe("create");
    expect(bulkImportDecision(null, storedDraft, "overwrite")).toBe("create");
    expect(bulkImportDecision(null, nameOnlyDraft, "skip")).toBe("create");
  });

  it("skip mode fills a name_only entry when a real value is pasted", () => {
    expect(bulkImportDecision("name_only", storedDraft, "skip")).toBe("fill");
  });

  it("skip mode never overwrites a stored value", () => {
    expect(bulkImportDecision("stored", storedDraft, "skip")).toBe("skip");
  });

  it("skip mode does not fill from a name_only (valueless) entry", () => {
    expect(bulkImportDecision("name_only", nameOnlyDraft, "skip")).toBe("skip");
    expect(bulkImportDecision("name_only", { value: "", valueStatus: "stored" }, "skip")).toBe("skip");
  });

  it("overwrite mode updates existing keys regardless of value status", () => {
    expect(bulkImportDecision("stored", storedDraft, "overwrite")).toBe("update");
    expect(bulkImportDecision("name_only", storedDraft, "overwrite")).toBe("update");
  });
});

describe("vault actor resolution (MCP is grant-gated, never owner)", () => {
  it("session owner and admin are vault owners", () => {
    for (const role of ["owner", "admin"]) {
      const actor = vaultActorFromPrincipal({ kind: "session", role, email: "owner@example.com", userId: "u1" }, "ip-hash");
      expect(actor).toMatchObject({ type: "session", id: "owner@example.com", via: "web", isOwner: true });
    }
  });

  it("session member gets no vault access", () => {
    expect(vaultActorFromPrincipal({ kind: "session", role: "member", email: "m@example.com", userId: "u2" }, null)).toBeNull();
  });

  it("MCP super_admin is NOT a vault owner", () => {
    const actor = vaultActorFromPrincipal(
      { kind: "mcp", agent: "muse", capabilities: ["read", "write", "admin", "super_admin"] },
      "ip-hash",
    );
    expect(actor).toMatchObject({ type: "mcp", id: "muse", via: "mcp", isOwner: false });
  });

  it("MCP without super_admin is also grant-gated only", () => {
    const actor = vaultActorFromPrincipal({ kind: "mcp", agent: "dot", capabilities: ["read"] }, null);
    expect(actor?.isOwner).toBe(false);
  });

  it("mcpVaultActor (dedicated MCP secret tools) is never owner", () => {
    expect(mcpVaultActor("grok")).toMatchObject({ type: "mcp", id: "grok", via: "mcp", ipHash: null, isOwner: false });
  });

  it("unknown or missing principals get no vault access", () => {
    expect(vaultActorFromPrincipal(null, null)).toBeNull();
    expect(vaultActorFromPrincipal(undefined, null)).toBeNull();
    expect(vaultActorFromPrincipal({ kind: "token" }, null)).toBeNull();
    expect(vaultActorFromPrincipal({ kind: "owner" }, null)).toBeNull();
  });
});
