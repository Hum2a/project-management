import type { Env } from "../env.ts";

/**
 * Sign-in mail, sent through Resend with the site's RESEND_API_KEY from
 * SIGNIN_MAIL_FROM. It sends exactly two kinds of mail and nothing else: a
 * sign-in link with a 6-digit code, and an account invitation notice. Every URL must be this
 * installation's /login page. No codes, cookies, tokens or other free text
 * can be injected: the subject and body are fixed templates.
 *
 * The HTML is deliberately self-contained, table-based and built from the
 * website's tokens (violet primary, calm neutrals, Inter fallback). There are
 * no remote images, fonts, tracking pixels or extra links, which keeps the
 * message fast, private and friendly to mailbox providers. A full plain-text
 * part is always included alongside the HTML.
 */
export interface LinkMail {
  link(email: string, url: string, code: string): Promise<void>;
  invite(email: string, account: string, url: string): Promise<void>;
}

/** The sender for this Worker, or null when mail is not configured (fails closed). */
export function linkMail(env: Env): LinkMail | null {
  if (env.LINK_MAIL) return env.LINK_MAIL;
  const key = env.RESEND_API_KEY?.trim();
  const from = env.SIGNIN_MAIL_FROM?.trim();
  if (!key || !from || !env.SITE_ORIGIN) return null;
  const replyTo = env.SIGNIN_MAIL_REPLY_TO?.trim().toLowerCase();
  const templates: LinkMailEnv = {
    ORIGIN: env.SITE_ORIGIN,
    FROM: from,
    ...(replyTo && EMAIL.test(replyTo) ? { REPLY_TO: replyTo } : {}),
  };
  return {
    link: (email, url, code) => sendWithResend(key, signInMessage(templates, email, url, code)),
    invite: (email, account, url) => sendWithResend(key, inviteMessage(templates, email, account, url)),
  };
}

export interface LinkMailEnv {
  /** https origin of the site, e.g. https://projects.humza.website */
  ORIGIN: string;
  /** From address on a domain verified in Resend. */
  FROM: string;
  /** Optional monitored reply-to address on the verified domain. */
  REPLY_TO?: string;
}
export interface Outgoing {
  to: string;
  from: { email: string; name: string };
  subject: string;
  text: string;
  html: string;
  replyTo?: { email: string; name: string };
  headers?: Record<string, string>;
}

const EMAIL = /^[^\s@<>"',;:\\]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,63}$/;
const escape = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const SITE_NAME = "Projects";
const SITE_HOST = "projects.humza.website";
const FONT = "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

/** Common transactional headers; they discourage auto-replies without marking mail as bulk. */
const TRANSACTIONAL_HEADERS: Record<string, string> = {
  "X-Auto-Response-Suppress": "All",
  "Auto-Submitted": "auto-generated",
  "Content-Language": "en",
};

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

interface EmailParts {
  preheader: string;
  kicker: string;
  heading: string;
  intro: string;
  href: string;
  cta: string;
  note: string;
  footer: string;
  code?: string;
}

/**
 * One shared, responsive shell for both fixed templates. It mirrors the app:
 * a compact "P" logo tile, tall rounded card, violet action button, quiet
 * hairline dividers and a small footer. Styles are inline for older clients,
 * with a small style block for dark mode and narrow screens.
 */
function renderHtml({ preheader, kicker, heading, intro, href, cta, note, footer, code }: EmailParts): string {
  const link = escape(href);
  const codeBlock = code
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 0;">
                    <tr>
                      <td class="login-mail-fallback" align="center" style="padding:16px;border-radius:12px;background-color:#f7f7fb;border:1px solid #ececf4;">
                        <div class="login-mail-muted" style="font-family:${FONT};font-size:11px;font-weight:600;letter-spacing:0.08em;line-height:16px;text-transform:uppercase;padding-bottom:6px;color:#7b7e90;">Or enter this code</div>
                        <div class="login-mail-code" style="font-family:Consolas,Menlo,Monaco,'Courier New',monospace;font-size:30px;font-weight:700;letter-spacing:0.22em;line-height:38px;color:#1b1c22;">${escape(code)}</div>
                        <div class="login-mail-muted" style="font-family:${FONT};font-size:12px;line-height:18px;padding-top:4px;color:#6f7284;">Enter it on the sign-in page within 15 minutes.</div>
                      </td>
                    </tr>
                  </table>`
    : "";
  return `<!doctype html>
<html lang="en" class="login-mail-bg" style="background-color:#f5f5f9;" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no,address=no,email=no,date=no,url=no">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escape(heading.replace(/<[^>]*>/g, ""))}</title>
<!--[if mso]><style>table, td, a, p, div, span { font-family: Arial, sans-serif !important; }</style><![endif]-->
<style>
  :root { color-scheme: light dark; supported-color-schemes: light dark; }
  body { margin: 0 !important; padding: 0 !important; width: 100% !important; -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%; }
  table { border-collapse: collapse; mso-table-lspace: 0pt; mso-table-rspace: 0pt; }
  img { border: 0; line-height: 100%; outline: none; text-decoration: none; }
  a { text-decoration: none; }
  @media screen and (max-width: 540px) {
    .login-mail-container { width: 100% !important; }
    .login-mail-px { padding-left: 22px !important; padding-right: 22px !important; }
    .login-mail-card-pad { padding: 28px 22px 26px !important; }
    .login-mail-h1 { font-size: 26px !important; line-height: 32px !important; }
    .login-mail-button { display: block !important; width: auto !important; text-align: center !important; }
  }
  @media (prefers-color-scheme: dark) {
    .login-mail-bg { background-color: #111217 !important; }
    .login-mail-card { background-color: #1b1d25 !important; border-color: #30323f !important; }
    .login-mail-text { color: #f1f2f7 !important; }
    .login-mail-muted { color: #a9adbd !important; }
    .login-mail-divider { border-color: #30323f !important; }
    .login-mail-pill { background-color: #27263a !important; color: #c9c4ff !important; }
    .login-mail-fallback { background-color: #222431 !important; border-color: #30323f !important; }
    .login-mail-code { color: #f1f2f7 !important; }
    .login-mail-link { color: #b9afff !important; }
    .login-mail-preheader { color: #111217 !important; }
  }
</style>
</head>
<body class="login-mail-bg" style="margin:0;padding:0;background-color:#f5f5f9;color:#1b1c22;font-family:${FONT};">
<div class="login-mail-preheader" style="display:none;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:#f5f5f9;mso-line-height-rule:exactly;">${escape(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="login-mail-bg" style="width:100%;background-color:#f5f5f9;">
  <tr>
    <td align="center" style="padding:36px 16px 30px;">
      <table role="presentation" class="login-mail-container" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;">
        <tr>
          <td style="padding:0 6px 18px;" class="login-mail-px">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td width="42" valign="middle" style="width:42px;">
                  <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                    <tr>
                      <td width="40" height="40" align="center" valign="middle" bgcolor="#5146a8" style="width:40px;height:40px;border-radius:12px;background-color:#5146a8;background-image:linear-gradient(135deg,#5146a8,#8068cf);color:#ffffff;font-family:${FONT};font-size:18px;font-weight:700;line-height:40px;mso-line-height-rule:exactly;">P</td>
                    </tr>
                  </table>
                </td>
                <td valign="middle" style="padding-left:12px;">
                  <div class="login-mail-text" style="font-family:${FONT};font-size:18px;font-weight:700;letter-spacing:-0.02em;line-height:22px;color:#1b1c22;">Projects</div>
                  <div class="login-mail-muted" style="font-family:${FONT};font-size:12px;line-height:17px;padding-top:2px;color:#6f7284;">${SITE_HOST}</div>
                </td>
                <td align="right" valign="middle" style="padding-right:4px;">
                  <span class="login-mail-pill" style="display:inline-block;padding:5px 10px;border-radius:999px;background-color:#eeecfb;color:#5146a8;font-family:${FONT};font-size:11px;font-weight:600;letter-spacing:0.06em;line-height:16px;text-transform:uppercase;">${escape(kicker)}</span>
                </td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td class="login-mail-card" style="background-color:#ffffff;border:1px solid #e5e6ef;border-radius:20px;box-shadow:0 10px 30px rgba(30,32,50,0.06);">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td height="5" style="height:5px;line-height:5px;font-size:0;border-radius:20px 20px 0 0;background-color:#5146a8;background-image:linear-gradient(90deg,#5146a8,#8d6bd0,#4b9b8c);">&nbsp;</td>
              </tr>
              <tr>
                <td class="login-mail-px login-mail-card-pad" style="padding:36px 40px 34px;">
                  <div class="login-mail-muted" style="font-family:${FONT};font-size:11px;font-weight:600;letter-spacing:0.12em;line-height:16px;text-transform:uppercase;padding-bottom:12px;color:#7b7e90;">Projects account</div>
                  <h1 class="login-mail-h1 login-mail-text" style="margin:0;padding:0;font-family:${FONT};font-size:30px;font-weight:700;letter-spacing:-0.03em;line-height:36px;color:#1b1c22;">${heading}</h1>
                  <p class="login-mail-text" style="margin:14px 0 0;font-family:${FONT};font-size:16px;line-height:25px;color:#454859;">${intro}</p>
                  ${codeBlock}
                  <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0 0;">
                    <tr>
                      <td align="center" bgcolor="#5146a8" style="border-radius:12px;background-color:#5146a8;background-image:linear-gradient(135deg,#5146a8,#6f5bc4);box-shadow:0 6px 16px rgba(81,70,168,0.24);">
                        <a class="login-mail-button" href="${link}" target="_blank" rel="noopener" style="display:inline-block;padding:14px 24px;border-radius:12px;font-family:${FONT};font-size:15px;font-weight:600;letter-spacing:-0.01em;line-height:20px;color:#ffffff;text-decoration:none;">${escape(cta)} &rarr;</a>
                      </td>
                    </tr>
                  </table>
                  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0 0;">
                    <tr>
                      <td class="login-mail-fallback" style="padding:14px 16px;border-radius:12px;background-color:#f7f7fb;border:1px solid #ececf4;">
                        <div class="login-mail-muted" style="font-family:${FONT};font-size:11px;font-weight:600;letter-spacing:0.08em;line-height:16px;text-transform:uppercase;padding-bottom:5px;color:#7b7e90;">Or open this link</div>
                        <a class="login-mail-link" href="${link}" target="_blank" rel="noopener" style="font-family:${FONT};font-size:12px;line-height:18px;color:#5146a8;word-break:break-all;text-decoration:underline;">${link}</a>
                      </td>
                    </tr>
                  </table>
                  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 0;">
                    <tr>
                      <td class="login-mail-divider" style="padding:18px 0 0;border-top:1px solid #ececf4;">
                        <p class="login-mail-muted" style="margin:0;font-family:${FONT};font-size:13px;line-height:20px;color:#6f7284;">${note}</p>
                      </td>
                    </tr>
                  </table>
                </td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td style="padding:20px 6px 0;text-align:center;" class="login-mail-px">
            <p class="login-mail-muted" style="margin:0;font-family:${FONT};font-size:12px;line-height:19px;color:#7b7e90;">${escape(footer)}</p>
            <p class="login-mail-muted" style="margin:4px 0 0;font-family:${FONT};font-size:11px;line-height:17px;color:#9a9dac;">This is a transactional service email from Projects.</p>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}

export function signInMessage(env: LinkMailEnv, email: string, url: string, code: string): Outgoing {
  const href = landing(env, url);
  if (!/^#magic=[A-Za-z]{32}(&next=[^#\s]{1,400})?$/.test(new URL(href).hash)) throw new Error("not a sign-in link");
  if (!/^\d{6}$/.test(code)) throw new Error("not a sign-in code");
  const text = [
    "Sign in to Projects",
    "",
    "Use this one-time link to sign in to Projects. It expires in 15 minutes:",
    href,
    "",
    "Or enter this code on the sign-in page:",
    code,
    "",
    "The link and code each work once and expire in 15 minutes. If you did not ask for them, ignore this email.",
    "",
    `Projects · ${SITE_HOST}`,
  ].join("\n");
  return {
    to: recipient(email),
    from: { email: env.FROM, name: SITE_NAME },
    subject: "Your Projects sign-in link and code",
    text,
    html: renderHtml({
      preheader: "Use your one-time Projects sign-in link or 6-digit code. It expires in 15 minutes.",
      kicker: "Sign-in",
      heading: "Sign in to Projects",
      intro: "Click the button below, or enter the 6-digit code on the sign-in page to continue to your workspace. Each is unique to you, works once and expires in 15 minutes.",
      href,
      cta: "Sign in to Projects",
      code,
      note: "If you did not ask for this link or code, ignore this email. Nobody can sign in without them.",
      footer: "Projects · One calm place for tickets, blockers and agents.",
    }),
    headers: TRANSACTIONAL_HEADERS,
    ...(env.REPLY_TO ? { replyTo: { email: env.REPLY_TO, name: SITE_NAME } } : {}),
  };
}

export function inviteMessage(env: LinkMailEnv, email: string, account: string, url: string): Outgoing {
  const href = landing(env, url);
  if (new URL(href).hash) throw new Error("invitations carry no token");
  const name = account.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 100) || "Projects";
  const text = [
    `You have been invited to ${name} on Projects.`,
    "",
    `Open ${href}`,
    `Sign in with ${email.trim().toLowerCase()} to accept. The invitation expires in 7 days.`,
    "",
    "If you were not expecting this invitation, you can ignore this email.",
    "",
    `Projects · ${SITE_HOST}`,
  ].join("\n");
  return {
    to: recipient(email),
    from: { email: env.FROM, name: SITE_NAME },
    subject: `Invitation to ${name} on Projects`,
    text,
    html: renderHtml({
      preheader: `You have been invited to ${name} on Projects. Open the invitation before it expires in 7 days.`,
      kicker: "Invitation",
      heading: `You're invited to <span style="color:#5146a8;">${escape(name)}</span>`,
      intro: `A workspace on Projects has invited you to collaborate. Sign in with <strong>${escape(email.trim().toLowerCase())}</strong> to accept.`,
      href,
      cta: "Open Projects",
      note: "This invitation expires in 7 days. If you were not expecting it, you can ignore this email.",
      footer: "Projects · One calm place for tickets, blockers and agents.",
    }),
    headers: TRANSACTIONAL_HEADERS,
    ...(env.REPLY_TO ? { replyTo: { email: env.REPLY_TO, name: SITE_NAME } } : {}),
  };
}

/** The Resend request body for one fixed message. */
export function resendBody(mail: Outgoing) {
  return {
    from: `${mail.from.name} <${mail.from.email}>`,
    to: [mail.to],
    subject: mail.subject,
    text: mail.text,
    html: mail.html,
    ...(mail.replyTo ? { reply_to: `${mail.replyTo.name} <${mail.replyTo.email}>` } : {}),
    ...(mail.headers ? { headers: mail.headers } : {}),
  };
}

/**
 * Send one message through Resend with the mail Worker's own key. Never logs
 * or returns the recipient, the link or Resend's response body.
 */
export async function sendWithResend(key: string | undefined, mail: Outgoing, send: typeof fetch = fetch): Promise<void> {
  if (!key) throw new Error("mail unavailable");
  const response = await send("https://api.resend.com/emails", {
    method: "POST", signal: AbortSignal.timeout(10_000),
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify(resendBody(mail)),
  });
  if (!response.ok) throw new Error(`mail provider refused (${response.status})`);
}
