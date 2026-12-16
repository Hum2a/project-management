/**
 * Minimal JSON Schema validator for the subset of OpenAPI 3.1 used by
 * `api-schemas.ts` (type, enum, properties, required, items, oneOf, allOf,
 * additionalProperties, $ref into #/components/schemas). It exists so the
 * contract tests can prove every documented example matches its schema
 * without adding a dependency. It is not a general-purpose validator.
 */

import type { JsonSchema } from "./api-schemas.ts";

type Schemas = Record<string, JsonSchema>;

function typeOf(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number";
  return typeof value;
}

function typeMatches(expected: string, actual: string): boolean {
  return expected === actual || (expected === "number" && actual === "integer");
}

/** Resolve `#/components/schemas/<Name>`; throws on a broken reference. */
export function resolveSchemaRef(ref: string, schemas: Schemas): JsonSchema {
  const prefix = "#/components/schemas/";
  if (!ref.startsWith(prefix)) throw new Error(`unsupported $ref ${ref}`);
  const schema = schemas[ref.slice(prefix.length)];
  if (!schema) throw new Error(`broken $ref ${ref}`);
  return schema;
}

/** Returns a list of human-readable problems; empty means the value matches. */
export function validateJson(value: unknown, schema: JsonSchema, schemas: Schemas, path = "$"): string[] {
  if (typeof schema.$ref === "string") return validateJson(value, resolveSchemaRef(schema.$ref, schemas), schemas, path);
  const errors: string[] = [];

  if (Array.isArray(schema.allOf)) {
    for (const part of schema.allOf as JsonSchema[]) errors.push(...validateJson(value, part, schemas, path));
  }
  if (Array.isArray(schema.oneOf)) {
    const matches = (schema.oneOf as JsonSchema[]).filter((part) => validateJson(value, part, schemas, path).length === 0);
    if (matches.length !== 1) errors.push(`${path}: expected exactly one oneOf branch to match, got ${matches.length}`);
  }

  const actual = typeOf(value);
  if (schema.type !== undefined) {
    const expected = Array.isArray(schema.type) ? (schema.type as string[]) : [schema.type as string];
    if (!expected.some((type) => typeMatches(type, actual))) {
      errors.push(`${path}: expected ${expected.join("|")}, got ${actual}`);
      return errors;
    }
  }
  if (Array.isArray(schema.enum) && !(schema.enum as unknown[]).includes(value)) {
    errors.push(`${path}: ${JSON.stringify(value)} is not one of ${JSON.stringify(schema.enum)}`);
  }

  if (actual === "object") {
    const record = value as Record<string, unknown>;
    const properties = (schema.properties ?? {}) as Record<string, JsonSchema>;
    for (const key of (schema.required ?? []) as string[]) {
      if (!(key in record)) errors.push(`${path}: missing required property "${key}"`);
    }
    for (const [key, child] of Object.entries(record)) {
      if (key in properties) errors.push(...validateJson(child, properties[key] as JsonSchema, schemas, `${path}.${key}`));
      else if (schema.additionalProperties && typeof schema.additionalProperties === "object") {
        errors.push(...validateJson(child, schema.additionalProperties as JsonSchema, schemas, `${path}.${key}`));
      }
    }
  }
  if (actual === "array" && schema.items) {
    (value as unknown[]).forEach((item, index) => {
      errors.push(...validateJson(item, schema.items as JsonSchema, schemas, `${path}[${index}]`));
    });
  }
  return errors;
}

/** Every `$ref` string found anywhere inside `node`. */
export function collectRefs(node: unknown, found: string[] = []): string[] {
  if (Array.isArray(node)) for (const item of node) collectRefs(item, found);
  else if (node && typeof node === "object") {
    for (const [key, child] of Object.entries(node)) {
      if (key === "$ref" && typeof child === "string") found.push(child);
      else collectRefs(child, found);
    }
  }
  return found;
}
