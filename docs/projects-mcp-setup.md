# Connect a client to Projects MCP

The read-only pilot must be enabled by the operator before any client can read Projects. Use a dedicated, scoped Projects MCP credential issued for the intended agent and allowed spaces. An admin token, personal GitHub token, account session or client-supplied agent name is not an MCP credential. This setup does not grant access, change scheduled pickup, or start a background process.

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
