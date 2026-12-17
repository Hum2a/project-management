import type { Env } from "../env.ts";

/**
 * Sign-in mail, sent through Resend with the site's RESEND_API_KEY from
 * SIGNIN_MAIL_FROM. It sends exactly two kinds of mail and nothing else: a
 * sign-in link and an account invitation notice. Every URL must be this
 * installation's /login page. No codes, cookies, tokens or other free text
 * can be injected: the subject and body are fixed templates.
 */
export interface LinkMail {
  link(email: string, url: string): Promise<void>;
  invite(email: string, account: string, url: string): Promise<void>;
}

/** The sender for this Worker, or null when mail is not configured (fails closed). */
export function linkMail(env: Env): LinkMail | null {
  if (env.LINK_MAIL) return env.LINK_MAIL;
  const key = env.RESEND_API_KEY?.trim();
  const from = env.SIGNIN_MAIL_FROM?.trim();
  if (!key || !from || !env.SITE_ORIGIN) return null;
  const templates = { ORIGIN: env.SITE_ORIGIN, FROM: from };
  return {
    link: (email, url) => sendWithResend(key, signInMessage(templates, email, url)),
    invite: (email, account, url) => sendWithResend(key, inviteMessage(templates, email, account, url)),
  };
}

export interface LinkMailEnv {
  /** https origin of the site, e.g. https://projects.humza.website */
  ORIGIN: string;
  /** From address on a domain verified in Resend. */
  FROM: string;
}
export interface Outgoing { to: string; from: { email: string; name: string }; subject: string; text: string; html: string }

const EMAIL = /^[^\s@<>"',;:\\]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,63}$/;
const escape = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function recipient(email: string) {
  const to = email.trim().toLowerCase();
  if (to.length > 254 || !EMAIL.test(to)) throw new Error("invalid recipient");
  return to;
}
function landing(env: LinkMailEnv, url: string) {
  const origin = new URL(env.ORIGIN).origin;
  if (!origin.startsWith("https://")) throw new Error("origin must be https");
  const parsed = new URL(url);
  if (parsed.origin !== origin || parsed.pathname !== "/login" || parsed.search || parsed.username || parsed.password) {
    throw new Error("url outside /login");
  }
  return parsed.href;
}

export function signInMessage(env: LinkMailEnv, email: string, url: string): Outgoing {
  const href = landing(env, url);
  if (!/^#magic=[A-Za-z]{32}(&next=[^#\s]{1,400})?$/.test(new URL(href).hash)) throw new Error("not a sign-in link");
  const text = `Use this link to sign in to Projects. It works once and expires in 15 minutes.\n\n${href}\n\n` +
    `If you did not ask for it, ignore this email. Nobody can sign in without opening this link.`;
  return {
    to: recipient(email), from: { email: env.FROM, name: "Projects" }, subject: "Your Projects sign-in link", text,
    html: `<p>Use this link to sign in to Projects. It works once and expires in 15 minutes.</p>` +
      `<p><a href="${escape(href)}">Sign in to Projects</a></p>` +
      `<p>If you did not ask for it, ignore this email.</p>`,
  };
}

export function inviteMessage(env: LinkMailEnv, email: string, account: string, url: string): Outgoing {
  const href = landing(env, url);
  if (new URL(href).hash) throw new Error("invitations carry no token");
  const name = account.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 100) || "Projects";
  const text = `You have been invited to ${name} on Projects.\n\nSign in with this email address at ${href} ` +
    `to accept. The invitation expires in 7 days.`;
  return {
    to: recipient(email), from: { email: env.FROM, name: "Projects" }, subject: `Invitation to ${name} on Projects`, text,
    html: `<p>You have been invited to <strong>${escape(name)}</strong> on Projects.</p>` +
      `<p><a href="${escape(href)}">Open Projects</a>, sign in with this email address to accept. ` +
      `The invitation expires in 7 days.</p>`,
  };
}

/** The Resend request body for one fixed message. */
export function resendBody(mail: Outgoing) {
  return { from: `${mail.from.name} <${mail.from.email}>`, to: [mail.to], subject: mail.subject, text: mail.text, html: mail.html };
}

/**
 * Send one message through Resend with the mail Worker's own key. Never logs
 * or returns the recipient, the link or Resend's response body.
 */
export async function sendWithResend(key: string | undefined, mail: Outgoing, send: typeof fetch = fetch): Promise<void> {
  if (!key) throw new Error("mail unavailable");
  const response = await send("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify(resendBody(mail)),
  });
  if (!response.ok) throw new Error(`mail provider refused (${response.status})`);
}
