// No remote driver, URL options (including host overrides) or production runs.
export function loopback(url: string) {
  return /^postgres(?:ql)?:\/\/(?:[\w.%-]+(?::[\w.%-]+)?@)?(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?\/[\w-]+$/.test(url)
    && !url.includes("neon.tech");
}
export const db = process.env.DATABASE_URL ?? "";
export const enabled = loopback(db) && process.env.NODE_ENV !== "production" && process.env.PM_ENV !== "production";
