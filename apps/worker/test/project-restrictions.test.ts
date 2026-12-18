import { describe, expect, it } from "vitest";
import { API_ENDPOINTS } from "@pm/core";
import { rememberPrincipal } from "../src/accounts/session.ts";
import type { AgentAuth } from "../src/agent-auth.ts";
import type { Sql } from "../src/db.ts";
import {
  assertProjectWriteAllowed,
  canManageProjectRestrictionsRequest,
  deleteProjectRestriction,
  getProjectRestriction,
  setProjectRestriction,
} from "../src/project-restrictions.ts";
import {
  TicketError,
  addTicketComment,
  bulkPatchTickets,
  createTicket,
  deleteTicket,
  getTicket,
  patchTicket,
} from "../src/tickets.ts";

interface RestrictionRow {
  project_slug: string;
  allowed_agents: string[];
  updated_by: string;
  updated_at: string;
}

interface DenialRow {
  id: string;
  project_slug: string;
  agent: string;
  action: string;
  route: string;
  ticket_key: string | null;
  created_at: string;
}

function makeFakeSql(options: {
  projects?: { id: string; slug: string; name: string }[];
  tickets?: Record<number, {
    id: string;
    number: number;
    title: string;
    project_id: string | null;
    project_slug: string | null;
    project_name: string | null;
    status?: string;
  }>;
} = {}) {
  const restrictions = new Map<string, RestrictionRow>();
  const denials: DenialRow[] = [];
  const projects = options.projects ?? [
    { id: "projects:project:lifesmart", slug: "lifesmart", name: "LifeSmart" },
    { id: "projects:project:openproj", slug: "openproj", name: "OpenProj" },
  ];
  const tickets = options.tickets ?? {
    101: {
      id: "projects:PRJ-101",
      number: 101,
      title: "Restricted ticket",
      project_id: "projects:project:lifesmart",
      project_slug: "lifesmart",
      project_name: "LifeSmart",
      status: "todo",
    },
    102: {
      id: "projects:PRJ-102",
      number: 102,
      title: "Unrestricted ticket",
      project_id: "projects:project:openproj",
      project_slug: "openproj",
      project_name: "OpenProj",
      status: "todo",
    },
  };
  let counter = 200;

  const execQuery = async (sqlText: string, params: unknown[] = []): Promise<Record<string, unknown>[]> => {
    const normalized = sqlText.replace(/\s+/g, " ").trim();

    if (normalized.includes("FROM projects WHERE")) {
      const target = String(params[0] ?? "").toLowerCase();
      const match = projects.find(
        (p) => p.id.toLowerCase() === target || p.slug.toLowerCase() === target || p.name.toLowerCase() === target,
      );
      return match ? [match] : [];
    }

    if (normalized.includes("FROM project_agent_restrictions WHERE project_slug = $1")) {
      const row = restrictions.get(String(params[0]));
      return row ? [{ ...row }] : [];
    }

    if (normalized.startsWith("INSERT INTO project_agent_restrictions")) {
      const slug = String(params[0]);
      const allowed = Array.isArray(params[1]) ? (params[1] as string[]).map(String) : [];
      const updatedBy = String(params[2]);
      const row: RestrictionRow = {
        project_slug: slug,
        allowed_agents: allowed,
        updated_by: updatedBy,
        updated_at: "2026-12-18T08:30:00.000Z",
      };
      restrictions.set(slug, row);
      return [{ ...row }];
    }

    if (normalized.startsWith("DELETE FROM project_agent_restrictions WHERE project_slug = $1")) {
      restrictions.delete(String(params[0]));
      return [];
    }

    if (normalized.startsWith("INSERT INTO project_restriction_denials")) {
      const row: DenialRow = {
        id: String(params[0]),
        project_slug: String(params[1]),
        agent: String(params[2]),
        action: String(params[3]),
        route: String(params[4]),
        ticket_key: params[5] == null ? null : String(params[5]),
        created_at: new Date().toISOString(),
      };
      denials.unshift(row);
      return [{ ...row }];
    }

    if (normalized.includes("FROM project_restriction_denials WHERE project_slug = $1")) {
      const slug = String(params[0]);
      const limit = Number(params[1] ?? 20);
      return denials.filter((d) => d.project_slug === slug).slice(0, limit).map((d) => ({ ...d }));
    }

    if (normalized.includes("FROM native_tickets n JOIN issues i ON i.id = n.issue_id") && normalized.includes("WHERE n.number = $1")) {
      const num = Number(params[0]);
      const ticket = tickets[num];
      if (!ticket) return [];
      return [{
        id: ticket.id,
        identifier: `PRJ-${ticket.number}`,
        title: ticket.title,
        description: "",
        state_name: "Todo",
        state_type: "unstarted",
        ticket_type: "task",
        priority: 0,
        agent_key: "muse",
        project_id: ticket.project_id,
        project_name: ticket.project_name,
        project_slug: ticket.project_slug,
        url: `https://projects.humza.website/issues/PRJ-${ticket.number}`,
        blocked: false,
        scope_key: null,
        created_at: "2026-12-18T08:00:00.000Z",
        updated_at: "2026-12-18T08:00:00.000Z",
        completed_at: null,
        due_date: null,
        estimate: null,
        parent_id: null,
        archived_at: null,
        deleted_at: null,
        number: ticket.number,
        creator_agent: "humza",
        creator_login: "Hum2a",
        auth_via: "github",
        status: ticket.status ?? "todo",
        origin: "api",
        origin_repo: null,
        origin_number: null,
        origin_url: null,
        origin_id: null,
        origin_identifier: null,
        native_labels: [],
        watchers: ["humza", "muse"],
      }];
    }

    return [];
  };

  const tagFn = async (strings: TemplateStringsArray, ...values: unknown[]): Promise<Record<string, unknown>[]> => {
    const joined = strings.join("?").replace(/\s+/g, " ").trim();
    if (joined.startsWith("INSERT INTO account_counters")) {
      counter += Number(values[0] ?? 1);
      return [{ value: counter }];
    }
    return [];
  };

  const sql = Object.assign(tagFn, {
    query: execQuery,
    transaction: async (queries: Promise<unknown>[]) => Promise.all(queries),
    unsafe: (value: string) => value,
  });

  return { sql: sql as unknown as Sql, restrictions, denials };
}

const authOf = (agent: string, via: AgentAuth["via"] = "board-token"): AgentAuth => ({
  agent,
  login: null,
  via,
});

describe("project restrictions CRUD (PRJ-598)", () => {
  it("starts unrestricted, sets allowedAgents, clears on empty array or delete, and keeps recentDenials", async () => {
    const { sql } = makeFakeSql();

    const initial = await getProjectRestriction(sql, "lifesmart");
    expect(initial).toEqual({
      projectSlug: "lifesmart",
      restricted: false,
      allowedAgents: [],
      updatedBy: null,
      updatedAt: null,
      recentDenials: [],
    });

    const saved = await setProjectRestriction(sql, "lifesmart", ["muse", "grok"], "humza");
    expect(saved).toMatchObject({
      projectSlug: "lifesmart",
      restricted: true,
      allowedAgents: ["muse", "grok"],
      updatedBy: "humza",
    });

    const fetched = await getProjectRestriction(sql, "lifesmart");
    expect(fetched.restricted).toBe(true);
    expect(fetched.allowedAgents).toEqual(["muse", "grok"]);

    // Setting an empty list clears the restriction.
    const clearedByEmpty = await setProjectRestriction(sql, "lifesmart", [], "humza");
    expect(clearedByEmpty).toMatchObject({
      projectSlug: "lifesmart",
      restricted: false,
      allowedAgents: [],
      updatedBy: null,
      updatedAt: null,
    });

    await setProjectRestriction(sql, "lifesmart", ["muse"], "muse");
    const deleted = await deleteProjectRestriction(sql, "lifesmart");
    expect(deleted.restricted).toBe(false);
    expect(deleted.allowedAgents).toEqual([]);
  });
});

describe("project restrictions enforcement & audit denials (PRJ-598)", () => {
  it("returns 403 and inserts a denial audit row for unlisted agents, while allowing listed agents, humza, and reads", async () => {
    const { sql, denials } = makeFakeSql();
    await setProjectRestriction(sql, "lifesmart", ["muse"], "humza");

    // Listed agent and humza are allowed.
    await expect(
      assertProjectWriteAllowed(sql, {
        projectSlug: "lifesmart",
        agent: "muse",
        action: "ticket.update",
        route: "PATCH /api/tickets/:key",
        ticketKey: "PRJ-101",
      }),
    ).resolves.toBeUndefined();
    await expect(
      assertProjectWriteAllowed(sql, {
        projectSlug: "lifesmart",
        agent: "humza",
        action: "ticket.update",
        route: "PATCH /api/tickets/:key",
        ticketKey: "PRJ-101",
      }),
    ).resolves.toBeUndefined();
    expect(denials).toHaveLength(0);

    // Unlisted agent is denied with 403 and audit-logged.
    await expect(
      assertProjectWriteAllowed(sql, {
        projectSlug: "lifesmart",
        agent: "claude",
        action: "ticket.update",
        route: "PATCH /api/tickets/:key",
        ticketKey: "PRJ-101",
      }),
    ).rejects.toMatchObject({ status: 403 });

    expect(denials).toHaveLength(1);
    expect(denials[0]).toMatchObject({
      project_slug: "lifesmart",
      agent: "claude",
      action: "ticket.update",
      route: "PATCH /api/tickets/:key",
      ticket_key: "PRJ-101",
    });

    // GET /api/projects/:slug/restrictions surfaces the denial.
    const status = await getProjectRestriction(sql, "lifesmart");
    expect(status.recentDenials).toHaveLength(1);
    expect(status.recentDenials[0]).toMatchObject({
      agent: "claude",
      action: "ticket.update",
      ticketKey: "PRJ-101",
    });

    // Reads are never gated.
    const ticket = await getTicket(sql, 101);
    expect(ticket?.key).toBe("PRJ-101");
  });

  it("blocks native ticket create, patch, claim, delete, comment, and bulk writes for unlisted agents", async () => {
    const { sql, denials } = makeFakeSql();
    await setProjectRestriction(sql, "lifesmart", ["muse"], "humza");
    const claude = authOf("claude");

    // POST /api/tickets
    await expect(
      createTicket(sql, {
        title: "Blocked create",
        body: "",
        type: "task",
        status: "todo",
        priority: 0,
        agent: "claude",
        creatorAgent: "claude",
        project: "lifesmart",
        repo: null,
        labels: [],
        blockedBy: [],
        blocks: [],
        related: [],
        parent: null,
        duplicateOf: null,
        dueDate: null,
        estimate: null,
        links: [],
        watchers: [],
      }, claude),
    ).rejects.toSatisfy((err: unknown) => err instanceof TicketError && err.status === 403);

    // PATCH /api/tickets/:key
    await expect(patchTicket(sql, 101, { title: "Nope" }, claude)).rejects.toMatchObject({ status: 403 });

    // POST /api/tickets/:key/claim (delegates to patchTicket with claim audit context)
    await expect(
      patchTicket(sql, 101, { agent: "claude", status: "in_progress" }, claude, null, {
        action: "ticket.claim",
        route: "POST /api/tickets/:key/claim",
      }),
    ).rejects.toMatchObject({ status: 403 });

    // DELETE /api/tickets/:key
    await expect(deleteTicket(sql, 101, claude)).rejects.toMatchObject({ status: 403 });

    // POST /api/tickets/:key/comments
    await expect(addTicketComment(sql, 101, "Trying to comment", claude)).rejects.toMatchObject({ status: 403 });

    // Moving an unrestricted ticket into a restricted project is also denied.
    await expect(patchTicket(sql, 102, { project: "lifesmart" }, claude)).rejects.toMatchObject({ status: 403 });

    // POST /api/tickets/bulk records the 403 in `failed` and still updates unrestricted tickets.
    const bulk = await bulkPatchTickets(sql, ["PRJ-101", "PRJ-102"], { status: "in_progress" }, claude);
    expect(bulk.updated).toEqual(["PRJ-102"]);
    expect(bulk.failed).toHaveLength(1);
    expect(bulk.failed[0]!.key).toBe("PRJ-101");
    expect(bulk.failed[0]!.error).toContain("not allowed to write to project");

    // Every denied write recorded a denial audit row with its route/action.
    const actions = denials.map((d) => d.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        "ticket.create",
        "ticket.update",
        "ticket.claim",
        "ticket.delete",
        "ticket.comment",
        "ticket.bulk",
      ]),
    );
  });
});

describe("project restrictions management authorization (PRJ-598)", () => {
  it("allows humza, muse, grok, and signed-in owners; denies other agents and non-owner members", () => {
    const req = new Request("http://pm.test/api/projects/lifesmart/restrictions", { method: "PUT" });
    expect(canManageProjectRestrictionsRequest(req, authOf("humza"))).toBe(true);
    expect(canManageProjectRestrictionsRequest(req, authOf("muse"))).toBe(true);
    expect(canManageProjectRestrictionsRequest(req, authOf("grok"))).toBe(true);
    expect(canManageProjectRestrictionsRequest(req, authOf("claude"))).toBe(false);
    expect(canManageProjectRestrictionsRequest(req, authOf("dot"))).toBe(false);

    const ownerReq = new Request("http://pm.test/api/projects/lifesmart/restrictions", { method: "PUT" });
    rememberPrincipal(ownerReq, {
      kind: "session",
      account: "00000000-0000-4000-8000-000000000001",
      role: "owner",
      userId: "u1",
      email: "owner@example.test",
      name: "Owner",
    });
    expect(canManageProjectRestrictionsRequest(ownerReq, authOf("humza", "session"))).toBe(true);

    const memberReq = new Request("http://pm.test/api/projects/lifesmart/restrictions", { method: "PUT" });
    rememberPrincipal(memberReq, {
      kind: "session",
      account: "00000000-0000-4000-8000-000000000001",
      role: "member",
      userId: "u2",
      email: "member@example.test",
      name: "Member",
    });
    expect(canManageProjectRestrictionsRequest(memberReq, authOf("humza", "session"))).toBe(false);
  });

  it("registers GET, PUT, and DELETE /api/projects/:slug/restrictions in the catalog", () => {
    const getEntry = API_ENDPOINTS.find((e) => e.method === "GET" && e.path === "/api/projects/:slug/restrictions");
    const putEntry = API_ENDPOINTS.find((e) => e.method === "PUT" && e.path === "/api/projects/:slug/restrictions");
    const delEntry = API_ENDPOINTS.find((e) => e.method === "DELETE" && e.path === "/api/projects/:slug/restrictions");
    expect(getEntry?.auth).toBe("read");
    expect(putEntry?.auth).toBe("agent");
    expect(delEntry?.auth).toBe("agent");
  });
});
