import { TicketRequestEditor, sampleTicketRequest } from "@/components/ticket-request-editor";
import { Check, Copy, KeyRound, Send } from "@/components/animate-ui";
import { type ComponentProps, useEffect, useId, useMemo, useRef, useState } from "react";
import { Loader2, ShieldAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  type AuthMode,
  type ExplorerCredentials,
  type ExplorerEndpoint,
  type ExplorerResult,
  buildCurlCommand,
  buildRequestPath,
  checkBody,
  defaultPathValues,
  defaultQueryValues,
  describeSentHeaders,
  executeRequest,
  formatBytes,
  isMutating,
  maskToken,
  missingRequired,
  pathParamNames,
  sampleBody,
  supportsBody,
} from "@/lib/api-explorer";

const AUTH_OPTIONS: { value: AuthMode; label: string; hint: string }[] = [
  { value: "none", label: "Your browser sign-in", hint: "Reads and writes use this browser's signed-in account session; no token is copied or shown." },
  { value: "agent", label: "Agent (board or GitHub token)", hint: "Authorization: Bearer plus optional X-Agent, for bots and scripts." },
  { value: "admin", label: "Admin token", hint: "Authorization: Bearer for admin routes." },
];

/**
 * Password field whose value is kept out of the DOM markup. It is uncontrolled
 * (React would otherwise mirror the value into the `value` attribute, which
 * shows up in serialized HTML); the live value is only ever set as a property.
 */
function SecretInput({ value, onChange, ...props }: { value: string; onChange: (next: string) => void } & Omit<ComponentProps<typeof Input>, "value" | "onChange" | "type" | "defaultValue">) {
  const ref = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (ref.current && ref.current.value !== value) ref.current.value = value;
  }, [value]);
  return <Input {...props} ref={ref} type="password" autoComplete="off" spellCheck={false} onChange={(event) => onChange(event.target.value)} />;
}

/**
 * Shared credential inputs for every explorer card. Values live only in the
 * parent's React state: nothing here reads or writes storage.
 */
export function ExplorerCredentialsPanel({
  value,
  agents,
  signedIn,
  onChange,
  onUseSession,
}: {
  value: ExplorerCredentials;
  agents: readonly string[];
  signedIn: boolean;
  onChange: (next: ExplorerCredentials) => void;
  onUseSession: () => void;
}) {
  const uid = useId();
  const sending = describeSentHeaders({ body: "", credentials: value }, { signedIn });
  const selectedOption = AUTH_OPTIONS.find((option) => option.value === value.mode);
  return (
    <fieldset className="flex flex-col gap-3 rounded-lg border bg-muted/20 p-3">
      <legend className="flex items-center gap-1.5 px-1 text-xs font-medium">
        <KeyRound className="size-3.5 text-muted-foreground" />
        Request credentials (this tab only, never saved)
      </legend>
      <div role="radiogroup" aria-label="Credentials to send" className="flex flex-wrap gap-x-4 gap-y-1.5">
        {AUTH_OPTIONS.map((option) => (
          <label key={option.value} className="flex cursor-pointer items-center gap-1.5 text-xs">
            <input
              type="radio"
              name={`${uid}-mode`}
              className="size-3.5 accent-[var(--primary)]"
              checked={value.mode === option.value}
              onChange={() => onChange({ ...value, mode: option.value })}
            />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
      {selectedOption ? <p className="text-xs text-muted-foreground">{selectedOption.hint}</p> : null}
      {value.mode === "agent" ? (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${uid}-token`} className="text-xs">Board token or GitHub token</Label>
            <SecretInput
              id={`${uid}-token`}
              placeholder="Paste token"
              value={value.agentToken}
              onChange={(next) => onChange({ ...value, agentToken: next })}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${uid}-agent`} className="text-xs">Agent key (X-Agent, needed with a GitHub token)</Label>
            <Input
              id={`${uid}-agent`}
              list={`${uid}-agents`}
              autoComplete="off"
              spellCheck={false}
              placeholder="muse"
              value={value.agentKey}
              onChange={(event) => onChange({ ...value, agentKey: event.target.value })}
            />
            <datalist id={`${uid}-agents`}>
              {agents.map((key) => (
                <option key={key} value={key} />
              ))}
            </datalist>
          </div>
        </div>
      ) : null}
      {value.mode === "admin" ? (
        <div className="flex max-w-md flex-col gap-1">
          <Label htmlFor={`${uid}-admin`} className="text-xs">Admin token</Label>
          <SecretInput
            id={`${uid}-admin`}
            placeholder="Paste admin token"
            value={value.adminToken}
            onChange={(next) => onChange({ ...value, adminToken: next })}
          />
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground" aria-live="polite">
        <span className="font-medium text-foreground">Will send:</span>
        {sending.length === 0 ? (
          <span>no credentials</span>
        ) : (
          sending.map((line) => (
            <code key={line} className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground">
              {line}
            </code>
          ))
        )}
        {signedIn ? (
          <Button type="button" size="xs" variant="outline" className="sm:ml-auto" onClick={onUseSession}>
            Use browser sign-in
          </Button>
        ) : null}
      </div>
    </fieldset>
  );
}

interface ExplorerItem extends ExplorerEndpoint {
  id: string;
  auth: "public" | "read" | "agent" | "admin";
}

export function EndpointExplorer({
  item,
  credentials,
  baseUrl,
  signedIn,
  sessionAdmin,
  onCopy,
  copied,
}: {
  item: ExplorerItem;
  credentials: ExplorerCredentials;
  baseUrl: string;
  signedIn: boolean;
  sessionAdmin?: boolean;
  onCopy: (text: string) => void;
  copied: boolean;
}) {
  const uid = useId();
  const [pathValues, setPathValues] = useState(() => defaultPathValues(item));
  const [queryValues, setQueryValues] = useState(() => defaultQueryValues(item));
  const ticketForm = item.method === "POST" && (item.path === "/api/tickets" || item.path === "/api/tickets/import");
  const batch = item.path === "/api/tickets/import";
  const [bodyText, setBodyText] = useState(() => ticketForm ? sampleTicketRequest(batch) : sampleBody(item.bodyFields));
  const [result, setResult] = useState<ExplorerResult | null>(null);
  const [pending, setPending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const resultRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const mutating = isMutating(item.method);
  const hasBody = supportsBody(item.method);
  const bodyCheck = useMemo(() => checkBody(hasBody ? bodyText : ""), [bodyText, hasBody]);
  const missing = missingRequired(item, pathValues, queryValues);
  const plan = useMemo(
    () => ({
      method: item.method,
      path: buildRequestPath(item, pathValues, queryValues),
      body: bodyCheck.ok ? bodyCheck.text : "",
      credentials,
    }),
    [item, pathValues, queryValues, bodyCheck, credentials],
  );
  const curl = useMemo(() => buildCurlCommand(baseUrl, plan), [baseUrl, plan]);
  const sent = describeSentHeaders(plan, { signedIn });
  // A signed-in account session covers reads and agent writes (and site-owner
  // admin routes) without copying or minting an agent token.
  const sessionCovers =
    credentials.mode === "none" &&
    signedIn &&
    (item.auth === "read" || item.auth === "agent" || (item.auth === "admin" && sessionAdmin === true));
  const hasCredential =
    sessionCovers ||
    (credentials.mode === "agent"
      ? credentials.agentToken.trim() !== ""
      : credentials.mode === "admin"
        ? credentials.adminToken.trim() !== ""
        : false);
  const needsAuth = item.auth !== "public" && !hasCredential;
  const queryParams = item.params.filter((param) => param.in === "query");
  const pathNames = pathParamNames(item.path);
  const canSend = !pending && missing.length === 0 && bodyCheck.ok;

  async function send() {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setPending(true);
    setResult(null);
    const outcome = await executeRequest(plan, (input, init) => fetch(input, init), { signal: controller.signal });
    if (abortRef.current !== controller) return;
    setResult(outcome);
    setPending(false);
    // Move focus to the result so keyboard and screen-reader users land on it.
    window.requestAnimationFrame(() => resultRef.current?.focus());
  }

  function requestSend() {
    if (!canSend) return;
    if (mutating) setConfirming(true);
    else void send();
  }

  const statusTone =
    result == null
      ? ""
      : result.status === 0 || result.status >= 500
        ? "text-[var(--status-danger)]"
        : result.status >= 400
          ? "text-[var(--status-warning)]"
          : "text-[var(--status-success)]";

  return (
    <form
      className="mt-1 flex flex-col gap-3 rounded-lg border bg-background p-3"
      aria-label={`Try ${item.method} ${item.path}`}
      onSubmit={(event) => {
        event.preventDefault();
        requestSend();
      }}
    >
      {pathNames.length > 0 ? (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {pathNames.map((name) => (
            <div key={name} className="flex flex-col gap-1">
              <Label htmlFor={`${uid}-path-${name}`} className="text-xs">
                <code className="font-mono">{name}</code>
                <span className="text-destructive" aria-hidden="true">*</span>
                <span className="font-normal text-muted-foreground">path</span>
              </Label>
              <Input
                id={`${uid}-path-${name}`}
                required
                autoComplete="off"
                spellCheck={false}
                value={pathValues[name] ?? ""}
                onChange={(event) => setPathValues((current) => ({ ...current, [name]: event.target.value }))}
              />
            </div>
          ))}
        </div>
      ) : null}
      {queryParams.length > 0 ? (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {queryParams.map((param) => (
            <div key={param.name} className="flex flex-col gap-1">
              <Label htmlFor={`${uid}-query-${param.name}`} className="text-xs">
                <code className="font-mono">{param.name}</code>
                {param.required ? <span className="text-destructive" aria-hidden="true">*</span> : null}
                <span className="font-normal text-muted-foreground">query</span>
              </Label>
              <Input
                id={`${uid}-query-${param.name}`}
                required={param.required}
                autoComplete="off"
                spellCheck={false}
                aria-describedby={param.description ? `${uid}-query-${param.name}-hint` : undefined}
                value={queryValues[param.name] ?? ""}
                onChange={(event) => setQueryValues((current) => ({ ...current, [param.name]: event.target.value }))}
              />
              {param.description ? (
                <span id={`${uid}-query-${param.name}-hint`} className="text-[11px] leading-snug text-muted-foreground">
                  {param.description}
                </span>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
      {ticketForm && bodyCheck.ok && bodyCheck.text && (
        <TicketRequestEditor batch={batch} json={bodyCheck.text} onChange={setBodyText} />
      )}
      {hasBody ? (
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${uid}-body`} className="text-xs">JSON body {item.bodyFields.length === 0 ? "(optional)" : ""}</Label>
          <Textarea
            id={`${uid}-body`}
            className="min-h-24 font-mono text-xs md:text-xs"
            spellCheck={false}
            autoComplete="off"
            rows={Math.min(14, Math.max(4, bodyText.split("\n").length + 1))}
            aria-invalid={!bodyCheck.ok}
            aria-describedby={`${uid}-body-status`}
            value={bodyText}
            onChange={(event) => setBodyText(event.target.value)}
          />
          <span id={`${uid}-body-status`} role={bodyCheck.ok ? undefined : "alert"} className={`text-[11px] ${bodyCheck.ok ? "text-muted-foreground" : "text-destructive"}`}>
            {bodyCheck.ok ? (bodyText.trim() ? "Valid JSON" : "No body will be sent") : `Invalid JSON: ${bodyCheck.error}`}
          </span>
        </div>
      ) : null}

      <div className="flex flex-col gap-1 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium">Will send:</span>
          <code className="break-all font-mono text-[11px]">
            {item.method} {plan.path}
          </code>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
          {sent.length === 0 ? <span>No headers beyond defaults</span> : sent.map((line) => <code key={line} className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground">{line}</code>)}
        </div>
        {needsAuth ? (
          <p className="flex items-center gap-1 text-[var(--status-warning)]">
            <ShieldAlert className="size-3.5 shrink-0" aria-hidden="true" />
            {item.auth === "read"
              ? "This call needs your browser sign-in session or a token; use browser sign-in or set one in the credentials panel, or expect 401."
              : item.auth === "admin" && credentials.mode === "none" && signedIn && !sessionAdmin
                ? "This admin endpoint needs the site owner's signed-in session or an admin token; set one in the credentials panel or expect 403."
                : `This endpoint needs a signed-in account session or ${item.auth === "admin" ? "an admin" : "an agent"} credentials; use browser sign-in or set them in the credentials panel, or expect 401/403.`}
          </p>
        ) : null}
        {missing.length > 0 ? <p className="text-destructive">Fill in: {missing.join(", ")}</p> : null}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={!canSend} variant={mutating ? "destructive" : "default"}>
          {pending ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : <Send className="size-3.5" aria-hidden="true" />}
          {pending ? "Sending…" : `Send ${item.method}`}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={() => onCopy(curl)}>
          {copied ? <Check className="size-3.5 text-[var(--status-success)]" /> : <Copy className="size-3.5" />}
          Copy as curl
        </Button>
        {pending ? (
          <Button type="button" size="sm" variant="ghost" onClick={() => abortRef.current?.abort()}>
            Cancel
          </Button>
        ) : null}
        <span className="text-[11px] text-muted-foreground">curl uses $GITHUB_TOKEN / $ADMIN_TOKEN placeholders, never your token.</span>
      </div>

      <div ref={resultRef} tabIndex={-1} aria-live="polite" className="flex flex-col gap-2 outline-none">
        {result ? (
          <>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <Badge variant="outline" className={`font-mono ${statusTone}`}>
                {result.status === 0 ? "Failed" : `${result.status} ${result.statusText}`.trim()}
              </Badge>
              <span className="tabular-nums text-muted-foreground">{result.durationMs} ms</span>
              <span className="tabular-nums text-muted-foreground">{formatBytes(result.sizeBytes)}</span>
              {result.error ? <span className="text-destructive">{result.error}</span> : null}
            </div>
            {result.headers.length > 0 ? (
              <details className="rounded-lg border bg-muted/20 text-xs">
                <summary className="cursor-pointer px-3 py-1.5 font-medium">Response headers ({result.headers.length})</summary>
                <dl className="grid grid-cols-[minmax(0,max-content)_minmax(0,1fr)] gap-x-3 gap-y-0.5 px-3 pb-2 font-mono text-[11px]">
                  {result.headers.map(([name, headerValue]) => (
                    <div key={name} className="contents">
                      <dt className="text-muted-foreground">{name}</dt>
                      <dd className="break-all">{headerValue}</dd>
                    </div>
                  ))}
                </dl>
              </details>
            ) : null}
            {result.body ? (
              <pre
                tabIndex={0}
                aria-label="Response body"
                className="max-h-96 overflow-auto rounded-lg bg-muted p-3 font-mono text-[11px] leading-relaxed text-foreground"
              >
                {result.body}
                {result.truncated ? "\n… (trimmed)" : ""}
              </pre>
            ) : null}
          </>
        ) : null}
      </div>

      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Send {item.method} request?</DialogTitle>
            <DialogDescription>
              This changes data on the server you are viewing. Review what will be sent.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2 text-xs">
            <code className="break-all rounded bg-muted p-2 font-mono">
              {item.method} {plan.path}
            </code>
            <p className="text-muted-foreground">
              Credentials: {sent.filter((line) => !line.startsWith("Content-Type")).join(", ") || "none"}
              {credentials.mode === "agent" && credentials.agentToken ? ` (token ${maskToken(credentials.agentToken)})` : ""}
              {credentials.mode === "admin" && credentials.adminToken ? ` (token ${maskToken(credentials.adminToken)})` : ""}
            </p>
            {plan.body ? <pre className="max-h-40 overflow-auto rounded bg-muted p-2 font-mono text-[11px]">{plan.body}</pre> : <p className="text-muted-foreground">No request body.</p>}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                setConfirming(false);
                void send();
              }}
            >
              Send {item.method}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </form>
  );
}
