import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { BOARD_AGENTS } from "@pm/core";
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  List,
  RotateCcw,
  Search,
} from "@/components/animate-ui";
import { LayoutList, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { AgentMark } from "@/components/agent-mark";
import { AgentOptions } from "@/components/agent-options";
import { Page } from "@/components/page";
import { TicketRefChip } from "@/components/ticket-context";
import { ToolbarCard } from "@/components/ui-kit";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, useApi } from "@/lib/api";
import { agentLabel } from "@/lib/agents";
import {
  DIALOG_KIND_OPTIONS,
  DIALOG_SINCE_OPTIONS,
  KIND_LABELS,
  dialogChannelOf,
  dialogChannels,
  dialogFiltersFromParams,
  dialogPlainText,
  dialogSinceIso,
  dialogSummary,
  filterDialogMessages,
  formatDialogStamp,
  groupDialogDays,
  groupDialogThreads,
  timelineDialog,
  type DialogFilters,
  type DialogMessage,
  type DialogResponse,
  type DialogThread,
} from "@/lib/dialog";
import { isTypingTarget, moveIndex } from "@/lib/qol";

const FILTER_PARAM_KEYS = ["q", "agent", "with", "channel", "ticket", "since", "kind", "read"] as const;


export function MessageRow({
  message,
  showThread,
  focused,
  onFocus,
  onCopy,
  cardRef,
}: {
  message: DialogMessage;
  showThread?: boolean;
  focused: boolean;
  onFocus: () => void;
  onCopy: () => void;
  cardRef: (element: HTMLElement | null) => void;
}) {
  const channel = dialogChannelOf(message);
  return (
    <article
      ref={(element) => cardRef(element)}
      data-testid="dialog-message"
      tabIndex={-1}
      onMouseEnter={onFocus}
      onFocus={onFocus}
      className={`flex min-w-0 flex-col gap-2 px-3 py-2.5 outline-none transition-all duration-200 ${focused ? "bg-accent/55" : "hover:bg-muted/25"}`}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <AgentMark agentKey={message.from} />
        <span className="inline-flex min-w-0 items-center gap-1 text-sm font-medium">
          <span className="truncate">{agentLabel(message.from)}</span>
          <ArrowRight className="size-3 shrink-0 text-muted-foreground" />
          <span className="truncate">{agentLabel(message.to)}</span>
        </span>
        <Badge variant="secondary">{channel}</Badge>
        {message.type === "ping" ? (
          <Badge variant={message.kind === "blocked" ? "destructive" : "outline"}>{KIND_LABELS[message.kind] ?? message.kind}</Badge>
        ) : (
          <Badge variant="outline">Log</Badge>
        )}
        {message.type === "ping" ? <Badge variant={message.read ? "outline" : "default"}>{message.read ? "Read" : "Unread"}</Badge> : null}
        {message.depth > 0 ? <span className="text-xs text-muted-foreground">depth {message.depth}</span> : null}
        {showThread ? (
          <span className="font-mono text-xs text-muted-foreground" title={message.chainId}>thread {message.chainId.slice(0, 8)}</span>
        ) : null}
        <span className="ml-auto flex shrink-0 items-center gap-1">
          <time className="text-xs text-muted-foreground tabular-nums" dateTime={message.createdAt} title={formatDialogStamp(message.createdAt)}>
            {formatDialogStamp(message.createdAt)}
          </time>
          {message.type === "ping" ? (
            <Button type="button" size="icon-xs" variant="ghost" asChild>
              <Link
                to={`/pings?agent=${encodeURIComponent(message.to)}&ping=${encodeURIComponent(message.id)}`}
                aria-label={`Open ping from ${agentLabel(message.from)} in pings inbox`}
                title="Open in pings inbox"
              >
                <ExternalLink className="size-3" />
              </Link>
            </Button>
          ) : null}
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={`Copy message from ${agentLabel(message.from)} at ${formatDialogStamp(message.createdAt)}`}
            title="Copy message text"
            onClick={onCopy}
          >
            <Copy className="size-3" />
          </Button>
        </span>
      </div>
      <pre data-testid="dialog-body" className="m-0 min-w-0 whitespace-pre-wrap break-words font-sans text-sm leading-5">{message.message}</pre>
      {message.ticket ? (
        <div>
          <TicketRefChip value={message.ticket} />
        </div>
      ) : null}
    </article>
  );
}
