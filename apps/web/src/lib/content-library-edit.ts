/**
 * Builds the PATCH body for an asset edit: only fields that changed, plus
 * expectedVersion so two people editing never overwrite each other. Frame
 * rate is only sent as measured together with how it was measured.
 */
import type { ContentAsset } from "@/lib/content-library";

const TEXT_FIELDS = ["title", "role", "kind", "series", "itemId", "description", "notes", "provider", "model", "prompt", "owner",
  "rightsOrigin", "rightsStatus", "ipRisk"] as const;
const LIST_FIELDS = ["tags", "characters", "franchises"] as const;

export const splitTags = (value: string) => value.split(",").map((v) => v.trim()).filter(Boolean);
const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((v, i) => v === b[i]);
const numberOrNull = (value: string) => (value.trim() === "" ? null : Number(value));

export function assetEditBody(asset: ContentAsset, form: FormData): { body: Record<string, unknown> | null; error: string | null } {
  const read = (name: string) => String(form.get(name) ?? "").trim();
  const body: Record<string, unknown> = {};
  for (const key of TEXT_FIELDS) {
    if (!form.has(key)) continue;
    const value = read(key);
    const current = (asset[key] as string | null) ?? "";
    if (value === current) continue;
    if (key === "title" && !value) return { body: null, error: "A title is required." };
    body[key] = value === "" ? null : value;
  }
  for (const key of LIST_FIELDS) {
    if (!form.has(key)) continue;
    const value = splitTags(read(key));
    if (!sameList(value, asset[key])) body[key] = value;
  }
  if (form.has("aiGenerated")) {
    const raw = read("aiGenerated");
    const value = raw === "yes" ? true : raw === "no" ? false : null;
    if (value !== asset.aiGenerated) body.aiGenerated = value;
  }
  if (form.has("fpsClaimed") || form.has("fpsMeasured")) {
    const claimed = numberOrNull(read("fpsClaimed"));
    const measured = numberOrNull(read("fpsMeasured"));
    const method = read("fpsMethod");
    const media: Record<string, unknown> = {};
    if (claimed !== (asset.media.fpsClaimed ?? null)) media.fpsClaimed = claimed;
    if (measured !== (asset.media.fpsMeasured ?? null) || (measured != null && method !== (asset.media.fpsMethod ?? ""))) {
      if (measured != null && !method) return { body: null, error: "Say how the frame rate was measured (for example ffprobe on the exported file)." };
      if (measured != null && (!Number.isFinite(measured) || measured <= 0 || measured > 240)) return { body: null, error: "Measured frame rate must be between 1 and 240." };
      media.fpsMeasured = measured;
      if (measured != null) media.fpsMethod = method;
    }
    if (Object.keys(media).length) body.media = media;
  }
  if (!Object.keys(body).length) return { body: null, error: null };
  return { body: { ...body, expectedVersion: asset.version }, error: null };
}
