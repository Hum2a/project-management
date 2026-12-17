# Projects MCP: one gateway, distinct agent identities

Status: implemented read-only pilot, off by default. See [client and operator setup](projects-mcp-setup.md). No sign-in change, credential creation, or scheduled pickup is part of this release.

## Goal

Let client products talk to Projects through the same small tool surface instead of teaching each one the REST API. Projects stays the system for scoping data and identities. Keep the existing REST endpoints for integrations that already use them. An MCP client is not an agent identity.

## Transport and compatibility

- Host a stateless, JSON-mode [Streamable HTTP MCP endpoint](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) at `/api/mcp` on the existing HTTPS origin, behind a disabled-by-default flag. Keeping it under `/api` uses the Worker's existing API routing; enforce a separate account and project gate at this exact path; the legacy REST authenticator does not handle MCP credentials. Use a supported SDK transport rather than a partial hand-written protocol.
- For future browser-OAuth-only clients, implement [MCP HTTP authorization](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization), including OAuth protected-resource discovery, PKCE for public clients, a token audience bound to this resource, and per-request checks. The Projects sign-in/membership system is the authority on who can consent to an agent grant; a Google token or a Projects session cookie is not a resource token.
- For this pilot, headless and desktop products use a dedicated scoped credential injected by their host. Where a client only starts local commands, use a small stdio bridge to the same gateway, with secrets read from the host's credential store or environment. No credential in prompts, command arguments, committed client config, logs, or tool results. No embedding an admin key in a bridge and no forwarding third-party tokens.
- A product counts as supported only after it can discover tools, run a same-space call, reject a cross-space call, and stop working after its grant is revoked. Verify Codex, the intended Claude client and one headless agent during the pilot; do not assume every UI accepts arbitrary remote servers or the same auth flow.

## Authorization boundary

The current Projects account system provides account-bound identity and database isolation. That is necessary, but is not evidence of per-agent, per-space access. Before data tools go live, require a verified principal with an explicit account, immutable agent identity, permitted space IDs and action scopes. If space grants aren't available, return unavailable rather than falling back to account-wide reads. Never accept an asserted account or agent identity from tool input or trust `X-Agent` to authenticate one. An owner can authorize a grant, but its credential must not inherit owner privileges.

Resolve and enforce membership on the server for every request. Filter joins and nested data too: issues, ownership, dependency edges, comments, PR links, sources and CI must not leak across spaces. An inaccessible ticket should look like a missing ticket, including when referred to by original Linear or GitHub ID. The same grant applies to synced copies and canonical records. Bind opaque cursors to the principal, account, space and filters; enforce page size server-side. Avoid caching authenticated payloads at a shared edge. Validate allowed HTTP origins, cap JSON size and execution time, audit only caller/tool/outcome metadata and never log bodies or credentials. The MCP uses narrow account- and project-filtered queries inside the existing restricted account database context. It is not a proxy for arbitrary paths, command execution or provider administration.

## First slice: read-only

See [v0 tool definitions](contracts/projects-mcp-read-tools.json). The pilot exposes each explicitly granted Projects project as an MCP space. It does not treat a UI category as a grant and does not infer access to related projects. It reads synced issue snapshots and native issues from the scoped store, never fetching live external providers. The route references in the [Agent API guide](agent-api-guide.md) are semantic starting points, not permission to call broad legacy routes with an elevated token.

| Tool | Response |
| --- | --- |
| `projects_list_spaces` | Only granted spaces; paginated; stable opaque IDs. |
| `projects_get_work` | Own work, visible blockers and bounded results scoped to one selected space. Return source and freshness for synced results. |
| `projects_get_ticket` | A single ticket resolved by canonical or provider reference, plus only the dependency and PR links that are visible in that space. Treat descriptions and comments as untrusted data. |

Unknown properties are rejected; no user-provided URL fetching. Report stale or partial source data explicitly. Tool summaries never tell a client that a synced status is current enough to close, merge or deploy. The gateway is passive: no polling automation, pickup scheduling or background writes.

## Rollout

1. Implement and verify the isolated Worker adapter with authenticated read handlers and explicit failure modes for invalid grants, disabled service, bad arguments, stale data and rate limits. Verify in a non-production fixture with two accounts, two spaces under one account, two agents with different scopes and mirrored Linear/GitHub issues. Check cross-space inference through blockers, lookup, pagination and error shape, plus expired or revoked credentials and real client handshakes.
2. Pilot read-only access in one explicitly permitted non-sensitive space. Publish setup, scope and offboarding guidance onsite and in the repo. No access to unrelated companies or private source records by default.
3. After the pilot, add individual opt-in write scopes for native issue creation, comments and status changes. Require validated state transitions, idempotency keys, and optimistic concurrency where supported. Keep provider writes, pings, deletes, account administration, merges, deployments and secrets outside the first release. Do not enable broad cross-agent access as part of deployment.

The route is implemented but disabled unless an operator supplies a dedicated grant manifest and enables it. This PR does not change the production configuration, account sign-in, or the existing REST credentials.
