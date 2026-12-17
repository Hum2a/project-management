import { expect, test, type Route } from "@playwright/test";
import { readFileSync, readdirSync } from "node:fs";
import ts from "typescript";
import { fulfillApi } from "./api-fixture";
import { seededReads } from "./seeded-reads";

const seeded = new Set(Object.values(seededReads).flat());
// Explicit actions only. Never replay writes while inventorying view code.
const actions = new Set([
  "POST /api/ask", "POST /api/board/read", "POST /api/dialog", "POST /api/digest/preview",
  "POST /api/links", "DELETE /api/links", "POST /api/pings", "POST /api/pings/read",
  "POST /api/repo-maps", "POST /api/saved-views/starters", "POST /api/sources/:id/sync",
  "POST /api/tickets/:id/comments",
  "POST /api/categories", "PATCH /api/categories/:id", "PUT /api/categories/:id/permissions",
  "POST /api/categories/:id/projects", "POST /api/categories/reorder", "POST /api/categories/bulk",
  "POST /api/categories/assign",
  "DELETE /api/categories/:id",
]);

function calls(code: string, file: string) {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const variables = new Map<string, ts.Expression>();
  const paths = new Set<string>();
  function resolve(expr: ts.Expression, depth = 0): string[] {
    if (depth > 8) throw Error("Unresolved API path in " + file);
    if (expr.kind === ts.SyntaxKind.NullKeyword) return [];
    if (ts.isStringLiteralLike(expr)) return [expr.text.split("?")[0]!];
    if (ts.isConditionalExpression(expr)) return [expr.whenTrue, expr.whenFalse].flatMap(e => resolve(e, depth + 1));
    if (ts.isIdentifier(expr) && variables.has(expr.text)) return resolve(variables.get(expr.text)!, depth + 1);
    if (ts.isCallExpression(expr) && expr.expression.getText() === "withSource") return resolve(expr.arguments[0]!, depth + 1);
    if (ts.isTemplateExpression(expr)) {
      // The dialog cursor appends a query parameter to the existing list URL.
      const first = expr.templateSpans[0]!;
      if (expr.head.text === "" && first.literal.text.startsWith("&cursor=")) return resolve(first.expression, depth + 1);
      let path = expr.head.text;
      for (const span of expr.templateSpans) {
        if (path.includes("?")) break;
        if (path.endsWith("/")) path += ":id";
        else {
          const suffix = span.expression;
          const queryText = (node: ts.Expression) => ts.isTemplateExpression(node) ? node.head.text
            : ts.isStringLiteralLike(node) ? node.text : "";
          const optionalQuery = ts.isConditionalExpression(suffix) && queryText(suffix.whenTrue).startsWith("?")
            && ts.isStringLiteral(suffix.whenFalse) && !suffix.whenFalse.text;
          const scopeQuery = ts.isIdentifier(suffix) && variables.get(suffix.text)?.getText().startsWith("scopeQuery(");
          if (!optionalQuery && !scopeQuery) throw Error("Unresolved API suffix in " + file + ": " + expr.getText());
        }
        path += span.literal.text;
      }
      return [path.split("?")[0]!];
    }
    throw Error("Unresolved API path in " + file + ": " + expr.getText());
  }
  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && node.initializer) variables.set(node.name.getText(), node.initializer);
    if (ts.isCallExpression(node) && file === "categories.tsx" && node.expression.getText() === "post") {
      // The view's post(path, body, method?) helper wraps api(); inventory
      // its call sites (literal paths) instead of the helper body.
      const [url, , methodArg] = node.arguments;
      const method = methodArg && ts.isStringLiteral(methodArg) ? methodArg.text : "POST";
      for (const path of resolve(url!)) paths.add(method + " " + path);
    }
    if (ts.isCallExpression(node) && ["api", "useApi", "useSourcedApi"].includes(node.expression.getText())
      && !(file === "categories.tsx" && node.arguments[0]?.getText() === "path")) {
      const [url, init] = node.arguments;
      let methods = ["GET"];
      if (init) {
        if (!ts.isObjectLiteralExpression(init)) throw Error("Unresolved API options in " + file);
        const method = init.properties.find(prop => prop.name?.getText() === "method");
        if (!method) methods = ["GET"]; // hook options such as { keepPrevious: true }
        else if (ts.isPropertyAssignment(method) && ts.isStringLiteral(method.initializer)) methods = [method.initializer.text];
        else if (method && ts.isShorthandPropertyAssignment(method) && file === "issue.tsx") methods = ["POST", "DELETE"];
        else if (method && ts.isShorthandPropertyAssignment(method) && file === "categories.tsx") methods = ["POST", "PATCH", "PUT"];
        else throw Error("Unresolved API method in " + file);
      }
      for (const path of resolve(url!)) for (const method of methods) paths.add(method + " " + path);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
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
