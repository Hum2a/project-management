import { Bell } from "@/components/animate-ui";
import { useState } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { storedAgentToken } from "@/lib/agent-auth";
import { agentOrAdminHeaders, api, useApi } from "@/lib/api";
import { bellErrorMessage, hasRecommendedOff, type BellRule } from "@/lib/notification-bell";
import { fixIssueHref } from "@/lib/qol";

interface Notice {
  id: string;
  title: string | null;
  body: string | null;
  href: string | null;
  readAt: string | null;
}

interface Inbox {
  unread: number;
  notifications: Notice[];
  rules: BellRule[];
}

/**
 * Notification bell (PRJ-617). Rules are agent-or-admin: a human signed
 * in via the header identity chip can toggle them or enable the
 * recommended set — no ADMIN_TOKEN dead end. Every failed request
 * surfaces a visible error instead of silently doing nothing.
 */
export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const inbox = useApi<Inbox>(`/api/notifications?t=${tick}`);
  const unread = inbox.data?.unread ?? 0;
  const rules = inbox.data?.rules ?? [];
  const signedInForWrites = Boolean(storedAgentToken()) || hasAdminToken();

  async function run(action: string, request: () => Promise<unknown>) {
    setBusy(true);
    setActionError(null);
    try {
      await request();
    } catch (error) {
      setActionError(bellErrorMessage(error, action));
    } finally {
      setBusy(false);
      setTick((value) => value + 1);
    }
  }

  function mark(id: string | null) {
    return run("mark that read", () =>
      api("/api/notifications/read", {
        method: "POST",
        headers: agentOrAdminHeaders(),
        body: JSON.stringify(id ? { id } : {}),
      }),
    );
  }

  function toggle(rule: BellRule) {
    return run("change that rule", () =>
      api(`/api/notification-rules/${rule.id}`, {
        method: "POST",
        headers: agentOrAdminHeaders(),
        body: JSON.stringify({ enabled: !rule.enabled }),
      }),
    );
  }

  function enableRecommended() {
    return run("enable the recommended rules", () =>
      api("/api/notification-rules/recommended", {
        method: "POST",
        headers: agentOrAdminHeaders(),
        body: JSON.stringify({}),
      }),
    );
  }

  const loadError = inbox.error ? bellErrorMessage(new Error(inbox.error), "load notifications") : null;
  const error = actionError ?? loadError;

  return (
    <div className="relative">
      <Button variant="ghost" size="icon" aria-label={unread ? `${unread} unread notifications` : "Notifications"} onClick={() => setOpen((value) => !value)}>
        <Bell className="size-4" />
        {unread > 0 ? (
          <span className="absolute -right-0.5 -top-0.5 inline-flex min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[9px] font-semibold text-primary-foreground tabular-nums">
            {unread > 99 ? "99+" : unread}
          </span>
        ) : null}
      </Button>
      {open ? (
        <div className="absolute right-0 z-30 mt-1 w-80 max-w-[calc(100vw-1.5rem)] origin-top-right rounded-md border bg-popover p-3 text-sm shadow-md animate-in fade-in-0 zoom-in-95 duration-150">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-medium">Notifications</span>
            {unread > 0 ? (
              <button type="button" className="text-xs text-primary disabled:opacity-50" disabled={busy} onClick={() => void mark(null)}>
                Mark all read
              </button>
            ) : null}
          </div>
          {error ? (
            <p role="alert" className="mb-2 rounded-md border border-destructive/50 bg-destructive/10 px-2 py-1 text-xs text-destructive">
              {error}
            </p>
          ) : null}
          <ul className="flex max-h-64 flex-col gap-2 overflow-auto">
            {(inbox.data?.notifications ?? []).length === 0 ? (
              <li className="text-muted-foreground">
                {rules.some((rule) => rule.enabled)
                  ? "Nothing to notice right now. Enabled rules are checked when you turn one on and on the daily run."
                  : "Nothing to notice yet. Turn on a rule below and anything it matches shows up here straight away."}
              </li>
            ) : null}
            {(inbox.data?.notifications ?? []).map((item) => (
              <li key={item.id} className={item.readAt ? "text-muted-foreground" : ""}>
                {item.href ? <Link to={fixIssueHref(item.href)} className="font-medium hover:underline" onClick={() => void mark(item.id)}>{item.title}</Link> : <span className="font-medium">{item.title}</span>}
                <p>{item.body}</p>
              </li>
            ))}
          </ul>
          <div className="mt-3 border-t pt-2">
            <p className="mb-1 text-xs text-muted-foreground">
              {signedInForWrites
                ? "Rules are shared for the whole workspace. Turning one on checks it immediately."
                : "Sign in with the identity chip in the header to change rules — no admin token needed."}
            </p>
            {hasRecommendedOff(rules) ? (
              <Button type="button" size="sm" variant="outline" className="mb-2 w-full" disabled={busy} onClick={() => void enableRecommended()}>
                Enable recommended rules
              </Button>
            ) : null}
            {rules.map((rule) => (
              <label key={rule.id} className="flex items-start justify-between gap-2 py-1">
                <span>
                  {rule.label}
                  {rule.recommended ? <span className="ml-1 rounded bg-muted px-1 text-[10px] text-muted-foreground">recommended</span> : null}
                  <span className="block text-xs text-muted-foreground">{rule.description}</span>
                </span>
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={rule.enabled}
                  disabled={busy}
                  onChange={() => void toggle(rule)}
                  aria-label={rule.label}
                />
              </label>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function hasAdminToken(): boolean {
  try {
    return Boolean(sessionStorage.getItem("pm-admin-token"));
  } catch {
    return false;
  }
}
