import {
  TICKET_STATE,
  ticketCategory,
  TICKET_TYPE_GROUPS,
  applyFieldset,
  canonicalAgentKey,
  fieldsetEcho,
  updatedAtMatches,
  csvCell,
  parseTicketKey,
  parseTicketRef,
  linearImportDraft,
  pendingImportDraft,
  ticketKey,
  ticketLabels,
  ticketMentions,
  classifyTicketRef,
  ticketRefParts,
  ticketPriorityLabel,
  type ParsedFieldset,
  type TicketDraft,
  type TicketLink,
  type TicketListQuery,
  type TicketPatch,
  type TicketStatus,
} from "@pm/core";
import type { AgentAuth } from "./agent-auth.ts";
import { attachmentsForIssue } from "./attachments.ts";
import { createBoardPost } from "./board.ts";
import { OWNER_ACCOUNT, currentAccount } from "./account-scope.ts";
import { nullableNum, num, runStatements, text, type Sql } from "./db.ts";

/**
 * Native ids are globally unique primary keys. The owner keeps the original
 * `projects:PRJ-1` form; other accounts carry their account id, so every
 * account can have its own PRJ-1. Lookups go by number/display_id, which
 * row-level security already limits to the current account.
 */
import { nativeIdPrefix, allocateTicketNumbers, TICKET_SITE, TicketError, TICKET_SELECT, stringArray, mapTicket, attachRelations, REF_COLUMNS, refFromRow, attachLinks, attachParents, attachFamily, TICKET_SORT_SQL, resolveRefs, slugify, resolveProject, createNativeProject, isOpenRef, eventStatement, relationStatement, relatedStatement, duplicateStatement, linkStatements, clearLinksStatement, watcherUnion, notifyWatchers, recomputeNativeBlocked, type TicketRefJson, type TicketJson, type TicketCommentJson, type TicketActivityJson, type ResolvedRef } from "./tickets-shared.ts";
export * from "./tickets-shared.ts";
export * from "./tickets-import.ts";
export * from "./tickets-comments.ts";
import {
  assertProjectWriteAllowed,
  projectSlugOfTicket,
  resolveProjectSlugForDraft,
} from "./project-restrictions.ts";
import { getTicket } from "./tickets-comments.ts";

export async function listTickets(sql: Sql, query: TicketListQuery, fieldset?: ParsedFieldset) {
  const where: string[] = [];
  const params: unknown[] = [];
  const bind = (value: unknown) => {
    params.push(value);
    return `$${params.length}`;
  };
  if (query.agent) where.push(`lower(coalesce(i.agent_key, '')) = ${bind(query.agent)}`);
  if (query.project) {
    const slot = bind(query.project);
    where.push(`(i.project_id = ${slot} OR lower(coalesce(p.slug, '')) = lower(${slot}) OR lower(coalesce(p.name, '')) = lower(${slot}))`);
  }
  if (query.status) where.push(`n.status = ${bind(query.status)}`);
  if (query.blocked != null) where.push(`i.blocked = ${bind(query.blocked)}`);
  if (query.q) {
    const slot = bind(`%${query.q.replace(/[%_\\]/g, "\\$&")}%`);
    where.push(`(i.title ILIKE ${slot} OR coalesce(i.description, '') ILIKE ${slot} OR i.identifier ILIKE ${slot})`);
  }
  if (query.label) {
    where.push(`EXISTS (SELECT 1 FROM jsonb_array_elements_text(n.labels) AS label WHERE lower(label) = lower(${bind(query.label)}))`);
  }
  if (query.creator) where.push(`n.creator_agent = ${bind(query.creator)}`);
  if (query.watcher) where.push(`n.watchers @> ${bind(JSON.stringify([query.watcher]))}::jsonb`);
  if (query.category) {
    const group = TICKET_TYPE_GROUPS.find(({ id }) => id === query.category)!;
    where.push(`i.ticket_type IN (${group.items.map(({ id }) => bind(id)).join(", ")})`);
  }
  if (query.type != null) where.push(`i.ticket_type = ${bind(query.type)}`);
  if (query.priority != null) where.push(`coalesce(i.priority, 0) = ${bind(query.priority)}`);
  if (query.difficulty) where.push(`i.difficulty = ${bind(query.difficulty)}`);
  if (query.tShirtSize) where.push(`i.tshirt_size = ${bind(query.tShirtSize)}`);
  if (query.complexity) where.push(`i.complexity = ${bind(query.complexity)}`);
  if (query.uncertainty) where.push(`i.uncertainty = ${bind(query.uncertainty)}`);
  if (query.overdue != null) {
    const overdue = `(i.due_date IS NOT NULL AND i.due_date < to_char(current_date, 'YYYY-MM-DD') AND n.status NOT IN ('done', 'cancelled'))`;
    where.push(query.overdue ? overdue : `NOT ${overdue}`);
  }
  if (query.archived === "hide") where.push("i.archived_at IS NULL");
  else if (query.archived === "only") where.push("i.archived_at IS NOT NULL");
  if (query.deleted === "hide") where.push("i.deleted_at IS NULL");
  else if (query.deleted === "only") where.push("i.deleted_at IS NOT NULL");
  // PRJ-632: since inclusive, before exclusive; deleted visibility above is
  // untouched, so tombstones need deleted=all|only to appear in a window.
  if (query.updatedSince) where.push(`i.updated_at >= ${bind(query.updatedSince)}::timestamptz`);
  if (query.updatedBefore) where.push(`i.updated_at < ${bind(query.updatedBefore)}::timestamptz`);
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const direction = query.order === "asc" ? "ASC" : "DESC";
  const orderSql = `ORDER BY ${TICKET_SORT_SQL[query.sort]} ${direction} NULLS LAST, n.number DESC`;
  const [rows, counts] = await Promise.all([
    sql.query(
      `${TICKET_SELECT} ${whereSql} ${orderSql} LIMIT ${query.limit} OFFSET ${query.offset}`,
      params,
    ),
    sql.query(
      `SELECT count(*)::int AS total FROM native_tickets n JOIN issues i ON i.id = n.issue_id LEFT JOIN projects p ON p.id = i.project_id ${whereSql}`,
      params,
    ),
  ]);
  // A sparse fieldset that names no relation/link/parent field skips those
  // attach queries entirely, not just the bytes.
  const wanted = fieldset?.fields ? new Set(fieldset.fields) : null;
  let tickets = rows.map(mapTicket);
  if (!wanted || ["blockedBy", "blocks", "related", "duplicateOf", "duplicates"].some((f) => wanted.has(f))) {
    tickets = await attachRelations(sql, tickets);
  }
  if (!wanted || wanted.has("links")) tickets = await attachLinks(sql, tickets);
  if (!wanted || wanted.has("parent")) tickets = await attachParents(sql, tickets);
  return {
    tickets: applyFieldset(tickets, fieldset),
    total: num(counts[0]?.total),
    ...fieldsetEcho(fieldset),
    filters: {
      agent: query.agent, project: query.project, status: query.status, blocked: query.blocked,
      q: query.q, label: query.label, creator: query.creator, watcher: query.watcher,
      category: query.category ?? null, type: query.type, priority: query.priority,
      difficulty: query.difficulty ?? null, tShirtSize: query.tShirtSize ?? null,
      complexity: query.complexity ?? null, uncertainty: query.uncertainty ?? null,
      overdue: query.overdue, archived: query.archived,
      deleted: query.deleted, sort: query.sort, order: query.order,
      ...(query.updatedSince ? { updatedSince: query.updatedSince } : {}),
      ...(query.updatedBefore ? { updatedBefore: query.updatedBefore } : {}),
    },
  };
}


async function resolveDraftRefs(sql: Sql, draft: TicketDraft) {
  return Promise.all([
    resolveRefs(sql, draft.blockedBy),
    resolveRefs(sql, draft.blocks),
    resolveRefs(sql, draft.related),
    resolveRefs(sql, draft.parent ? [draft.parent] : []),
    resolveRefs(sql, draft.duplicateOf ? [draft.duplicateOf] : []),
  ]);
}

export async function createTicket(sql: Sql, draft: TicketDraft, auth: AgentAuth): Promise<TicketJson> {
  const [blockedBy, blocks, related, parentRefs, duplicateRefs] = await resolveDraftRefs(sql, draft);
  const parentId = parentRefs[0]?.id ?? null;
  const duplicateOfId = duplicateRefs[0]?.id ?? null;
  const targetProjectSlug = await resolveProjectSlugForDraft(sql, draft.project, draft.repo);
  await assertProjectWriteAllowed(sql, {
    projectSlug: targetProjectSlug,
    agent: auth.agent,
    action: "ticket.create",
    route: "POST /api/tickets",
    ticketKey: null,
  });
  const projectId = await resolveProject(sql, draft.project, draft.repo);
  const number = (await allocateTicketNumbers(sql, 1))[0]!;
  const key = ticketKey(number);
  const id = `${nativeIdPrefix()}:${key}`;
  for (const ref of [...blockedBy, ...blocks, ...related, ...parentRefs, ...duplicateRefs]) {
    if (ref.id === id) throw new TicketError(400, "a ticket cannot reference itself");
  }
  const now = new Date().toISOString();
  const state = TICKET_STATE[draft.status];
  const blocked = blockedBy.some(isOpenRef);
  const started = draft.status === "in_progress" || draft.status === "in_review" ? now : null;
  const url = `${TICKET_SITE}/issues/${key}`;
  const watchers = watcherUnion([draft.creatorAgent, draft.agent], draft.watchers);
  const raw = {
    native: true,
    creatorAgent: draft.creatorAgent,
    creatorLogin: auth.login,
    authVia: auth.via,
    repo: draft.repo,
    blockedLabel: false,
  };
  await runStatements(sql, [
    {
      text: `INSERT INTO issues (
          id, identifier, display_id, title, description, state_name, state_type, priority,
          project_id, agent_key, url, created_at, updated_at, started_at, completed_at, canceled_at,
          picked_up_at, blocked, labels, raw, source_id, source_kind, external_id, kind, scope_key,
          counts_in_stats, synced_at, due_date, estimate, parent_id, ticket_type,
          difficulty, estimated_hours, actual_hours, complexity, tshirt_size, uncertainty, effort_notes
        ) VALUES (
          $1, $2, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::timestamptz, $11::timestamptz,
          $12::timestamptz, $13::timestamptz, $14::timestamptz, $12::timestamptz, $15,
          $16::jsonb, $17::jsonb, 'projects', 'projects', $2, 'issue', $18, true, now(), $19, $20, $21, $22,
          $23, $24, $25, $26, $27, $28, $29
        )`,
      params: [
        id, key, draft.title, draft.body, state.stateName, state.stateType, draft.priority,
        projectId, draft.agent, url, now, started,
        draft.status === "done" ? now : null,
        draft.status === "cancelled" ? now : null,
        blocked, JSON.stringify(ticketLabels(draft.agent, blocked, draft.labels)),
        JSON.stringify(raw), draft.repo, draft.dueDate, draft.estimate, parentId, draft.type,
        draft.difficulty, draft.estimatedHours, draft.actualHours, draft.complexity,
        draft.tShirtSize, draft.uncertainty, draft.effortNotes,
      ],
    },
    {
      text: `INSERT INTO native_tickets (issue_id, number, creator_agent, creator_login, auth_via, status, origin, created_at, updated_at, labels, watchers)
        VALUES ($1, $2, $3, $4, $5, $6, 'api', $7::timestamptz, $7::timestamptz, $8::jsonb, $9::jsonb)`,
      params: [
        id, number, draft.creatorAgent, auth.login, auth.via, draft.status, now,
        JSON.stringify(draft.labels), JSON.stringify(watchers),
      ],
    },
    ...blockedBy.map((ref) => relationStatement(ref.id, id)),
    ...blocks.map((ref) => relationStatement(id, ref.id)),
    ...related.map((ref) => relatedStatement(id, ref.id)),
    ...(duplicateOfId ? [duplicateStatement(id, duplicateOfId)] : []),
    ...linkStatements(id, draft.links, now),
    eventStatement(id, "created", now, draft.creatorAgent, {
      key, agent: draft.agent, creatorAgent: draft.creatorAgent, creatorLogin: auth.login, authVia: auth.via,
      labels: draft.labels, dueDate: draft.dueDate, estimate: draft.estimate,
      difficulty: draft.difficulty, estimatedHours: draft.estimatedHours, actualHours: draft.actualHours,
      complexity: draft.complexity, tShirtSize: draft.tShirtSize, uncertainty: draft.uncertainty,
      effortNotes: draft.effortNotes,
    }),
  ]);
  await recomputeNativeBlocked(sql, [id, ...blocks.map((ref) => ref.id)]);

  const lines = [
    `${draft.creatorAgent} created [${key}](${url}) for ${draft.agent}.`,
    "",
    draft.title,
    "",
    `Type: ${draft.type} · Status: ${draft.status} · Priority: ${ticketPriorityLabel(draft.priority)}${blocked ? " · Blocked" : ""}`,
  ];
  if (draft.labels.length > 0) lines.push(`Labels: ${draft.labels.join(", ")}`);
  if (draft.dueDate) lines.push(`Due: ${draft.dueDate}`);
  if (draft.blockedBy.length > 0) lines.push(`Blocked by: ${draft.blockedBy.join(", ")}`);
  const boardPosted = await notifyWatchers(
    sql, auth, { key, url, title: draft.title }, watchers,
    `New ticket ${key} for ${draft.agent}: ${draft.title}`, lines.join("\n"),
  );

  const ticket = await getTicket(sql, number);
  if (!ticket) throw new TicketError(500, "ticket was not stored");
  ticket.boardPosted = boardPosted;
  return ticket;
}

/** Walk the parent chain; a ticket cannot be its own ancestor. */
async function assertNoParentCycle(sql: Sql, issueId: string, parentId: string): Promise<void> {
  let current: string | null = parentId;
  for (let depth = 0; depth < 50 && current; depth += 1) {
    if (current === issueId) throw new TicketError(400, "parent would create a cycle");
    const rows: Record<string, unknown>[] = await sql.query(
      `SELECT parent_id FROM issues WHERE id = $1`,
      [current],
    );
    current = rows[0] ? text(rows[0].parent_id) : null;
  }
}

export async function patchTicket(
  sql: Sql,
  number: number,
  patch: TicketPatch,
  auth: AgentAuth,
  precondition: string | null = null,
  audit: { action?: string; route?: string } = {},
): Promise<TicketJson> {
  const existing = await getTicket(sql, number);
  if (!existing) throw new TicketError(404, "not found");
  const action = audit.action ?? "ticket.update";
  const route = audit.route ?? "PATCH /api/tickets/:key";
  const existingProjectSlug = projectSlugOfTicket(existing.project);
  await assertProjectWriteAllowed(sql, {
    projectSlug: existingProjectSlug,
    agent: auth.agent,
    action,
    route,
    ticketKey: existing.key,
  });
  if (patch.project) {
    const nextProjectSlug = await resolveProjectSlugForDraft(sql, patch.project, null);
    if (nextProjectSlug && nextProjectSlug !== existingProjectSlug) {
      await assertProjectWriteAllowed(sql, {
        projectSlug: nextProjectSlug,
        agent: auth.agent,
        action,
        route,
        ticketKey: existing.key,
      });
    }
  }
  // Optimistic concurrency (PRJ-628): an If-Match header wins over the
  // body's expectedUpdatedAt. A stale precondition changes nothing and
  // returns the current ticket so the client can re-read and retry.
  const expected = precondition ?? patch.expectedUpdatedAt ?? null;
  if (expected && !updatedAtMatches(expected, existing.updatedAt)) {
    throw new TicketError(
      409,
      "ticket was updated since you last read it; re-read and retry",
      {
        key: existing.key,
        updatedAt: existing.updatedAt,
        expectedUpdatedAt: expected === "*" ? null : expected,
        ticket: existing,
      },
    );
  }
  if (patch.creatorAgent && patch.creatorAgent !== existing.creatorAgent) {
    throw new TicketError(403, "creator cannot be changed");
  }
  const blockedBy = patch.blockedBy ? await resolveRefs(sql, patch.blockedBy) : null;
  const blocks = patch.blocks ? await resolveRefs(sql, patch.blocks) : null;
  const related = patch.related ? await resolveRefs(sql, patch.related) : null;
  const parentRefs = patch.parent ? await resolveRefs(sql, [patch.parent]) : null;
  const duplicateRefs = patch.duplicateOf ? await resolveRefs(sql, [patch.duplicateOf]) : null;
  for (const ref of [...(blockedBy ?? []), ...(blocks ?? []), ...(related ?? []), ...(parentRefs ?? []), ...(duplicateRefs ?? [])]) {
    if (ref.id === existing.id) throw new TicketError(400, "a ticket cannot reference itself");
  }
  const parentId = patch.parent === undefined ? (existing.parent?.id ?? null) : (parentRefs?.[0]?.id ?? null);
  if (patch.parent && parentId) await assertNoParentCycle(sql, existing.id, parentId);

  let projectId = existing.project?.id ?? null;
  if (patch.project !== undefined) {
    projectId = patch.project ? await resolveProject(sql, patch.project, null) : null;
  } else if (patch.repo && !projectId) {
    projectId = await resolveProject(sql, null, patch.repo);
  }

  // Claim the version atomically: bump updated_at only if it still equals
  // the precondition (millisecond window, matching what clients read), so
  // two concurrent PATCHes with the same precondition cannot both win.
  let claimedNow: string | null = null;
  if (expected && expected !== "*") {
    claimedNow = new Date(Math.max(Date.now(), Date.parse(expected) + 1)).toISOString();
    const claimed = await sql`
      UPDATE issues SET updated_at = ${claimedNow}::timestamptz
      WHERE id = ${existing.id}
        AND updated_at >= ${expected}::timestamptz
        AND updated_at < ${expected}::timestamptz + interval '1 millisecond'
      RETURNING id`;
    if (claimed.length === 0) {
      const current = await getTicket(sql, number);
      throw new TicketError(
        409,
        "ticket was updated since you last read it; re-read and retry",
        {
          key: existing.key,
          updatedAt: current?.updatedAt ?? null,
          expectedUpdatedAt: expected,
          ticket: current,
        },
      );
    }
  }

  const now = claimedNow ?? new Date().toISOString();
  const status = patch.status ?? existing.status;
  const state = TICKET_STATE[status];
  const agent = patch.agent === undefined ? (existing.agent ?? auth.agent) : patch.agent;
  const labels = patch.labels ?? existing.labels;
  const watchers = watcherUnion(
    [existing.creatorAgent, agent],
    patch.watchers ?? existing.watchers,
  );
  const archivedAt = patch.archived === undefined
    ? existing.archivedAt
    : patch.archived ? (existing.archivedAt ?? now) : null;
  const statements: { text: string; params: unknown[] }[] = [
    {
      text: `UPDATE issues SET
          title = $2, description = $3, state_name = $4, state_type = $5, priority = $6,
          project_id = $7, agent_key = $8, scope_key = $9, updated_at = $10::timestamptz,
          started_at = CASE WHEN $11::boolean THEN coalesce(started_at, $10::timestamptz) ELSE started_at END,
          picked_up_at = CASE WHEN $11::boolean THEN coalesce(picked_up_at, $10::timestamptz) ELSE picked_up_at END,
          completed_at = CASE WHEN $12::text = 'done' THEN coalesce(completed_at, $10::timestamptz) ELSE NULL END,
          canceled_at = CASE WHEN $12::text = 'cancelled' THEN coalesce(canceled_at, $10::timestamptz) ELSE NULL END,
          due_date = $13, estimate = $14, parent_id = $15, archived_at = $16::timestamptz, ticket_type = $17,
          difficulty = $18, estimated_hours = $19, actual_hours = $20, complexity = $21,
          tshirt_size = $22, uncertainty = $23, effort_notes = $24,
          synced_at = now()
        WHERE id = $1`,
      params: [
        existing.id,
        patch.title ?? existing.title,
        patch.body ?? existing.body,
        state.stateName,
        state.stateType,
        patch.priority ?? existing.priority,
        projectId,
        agent,
        patch.repo !== undefined ? patch.repo : existing.repo,
        now,
        status === "in_progress" || status === "in_review",
        status,
        patch.dueDate !== undefined ? patch.dueDate : existing.dueDate,
        patch.estimate !== undefined ? patch.estimate : existing.estimate,
        parentId,
        archivedAt,
        patch.type ?? existing.type,
        patch.difficulty !== undefined ? patch.difficulty : existing.difficulty,
        patch.estimatedHours !== undefined ? patch.estimatedHours : existing.estimatedHours,
        patch.actualHours !== undefined ? patch.actualHours : existing.actualHours,
        patch.complexity !== undefined ? patch.complexity : existing.complexity,
        patch.tShirtSize !== undefined ? patch.tShirtSize : existing.tShirtSize,
        patch.uncertainty !== undefined ? patch.uncertainty : existing.uncertainty,
        patch.effortNotes !== undefined ? patch.effortNotes : existing.effortNotes,
      ],
    },
    {
      text: `UPDATE native_tickets SET status = $2, updated_at = $3::timestamptz,
          labels = $4::jsonb, watchers = $5::jsonb, archived_at = $6::timestamptz
        WHERE issue_id = $1`,
      params: [existing.id, status, now, JSON.stringify(labels), JSON.stringify(watchers), archivedAt],
    },
  ];

  const affected = new Set<string>([existing.id]);
  for (const ref of [...existing.blockedBy, ...existing.blocks]) affected.add(ref.id);
  if (blockedBy) {
    statements.push({
      text: `DELETE FROM issue_relations
        WHERE lower(type) = 'blocks'
          AND (CASE WHEN direction = 'incoming' THEN issue_id ELSE related_issue_id END) = $1
          AND id LIKE 'projects:blocks:%'`,
      params: [existing.id],
    });
    statements.push(...blockedBy.map((ref) => relationStatement(ref.id, existing.id)));
    for (const ref of blockedBy) affected.add(ref.id);
  }
  if (blocks) {
    statements.push({
      text: `DELETE FROM issue_relations
        WHERE lower(type) = 'blocks'
          AND (CASE WHEN direction = 'incoming' THEN related_issue_id ELSE issue_id END) = $1
          AND id LIKE 'projects:blocks:%'`,
      params: [existing.id],
    });
    statements.push(...blocks.map((ref) => relationStatement(existing.id, ref.id)));
    for (const ref of blocks) affected.add(ref.id);
  }
  if (related) {
    statements.push({
      text: `DELETE FROM issue_relations
        WHERE lower(type) = 'related' AND (issue_id = $1 OR related_issue_id = $1)
          AND id LIKE 'projects:related:%'`,
      params: [existing.id],
    });
    statements.push(...related.map((ref) => relatedStatement(existing.id, ref.id)));
  }
  if (patch.duplicateOf !== undefined) {
    statements.push({
      text: `DELETE FROM issue_relations
        WHERE lower(type) = 'duplicate' AND issue_id = $1 AND id LIKE 'projects:duplicate:%'`,
      params: [existing.id],
    });
    if (duplicateRefs?.[0]) statements.push(duplicateStatement(existing.id, duplicateRefs[0].id));
  }
  if (patch.links) {
    statements.push(clearLinksStatement(existing.id));
    statements.push(...linkStatements(existing.id, patch.links, now));
  }

  if (patch.status && patch.status !== existing.status) {
    statements.push(eventStatement(existing.id, "state_changed", now, auth.agent, {
      from: { name: TICKET_STATE[existing.status].stateName },
      to: { name: state.stateName, type: state.stateType },
      actorAgent: auth.agent, actorLogin: auth.login, authVia: auth.via,
    }));
  }
  if (patch.agent !== undefined && patch.agent !== existing.agent) {
    statements.push(eventStatement(existing.id, "agent_changed", now, auth.agent, {
      from: existing.agent, to: patch.agent, actorAgent: auth.agent, actorLogin: auth.login, authVia: auth.via,
    }));
  }
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  const track = (field: string, from: unknown, to: unknown) => {
    if (JSON.stringify(from ?? null) !== JSON.stringify(to ?? null)) changes[field] = { from: from ?? null, to: to ?? null };
  };
  track("title", existing.title, patch.title ?? existing.title);
  track("status", existing.status, status);
  track("agent", existing.agent, agent);
  track("type", existing.type, patch.type ?? existing.type);
  track("priority", existing.priority, patch.priority ?? existing.priority);
  track("labels", existing.labels, labels);
  track("dueDate", existing.dueDate, patch.dueDate !== undefined ? patch.dueDate : existing.dueDate);
  track("estimate", existing.estimate, patch.estimate !== undefined ? patch.estimate : existing.estimate);
  track("difficulty", existing.difficulty, patch.difficulty !== undefined ? patch.difficulty : existing.difficulty);
  track("estimatedHours", existing.estimatedHours, patch.estimatedHours !== undefined ? patch.estimatedHours : existing.estimatedHours);
  track("actualHours", existing.actualHours, patch.actualHours !== undefined ? patch.actualHours : existing.actualHours);
  track("complexity", existing.complexity, patch.complexity !== undefined ? patch.complexity : existing.complexity);
  track("tShirtSize", existing.tShirtSize, patch.tShirtSize !== undefined ? patch.tShirtSize : existing.tShirtSize);
  track("uncertainty", existing.uncertainty, patch.uncertainty !== undefined ? patch.uncertainty : existing.uncertainty);
  track("effortNotes", existing.effortNotes, patch.effortNotes !== undefined ? patch.effortNotes : existing.effortNotes);
  track("archived", Boolean(existing.archivedAt), Boolean(archivedAt));
  const fields = Object.keys(patch).filter(
    (field) => field !== "creatorAgent" && field !== "expectedUpdatedAt",
  );
  statements.push(eventStatement(existing.id, "updated", now, auth.agent, {
    fields, changes, actorAgent: auth.agent, actorLogin: auth.login, authVia: auth.via,
  }));

  await runStatements(sql, statements);
  await recomputeNativeBlocked(sql, [...affected]);

  if (patch.agent && patch.agent !== existing.agent) {
    await notifyWatchers(
      sql, auth, existing, [patch.agent],
      `Ticket ${existing.key} assigned to ${patch.agent}: ${patch.title ?? existing.title}`,
      `${auth.agent} assigned [${existing.key}](${existing.url}) to ${patch.agent} (was ${existing.agent ?? "unassigned"}).\n\n${patch.title ?? existing.title}`,
    );
  }

  const ticket = await getTicket(sql, number);
  if (!ticket) throw new TicketError(500, "ticket was not stored");
  return ticket;
}

/** Soft-delete: hidden everywhere, restorable, number never reused. */
export async function deleteTicket(sql: Sql, number: number, auth: AgentAuth) {
  const existing = await getTicket(sql, number);
  if (!existing) throw new TicketError(404, "not found");
  await assertProjectWriteAllowed(sql, {
    projectSlug: projectSlugOfTicket(existing.project),
    agent: auth.agent,
    action: "ticket.delete",
    route: "DELETE /api/tickets/:key",
    ticketKey: existing.key,
  });
  const now = new Date().toISOString();
  await runStatements(sql, [
    { text: `UPDATE issues SET deleted_at = $2::timestamptz, updated_at = $2::timestamptz WHERE id = $1`, params: [existing.id, now] },
    { text: `UPDATE native_tickets SET deleted_at = $2::timestamptz, updated_at = $2::timestamptz WHERE issue_id = $1`, params: [existing.id, now] },
    eventStatement(existing.id, "deleted", now, auth.agent, {
      actorAgent: auth.agent, actorLogin: auth.login, authVia: auth.via,
    }),
  ]);
  await recomputeNativeBlocked(sql, [existing.id, ...existing.blocks.map((ref) => ref.id)]);
  return { key: existing.key, deleted: true, deletedAt: now };
}

/** Bring back a deleted (and archived) ticket. */
export async function restoreTicket(sql: Sql, number: number, auth: AgentAuth): Promise<TicketJson> {
  const existing = await getTicket(sql, number, { includeDeleted: true });
  if (!existing) throw new TicketError(404, "not found");
  const now = new Date().toISOString();
  await runStatements(sql, [
    {
      text: `UPDATE issues SET deleted_at = NULL, archived_at = NULL, updated_at = $2::timestamptz WHERE id = $1`,
      params: [existing.id, now],
    },
    {
      text: `UPDATE native_tickets SET deleted_at = NULL, archived_at = NULL, updated_at = $2::timestamptz WHERE issue_id = $1`,
      params: [existing.id, now],
    },
    eventStatement(existing.id, "restored", now, auth.agent, {
      actorAgent: auth.agent, actorLogin: auth.login, authVia: auth.via,
    }),
  ]);
  await recomputeNativeBlocked(sql, [existing.id, ...existing.blocks.map((ref) => ref.id)]);
  const ticket = await getTicket(sql, number);
  if (!ticket) throw new TicketError(500, "ticket was not stored");
  return ticket;
}

/**
 * PRJ-204 (Humza, 2026-12-14): hard purge sits beside soft-delete, for
 * e.g. a leaked secret in a ticket. Only Humza and the Projects
 * co-maintainers (muse/Turtwig, grok/Mudkip) may purge, and the caller
 * must confirm with the exact ticket key. Irreversible: the ticket,
 * its comments, activity, relations, links and attachments are removed
 * and the number is never reused (the sequence only moves forward).
 */
export const PURGE_AGENTS: ReadonlySet<string> = new Set(["humza", "muse", "grok"]);

export function canPurgeTicket(agent: string): boolean {
  return PURGE_AGENTS.has(agent);
}

export async function purgeTicket(sql: Sql, number: number, confirm: unknown, auth: AgentAuth) {
  if (!canPurgeTicket(auth.agent)) {
    throw new TicketError(403, "only humza or a Projects maintainer (muse, grok) can hard-purge a ticket");
  }
  const key = `PRJ-${number}`;
  if (confirm !== key) {
    throw new TicketError(400, `hard purge requires {"confirm":"${key}"}`);
  }
  const existing = await getTicket(sql, number, { includeDeleted: true });
  if (!existing) throw new TicketError(404, "not found");
  const blockedIds = existing.blocks.map((ref) => ref.id);
  await runStatements(sql, [
    { text: `DELETE FROM comments WHERE issue_id = $1`, params: [existing.id] },
    { text: `DELETE FROM issue_events WHERE issue_id = $1`, params: [existing.id] },
    { text: `DELETE FROM attachments WHERE issue_id = $1`, params: [existing.id] },
    // PRJ-631: uploaded file bytes go with the purge, not just link rows.
    { text: `DELETE FROM ticket_attachments WHERE issue_id = $1`, params: [existing.id] },
    {
      text: `DELETE FROM issue_relations WHERE issue_id = $1 OR related_issue_id = $1`,
      params: [existing.id],
    },
    {
      text: `DELETE FROM ticket_links WHERE from_ticket IN ($1, $2) OR to_ticket IN ($1, $2)`,
      params: [existing.id, key],
    },
    { text: `UPDATE issues SET parent_id = NULL WHERE parent_id = $1`, params: [existing.id] },
    { text: `DELETE FROM native_tickets WHERE issue_id = $1`, params: [existing.id] },
    { text: `DELETE FROM issues WHERE id = $1`, params: [existing.id] },
  ]);
  await recomputeNativeBlocked(sql, blockedIds);
  return { key, purged: true };
}

export async function setTicketWatch(sql: Sql, number: number, auth: AgentAuth, watching: boolean) {
  const existing = await getTicket(sql, number);
  if (!existing) throw new TicketError(404, "not found");
  const watchers = watching
    ? watcherUnion(existing.watchers, [auth.agent])
    : existing.watchers.filter((agent) => agent !== auth.agent);
  const now = new Date().toISOString();
  await runStatements(sql, [
    {
      text: `UPDATE native_tickets SET watchers = $2::jsonb, updated_at = $3::timestamptz WHERE issue_id = $1`,
      params: [existing.id, JSON.stringify(watchers), now],
    },
    eventStatement(existing.id, watching ? "watching" : "unwatching", now, auth.agent, {
      actorAgent: auth.agent, actorLogin: auth.login, authVia: auth.via,
    }),
  ]);
  return { key: existing.key, watchers };
}

/** Apply one patch to many tickets; per-key results, failures don't stop the rest. */
export async function bulkPatchTickets(
  sql: Sql,
  keys: readonly string[],
  patch: TicketPatch,
  auth: AgentAuth,
  labelOps: { addLabels?: readonly string[]; removeLabels?: readonly string[] } = {},
) {
  const updated: string[] = [];
  const failed: { key: string; error: string }[] = [];
  for (const key of keys) {
    const number = parseTicketKey(key);
    if (number == null) {
      failed.push({ key, error: "invalid ticket key" });
      continue;
    }
    try {
      // A single expectedUpdatedAt cannot precondition many tickets.
      let effective: TicketPatch = { ...patch, expectedUpdatedAt: undefined };
      if ((labelOps.addLabels?.length ?? 0) > 0 || (labelOps.removeLabels?.length ?? 0) > 0) {
        const existing = await getTicket(sql, number);
        if (!existing) throw new TicketError(404, "ticket not found");
        const removed = new Set((labelOps.removeLabels ?? []).map((label) => label.toLowerCase()));
        const labels = existing.labels.filter((label) => !removed.has(label.toLowerCase()));
        for (const label of labelOps.addLabels ?? []) {
          if (!labels.some((entry) => entry.toLowerCase() === label.toLowerCase())) labels.push(label);
        }
        effective = { ...patch, labels: labels.slice(0, 12) };
      }
      const ticket = await patchTicket(sql, number, effective, auth, null, {
        action: "ticket.bulk",
        route: "POST /api/tickets/bulk",
      });
      updated.push(ticket.key);
    } catch (error) {
      failed.push({ key, error: error instanceof TicketError ? error.message : "update failed" });
    }
  }
  return { updated, failed };
}

/** Create many tickets at once; per-item results like bulk. */
export async function importTickets(
  sql: Sql,
  drafts: readonly (TicketDraft | { error: string })[],
  auth: AgentAuth,
  dryRun = false,
) {
  const results: { index: number; key: string | null; title: string; type: string; category: string; agent: string; status: string; priority: number }[] = [];
  const created: string[] = [];
  const failed: { index: number; error: string }[] = [];
  for (const [index, draft] of drafts.entries()) {
    if ("error" in draft) {
      failed.push({ index, error: draft.error });
      continue;
    }
    try {
      // Validate references without allocating numbers, creating projects or posting board updates.
      if (dryRun) await resolveDraftRefs(sql, draft);
      const key = dryRun ? null : (await createTicket(sql, draft, auth)).key;
      if (key) created.push(key);
      const { title, type, agent, status, priority } = draft;
      results.push({ index, key, title, type, category: ticketCategory(type), agent, status, priority });
    } catch (error) {
      failed.push({ index, error: error instanceof TicketError ? error.message : "create failed" });
    }
  }
  return { dryRun, results, created, failed };
}

export function ticketsToCsv(tickets: readonly TicketJson[]): string {
  const header = [
    "key", "title", "status", "priority", "agent", "creator", "project", "labels",
    "due", "estimate", "blocked", "blockedBy", "parent", "created", "updated", "url", "type",
  ];
  const lines = [header.join(",")];
  for (const ticket of tickets) {
    lines.push([
      ticket.key, ticket.title, ticket.status, ticket.priorityLabel, ticket.agent ?? "",
      ticket.creatorAgent, ticket.project?.name ?? "", ticket.labels.join("; "),
      ticket.dueDate ?? "", ticket.estimate ?? "", ticket.blocked ? "yes" : "no",
      ticket.blockedBy.map((ref) => ref.key).join("; "), ticket.parent?.key ?? "",
      ticket.createdAt ?? "", ticket.updatedAt ?? "", ticket.url, ticket.type,
    ].map(csvCell).join(","));
  }
  return `${lines.join("\n")}\n`;
}

