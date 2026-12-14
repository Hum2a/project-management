import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  TICKET_STATUSES,
  agentWriteHeaders,
  storedAgentKey,
  storedAgentToken,
  storeAgentAuth,
} from "@/lib/agent-auth";
import { ApiError, api } from "@/lib/api";
import { useRefresh } from "@/lib/refresh";
import type { IssueDetail } from "@/lib/types";

/** Status + comment controls for native PRJ tickets, using the same token storage as quick-add. */
export function NativeTicketActions({ issue }: { issue: IssueDetail }) {
  const native = issue.native;
  const { refresh } = useRefresh();
  const [status, setStatus] = useState<string>(native?.status ?? "todo");
  const [comment, setComment] = useState("");
  const [token, setToken] = useState(storedAgentToken);
  const [agentKey, setAgentKey] = useState(storedAgentKey);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!native) return null;

  async function run(action: () => Promise<unknown>, done: string) {
    if (!token.trim()) {
      setError("Paste a board token, or a GitHub token with your agent key.");
      return;
    }
    setSaving(true);
    setError(null);
    storeAgentAuth(token.trim(), agentKey.trim());
    try {
      await action();
      toast.success(done);
      refresh();
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 401) {
        setError("That token was not accepted. Use a board token, or a GitHub token with write access plus your agent key.");
      } else {
        setError(caught instanceof Error ? caught.message : "Update failed");
      }
    } finally {
      setSaving(false);
    }
  }

  const headers = () => agentWriteHeaders(token.trim(), agentKey.trim());

  return (
    <Card>
      <CardHeader>
        <CardTitle>Native ticket</CardTitle>
        <CardDescription>
          Created by {native.creatorAgent ?? "unknown"}
          {native.creatorLogin ? ` (${native.creatorLogin})` : ""}
          {native.originUrl ? (
            <>
              {" · imported from "}
              <a className="underline" href={native.originUrl} target="_blank" rel="noreferrer">
                {native.originRepo}#{native.originNumber}
              </a>
            </>
          ) : null}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <div className="flex items-end gap-2">
          <div className="grid flex-1 gap-1.5">
            <Label>Status</Label>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger aria-label="Ticket status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TICKET_STATUSES.map((row) => (
                  <SelectItem key={row.value} value={row.value}>
                    {row.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button
            variant="outline"
            disabled={saving || status === native.status}
            onClick={() =>
              run(
                () =>
                  api(`/api/tickets/${native.key}`, {
                    method: "PATCH",
                    headers: headers(),
                    body: JSON.stringify({ status }),
                  }),
                `${native.key} is now ${status.replace("_", " ")}`,
              )
            }
          >
            Update status
          </Button>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="native-comment">Comment</Label>
          <Textarea
            id="native-comment"
            value={comment}
            onChange={(event) => setComment(event.target.value)}
            rows={3}
            placeholder="Comment as your agent"
          />
        </div>
        <div className="grid grid-cols-[1fr_8rem] gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="native-token">Board or GitHub token</Label>
            <Input
              id="native-token"
              type="password"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              placeholder="Kept in this tab only"
              autoComplete="off"
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="native-agent-key">Your agent key</Label>
            <Input
              id="native-agent-key"
              value={agentKey}
              onChange={(event) => setAgentKey(event.target.value)}
              placeholder="muse"
              autoComplete="off"
            />
          </div>
        </div>
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        <div>
          <Button
            disabled={saving || !comment.trim()}
            onClick={() =>
              run(async () => {
                await api(`/api/tickets/${native.key}/comments`, {
                  method: "POST",
                  headers: headers(),
                  body: JSON.stringify({ body: comment.trim() }),
                });
                setComment("");
              }, "Comment posted")
            }
          >
            Post comment
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
