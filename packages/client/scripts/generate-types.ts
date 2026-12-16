#!/usr/bin/env node
/**
 * Generates src/types.generated.ts from the OpenAPI component schemas in
 * @pm/core (packages/core/src/api-schemas.ts), so the client's types are the
 * same document `/api/openapi.json` serves. A test fails when the committed
 * file differs from this output.
 *
 *   npm run generate -w @pm/client
 */
import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { API_SCHEMAS, type JsonSchema } from "@pm/core";

/** Schema names that would shadow a global or read badly as a type name. */
const RENAMES: Record<string, string> = { Error: "ErrorEnvelope" };

const typeName = (schema: string): string => RENAMES[schema] ?? schema;
const quote = (value: unknown): string => JSON.stringify(value);
const key = (name: string): string => (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) ? name : quote(name));

function comment(description: unknown, indent: string): string {
  if (typeof description !== "string" || !description) return "";
  const text = description.replace(/\*\//g, "*\\/").replace(/\s*\n\s*/g, " ").trim();
  return `${indent}/** ${text} */\n`;
}

function render(schema: JsonSchema, indent: string): string {
  if (typeof schema.$ref === "string") return typeName(schema.$ref.replace("#/components/schemas/", ""));
  if (Array.isArray(schema.allOf)) return (schema.allOf as JsonSchema[]).map((part) => render(part, indent)).join(" & ");
  if (Array.isArray(schema.oneOf)) return (schema.oneOf as JsonSchema[]).map((part) => render(part, indent)).join(" | ");

  const types = Array.isArray(schema.type) ? (schema.type as string[]) : schema.type ? [schema.type as string] : [];
  if (types.length === 0) return "unknown";

  const rendered = types.map((type) => {
    if (type === "null") return "null";
    if (type === "string") return Array.isArray(schema.enum) ? (schema.enum as unknown[]).filter((v) => v !== null).map(quote).join(" | ") : "string";
    if (type === "integer" || type === "number") return "number";
    if (type === "boolean") return "boolean";
    if (type === "array") {
      const inner = schema.items ? render(schema.items as JsonSchema, indent) : "unknown";
      return /[|&]/.test(inner) ? `Array<${inner}>` : `${inner}[]`;
    }
    if (type === "object") {
      const properties = schema.properties as Record<string, JsonSchema> | undefined;
      if (!properties) {
        const extra = schema.additionalProperties as JsonSchema | undefined;
        return `Record<string, ${extra ? render(extra, indent) : "unknown"}>`;
      }
      const required = new Set((schema.required ?? []) as string[]);
      const inner = `${indent}  `;
      const lines = Object.entries(properties).map(
        ([name, property]) => `${comment(property.description, inner)}${inner}${key(name)}${required.has(name) ? "" : "?"}: ${render(property, inner)};`,
      );
      const extra = schema.additionalProperties && typeof schema.additionalProperties === "object" ? `\n${inner}[key: string]: unknown;` : "";
      return `{\n${lines.join("\n")}${extra}\n${indent}}`;
    }
    return "unknown";
  });
  return [...new Set(rendered)].join(" | ");
}

export function generateTypes(schemas: Record<string, JsonSchema> = API_SCHEMAS): string {
  const out = [
    "// GENERATED FILE. Do not edit by hand.",
    "// Source: packages/core/src/api-schemas.ts (the same schemas /api/openapi.json serves).",
    "// Regenerate: npm run generate -w @pm/client",
    "",
  ];
  for (const [name, schema] of Object.entries(schemas)) {
    out.push(comment(schema.description, "").trimEnd());
    out.push(`export type ${typeName(name)} = ${render(schema, "")};`);
    out.push("");
  }
  out.push("/** Schema name (as used in the OpenAPI document and the operation table) to its type. */");
  out.push("export interface SchemaMap {");
  for (const name of Object.keys(schemas)) out.push(`  ${key(name)}: ${typeName(name)};`);
  out.push("}");
  return out.filter((line, index, all) => !(line === "" && all[index - 1] === "" )).join("\n").replace(/\n{3,}/g, "\n\n") + "\n";
}

const target = resolve(dirname(fileURLToPath(import.meta.url)), "../src/types.generated.ts");

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const text = generateTypes();
  writeFileSync(target, text);
  console.log(`wrote ${target} (${text.split("\n").length} lines)`);
}
