import { expect, test, type Route } from "@playwright/test";
import { readFileSync, readdirSync } from "node:fs";
import { parseAst } from "vite";
import { fulfillApi } from "./api-fixture";
import { seededReads } from "./seeded-reads";

const seeded = new Set(Object.values(seededReads).flat());
// Explicit actions only. Never replay writes while inventorying view code.
const actions = new Set([
  "POST /api/ask", "POST /api/board/read", "POST /api/dialog", "POST /api/digest/preview",
  "POST /api/desk/actions", "POST /api/desk/actions/approve-all", "POST /api/desk/actions/undo", "POST /api/desk/quick-submit",
  "POST /api/swarm/assign", "POST /api/health-checks/run",
  "POST /api/content", "PATCH /api/content/:id", "POST /api/content/:id/stage", "POST /api/content/:id/generation-approval", "POST /api/content/:id/archive",
  "POST /api/content/:id/restore", "POST /api/content/:id/duplicate", "PUT /api/content/:id/targets", "POST /api/content/:id/links",
  "DELETE /api/content/:id/links/:id", "POST /api/content/:id/publish-check",
  "POST /api/content/platform-accounts", "PATCH /api/content/platform-accounts/:id",
  "POST /api/content/library", "PATCH /api/content/library/:id", "POST /api/content/library/:id/current", "POST /api/content/library/:id/final",
  "POST /api/content/library/:id/archive", "POST /api/content/library/:id/restore", "POST /api/content/collections", "PUT /api/content/collections/:id/assets",
  "POST /api/content/library/:id/review", "POST /api/content/library/:id/choose",
  "PUT /api/content/:id/checks", "POST /api/content/:id/approvals", "POST /api/content/:id/approvals/:id/revoke", "POST /api/content/rights",
  "PUT /api/content/:id/captions/:id", "POST /api/content/:id/publish",
  "PUT /api/content/:id/targets/:id/plan", "POST /api/content/series", "POST /api/content/campaigns", "PUT /api/content/campaigns/:id/items",
  "POST /api/content/templates", "POST /api/content/templates/:id/use",
  "POST /api/content/prompts", "PATCH /api/content/prompts/:id", "POST /api/content/providers", "PATCH /api/content/providers/:id", "POST /api/content/costs", "PUT /api/content/:id/metrics/:id",
  "POST /api/content/characters", "PATCH /api/content/characters/:id", "PUT /api/content/characters/:id/references", "POST /api/content/characters/:id/archive", "POST /api/content/characters/:id/restore",
  "POST /api/account/mcp-credentials", "POST /api/account/mcp-credentials/:id/reveal",
  "POST /api/account/mcp-credentials/:id/rotate", "PATCH /api/account/mcp-credentials/:id",
  "DELETE /api/account/mcp-credentials/:id",
  "POST /api/account/mcp-credentials/legacy/convert", "POST /api/account/mcp-credentials/grant-all-access",
  "POST /api/links", "DELETE /api/links", "POST /api/pings", "POST /api/pings/read",
  "POST /api/repo-maps", "POST /api/saved-views/starters", "POST /api/sources/:id/sync",
  "POST /api/tickets/:id/comments",
  "POST /api/categories", "PATCH /api/categories/:id", "PUT /api/categories/:id/permissions",
  "POST /api/categories/:id/projects", "POST /api/categories/reorder", "POST /api/categories/bulk",
  "POST /api/categories/assign",
  "DELETE /api/categories/:id",
]);

type AstNode = { type?: string; start?: number; end?: number; [key: string]: unknown };

function walk(node: unknown, visit: (node: AstNode) => void) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) walk(item, visit);
    return;
  }
  const ast = node as AstNode;
  if (typeof ast.type === "string") visit(ast);
  for (const value of Object.values(ast)) walk(value, visit);
}

function stringLiteralLike(node: AstNode): string | null {
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  if (node.type === "TemplateLiteral" && ((node.expressions as AstNode[]).length === 0)) {
    const quasi = (node.quasis as Array<{ value: { cooked?: string; raw: string } }>)[0]!;
    return quasi.value.cooked ?? quasi.value.raw;
  }
  return null;
}

function calls(code: string, file: string) {
  const source = parseAst(code, { lang: file.endsWith(".tsx") ? "tsx" : "ts" } as never);
  const textOf = (node: AstNode) =>
    typeof node.start === "number" && typeof node.end === "number" ? code.slice(node.start, node.end) : "";
  const variables = new Map<string, AstNode>();
  const paths = new Set<string>();
  function resolve(expr: AstNode, depth = 0): string[] {
    if (depth > 8) throw Error("Unresolved API path in " + file);
    if (expr.type === "Literal" && expr.value === null) return [];
    const literal = stringLiteralLike(expr);
    if (literal !== null) return [literal.split("?")[0]!];
    if (expr.type === "ConditionalExpression") {
      return [expr.consequent as AstNode, expr.alternate as AstNode].flatMap(e => resolve(e, depth + 1));
    }
    if (expr.type === "Identifier" && variables.has(expr.name as string)) {
      return resolve(variables.get(expr.name as string)!, depth + 1);
    }
    if (expr.type === "CallExpression" && textOf(expr.callee as AstNode) === "withSource") {
      return resolve((expr.arguments as AstNode[])[0]!, depth + 1);
    }
    if (expr.type === "TemplateLiteral") {
      const quasis = expr.quasis as Array<{ value: { cooked?: string; raw: string } }>;
      const expressions = expr.expressions as AstNode[];
      const head = quasis[0]!.value.cooked ?? quasis[0]!.value.raw;
      const firstTail = quasis[1]!.value.cooked ?? quasis[1]!.value.raw;
      // The dialog cursor appends a query parameter to the existing list URL.
      if (head === "" && firstTail.startsWith("&cursor=")) return resolve(expressions[0]!, depth + 1);
      let path = head;
      for (let i = 0; i < expressions.length; i++) {
        if (path.includes("?")) break;
        if (path.endsWith("/")) path += ":id";
        else {
          const suffix = expressions[i]!;
          const queryText = (node: AstNode) => {
            if (node.type === "TemplateLiteral") {
              const q = (node.quasis as Array<{ value: { cooked?: string; raw: string } }>)[0]!;
              return q.value.cooked ?? q.value.raw;
            }
            return stringLiteralLike(node) ?? "";
          };
          const optionalQuery = suffix.type === "ConditionalExpression"
            && queryText(suffix.consequent as AstNode).startsWith("?")
            && (suffix.alternate as AstNode).type === "Literal"
            && typeof (suffix.alternate as AstNode).value === "string"
            && !((suffix.alternate as AstNode).value as string);
          const scopeQuery = suffix.type === "Identifier"
            && textOf(variables.get(suffix.name as string) ?? {}).startsWith("scopeQuery(");
          if (!optionalQuery && !scopeQuery) throw Error("Unresolved API suffix in " + file + ": " + textOf(expr));
        }
        path += quasis[i + 1]!.value.cooked ?? quasis[i + 1]!.value.raw;
      }
      return [path.split("?")[0]!];
    }
    throw Error("Unresolved API path in " + file + ": " + textOf(expr));
  }
  walk(source, (node) => {
    if (node.type === "VariableDeclarator" && node.init && (node.id as AstNode).type === "Identifier") {
      variables.set((node.id as AstNode).name as string, node.init as AstNode);
    }
    if (node.type === "CallExpression" && file === "categories.tsx" && textOf(node.callee as AstNode) === "post") {
      // The view's post(path, body, method?) helper wraps api(); inventory
      // its call sites (literal paths) instead of the helper body.
      const [url, , methodArg] = node.arguments as AstNode[];
      const method = methodArg && methodArg.type === "Literal" && typeof methodArg.value === "string" ? methodArg.value : "POST";
      for (const path of resolve(url!)) paths.add(method + " " + path);
    }
    if (node.type === "CallExpression" && ["api", "useApi", "useSourcedApi"].includes(textOf(node.callee as AstNode))
      && !(file === "categories.tsx" && textOf((node.arguments as AstNode[])[0] ?? {}) === "path")) {
      const [url, init] = node.arguments as AstNode[];
      let methods = ["GET"];
      if (init) {
        if (init.type !== "ObjectExpression") throw Error("Unresolved API options in " + file);
        const propName = (prop: AstNode) => {
          if (prop.type !== "Property") return "";
          const key = prop.key as AstNode;
          return key.type === "Identifier" ? (key.name as string) : key.type === "Literal" ? String(key.value) : "";
        };
        const method = (init.properties as AstNode[]).find(prop => propName(prop) === "method");
        if (!method) methods = ["GET"]; // hook options such as { keepPrevious: true }
        else if (method.type === "Property" && !method.shorthand && (method.value as AstNode).type === "Literal" && typeof (method.value as AstNode).value === "string") {
          methods = [(method.value as AstNode).value as string];
        } else if (method.type === "Property" && method.shorthand && file === "issue.tsx") methods = ["POST", "DELETE"];
        else if (method.type === "Property" && method.shorthand && file === "categories.tsx") methods = ["POST", "PATCH", "PUT"];
        else throw Error("Unresolved API method in " + file);
      }
      for (const path of resolve(url!)) for (const method of methods) paths.add(method + " " + path);
    }
  });
  return paths;
}

async function missing(paths: Set<string>) {
  const gaps: string[] = [];
  for (const call of paths) {
    const [method, path] = call.split(" ");
    if (actions.has(call) || (method === "GET" && seeded.has(path!))) continue;
    let status = 0;
    if (method === "GET") {
      // Probe the actual handler offline, including its unmocked 404 fallback.
      await fulfillApi({
        request: () => ({ url: () => "http://localhost" + path, method: () => method, headers: () => ({}) }),
        fulfill: async (options: {status: number}) => { status = options.status; },
      } as Route);
    }
    if (status !== 200) gaps.push(call);
  }
  return gaps;
}

test("every view API helper call has a fixture or an explicit Worker or action contract", async () => {
  const views = new URL("../src/views/", import.meta.url);
  const files = readdirSync(views, {recursive:true, encoding:"utf8"}).filter(name => /\.tsx?$/.test(name) && !name.includes(".test."));
  const inventory = new Set<string>();
  for (const file of [...files, "../lib/insights.ts"]) {
    for (const call of calls(readFileSync(new URL(file, views), "utf8"), file)) inventory.add(call);
  }
  expect([...inventory]).toEqual(expect.arrayContaining(["GET /api/dialog", "GET /api/search", "GET /api/issues/:id", "POST /api/pings"]));
  expect(await missing(inventory)).toEqual([]);
});

test("new paths, detail suffixes, writes and unresolved expressions cannot silently pass", async () => {
  const drift = calls('useApi("/api/unknown"); useSourcedApi(`/api/projects/${id}/extra`); api("/api/overview", {method:"POST"})', "new.tsx");
  expect(await missing(drift)).toEqual(["GET /api/unknown", "GET /api/projects/:id/extra", "POST /api/overview"]);
  expect(() => calls("useApi(buildPath())", "new.tsx")).toThrow("Unresolved API path");
});
