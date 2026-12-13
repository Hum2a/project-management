import { issuesToCsv } from "@pm/core";
import { api } from "@/lib/api";
import type { IssueItem } from "@/lib/types";

/**
 * Download every issue matching the given Issues query string (filters,
 * archived/deleted visibility and source included), paging through the API
 * rather than exporting only the visible page.
 */
export async function exportIssuesCsv(search: string): Promise<number> {
  const params = new URLSearchParams(search);
  params.delete("page");
  params.delete("view");
  params.delete("group");
  params.delete("limit");
  const issues: IssueItem[] = [];
  let page = 1;
  let pages = 1;
  do {
    params.set("page", String(page));
    const data = await api<{ page: number; pageSize: number; total: number; issues: IssueItem[] }>(
      `/api/issues?${params.toString()}`,
    );
    issues.push(...data.issues);
    pages = Math.max(1, Math.ceil(data.total / data.pageSize));
    page += 1;
  } while (page <= pages);
  const blob = new Blob([issuesToCsv(issues)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "issues-export.csv";
  anchor.click();
  URL.revokeObjectURL(url);
  return issues.length;
}
