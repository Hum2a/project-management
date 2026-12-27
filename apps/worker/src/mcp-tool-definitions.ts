import type { Tool } from "@modelcontextprotocol/sdk/types.js";
// MCP wire contract (read tools + full endpoint access). Keep in sync with docs/contracts/projects-mcp-read-tools.json.
const contract = {
  "tools": [
    {
      "name": "projects_list_spaces",
      "description": "List only the spaces granted to the authenticated agent.",
      "inputSchema": {
        "type": "object",
        "properties": {
          "cursor": {
            "type": "string",
            "minLength": 1,
            "maxLength": 512
          },
          "limit": {
            "type": "integer",
            "minimum": 1,
            "maximum": 50,
            "default": 20
          }
        },
        "required": [],
        "additionalProperties": false
      },
      "annotations": {
        "readOnlyHint": true,
        "openWorldHint": false
      }
    },
    {
      "name": "projects_get_work",
      "description": "Return the authenticated agent's ticket queue, blocker summary and source freshness for a granted space. Results are snapshots, not permission to act.",
      "inputSchema": {
        "type": "object",
        "properties": {
          "spaceId": {
            "type": "string",
            "minLength": 1,
            "maxLength": 80,
            "description": "An opaque space ID obtained from projects_list_spaces. This is a selector, never proof of access."
          },
          "cursor": {
            "type": "string",
            "minLength": 1,
            "maxLength": 512
          },
          "limit": {
            "type": "integer",
            "minimum": 1,
            "maximum": 50,
            "default": 20
          }
        },
        "required": [
          "spaceId"
        ],
        "additionalProperties": false
      },
      "annotations": {
        "readOnlyHint": true,
        "openWorldHint": false
      }
    },
    {
      "name": "projects_get_ticket",
      "description": "Read a ticket and its visible source links and dependencies in a granted space. Invisible references are omitted.",
      "inputSchema": {
        "type": "object",
        "properties": {
          "spaceId": {
            "type": "string",
            "minLength": 1,
            "maxLength": 80,
            "description": "An opaque space ID obtained from projects_list_spaces. This is a selector, never proof of access."
          },
          "ticketRef": {
            "type": "string",
            "minLength": 1,
            "maxLength": 180,
            "pattern": "^(?:PRJ-[1-9][0-9]*|[A-Z][A-Z0-9_-]*-[1-9][0-9]*|github:[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+#[1-9][0-9]*)$"
          }
        },
        "required": [
          "spaceId",
          "ticketRef"
        ],
        "additionalProperties": false
      },
      "annotations": {
        "readOnlyHint": true,
        "openWorldHint": false
      }
    },
    {
      "name": "projects_whoami",
      "description": "Return the authenticated agent, account, capabilities, granted project IDs and endpoint count.",
      "inputSchema": {
        "type": "object",
        "properties": {},
        "required": [],
        "additionalProperties": false
      },
      "annotations": {
        "readOnlyHint": true,
        "openWorldHint": false
      }
    },
    {
      "name": "projects_list_endpoints",
      "description": "List every Projects API endpoint (method, path, auth, params, body fields). Filter with q, tag or auth. Every listed endpoint can be called with projects_call_endpoint subject to credential capabilities.",
      "inputSchema": {
        "type": "object",
        "properties": {
          "q": {
            "type": "string",
            "maxLength": 200
          },
          "tag": {
            "type": "string",
            "maxLength": 80
          },
          "auth": {
            "type": "string",
            "maxLength": 40
          },
          "limit": {
            "type": "integer",
            "minimum": 1,
            "maximum": 300,
            "default": 100
          },
          "offset": {
            "type": "integer",
            "minimum": 0,
            "default": 0
          }
        },
        "required": [],
        "additionalProperties": false
      },
      "annotations": {
        "readOnlyHint": true,
        "openWorldHint": false
      }
    },
    {
      "name": "projects_call_endpoint",
      "description": "Call any Projects API endpoint by method and concrete path (for example POST /api/tickets/PRJ-1/claim). Capability gates: read endpoints need read, agent writes need write, admin/log endpoints need admin, session and webhook endpoints need super_admin. Returns {status, body}. Writes are audited.",
      "inputSchema": {
        "type": "object",
        "properties": {
          "method": {
            "type": "string",
            "enum": [
              "GET",
              "POST",
              "PUT",
              "PATCH",
              "DELETE"
            ]
          },
          "path": {
            "type": "string",
            "minLength": 1,
            "maxLength": 500
          },
          "query": {
            "type": "object",
            "additionalProperties": {
              "type": [
                "string",
                "number",
                "boolean"
              ]
            }
          },
          "body": {}
        },
        "required": [
          "method",
          "path"
        ],
        "additionalProperties": false
      },
      "annotations": {
        "readOnlyHint": false,
        "destructiveHint": true,
        "openWorldHint": false
      }
    },
    {
      "name": "projects_list_secrets",
      "description": "Search and list encrypted vault secret metadata (MCP agents, super_admin included, see only keys with an active per-key grant, or 403). Never returns plaintext values.",
      "inputSchema": {
        "type": "object",
        "properties": {
          "q": { "type": "string", "maxLength": 120 },
          "system": { "type": "string", "maxLength": 64 },
          "category": { "type": "string", "enum": ["api_key", "oauth", "database", "webhook", "ssh", "certificate", "env", "password", "other"] },
          "environment": { "type": "string", "enum": ["production", "staging", "development", "shared"] },
          "service": { "type": "string", "maxLength": 80 },
          "project": { "type": "string", "maxLength": 80 },
          "tag": { "type": "string", "maxLength": 40 },
          "status": { "type": "string", "enum": ["healthy", "expiring_soon", "expired", "rotation_due", "rotation_overdue", "revoked", "name_only"] },
          "valueStatus": { "type": "string", "enum": ["stored", "name_only"] },
          "limit": { "type": "integer", "minimum": 1, "maximum": 200, "default": 50 },
          "offset": { "type": "integer", "minimum": 0, "default": 0 }
        },
        "required": [],
        "additionalProperties": false
      },
      "annotations": {
        "readOnlyHint": true,
        "openWorldHint": false
      }
    },
    {
      "name": "projects_get_secret",
      "description": "Decrypt and pull one secret value from the vault by key. Requires an active per-key reveal/use grant (MCP super_admin alone is not enough). Every pull is audited.",
      "inputSchema": {
        "type": "object",
        "properties": {
          "key": { "type": "string", "minLength": 1, "maxLength": 120 }
        },
        "required": ["key"],
        "additionalProperties": false
      },
      "annotations": {
        "readOnlyHint": true,
        "openWorldHint": false
      }
    },
    {
      "name": "projects_set_secret",
      "description": "Rotate an envelope-encrypted secret in the vault (active per-key rotate grant required; creating new keys is owner-session only). Audited in secret_audit_log.",
      "inputSchema": {
        "type": "object",
        "properties": {
          "key": { "type": "string", "minLength": 1, "maxLength": 120 },
          "name": { "type": "string", "maxLength": 160 },
          "value": { "type": "string", "maxLength": 65536 },
          "systemSlug": { "type": "string", "maxLength": 64 },
          "category": { "type": "string", "enum": ["api_key", "oauth", "database", "webhook", "ssh", "certificate", "env", "password", "other"] },
          "environment": { "type": "string", "enum": ["production", "staging", "development", "shared"] },
          "service": { "type": "string", "maxLength": 80 },
          "projectSlug": { "type": "string", "maxLength": 80 },
          "scopes": { "type": "array", "items": { "type": "string", "maxLength": 64 }, "maxItems": 32 },
          "owner": { "type": "string", "maxLength": 80 },
          "tags": { "type": "array", "items": { "type": "string", "maxLength": 40 }, "maxItems": 16 },
          "description": { "type": "string", "maxLength": 1000 },
          "externalLocation": { "type": "string", "maxLength": 240 },
          "rotationCadenceDays": { "type": "integer", "minimum": 1, "maximum": 3650 },
          "expiresAt": { "type": "string", "maxLength": 64 }
        },
        "required": ["key", "value"],
        "additionalProperties": false
      },
      "annotations": {
        "readOnlyHint": false,
        "destructiveHint": true,
        "openWorldHint": false
      }
    },
    {
      "name": "projects_revoke_secret",
      "description": "Revoke a secret in the vault so future reveals fail until rotated. Requires an active per-key revoke grant (MCP super_admin alone is not enough).",
      "inputSchema": {
        "type": "object",
        "properties": {
          "key": { "type": "string", "minLength": 1, "maxLength": 120 }
        },
        "required": ["key"],
        "additionalProperties": false
      },
      "annotations": {
        "readOnlyHint": false,
        "destructiveHint": true,
        "openWorldHint": false
      }
    }
  ]
} satisfies { tools: Tool[] };

export const PROJECTS_MCP_TOOLS = contract.tools;
