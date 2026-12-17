import type { AccountRole, SignInMethods } from "@pm/core";

export interface ProfileUser {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProfileAccount {
  id: string;
  name: string;
  role: AccountRole;
}

export interface ProfileResponse {
  user: ProfileUser;
  account: ProfileAccount | null;
  accounts: ProfileAccount[];
  siteAdmin: boolean;
  signInMethods: SignInMethods;
}

export interface SessionRecord {
  id: string;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
  ipAddress: string | null;
  userAgent: string | null;
  current: boolean;
}

export interface SessionsResponse {
  currentSessionId: string;
  sessions: SessionRecord[];
}

export async function accountRequest<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method,
    headers: body === undefined ? { accept: "application/json" } : { "content-type": "application/json", accept: "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(json.error ?? `Request failed (${response.status})`);
  return json;
}

export function displayName(name: string, email: string): string {
  const trimmed = name.trim();
  if (trimmed) return trimmed;
  const local = email.split("@")[0] ?? "";
  return local ? local.replace(/[._-]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase()) : "Your profile";
}

export function initialsFor(name: string, fallback = "P"): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return fallback;
  const first = words[0]?.[0] ?? "";
  const last = words.length > 1 ? words[words.length - 1]?.[0] ?? "" : "";
  return `${first}${last}`.toUpperCase().slice(0, 2) || fallback;
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "Unknown";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Europe/London",
  }).format(date);
}

export function describeSession(userAgent: string | null): string {
  if (!userAgent?.trim()) return "Unknown browser";
  const ua = userAgent;
  const browser =
    /Edg\//i.test(ua) ? "Microsoft Edge"
      : /OPR\//i.test(ua) ? "Opera"
        : /Chrome\//i.test(ua) && !/Chromium/i.test(ua) ? "Google Chrome"
          : /Firefox\//i.test(ua) ? "Firefox"
            : /Safari\//i.test(ua) && !/Chrome/i.test(ua) ? "Safari"
              : "Browser";
  const os =
    /Windows NT/i.test(ua) ? "Windows"
      : /Android/i.test(ua) ? "Android"
        : /iPhone|iPad|iPod|iOS/i.test(ua) ? "iOS"
          : /Mac OS X|Macintosh/i.test(ua) ? "macOS"
            : /CrOS/i.test(ua) ? "ChromeOS"
              : /Linux/i.test(ua) ? "Linux"
                : "";
  return os ? `${browser} on ${os}` : browser;
}
