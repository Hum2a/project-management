import { WorkerEntrypoint } from "cloudflare:workers";
import { inviteMessage, signInMessage, type LinkMailEnv, type Outgoing } from "./message.ts";

/**
 * `projects-link-mail`: a service-binding-only Worker (no routes, no workers.dev,
 * no preview URLs) exposed to the main Worker as PRIVATE_LINK_MAIL.
 * Sends only these two fixed templates; nothing else can be mailed through it.
 * Never logs recipients, URLs or message bodies. See wrangler.link-mail.jsonc.
 */
interface Env extends LinkMailEnv {
  EMAIL: { send(message: Outgoing): Promise<{ messageId: string }> };
}

export default class LinkMail extends WorkerEntrypoint<Env> {
  async fetch() { return new Response(null, { status: 404 }); }
  async link(email: string, url: string) { await this.env.EMAIL.send(signInMessage(this.env, email, url)); }
  async invite(email: string, account: string, url: string) {
    await this.env.EMAIL.send(inviteMessage(this.env, email, account, url));
  }
}
