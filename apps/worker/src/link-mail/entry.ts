import { WorkerEntrypoint } from "cloudflare:workers";
import { inviteMessage, sendWithResend, signInMessage, type LinkMailEnv } from "./message.ts";

/**
 * `projects-link-mail`: a service-binding-only Worker (no routes, no workers.dev,
 * no preview URLs) exposed to the main Worker as LINK_MAIL.
 * Sends only these two fixed templates, through Resend, with its own key
 * (SIGNIN_RESEND_API_KEY, a secret on this Worker only, never the digest key).
 * Never logs recipients, URLs or message bodies. See wrangler.link-mail.jsonc.
 */
interface Env extends LinkMailEnv {
  SIGNIN_RESEND_API_KEY?: string;
}

export default class LinkMail extends WorkerEntrypoint<Env> {
  async fetch() { return new Response(null, { status: 404 }); }
  async link(email: string, url: string) {
    await sendWithResend(this.env.SIGNIN_RESEND_API_KEY, signInMessage(this.env, email, url));
  }
  async invite(email: string, account: string, url: string) {
    await sendWithResend(this.env.SIGNIN_RESEND_API_KEY, inviteMessage(this.env, email, account, url));
  }
}
