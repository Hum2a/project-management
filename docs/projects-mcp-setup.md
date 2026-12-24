# Connect a client to Projects MCP

MCP must be enabled by the operator (`MCP_ENABLED=true`). Use a dedicated
Projects MCP credential issued for the intended agent in Settings → MCP keys.
Per Humza's explicit direction (2026-12-20) this supersedes the read-only
pilot: credentials carry capabilities — `read`, `write`, `admin`,
`super_admin` (all on by default) — and MCP exposes every API endpoint.
Tools: `projects_list_spaces`, `projects_get_work`, `projects_get_ticket`
(granted-project queue reads), `projects_whoami`, `projects_list_endpoints`
(the full catalog), and `projects_call_endpoint` (call any endpoint by
method + concrete path; read endpoints need `read`, agent writes need
`write`, admin/log endpoints need `admin`, session/webhook endpoints need
`super_admin`; writes are audited in `account_audit`). An admin token, personal GitHub token, account session or client-supplied agent name is not an MCP credential. This setup does not grant access, change scheduled pickup, or start a background process.

When explicit scope provisioning is enabled separately (`MCP_EXPLICIT_SCOPES`),
the owner can classify a credential in Settings. `projects_whoami.scopeKind`
reports its effective kind. A project-list key may use only the fixed project
read tools (with Read); generic endpoint calls fail with 403. An explicit
account-wide key includes new projects but cannot act as a human session or
provider webhook. Legacy-unclassified credentials keep the historical generic
endpoint compatibility until the owner deliberately classifies or revokes
them. The historical project list is not a generic endpoint security boundary.
See [scope and rollout details](projects-mcp.md#explicit-scope-selection-staged).

The endpoint is `https://projects.humza.website/api/mcp`. If your client supports **Streamable HTTP with a securely stored bearer header**, point it there and configure that header using the client's credential store. Do not paste keys into chat or save them in project config. Interactive remote OAuth is not provided by this bridge. A client that requires browser OAuth and cannot launch a local MCP command cannot use this pilot.

## Stdio for Codex, Claude Desktop and headless clients

Use Node.js 22.12+ and a trusted checkout with the bridge. It converts line-delimited MCP on stdin/stdout to HTTPS requests. There are no external bridge dependencies. Supply `PROJECTS_MCP_TOKEN` through the environment of the client or a trusted launcher that retrieves it from the host's credential store. There is no `--token` argument. The bridge only connects to the exact production endpoint; redirects fail.

**Codex CLI or a Codex surface with local stdio support:** In your local config, use:

~~~toml
[mcp_servers.projects]
command = "node"
args = ["/absolute/path/project-management/scripts/projects-mcp-stdio.mjs"]
env_vars = ["PROJECTS_MCP_TOKEN"]
~~~

Export the value for the Codex process through your local credential setup. Check registration with `codex mcp list`. See the [Codex MCP setup](https://developers.openai.com/codex/mcp). Do not assume the same local file or token is accessible in a cloud task.

**Claude Desktop:** If your installation permits local MCP servers and the Desktop process can inherit the supplied environment variable, add this entry to its MCP configuration:

~~~json
{
  "mcpServers": {
    "projects": {
      "command": "node",
      "args": ["/absolute/path/project-management/scripts/projects-mcp-stdio.mjs"]
    }
  }
}
~~~

On Windows, use a JSON-escaped absolute path and configure an absolute Node executable path if needed. GUI apps do not always inherit credentials provisioned in a terminal. If your host cannot pass the token securely, use a trusted local launcher or stop; do not paste the value into the JSON. See [Claude Desktop local MCP](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop).

**Headless agents:** Run `node /absolute/path/project-management/scripts/projects-mcp-stdio.mjs` as an MCP subprocess with `PROJECTS_MCP_TOKEN` injected from the runner's secret storage. For a native Streamable HTTP client, use its secure bearer-header feature instead. Neither option asserts an agent or account via a request header.

## Verify before using

1. Initialize the connection and list tools. Ask for the agent's visible spaces, then its work within one space.
2. Attempt a same-account but ungranted space and an ungranted ticket reference using an isolated pilot fixture. Both must be denied without returning ticket data.
3. Verify revocation denies the next call, then provision a fresh credential if needed. Repeat on each client product before claiming it is supported.
4. Treat synced GitHub and Linear records as snapshots. An MCP lookup alone is not authorization to act.

Bridge regression command: `node --test scripts/projects-mcp-stdio.test.mjs`. For local development only, an HTTP listener on `127.0.0.1` or `[::1]` can use `PROJECTS_MCP_ALLOW_LOOPBACK=1` and `PROJECTS_MCP_URL=http://127.0.0.1:8787/api/mcp` with a disposable fixture credential. Never use a production credential with a local listener.


## Owner: issue and copy keys in the site

The account owner does not need the operator manifest for new keys. Sign in,
open **Settings → MCP keys** (`/settings/mcp`, also in the account menu and
command menu), pick the agent, tick the projects and capabilities (all
capabilities on by default), and **Issue key & copy**. The same page toggles
capabilities per key, edits label/expiry/project scope (**Edit key**),
grants all access per key, and issues/copies/revokes REST board tokens.
**Grant all access to all Grokbot keys** is an optional bulk button on the
same page: nothing changes until the owner taps it and confirms, then every
existing Grokbot key gets all capabilities, every project and no expiry. The key is stored encrypted, so **Copy key** on the
same page copies the existing key again later — no reset or rotation needed
just to retrieve it. Rotate and revoke are explicit buttons there, and the
project scope can be changed without rotating. This needs
`TOKEN_ENCRYPTION_KEY` set (same secret as copyable board tokens) and
`MCP_ENABLED=true` for keys to work.

Keys issued the old way, through the `MCP_READ_GRANTS` Worker secret below,
were stored as hashes only. The raw key was never kept, so it cannot be
shown or copied anywhere and they cannot be edited. The MCP keys page lists
those grants with **Convert to all-access key & copy**: one tap mints a
copyable DB key for the same agent with all capabilities and every project.
Update the agent's credential store with it, then remove the old grant from
the secret (it keeps working until then). The Grokbot bulk button converts
legacy Grokbot grants the same way and shows each new key to copy.

## Operator: enable a restricted pilot

First use a non-production instance with accounts enabled and a database runtime role that cannot bypass account row-level security. The default flag is off; no live tenant is enrolled by deploying the code alone.

Provide `MCP_READ_GRANTS` as a Worker secret and set `MCP_ENABLED=true` for the pilot instance only. Each manifest entry has exactly four fields:

| Field | Value |
| --- | --- |
| `tokenHash` | SHA-256 hex digest of the **entire** dedicated MCP credential. |
| `accountId` | Existing Projects account UUID. |
| `agent` | Canonical non-owner agent key (for example, `dot`). |
| `projectIds` | Exact project IDs in that account, not display names, slugs, category names, or wildcards. |

Generate a unique credential per agent installation using 32 cryptographically random bytes encoded as 64 lowercase hexadecimal digits after the `pm_mcp_` prefix. Keep the raw credential in secure client storage and record only its digest in the manifest. Do not use a hash from another credential type, copy private grants into examples, or log the manifest. A shared project grants its ticket metadata to that credential, so start with a dedicated pilot project. The work queue is narrower: it reports only tickets assigned to that agent. Revoking an entry and applying the revised secret invalidates subsequent requests to the updated Worker. Use one deployment to add a replacement and revoke the old credential when migrating a client.

### Share an approved project list across installations

For a larger rollout, keep a distinct dedicated credential per installation, and use the optional Worker secret `MCP_READ_PROJECT_SETS` to define named lists of exact IDs once. Each list belongs to one account and may contain up to 500 IDs, subject to Cloudflare's [5 KB per binding limit](https://developers.cloudflare.com/workers/platform/limits/#environment-variables). Inline lists retain their 100-ID limit.

In `MCP_READ_PROJECT_SETS`, use an object keyed by a short name, for example `{"personal-projects":{"accountId":"<account UUID>","projectIds":["<exact project ID>"]}}`. A grant in `MCP_READ_GRANTS` can then use `"projectSet":"personal-projects"` **instead of** `projectIds`. The grant still supplies its own `tokenHash`, `accountId` and `agent`. The account must match the set. No wildcard, category-based scope or automatic access to future projects is supported. Separate accounts and company approvals stay separate.

Create explicit lists for the projects each installation is authorised to read, check the serialized byte size of both bindings, and apply both bindings together in the same Worker version. If a list does not fit, do not truncate it or use a wildcard; review the rollout scope. Removing a grant revokes only that installation's credential. Changing a project's membership in a set affects every installation assigned to the set. Send raw credentials only through the intended host's secure credential store; MCP credentials cannot be replaced by dashboard agent API keys.

The tool endpoint intentionally has no generic REST/OpenAPI operations: clients discover the three JSON-RPC tools with `tools/list`. It does not support writes or browser-only OAuth in this pilot.
