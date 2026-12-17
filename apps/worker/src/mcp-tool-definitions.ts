import type { Tool } from "@modelcontextprotocol/sdk/types.js";
// The initial read-only wire contract. Keep in sync with docs/contracts/projects-mcp-read-tools.json.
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
    }
  ]
} satisfies { tools: Tool[] };

export const PROJECTS_MCP_TOOLS = contract.tools;
