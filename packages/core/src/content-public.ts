/**
 * The public, read-only view of published videos (PRJ-1849), for sites such
 * as moonpost.humza.website. Only items with a recorded post appear, and
 * every post on record was approved for that exact version. Words an
 * account keeps out of public text (forbiddenWords) are removed here too.
 */
import { CONTENT_PLATFORM_LABELS, isContentPlatform } from "./content.ts";

/** An embeddable player link for a recorded post, where the platform offers one. */
export function embedUrlFor(platform: string, postUrl: string): string | null {
  let url: URL;
  try { url = new URL(postUrl); } catch { return null; }
  const host = url.hostname.replace(/^(www\.|m\.)/, "");
  if (platform === "youtube") {
    const id = host === "youtu.be" ? url.pathname.slice(1).split("/")[0]
      : url.pathname.startsWith("/shorts/") || url.pathname.startsWith("/live/") ? url.pathname.split("/")[2]
        : url.searchParams.get("v");
    return id && /^[\w-]{6,20}$/.test(id) ? `https://www.youtube.com/embed/${id}` : null;
  }
  if (platform === "instagram") {
    const m = url.pathname.match(/^\/(reel|reels|p|tv)\/([\w-]+)/);
    return m ? `https://www.instagram.com/${m[1] === "reels" ? "reel" : m[1]}/${m[2]}/embed` : null;
  }
  if (platform === "tiktok") {
    const m = url.pathname.match(/\/video\/(\d+)/);
    return m ? `https://www.tiktok.com/embed/v2/${m[1]}` : null;
  }
  return null;
}

/** Removes whole-word matches (case-insensitive) and tidies the spaces left behind. */
export function redactWords(text: string, words: readonly string[]): string {
  let out = text;
  for (const word of words) {
    if (!word.trim()) continue;
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}(?:'s)?(?=$|[^\\p{L}\\p{N}])`, "giu"), "$1");
  }
  return out.replace(/\s{2,}/g, " ").replace(/\s+([,.:;!?])/g, "$1").replace(/^[\s,.:;-]+|[\s,:;-]+$/g, "").trim();
}

export interface PublicPostInput { platform: string; handle: string; postUrl: string; postedAt: string | null }
export interface PublicVideoInput { id: string; title: string; type: string; series: string | null; posts: PublicPostInput[] }

export function publicVideo(input: PublicVideoInput, forbidden: readonly string[]) {
  const posts = input.posts.map((p) => ({
    platform: p.platform, platformLabel: isContentPlatform(p.platform) ? CONTENT_PLATFORM_LABELS[p.platform] : p.platform,
    handle: p.handle.replace(/^@+/, ""), url: p.postUrl, embedUrl: embedUrlFor(p.platform, p.postUrl), postedAt: p.postedAt,
  })).sort((a, b) => String(b.postedAt).localeCompare(String(a.postedAt)));
  return {
    id: input.id, title: redactWords(input.title, forbidden) || "Untitled", type: input.type,
    series: input.series ? redactWords(input.series, forbidden) || null : null,
    firstPostedAt: posts.map((p) => p.postedAt).filter(Boolean).sort()[0] ?? null, posts,
  };
}
