/**
 * Allure TestOps OpenAPI spec storage and diff.
 *
 *   npm run api:save -- [url-or-file]   save a spec as <version>.json (default: $ALLURE_TESTOPS_URL, else demo.testops.cloud)
 *   npm run api:list                    list saved versions
 *   npm run api:diff -- [old] [new]     what changed, by MCP tool (default: the two latest versions)
 *
 * Specs are kept outside the repo so that a fresh clone does not lose them:
 * $ALLURE_API_SPECS_DIR, default ~/.local/share/allure-testops-mcp/api-specs.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import ts from "typescript";

type Json = Record<string, unknown>;

export interface Spec {
  info: { version: string };
  paths: Record<string, Record<string, Json>>;
  components?: { schemas?: Record<string, Json> };
}

export interface OperationChange {
  endpoint: string;
  /** Differences in the operation itself: parameters, body and response shape, deprecation. */
  operation: string[];
  /** Differences in schemas reachable from the parameters or the request body. */
  request: string[];
  /** Differences in schemas reachable only from the responses. */
  response: string[];
}

export interface SpecDiff {
  added: string[];
  removed: string[];
  changed: OperationChange[];
}

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SPECS_DIR =
  process.env.ALLURE_API_SPECS_DIR || path.join(homedir(), ".local/share/allure-testops-mcp/api-specs");
const DEFAULT_INSTANCE = "https://demo.testops.cloud";
const HTTP_METHODS = ["get", "post", "put", "patch", "delete"];
/** Texts and springdoc's renumbered ids are not part of the contract. */
const NOISE = new Set(["operationId", "description", "summary", "tags", "example", "examples"]);

// --- Diff ----------------------------------------------------------------

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function short(value: unknown): string {
  const text = JSON.stringify(value) ?? "undefined";
  return text.length > 160 ? `${text.slice(0, 157)}...` : text;
}

/** Lists compared as sets: their order carries no meaning in OpenAPI. */
function asSet(value: unknown): unknown {
  return Array.isArray(value) ? [...value].map((v) => JSON.stringify(v)).sort() : value;
}

/** Parameters are keyed by location and name, so reordering them is not a change. */
function normalizeOperation(operation: Json): Json {
  const { parameters, ...rest } = operation;
  const byName: Json = {};
  for (const p of (parameters as Json[] | undefined) ?? []) byName[`${p.in} ${p.name}`] = p;
  return { parameters: byName, ...rest };
}

/** `inMap` is true when the keys of the objects are names (properties, parameters), not OpenAPI keywords. */
export function describeChanges(before: unknown, after: unknown, at = "", inMap = false): string[] {
  if (isDeepStrictEqual(before, after)) return [];
  if (isObject(before) && isObject(after)) {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])]
      .filter((key) => inMap || !NOISE.has(key))
      .flatMap((key) => {
        const next = at ? `${at}.${key}` : key;
        if (!(key in before)) return [`+ ${next}: ${short(after[key])}`];
        if (!(key in after)) return [`- ${next}: ${short(before[key])}`];
        return describeChanges(before[key], after[key], next, !inMap && (key === "properties" || key === "parameters"));
      });
  }
  if (Array.isArray(before) && Array.isArray(after)) {
    const [a, b] = [asSet(before) as string[], asSet(after) as string[]];
    return [
      ...b.filter((v) => !a.includes(v)).map((v) => `+ ${at}[]: ${short(JSON.parse(v))}`),
      ...a.filter((v) => !b.includes(v)).map((v) => `- ${at}[]: ${short(JSON.parse(v))}`),
    ];
  }
  return [`~ ${at}: ${short(before)} -> ${short(after)}`];
}

function reachableSchemas(spec: Spec, root: unknown): Set<string> {
  const found = new Set<string>();
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!isObject(node)) return;
    for (const [key, value] of Object.entries(node)) {
      if (key === "$ref" && typeof value === "string") {
        const name = value.split("/").pop() as string;
        if (!found.has(name)) {
          found.add(name);
          visit(spec.components?.schemas?.[name]);
        }
      } else {
        visit(value);
      }
    }
  };
  visit(root);
  return found;
}

function operations(spec: Spec): Map<string, Json> {
  const result = new Map<string, Json>();
  for (const [route, methods] of Object.entries(spec.paths)) {
    for (const method of HTTP_METHODS) {
      if (methods[method]) result.set(`${method.toUpperCase()} ${route}`, methods[method]);
    }
  }
  return result;
}

export function diffSpecs(before: Spec, after: Spec): SpecDiff {
  const [oldOps, newOps] = [operations(before), operations(after)];
  const schemaChanges = (names: Iterable<string>): string[] =>
    [...names].sort().flatMap((name) => {
      const [a, b] = [before.components?.schemas?.[name], after.components?.schemas?.[name]];
      // A schema that exists on one side only is already visible as a changed $ref.
      return a && b ? describeChanges(a, b).map((line) => `${name}: ${line}`) : [];
    });

  const changed: OperationChange[] = [];
  for (const [endpoint, a] of oldOps) {
    const b = newOps.get(endpoint);
    if (!b) continue;
    const input = (op: Json) => [op.parameters, op.requestBody];
    const requestNames = new Set([...reachableSchemas(before, input(a)), ...reachableSchemas(after, input(b))]);
    const responseNames = new Set([...reachableSchemas(before, a.responses), ...reachableSchemas(after, b.responses)]);
    const change: OperationChange = {
      endpoint,
      operation: describeChanges(normalizeOperation(a), normalizeOperation(b)),
      request: schemaChanges(requestNames),
      response: schemaChanges([...responseNames].filter((name) => !requestNames.has(name))),
    };
    if (change.operation.length + change.request.length + change.response.length > 0) changed.push(change);
  }
  return {
    added: [...newOps.keys()].filter((key) => !oldOps.has(key)),
    removed: [...oldOps.keys()].filter((key) => !newOps.has(key)),
    changed,
  };
}

// --- Which tool calls which endpoint ---------------------------------------

/** `/api/launch/${id}` and `/api/launch/{id}` become the same key. */
export function endpointKey(endpoint: string): string {
  return endpoint.replace(/\$?\{[^}]*\}/g, "{}");
}

const CLIENT_METHODS: Record<string, string> = {
  get: "GET", getRaw: "GET", post: "POST", postMultipart: "POST", put: "PUT", patch: "PATCH", delete: "DELETE",
};

/**
 * Follows every tool handler through the functions it calls down to `client.<method>(path)`.
 * Returns endpoint key -> tool names; `(cli)` stands for the backup CLI.
 */
export function mapEndpointsToTools(repo = REPO): Map<string, Set<string>> {
  const config = ts.readConfigFile(path.join(repo, "tsconfig.json"), ts.sys.readFile);
  const { options, fileNames } = ts.parseJsonConfigFileContent(config.config, ts.sys, repo);
  const program = ts.createProgram(fileNames, options);
  const checker = program.getTypeChecker();
  const result = new Map<string, Set<string>>();

  const trace = (node: ts.Node, user: string, seen: Set<ts.Node>): void => {
    if (seen.has(node)) return;
    seen.add(node);
    const visit = (child: ts.Node): void => {
      if (ts.isCallExpression(child) && ts.isPropertyAccessExpression(child.expression)) {
        const { expression, name } = child.expression;
        const method = CLIENT_METHODS[name.text];
        if (method && checker.typeToString(checker.getTypeAtLocation(expression)) === "AllureApiClient") {
          const route = child.arguments[0];
          if (!ts.isStringLiteralLike(route) && !ts.isTemplateExpression(route)) {
            const { line } = child.getSourceFile().getLineAndCharacterOfPosition(child.getStart());
            throw new Error(`Path must be a literal: ${child.getSourceFile().fileName}:${line + 1}`);
          }
          const text = ts.isStringLiteralLike(route) ? route.text : route.getText().slice(1, -1);
          const key = endpointKey(`${method} ${text}`);
          result.set(key, (result.get(key) ?? new Set()).add(user));
        }
      }
      // Any reference counts, not only calls: functions are also passed as callbacks.
      if (ts.isIdentifier(child)) {
        let symbol = checker.getSymbolAtLocation(child);
        if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
        for (const declaration of symbol?.declarations ?? []) {
          const isLocalFunction =
            ts.isFunctionDeclaration(declaration) ||
            (ts.isVariableDeclaration(declaration) && declaration.initializer && ts.isArrowFunction(declaration.initializer));
          if (isLocalFunction && declaration.getSourceFile().fileName.startsWith(path.join(repo, "src"))) {
            trace(declaration, user, seen);
          }
        }
      }
      ts.forEachChild(child, visit);
    };
    ts.forEachChild(node, visit);
  };

  for (const file of program.getSourceFiles()) {
    if (file.fileName.startsWith(path.join(repo, "src/backup"))) trace(file, "(cli)", new Set());
    if (!file.fileName.startsWith(path.join(repo, "src/tools"))) continue;
    // Both `{ handlers: {...} }` and `const handlers = {...}`.
    const findHandlers = (node: ts.Node): void => {
      if (
        (ts.isPropertyAssignment(node) || ts.isVariableDeclaration(node)) &&
        node.name.getText() === "handlers" &&
        node.initializer &&
        ts.isObjectLiteralExpression(node.initializer)
      ) {
        for (const handler of node.initializer.properties) {
          if (handler.name) trace(handler, handler.name.getText(), new Set());
        }
        return;
      }
      ts.forEachChild(node, findHandlers);
    };
    findHandlers(file);
  }
  return result;
}

// --- CLI -------------------------------------------------------------------

function compareVersions(a: string, b: string): number {
  return a.localeCompare(b, "en", { numeric: true });
}

function savedVersions(): string[] {
  if (!existsSync(SPECS_DIR)) return [];
  return readdirSync(SPECS_DIR)
    .filter((file) => file.endsWith(".json"))
    .map((file) => file.slice(0, -".json".length))
    .sort(compareVersions);
}

function loadSpec(version: string): Spec {
  const file = path.join(SPECS_DIR, `${version}.json`);
  if (!existsSync(file)) {
    throw new Error(`No saved spec ${version}. Saved: ${savedVersions().join(", ") || "none"}`);
  }
  return JSON.parse(readFileSync(file, "utf8")) as Spec;
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (!isObject(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortKeys(value[key])]));
}

async function save(source = process.env.ALLURE_TESTOPS_URL || DEFAULT_INSTANCE): Promise<void> {
  let text: string;
  if (/^https?:\/\//.test(source)) {
    const url = new URL("/api-docs/", source);
    const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    if (!response.ok) throw new Error(`GET ${url} failed: HTTP ${response.status}`);
    text = await response.text();
  } else {
    text = readFileSync(source, "utf8");
  }
  const spec = JSON.parse(text) as Spec;
  const version = spec.info?.version;
  if (!spec.paths || !version || !/^[\w.-]+$/.test(version)) throw new Error(`${source} is not an Allure TestOps OpenAPI spec`);
  mkdirSync(SPECS_DIR, { recursive: true });
  const file = path.join(SPECS_DIR, `${version}.json`);
  // Sorted keys keep a plain `diff` of two versions readable.
  writeFileSync(file, `${JSON.stringify(sortKeys(spec), null, 2)}\n`);
  console.log(`Saved ${version} (${operations(spec).size} operations) to ${file}`);
}

function printDiff(oldVersion?: string, newVersion?: string): void {
  const saved = savedVersions();
  const to = newVersion ?? saved.at(-1);
  const from = oldVersion ?? saved.filter((version) => version !== to).at(-1);
  if (!from || !to) throw new Error("Need two saved specs. Run `npm run api:save` first.");
  const spec = loadSpec(to);
  const diff = diffSpecs(loadSpec(from), spec);
  const users = mapEndpointsToTools();
  const toolsOf = (endpoint: string): string => [...(users.get(endpointKey(endpoint)) ?? [])].sort().join(", ");
  const print = (title: string, lines: string[]): void => {
    console.log(`\n## ${title}: ${lines.length}`);
    for (const line of lines) console.log(line);
  };

  const known = new Set([...operations(spec).keys()].map(endpointKey));
  const used = diff.changed.filter((change) => toolsOf(change.endpoint));
  const breaksInput = used.filter((change) => change.operation.length + change.request.length > 0);
  const responseOnly = used.filter((change) => change.operation.length + change.request.length === 0);
  const render = (change: OperationChange): string =>
    [
      `\n${change.endpoint}\n  tools: ${toolsOf(change.endpoint)}`,
      ...change.operation.map((line) => `  operation  ${line}`),
      ...change.request.map((line) => `  request    ${line}`),
      ...change.response.map((line) => `  response   ${line}`),
    ].join("\n");

  console.log(`# Allure TestOps API ${from} -> ${to}`);
  print("BROKEN: called by the server, missing in the new spec", [...users.keys()].filter((key) => !known.has(key)).map((key) => `${key}  (${toolsOf(key)})`));
  print("DEPRECATED: called by the server", [...operations(spec)].filter(([key, op]) => op.deprecated && toolsOf(key)).map(([key]) => `${key}  (${toolsOf(key)})`));
  print("REVIEW: parameters or request changed", breaksInput.map(render));
  print("INFO: only the response changed", responseOnly.map(render));
  print("NEW endpoints", diff.added);
  print("REMOVED endpoints", diff.removed);
  console.log(`\nChanged but not used by the server: ${diff.changed.length - used.length}`);
}

async function main([command, ...args]: string[]): Promise<void> {
  if (command === "save") return save(args[0]);
  if (command === "list") return console.log(savedVersions().join("\n") || `No specs in ${SPECS_DIR}`);
  if (command === "diff") return printDiff(args[0], args[1]);
  throw new Error("Usage: api-spec.ts save [url-or-file] | list | diff [old] [new]");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
