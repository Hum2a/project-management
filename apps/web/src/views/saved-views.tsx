import { useState } from "react";
import { Link } from "react-router";
import { Page } from "@/components/page";
import { EmptyState } from "@/components/states";

const PRESET_KEY = "pm-issue-presets";

interface Preset {
  name: string;
  search: string;
}

function readPresets(): Preset[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(PRESET_KEY) ?? "[]") as Preset[];
    return Array.isArray(parsed) ? parsed.filter((row) => row?.name && row?.search) : [];
  } catch {
    return [];
  }
}

export function SavedViewsPage() {
  const [views] = useState(readPresets);
  return (
    <Page title="Saved views" description="Issue filters saved on this device. Opening one keeps that query in the URL.">
      {views.length === 0 ? (
        <EmptyState title="No saved views" description="On Issues, name the current filters and save them. They show up here and in search." />
      ) : (
        <div className="flex flex-col">
          {views.map((view) => (
            <Link key={view.name} to={`/issues?${view.search}`} className="flex min-h-11 items-center border-b text-sm">
              {view.name}
            </Link>
          ))}
        </div>
      )}
    </Page>
  );
}
