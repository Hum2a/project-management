import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { Archive, CheckCheck, Clock, MessageSquareReply, Send, TicketPlus, UserRoundPlus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useWriteAuth } from "@/components/write-auth-context";
import { TICKET_AGENTS } from "@/lib/agent-auth";
import { agentLabel } from "@/lib/agents";
import { api } from "@/lib/api";
import {
  DECISION_TEMPLATES,
  normalizeTicketRef,
  readLocalState,
  snoozeOptions,
  writeLocalState,
  type LocalEntry,
  type LocalState,
} from "@/lib/qol";

/** Local snooze/archive state (fallback when no server state endpoint). */
export function useLocalItemState(): [LocalState, (id: string, entry: LocalEntry | null) => void] {
  const [state, setState] = useState<LocalState>(() =>
    readLocalState(typeof localStorage !== "undefined" ? localStorage : null),
  );
  const update = useCallback((id: string, entry: LocalEntry | null) => {
    setState((current) => {
      const next = { ...current };
      if (entry) next[id] = entry;
      else delete next[id];
      writeLocalState(typeof localStorage !== "undefined" ? localStorage : null, next);
      return next;
    });
  }, []);
  // Another tab snoozed/archived something: pick it up.
  useEffect(() => {
    const onStorage = () => setState(readLocalState(localStorage));
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  return [state, update];
}

export interface ItemActionsProps {
  /** Local-state key, e.g. `ping:<id>` / `board:<id>` / inbox item id. */
  itemId: string;
  pingId?: string | null;
  boardId?: string | null;
  from?: string | null;
  ticketRef?: string | null;
  title: string;
  body?: string | null;
  unread?: boolean;
  /** Show one-tap approve/reject/default/defer templates. */
  decision?: boolean;
  /** Reply box starts open (keyboard `r`, deep link). */
  replyInitiallyOpen?: boolean;
  /** Only the one-tap decision templates (collapsed cards). */
  templatesOnly?: boolean;
  onHandled: () => void;
  onLocalState: (id: string, entry: LocalEntry | null) => void;
}

/**
 * Shared reply / mark-read / snooze / archive / convert / assign actions
 * for ping, inbox and board items (PRJ-701/702/703). Replies stay
 * passive where they can: a native ticket gets a comment, not a ping
 * loop. Snooze/archive try the server state endpoint first and fall
 * back to localStorage, labelled "on this device".
 */
export function ItemActions(props: ItemActionsProps) {
  const auth = useWriteAuth();
  const [replyOpen, setReplyOpen] = useState(props.replyInitiallyOpen ?? true);
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [assignTo, setAssignTo] = useState<string>(
    props.from && (TICKET_AGENTS as readonly string[]).includes(props.from) ? props.from : "muse",
  );
  // Persist across remounts: a mutation invalidates the API cache, the list
  // refetches (skeleton under load) and this component remounts — the
  // "Open PRJ-…" link must not vanish with the old state.
  const convertedStorageKey = `pm-converted:${props.itemId}`;
  const [convertedKey, setConvertedKeyState] = useState<string | null>(() => {
    try { return sessionStorage.getItem(convertedStorageKey); } catch { return null; }
  });
  const setConvertedKey = (key: string) => {
    setConvertedKeyState(key);
    try { sessionStorage.setItem(convertedStorageKey, key); } catch { /* private mode */ }
  };
  const ref = normalizeTicketRef(props.ticketRef);
  const nativeKey = ref?.isNative ? ref.key : null;
  const canReply = Boolean(nativeKey || props.from);
  const canMarkRead = Boolean(props.pingId || props.boardId);

  async function act(action: () => Promise<string>, handled = true) {
    if (!auth.signedIn) {
      toast.error("Sign in to write first — one sign-in covers replies and mark-read.");
      auth.openSignIn();
      return;
    }
    setBusy(true);
    try {
      toast.success(await action());
      if (handled) props.onHandled();
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "Action failed");
    } finally {
      setBusy(false);
    }
  }

  async function markReadRequests() {
    if (props.pingId) {
      await api("/api/pings/read", { method: "POST", headers: auth.headers(), body: JSON.stringify({ ping_ids: [props.pingId] }) });
    }
    if (props.boardId) {
      await api("/api/board/read", { method: "POST", headers: auth.headers(), body: JSON.stringify({ post_ids: [props.boardId] }) });
    }
  }

  async function sendReply(body: string): Promise<string> {
    const text = body.trim();
    if (!text) throw new Error("Write a reply first.");
    if (nativeKey) {
      await api(`/api/tickets/${nativeKey}/comments`, {
        method: "POST",
        headers: auth.headers(),
        body: JSON.stringify({ body: text }),
      });
    } else if (props.pingId && props.from) {
      await api("/api/pings", {
        method: "POST",
        headers: auth.headers(),
        body: JSON.stringify({
          to: props.from,
          kind: "heads-up",
          message: text.slice(0, 500),
          ticket: props.ticketRef ?? undefined,
          replyTo: props.pingId,
        }),
      });
    } else if (props.from) {
      await api("/api/dialog", {
        method: "POST",
        headers: auth.headers(),
        body: JSON.stringify({ to: props.from, channel: "inbox", message: text, ticket: props.ticketRef ?? undefined }),
      });
    }
    await markReadRequests();
    setReply("");
    setReplyOpen(false);
    return nativeKey ? `Replied on ${nativeKey}` : `Reply sent to ${agentLabel(props.from)}`;
  }

  async function setItemState(state: "snoozed" | "archived", until?: string): Promise<string> {
    // Server bulk state (PRJ-699); local state mirrors it for instant hide
    // and as the fallback when the write fails.
    let saved = false;
    if (auth.signedIn && (props.pingId || props.boardId)) {
      const path = props.pingId ? "/api/pings/state" : "/api/board/state";
      const snoozeMinutes = until
        ? Math.min(10_080, Math.max(5, Math.ceil((Date.parse(until) - Date.now()) / 60_000)))
        : undefined;
      try {
        await api(path, {
          method: "POST",
          headers: auth.headers(),
          body: JSON.stringify({
            action: state === "archived" ? "archive" : "snooze",
            ids: [props.pingId ?? props.boardId],
            ...(snoozeMinutes ? { snoozeMinutes } : {}),
          }),
        });
        saved = true;
      } catch {
        saved = false;
      }
    }
    props.onLocalState(props.itemId, {
      archived: state === "archived" || undefined,
      snoozedUntil: until,
      at: new Date().toISOString(),
    });
    const verb = state === "archived" ? "Archived" : "Snoozed";
    return saved ? verb : `${verb} on this device (no server state yet)`;
  }

  async function convert(): Promise<string> {
    const source = [
      props.body?.trim(),
      "",
      `Converted from ${props.pingId ? "a ping" : props.boardId ? "a board post" : "the inbox"}${props.from ? ` by ${agentLabel(props.from)}` : ""}.`,
      ref ? `Ticket: ${ref.key} (${ref.projectsHref})${ref.externalHref ? ` · ${ref.externalHref}` : ""}` : null,
    ]
      .filter((line): line is string => line != null)
      .join("\n");
    // Prefer the convert endpoints (PRJ-699): they record
    // convertedTicketKey on the source and archive it. Items without a
    // ping/board id (ticket/comment inbox rows) create a ticket directly.
    const convertPath = props.pingId
      ? `/api/pings/${props.pingId}/convert`
      : props.boardId
        ? `/api/board/${props.boardId}/convert`
        : null;
    const ticket = convertPath
      ? await api<{ convertedTicketKey: string }>(convertPath, {
          method: "POST",
          headers: auth.headers(),
          body: JSON.stringify({ agent: assignTo }),
        }).then((result) => ({ key: result.convertedTicketKey }))
      : await api<{ key: string }>("/api/tickets", {
          method: "POST",
          headers: auth.headers(),
          body: JSON.stringify({
            title: props.title.slice(0, 200) || "Follow up",
            body: source,
            agent: assignTo,
            labels: ["qol-convert"],
          }),
        });
    setConvertedKey(ticket.key);
    await markReadRequests().catch(() => undefined);
    return `Created ${ticket.key} for ${agentLabel(assignTo)}`;
  }

  async function assign(): Promise<string> {
    if (nativeKey) {
      await api(`/api/tickets/${nativeKey}`, {
        method: "PATCH",
        headers: auth.headers(),
        body: JSON.stringify({ agent: assignTo }),
      });
      return `${nativeKey} assigned to ${agentLabel(assignTo)}`;
    }
    await api("/api/pings", {
      method: "POST",
      headers: auth.headers(),
      body: JSON.stringify({
        to: assignTo,
        kind: "heads-up",
        message: `Assigned to you: ${props.title}`.slice(0, 500),
        ticket: props.ticketRef ?? undefined,
      }),
    });
    return `Pinged ${agentLabel(assignTo)} to pick this up`;
  }

  if (props.templatesOnly) {
    if (!props.decision || !canReply) return null;
    return (
      <div className="flex flex-wrap items-center gap-1.5" aria-label="One-tap decision replies">
        <span className="text-xs font-medium text-muted-foreground">Decide:</span>
        {DECISION_TEMPLATES.map((template) => (
          <Button
            key={template.id}
            size="sm"
            variant={template.id === "approve" ? "default" : "outline"}
            disabled={busy}
            onClick={() => void act(() => sendReply(template.body))}
          >
            {template.label}
          </Button>
        ))}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2.5">
      {props.decision && canReply ? (
        <div className="flex flex-wrap items-center gap-1.5" aria-label="One-tap decision replies">
          <span className="text-xs font-medium text-muted-foreground">Decide:</span>
          {DECISION_TEMPLATES.map((template) => (
            <Button
              key={template.id}
              size="sm"
              variant={template.id === "approve" ? "default" : "outline"}
              disabled={busy}
              onClick={() => void act(() => sendReply(template.body))}
            >
              {template.label}
            </Button>
          ))}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-1.5">
        {canReply ? (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            aria-expanded={replyOpen}
            onClick={() => {
              setReplyOpen(true);
              window.setTimeout(() => document.getElementById(`reply-${props.itemId}`)?.focus(), 50);
            }}
          >
            <MessageSquareReply className="size-3.5" />
            {nativeKey ? `Reply on ${nativeKey}` : "Reply"}
          </Button>
        ) : null}
        {canMarkRead && props.unread ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() =>
              void act(async () => {
                await markReadRequests();
                return "Marked read";
              })
            }
          >
            <CheckCheck className="size-3.5" /> Mark read
          </Button>
        ) : null}
        <label className="inline-flex items-center gap-1 text-xs text-muted-foreground">
          <Clock className="size-3.5" />
          <select
            aria-label="Snooze"
            className="max-w-44"
            value=""
            disabled={busy}
            onChange={(event) => {
              const option = snoozeOptions().find((entry) => entry.label === event.target.value);
              if (option) void act(() => setItemState("snoozed", option.until));
            }}
          >
            <option value="">Snooze…</option>
            {snoozeOptions().map((option) => (
              <option key={option.label} value={option.label}>
                {option.label.replace("Snooze ", "")}
              </option>
            ))}
          </select>
        </label>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void act(() => setItemState("archived"))}>
          <Archive className="size-3.5" /> Archive
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void act(convert, false)}>
          <TicketPlus className="size-3.5" /> Convert to ticket
        </Button>
        <label className="inline-flex items-center gap-1 text-xs text-muted-foreground">
          <select aria-label="Assign to" value={assignTo} onChange={(event) => setAssignTo(event.target.value)}>
            {TICKET_AGENTS.map((agent) => (
              <option key={agent} value={agent}>
                {agentLabel(agent)}
              </option>
            ))}
          </select>
        </label>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void act(assign, false)}>
          <UserRoundPlus className="size-3.5" /> {nativeKey ? "Assign" : "Ping to assign"}
        </Button>
        {convertedKey ? (
          <Link to={`/issues/${convertedKey}`} className="text-xs font-medium underline">
            Open {convertedKey}
          </Link>
        ) : null}
      </div>

      {replyOpen ? (
        <div className="flex flex-col gap-2">
          <Textarea
            id={`reply-${props.itemId}`}
            aria-label={`Reply to ${props.title}`}
            placeholder={nativeKey ? `Comment on ${nativeKey}…` : `Reply to ${agentLabel(props.from)}…`}
            value={reply}
            onChange={(event) => setReply(event.target.value)}
            rows={3}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" disabled={busy || !reply.trim()} onClick={() => void act(() => sendReply(reply))}>
              <Send className="size-3.5" /> Send reply
            </Button>
            <span className="text-xs text-muted-foreground">
              {nativeKey ? "Posts a ticket comment; no ping loop." : "Sends one reply and marks this read."}
            </span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
