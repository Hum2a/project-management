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
    }
  ]
} satisfies { tools: Tool[] };

export const PROJECTS_MCP_TOOLS = contract.tools;
