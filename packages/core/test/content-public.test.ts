import { describe, expect, it } from "vitest";
import { OPEN_API_PATHS, embedUrlFor, publicVideo, redactWords } from "../src/index.ts";

describe("public published videos (PRJ-1849)", () => {
  it("turns post links into embed links", () => {
    expect(embedUrlFor("youtube", "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3")).toBe("https://www.youtube.com/embed/dQw4w9WgXcQ");
    expect(embedUrlFor("youtube", "https://youtu.be/dQw4w9WgXcQ")).toBe("https://www.youtube.com/embed/dQw4w9WgXcQ");
    expect(embedUrlFor("youtube", "https://youtube.com/shorts/abcDEF12345")).toBe("https://www.youtube.com/embed/abcDEF12345");
    expect(embedUrlFor("instagram", "https://www.instagram.com/reel/C1a2b3/")).toBe("https://www.instagram.com/reel/C1a2b3/embed");
    expect(embedUrlFor("instagram", "https://www.instagram.com/moonpostframes/")).toBeNull();
    expect(embedUrlFor("website", "https://moonpost.humza.website/x")).toBeNull();
    expect(embedUrlFor("youtube", "not a url")).toBeNull();
  });
  it("keeps internal names out of public text", () => {
    expect(redactWords("Humza's lantern duel", ["Humza"])).toBe("lantern duel");
    expect(redactWords("Kid Buu vs Gohan, by Stef", ["Stef"])).toBe("Kid Buu vs Gohan, by");
    expect(redactWords("Stefan's duel", ["Stef"])).toBe("Stefan's duel");
    const video = publicVideo({ id: "CNT-9", title: "Stef vs Humza", type: "animation", series: "Versus", posts: [
      { platform: "youtube", handle: "@moonpost", postUrl: "https://youtu.be/dQw4w9WgXcQ", postedAt: "2026-12-23T19:00:00Z" },
      { platform: "instagram", handle: "moonpostframes", postUrl: "https://www.instagram.com/reel/C1a2b3/", postedAt: "2026-12-22T19:00:00Z" },
    ] }, ["Humza", "Stef"]);
    expect(video.title).toBe("vs");
    expect(video.firstPostedAt).toBe("2026-12-22T19:00:00Z");
    expect(video.posts[0]).toMatchObject({ platform: "youtube", handle: "moonpost", embedUrl: "https://www.youtube.com/embed/dQw4w9WgXcQ" });
  });
  it("is open without sign-in", () => {
    expect(OPEN_API_PATHS.has("/api/public/content/videos")).toBe(true);
  });
});
