/** Plain-language sentences for issue timeline events (#18). */

export interface EventDescription {
  /** Human sentence, never raw JSON. */
  text: string;
  /** Agent keys mentioned (label added/removed, handoff), for agent marks. */
  agentKeys: string[];
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function nameOf(value: unknown): string | null {
  const direct = str(value);
  if (direct) return direct;
  const obj = record(value);
  return obj ? str(obj.name) ?? str(obj.title) : null;
}

function labelNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => nameOf(item)).filter((name): name is string => Boolean(name));
}

function agentKeyOfLabel(name: string): string | null {
  const match = /^agent:(.+)$/i.exec(name.trim());
  return match ? match[1]!.toLowerCase() : null;
}

function list(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

const PRIORITY_NAMES: Record<number, string> = {
  0: "No priority",
  1: "Urgent",
  2: "High",
  3: "Medium",
  4: "Low",
};

function priorityName(value: unknown): string | null {
  if (typeof value === "number" && value in PRIORITY_NAMES) return PRIORITY_NAMES[value]!;
  return str(value);
}

/** Describe one stored issue event as a readable sentence. */
export function describeEvent(eventType: string, payload: unknown): EventDescription {
  const p = record(payload) ?? {};
  const type = (eventType ?? "").toLowerCase();
  switch (type) {
    case "state_changed": {
      const from = nameOf(p.from);
      const to = nameOf(p.to);
      if (from && to) return { text: `Moved from ${from} to ${to}`, agentKeys: [] };
      if (to) return { text: `Moved to ${to}`, agentKeys: [] };
      if (from) return { text: `Moved out of ${from}`, agentKeys: [] };
      return { text: "State changed", agentKeys: [] };
    }
    case "labels_changed": {
      const added = labelNames(p.added);
      const removed = labelNames(p.removed);
      const parts: string[] = [];
      if (added.length) parts.push(`Label ${list(added)} added`);
      if (removed.length) parts.push(`Label ${list(removed)} removed`);
      const agentKeys = [...added, ...removed]
        .map(agentKeyOfLabel)
        .filter((key): key is string => Boolean(key));
      return { text: parts.join("; ") || "Labels changed", agentKeys };
    }
    case "agent_changed": {
      const from = str(p.from);
      const to = str(p.to);
      const agentKeys = [from, to].filter((key): key is string => Boolean(key));
      if (from && to) return { text: `Handed from ${from} to ${to}`, agentKeys };
      if (to) return { text: `Picked up by ${to}`, agentKeys };
      if (from) return { text: `Unassigned from ${from}`, agentKeys };
      return { text: "Agent changed", agentKeys };
    }
    case "description_changed": {
      const from = str(p.from);
      const to = str(p.to);
      if (from || to) return { text: "Description updated", agentKeys: [] };
      return {
        text: "Description updated. Linear history does not include the previous or next body.",
        agentKeys: [],
      };
    }
    case "title_changed": {
      const from = str(p.from);
      const to = str(p.to);
      if (to) return { text: from ? `Renamed from “${from}” to “${to}”` : `Renamed to “${to}”`, agentKeys: [] };
      return { text: "Title changed", agentKeys: [] };
    }
    case "priority_changed": {
      const from = priorityName(p.from);
      const to = priorityName(p.to);
      if (from && to) return { text: `Priority changed from ${from} to ${to}`, agentKeys: [] };
      if (to) return { text: `Priority set to ${to}`, agentKeys: [] };
      return { text: "Priority changed", agentKeys: [] };
    }
    case "created":
      return { text: "Issue created", agentKeys: [] };
    case "archived":
      return { text: "Archived", agentKeys: [] };
    case "unarchived":
      return { text: "Unarchived", agentKeys: [] };
    case "deleted":
      return { text: "Deleted in Linear (kept in the archive)", agentKeys: [] };
    case "restored":
      return { text: "Restored", agentKeys: [] };
    case "comment":
      return { text: "Comment added", agentKeys: [] };
    case "comment_updated":
      return { text: "Comment edited", agentKeys: [] };
    case "comment_removed":
      return { text: "Comment removed", agentKeys: [] };
    case "attachment": {
      const title = str(p.title) ?? str(p.url);
      return { text: title ? `Attachment added: ${title}` : "Attachment added", agentKeys: [] };
    }
    case "attachment_removed":
      return { text: "Attachment removed", agentKeys: [] };
    case "updated":
      return { text: "Issue updated", agentKeys: [] };
    default: {
      // Readable fallback: humanise the type and surface any obvious
      // from/to or name fields, but never dump the raw payload.
      const human = type.replace(/_/g, " ").trim();
      const from = nameOf(p.from);
      const to = nameOf(p.to);
      const base = human ? human[0]!.toUpperCase() + human.slice(1) : "Event recorded";
      if (from && to) return { text: `${base}: ${from} → ${to}`, agentKeys: [] };
      if (to) return { text: `${base}: ${to}`, agentKeys: [] };
      return { text: base, agentKeys: [] };
    }
  }
}
