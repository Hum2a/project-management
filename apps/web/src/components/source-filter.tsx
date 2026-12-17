import { useSearchParams } from "react-router";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useApi } from "@/lib/api";
import type { MetaResponse } from "@/lib/types";

export function SourceFilter() {
  const [params, setParams] = useSearchParams();
  const meta = useApi<MetaResponse>("/api/meta?include=shell");
  const source = params.get("source") ?? "all";
  const scope = params.get("scope") ?? "all";
  const kinds = ["all", "linear", "github"];
  for (const row of meta.data?.scopes ?? []) {
    if (row.sourceKind && !kinds.includes(row.sourceKind)) kinds.push(row.sourceKind);
  }
  const scopes = (meta.data?.scopes ?? []).filter((item) => source === "all" || item.sourceKind === source);

  function set(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (!value || value === "all") next.delete(key);
    else next.set(key, value);
    if (key === "source") next.delete("scope");
    setParams(next);
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Select value={source} onValueChange={(value) => set("source", value)}>
        <SelectTrigger className="h-8 w-[7.5rem]" aria-label="Source">
          <SelectValue placeholder="Source" />
        </SelectTrigger>
        <SelectContent>
          {kinds.map((kind) => (
            <SelectItem key={kind} value={kind}>
              {kind === "all" ? "All sources" : kind[0]?.toUpperCase() + kind.slice(1)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={scope} onValueChange={(value) => set("scope", value)}>
        <SelectTrigger className="h-8 w-[9.5rem]" aria-label="Team or repository">
          <SelectValue placeholder="Team or repo" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All teams</SelectItem>
          {scopes.map((item) => (
            <SelectItem key={item.id} value={item.id}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
