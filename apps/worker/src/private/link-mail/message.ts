/**
 * Message builder for the separate `projects-link-mail` Worker (entry.ts).
 * It sends exactly two kinds of mail and nothing else: a sign-in link and a
 * workspace invitation notice. Every URL must be this installation's /spaces
 * page. No codes, cookies, tokens or other free text can be injected: the
 * subject and body are fixed templates.
 */
export interface LinkMailEnv {
  /** https origin of the private site, e.g. https://projects.humza.website */
  ORIGIN: string;
  /** From address on the onboarded Email Sending domain. */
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
  if (parsed.origin !== origin || parsed.pathname !== "/spaces" || parsed.search || parsed.username || parsed.password) {
    throw new Error("url outside /spaces");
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

export function inviteMessage(env: LinkMailEnv, email: string, workspace: string, url: string): Outgoing {
  const href = landing(env, url);
  if (new URL(href).hash) throw new Error("invitations carry no token");
  const name = workspace.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 100) || "Projects";
  const text = `You have been invited to ${name} on Projects.\n\nSign in with this email address at ${href} ` +
    `and accept the invitation. It expires in 48 hours.`;
  return {
    to: recipient(email), from: { email: env.FROM, name: "Projects" }, subject: `Invitation to ${name} on Projects`, text,
    html: `<p>You have been invited to <strong>${escape(name)}</strong> on Projects.</p>` +
      `<p><a href="${escape(href)}">Open Projects</a>, sign in with this email address and accept the invitation. ` +
      `It expires in 48 hours.</p>`,
  };
}
