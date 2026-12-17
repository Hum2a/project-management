import { useState } from "react";
import { TICKET_TYPE_GROUPS, TICKET_LIMITS, isTicketType, ticketCategory } from "@pm/core";
import { Copy, Plus } from "@/components/animate-ui";
import { TicketTypePicker } from "@/components/ticket-type-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TICKET_PRIORITIES, TICKET_STATUSES } from "@/lib/agent-auth";

export function sampleTicketRequest(batch: boolean) {
  const first = { title: "Fix cache leak", category: "defects", type: "memory-leak" };
  return JSON.stringify(batch ? {
    dryRun: true,
    defaults: { priority: 2 },
    tickets: [first, { title: "Cover cache eviction", category: "testing", type: "unit-test", priority: 3 }],
  } : first, null, 2);
}

type Draft = Record<string, unknown>;
function isDraft(value: unknown): value is Draft {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

// Keep the raw request as the source of truth so advanced fields survive visual edits.
export function TicketRequestEditor({ batch, json, onChange }: {
  batch: boolean;
  json: string;
  onChange: (json: string) => void;
}) {
  const [selected, select] = useState(0);
  const body: unknown = JSON.parse(json);
  if (!isDraft(body)) return null;
  const rows = batch ? body.tickets : [body];
  if (!Array.isArray(rows) || !rows.every(isDraft) || !rows.length) return null;
  const index = Math.min(selected, rows.length - 1);
  const draft = rows[index]!;
  const defaults = batch && isDraft(body.defaults) ? body.defaults : {};
  const type = typeof draft.type === "string" ? draft.type : "";
  const category = typeof draft.category === "string" ? draft.category : "";
  const full = rows.length >= TICKET_LIMITS.importTickets;
  const write = (data: Draft) => onChange(JSON.stringify(data, null, 2));
  const update = (fields: Draft) => {
    const next = { ...draft, ...fields };
    if (!batch) return write(next);
    write({ ...body, tickets: rows.map((row, i) => i === index ? next : row) });
  };
  const append = (copy: boolean) => {
    select(rows.length);
    write({ ...body, tickets: [...rows, copy ? { ...draft } : { title: "" }] });
  };
  const selectClass = "h-8 w-full min-w-0 rounded-md border bg-background px-2 text-sm";
  return (
    <fieldset className="grid min-w-0 gap-3 rounded-lg border p-3">
      <legend className="px-1 text-xs font-medium">{batch ? `Ticket ${index + 1} of ${rows.length}` : "Ticket details"}</legend>
      {batch && <>
        <div className="flex flex-wrap items-center gap-2">
          <select className={selectClass} aria-label="Choose draft" value={index} onChange={(e) => select(Number(e.target.value))}>
            {rows.map((row, i) => <option key={i} value={i}>{i + 1}. {String(row.title || "Untitled")}</option>)}
          </select>
          <Button type="button" variant="outline" size="sm" disabled={full} onClick={() => append(false)}><Plus />Add ticket</Button>
          <Button type="button" variant="outline" size="sm" disabled={full} onClick={() => append(true)}><Copy />Duplicate</Button>
          <Button type="button" variant="ghost" size="sm" disabled={rows.length < 2} onClick={() => {
            select(Math.max(0, index - 1));
            write({ ...body, tickets: rows.filter((_, i) => i !== index) });
          }}>Remove</Button>
        </div>
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={body.dryRun === true} onChange={(e) => write({ ...body, dryRun: e.target.checked })} />
          {body.dryRun === true ? "Preview only · No tickets will be created" : "Preview off · Sending will create valid tickets"}
        </label>
      </>}
      <label className="grid gap-1 text-xs">Title
        <Input value={String(draft.title ?? "")} onChange={(e) => update({ title: e.target.value })} />
      </label>
      <div className="grid min-w-0 gap-2 sm:grid-cols-2">
        <label className="grid min-w-0 gap-1 text-xs">Category
          <select className={selectClass} value={category} onChange={(e) => {
            const id = e.target.value;
            update({ category: id || undefined, type: !id || (isTicketType(type) && ticketCategory(type) === id) ? type : undefined });
          }}>
            <option value="">All categories</option>
            {TICKET_TYPE_GROUPS.map(({ id, group }) => <option key={id} value={id}>{group}</option>)}
          </select>
        </label>
        <div className="grid min-w-0 gap-1 text-xs">Type
          <TicketTypePicker value={type} category={category} onChange={(id) => update({ type: id, category: isTicketType(id) ? ticketCategory(id) : undefined })} />
        </div>
        {(["status", "priority"] as const).map((field) => (
          <label key={field} className="grid min-w-0 gap-1 text-xs">{field === "status" ? "Status" : "Priority"}
            <select className={selectClass} value={String(draft[field] ?? "")} onChange={(e) => {
              const value = e.target.value;
              update({ [field]: !value ? undefined : field === "priority" ? Number(value) : value });
            }}>
              <option value="">Default ({String(defaults[field] ?? (field === "status" ? "todo" : "none"))})</option>
              {(field === "status" ? TICKET_STATUSES : TICKET_PRIORITIES).map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
              {field === "priority" && typeof draft.priority === "string" && !/^\d$/.test(draft.priority) && <option value={draft.priority}>{draft.priority}</option>}
            </select>
          </label>
        ))}
        {(["agent", "project", "dueDate", "estimate"] as const).map((field, i) => (
          <label key={field} className="grid min-w-0 gap-1 text-xs">{["Assignee", "Project", "Due date", "Estimate"][i]}
            <Input type={field === "dueDate" ? "date" : field === "estimate" ? "number" : "text"}
              placeholder={String(defaults[field] ?? "")} value={String(draft[field] ?? "")}
              onChange={(e) => update({ [field]: !e.target.value ? undefined : field === "estimate" ? Number(e.target.value) : e.target.value })} />
          </label>
        ))}
      </div>
      {(!isTicketType(type) || (category && category !== ticketCategory(type))) && <p role="alert" className="text-xs text-destructive">Choose a type that belongs to this category.</p>}
      <p className="text-xs text-muted-foreground">Edit the JSON below for {batch ? "shared defaults, " : ""}labels, watchers, links and dependencies.</p>
    </fieldset>
  );
}
