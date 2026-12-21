import { describe, expect, it } from "vitest";
import { diffSpecs, endpointKey, mapEndpointsToTools, type Spec } from "../../scripts/api-spec.js";
import { buildToolRegistry } from "../../src/server-bootstrap.js";

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema: unknown) => ({ content: { "application/json": { schema } } });

function spec(operation: Record<string, unknown>, schemas: Record<string, Record<string, unknown>> = {}): Spec {
  return { info: { version: "1" }, paths: { "/api/a/{id}": { post: operation } }, components: { schemas } };
}

describe("diffSpecs", () => {
  it("ignores texts, operation ids and ordering", () => {
    const params = [{ name: "a", in: "query" }, { name: "b", in: "query" }];
    const before = spec({ operationId: "x_1", summary: "old", parameters: params });
    const after = spec({ operationId: "x_2", summary: "new", parameters: [...params].reverse() });
    expect(diffSpecs(before, after)).toEqual({ added: [], removed: [], changed: [] });
  });

  it("reports a parameter that became required", () => {
    const before = spec({ parameters: [{ name: "a", in: "query", required: false }] });
    const after = spec({ parameters: [{ name: "a", in: "query", required: true }] });
    expect(diffSpecs(before, after).changed[0].operation).toEqual(["~ parameters.query a.required: false -> true"]);
  });

  it("finds changes in nested, recursive request schemas and separates response changes", () => {
    const operation = { requestBody: json(ref("Body")), responses: { "200": json(ref("Result")) } };
    const body = { properties: { child: ref("Child") } };
    const before = spec(operation, {
      Body: body,
      Child: { properties: { parent: ref("Body"), description: { type: "string" } } },
      Result: { properties: {} },
    });
    const after = spec(operation, {
      Body: body,
      Child: { properties: { parent: ref("Body") }, required: ["parent"] },
      Result: { properties: { id: { type: "integer" } } },
    });
    const [change] = diffSpecs(before, after).changed;
    expect(change.operation).toEqual([]);
    // A property called "description" is a field, not a text to skip.
    expect(change.request).toEqual([
      'Child: - properties.description: {"type":"string"}',
      'Child: + required: ["parent"]',
    ]);
    expect(change.response).toEqual(['Result: + properties.id: {"type":"integer"}']);
  });

  it("lists added and removed endpoints", () => {
    const empty: Spec = { info: { version: "1" }, paths: {} };
    expect(diffSpecs(empty, spec({})).added).toEqual(["POST /api/a/{id}"]);
    expect(diffSpecs(spec({}), empty).removed).toEqual(["POST /api/a/{id}"]);
  });
});

describe("mapEndpointsToTools", () => {
  const map = mapEndpointsToTools();

  it("finds at least one endpoint for every registered tool", () => {
    const mapped = new Set([...map.values()].flatMap((tools) => [...tools]));
    const { tools } = buildToolRegistry({} as never);
    expect(tools.map((tool) => tool.name).filter((name) => !mapped.has(name))).toEqual([]);
  });

  it("follows helpers and callbacks down to the client call", () => {
    const toolsOf = (endpoint: string) => [...(map.get(endpointKey(endpoint)) ?? [])];
    expect(toolsOf("POST /api/defect")).toEqual(["create_defect"]);
    expect(toolsOf("GET /api/export/download/{id}")).toContain("export_launch_csv");
    expect(toolsOf("GET /api/testcase/__search")).toContain("export_test_cases_csv");
  });
});
