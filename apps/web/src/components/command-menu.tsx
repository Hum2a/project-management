import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { api } from "@/lib/api";
import type { SearchResponse } from "@/lib/types";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";

const PAGES = [
  { to: "/", label: "Overview" },
  { to: "/agents", label: "Agents" },
  { to: "/projects", label: "Projects" },
  { to: "/flow", label: "Flow" },
  { to: "/activity", label: "Activity" },
  { to: "/issues", label: "Issues" },
];

export function CommandMenu({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResponse>({ issues: [], projects: [] });

  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  useEffect(() => {
    if (query.trim().length < 2) {
      setResults({ issues: [], projects: [] });
      return;
    }
    const handle = window.setTimeout(() => {
      api<SearchResponse>(`/api/search?q=${encodeURIComponent(query.trim())}`)
        .then(setResults)
        .catch(() => setResults({ issues: [], projects: [] }));
    }, 160);
    return () => window.clearTimeout(handle);
  }, [query]);

  function go(to: string) {
    onOpenChange(false);
    navigate(to);
  }

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange}>
      <Command>
      <CommandInput placeholder="Jump to a view, issue, or project" value={query} onValueChange={setQuery} />
      <CommandList>
        <CommandEmpty>No matches.</CommandEmpty>
        <CommandGroup heading="Views">
          {PAGES.map((page) => (
            <CommandItem key={page.to} onSelect={() => go(page.to)}>
              {page.label}
            </CommandItem>
          ))}
        </CommandGroup>
        {results.issues.length > 0 ? (
          <>
            <CommandSeparator />
            <CommandGroup heading="Issues">
              {results.issues.map((issue) => (
                <CommandItem key={issue.id} onSelect={() => go(`/issues/${issue.identifier ?? issue.id}`)}>
                  <span className="text-muted-foreground">{issue.identifier}</span>
                  <span className="truncate">{issue.title}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        ) : null}
        {results.projects.length > 0 ? (
          <CommandGroup heading="Projects">
            {results.projects.map((project) => (
              <CommandItem key={project.id} onSelect={() => go(`/projects/${project.id}`)}>
                {project.name}
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}
      </CommandList>
      </Command>
    </CommandDialog>
  );
}
