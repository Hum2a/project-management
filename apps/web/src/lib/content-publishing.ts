/** Captions, export packages and manual publish on the web (PRJ-1841). Projects never posts. */
export interface Caption { text: string; title: string | null; hashtags: string[]; altText: string | null; aiLabel: boolean; updatedBy?: string; updatedAt?: string | null; fullText: string }
export interface Publication { id: string; platformAccount: string; itemVersion: number; approvalId: string; assetId: string | null; postUrl: string; postedBy: string; via: string; postedAt: string | null; note: string | null }
export interface PublishingView {
  item: { id: string; title: string; stage: string; contentVersion: number; aiGenerated: boolean | null };
  targets: { platformAccount: string; platform: string; handle: string; publishState: string; postUrl: string | null; plannedAt?: string | null; caption: Caption | null; problems: string[] }[];
  publications: Publication[];
}
export interface ExportPackage {
  ready: boolean; problems: string[]; text: string;
  file: { id: string; title: string; downloadUrl: string | null; fpsMeasured: number | null } | null;
  approval: { id: string; itemVersion: number; decidedBy: string } | null;
}

/** Character limits shown next to the caption box; the server checks the full rules. */
export const TEXT_LIMIT: Record<string, number> = { instagram: 2200, threads: 500, tiktok: 2200, youtube: 5000, x: 280, reddit: 40000, facebook: 63206, podcast: 4000 };

export const PUBLISH_STATE_LABEL: Record<string, string> = {
  planned: "Not posted", approved: "Approved", scheduled: "Scheduled", publishing: "Posting", published: "Posted", failed: "Failed", cancelled: "Cancelled",
};

/** Hashtags typed with spaces, commas or # become a clean list. */
export function parseHashtags(raw: string): string[] {
  return [...new Set(raw.split(/[\s,]+/).map((h) => h.replace(/^#+/, "").trim()).filter(Boolean))];
}

/** A UTC ISO time as the value of a datetime-local input, in the viewer's own time. */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function characterCount(text: string): number {
  return [...text].length;
}
