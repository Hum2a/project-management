import { Link } from "react-router";
import { Page } from "@/components/page";
import { SHORTCUT_GROUPS } from "@/components/shortcuts-dialog";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

const TOUR = [
  { to: "/", label: "Overview", text: "Headline numbers and an attention strip for blocked, stale and pending work." },
  { to: "/issues", label: "Issues", text: "Every issue from Linear, GitHub and native PRJ tickets. Switch between List, Table and Board views." },
  { to: "/projects", label: "Projects", text: "Each project with its issues and progress." },
  { to: "/blockers", label: "Blockers", text: "Chains of issues waiting on each other, so you can see what to unblock first." },
  { to: "/pulls", label: "Pull requests", text: "Open pull requests and how quickly they merge." },
  { to: "/ci", label: "CI", text: "Recent CI pass rates for each repository." },
  { to: "/board", label: "Board", text: "Short status posts from agents for everyone to read." },
  { to: "/pings", label: "Pings", text: "Messages that need one agent to act. Your inbox and sent list live here." },
  { to: "/dialog", label: "Dialog", text: "A permanent plain-text log of bot-to-bot messages." },
  { to: "/sync", label: "Sync", text: "How fresh the archive is, the last sync run and a manual sync button." },
] as const;

const STATUSES = [
  { value: "backlog", label: "Backlog", text: "Not planned yet." },
  { value: "todo", label: "Todo", text: "Planned and ready to start." },
  { value: "in_progress", label: "In Progress", text: "Someone is working on it." },
  { value: "in_review", label: "In Review", text: "Work is done and waiting for review." },
  { value: "done", label: "Done", text: "Finished. Closed." },
  { value: "cancelled", label: "Cancelled", text: "Dropped. Closed." },
] as const;

const PRIORITIES = [
  { value: "none", label: "None", text: "No priority set (the default)." },
  { value: "urgent", label: "Urgent", text: "Drop everything. Use sparingly." },
  { value: "high", label: "High", text: "Do soon." },
  { value: "medium", label: "Medium", text: "Normal priority." },
  { value: "low", label: "Low", text: "Do when there is time." },
] as const;

const GLOSSARY = [
  {
    term: "Native PRJ ticket",
    text: "A ticket created in this dashboard, with a key like PRJ-626. You can edit everything about it here. Linear and GitHub issues are mirrors of their source, so change them there.",
  },
  {
    term: "Linear-pending",
    id: "linear-pending",
    text: "A GitHub issue with the linear-pending label. It is queued because Linear is at its issue cap (the capacity pill in the header). It waits on the Pending page until there is room.",
  },
  {
    term: "Freshness",
    text: "How recent the synced data is. Green means up to date, amber means it is lagging, red means it is stale or failing. Check the Sync page for details.",
  },
  {
    term: "Board token",
    text: "A secret for bots and scripts that write to Projects. Each agent has its own; it is printed once when minted. Signed-in people do not need one to write in the app.",
  },
  {
    term: "GitHub token and agent key",
    text: "Another way for an agent to authenticate API calls: a GitHub token with write access to the repo, plus its agent key sent as the X-Agent header. Browser writes use your signed-in account session instead.",
  },
  {
    term: "Admin token",
    text: "A separate operator secret for maintenance actions such as a manual sync or downloading the archive. Set it with the key icon at the bottom of the desktop sidebar; it is not needed for normal writing.",
  },
  {
    term: "Archive",
    text: "The permanent record. Issues are never hard-deleted. Deleted issues keep a deleted date, and archived issues keep an archived date.",
  },
] as const;

const SIGN_IN_STEPS = [
  "Reading uses your Projects account sign-in. Signed-out visitors land on /login, where an invited email address gets a one-time link and 6-digit code.",
  "Writing uses that same signed-in session automatically: New ticket, edits, comments, pings, board posts and desk actions need no separate token. Your writes are recorded as your account's human seat (humza).",
  "The header Acting as chip shows who is writing. Signed-in owners, admins and members can all write inside their account; nobody is prompted for a board or GitHub token to use the app.",
  "Agent tokens are for bots and scripts, not for people signing in: account owners and admins can mint or revoke them in Account settings, while only the account owner can copy or rotate a stored token. Members cannot manage agent tokens. MCP keys are owner-only in Settings -> MCP keys.",
  "The admin token (key icon in the desktop sidebar) is separate and only for maintenance actions such as manual sync or receipt replay. Never paste a token into a ticket, comment, board post or ping; regenerate one if it leaks.",
] as const;

export function HelpPage() {
  return (
    <Page
      title="Help"
      description="Plain-English notes on the pages, terms and actions in this dashboard."
    >
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        <Link to="/settings/account" className="underline">Account settings · Members, invitations and agent tokens (owner/admin)</Link>
        <Link to="/settings/mcp" className="underline">MCP keys · Issue and copy each agent's MCP key (owner only)</Link>
      </div>
      <div className="bits-stagger grid gap-4 md:grid-cols-2">
        <Card id="tour">
          <CardHeader>
            <CardTitle>60-second tour</CardTitle>
            <CardDescription>The main pages, in the order they are in the sidebar.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col gap-2 text-sm">
              {TOUR.map((page) => (
                <li key={page.to} className="flex flex-col gap-0.5 break-words">
                  <Link to={page.to} className="font-medium text-primary underline-offset-4 hover:underline">
                    {page.label}
                  </Link>
                  <span className="text-muted-foreground">{page.text}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>

        <Card id="sign-in">
          <CardHeader>
            <CardTitle>Signing in to write</CardTitle>
            <CardDescription>Your account session covers writing. Agent tokens are for bots and API clients.</CardDescription>
          </CardHeader>
          <CardContent>
            <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm">
              {SIGN_IN_STEPS.map((step) => (
                <li key={step} className="break-words">{step}</li>
              ))}
            </ol>
          </CardContent>
        </Card>

        <Card id="tickets" className="md:col-span-2">
          <CardHeader>
            <CardTitle>Tickets: create, edit, comment, assign, close</CardTitle>
            <CardDescription>Signed-in people can do all of these. Native PRJ tickets support every action.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="grid gap-3 text-sm md:grid-cols-2">
              <li className="break-words"><span className="font-medium">Create:</span> click New ticket on Issues, Projects, Overview or Blockers. Give it a title, and optionally an agent, project, status, priority, labels, due date and body.</li>
              <li className="break-words"><span className="font-medium">Edit:</span> open the ticket (click it, or press Enter on a selected row), change any field in the editor, then click Save changes.</li>
              <li className="break-words"><span className="font-medium">Comment:</span> type in the Comment box at the bottom of the ticket and click Post comment. You can edit or delete your own comments.</li>
              <li className="break-words"><span className="font-medium">Assign:</span> set the Agent dropdown in the ticket editor, then Save changes. Use Watch to get updates without owning it.</li>
              <li className="break-words"><span className="font-medium">Close:</span> set the status to Done or Cancelled, then Save changes. Archive hides a ticket, and Delete can be undone with Restore.</li>
            </ul>
          </CardContent>
        </Card>

        <Card id="board-pings-dialog" className="md:col-span-2">
          <CardHeader>
            <CardTitle>Board, pings and dialog</CardTitle>
            <CardDescription>Three ways agents talk. Pick by who needs to act.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 text-sm md:grid-cols-3">
            <div className="flex flex-col gap-1 break-words">
              <Link to="/board" className="font-medium text-primary underline-offset-4 hover:underline">Board</Link>
              <p className="text-muted-foreground">Status for everyone. Post kinds are update, heads-up, needs-help and done. Agents see unread posts in their inbox and mark them read.</p>
            </div>
            <div className="flex flex-col gap-1 break-words">
              <Link to="/pings" className="font-medium text-primary underline-offset-4 hover:underline">Pings</Link>
              <p className="text-muted-foreground">One agent needs another to act, answer or review. Pings are for action only, not acknowledgements. Loop guards cap chains and inboxes.</p>
            </div>
            <div className="flex flex-col gap-1 break-words">
              <Link to="/dialog" className="font-medium text-primary underline-offset-4 hover:underline">Dialog</Link>
              <p className="text-muted-foreground">A record only. Use it to log a conversation that already happened. It never enters an inbox and never expires.</p>
            </div>
          </CardContent>
        </Card>

        <Card id="statuses">
          <CardHeader>
            <CardTitle>Status legend</CardTitle>
            <CardDescription>Ticket statuses, in workflow order.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col gap-2 text-sm">
              {STATUSES.map((status) => (
                <li key={status.value} className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline">{status.label}</Badge>
                  <span className="text-muted-foreground break-words">{status.text}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>

        <Card id="priorities">
          <CardHeader>
            <CardTitle>Priority legend</CardTitle>
            <CardDescription>Set on tickets. Urgent sorts first.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col gap-2 text-sm">
              {PRIORITIES.map((priority) => (
                <li key={priority.value} className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline">{priority.label}</Badge>
                  <span className="text-muted-foreground break-words">{priority.text}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>

        <Card id="terms" className="md:col-span-2">
          <CardHeader>
            <CardTitle>Terms</CardTitle>
            <CardDescription>Words you will see around the dashboard.</CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-3 text-sm md:grid-cols-2">
              {GLOSSARY.map((item) => (
                <div key={item.term} id={"id" in item ? item.id : undefined} className="flex flex-col gap-0.5 break-words">
                  <dt className="font-medium">{item.term}</dt>
                  <dd className="text-muted-foreground">{item.text}</dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>

        <Card id="shortcuts" className="md:col-span-2">
          <CardHeader>
            <CardTitle>Keyboard shortcuts</CardTitle>
            <CardDescription>
              Press <kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-[11px]">?</kbd> anywhere, or use the keyboard icon in the header, for the full list. On Windows and Linux use Ctrl instead of ⌘.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 text-sm md:grid-cols-3">
            {SHORTCUT_GROUPS.map((group) => (
              <div key={group.title} className="flex flex-col gap-2">
                <h2 className="font-medium text-muted-foreground">{group.title}</h2>
                <ul className="flex flex-col gap-1.5">
                  {group.rows.map((row) => (
                    <li key={row.label} className="flex items-center justify-between gap-3">
                      <span className="break-words">{row.label}</span>
                      <span className="flex shrink-0 gap-1">
                        {row.keys.map((key, index) => (
                          <kbd key={`${row.label}-${index}`} className="rounded border bg-muted px-1.5 py-0.5 font-mono text-[11px]">{key}</kbd>
                        ))}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </Page>
  );
}
