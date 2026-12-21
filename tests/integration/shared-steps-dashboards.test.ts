import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { callSafe, callTool, getClient, getProjectId, integrationEnabled, pickId, uniqueName } from "./setup.js";

type JsonRecord = Record<string, unknown>;

describe.skipIf(!integrationEnabled)("shared step tools integration", () => {
  let id = 0;
  const read = () => callTool<JsonRecord>("get_shared_step", { id });

  beforeAll(async () => {
    id = pickId(await callTool("create_shared_step", { payload: { name: uniqueName("it-shared"), projectId: getProjectId() } })) as number;
  });

  afterAll(async () => {
    // There is no delete tool for shared steps.
    if (id) await getClient().delete(`/api/sharedstep/${id}`).catch(() => undefined);
  });

  it("update_shared_step renames it", async () => {
    const name = uniqueName("it-shared-renamed");
    await callTool("update_shared_step", { id, payload: { name } });
    expect(await read()).toMatchObject({ id, name });
  });

  it("archive_shared_step and unarchive_shared_step switch the archived flag", async () => {
    await callTool("archive_shared_step", { id });
    expect((await read()).archived).toBe(true);
    await callTool("unarchive_shared_step", { id });
    expect((await read()).archived).toBe(false);
  });
});

describe.skipIf(!integrationEnabled)("dashboard tools integration", () => {
  const created: number[] = [];
  const widgetsOf = async (id: number) => ((await callTool<JsonRecord>("get_dashboard", { id })).widgets ?? []) as JsonRecord[];

  afterAll(async () => {
    for (const id of created) await callSafe("delete_dashboard", { id });
  });

  it("update_dashboard keeps widgets and copy_dashboard copies them", async () => {
    const source = pickId(await callTool("create_dashboard", {
      projectId: getProjectId(), name: uniqueName("it-dashboard"), payload: { templateId: -1 },
    })) as number;
    created.push(source);
    const widgetNames = (await widgetsOf(source)).map((widget) => widget.name).sort();
    expect(widgetNames.length).toBeGreaterThan(0);

    const name = uniqueName("it-dashboard-renamed");
    await callTool("update_dashboard", { id: source, payload: { name } });
    expect(await callTool("get_dashboard", { id: source })).toMatchObject({ name });
    expect((await widgetsOf(source)).map((widget) => widget.name).sort()).toEqual(widgetNames);

    const copyName = uniqueName("it-dashboard-copy");
    const copy = pickId(await callTool("copy_dashboard", { id: source, name: copyName, projectId: getProjectId() })) as number;
    created.push(copy);
    expect(copy).not.toBe(source);
    expect(await callTool("get_dashboard", { id: copy })).toMatchObject({ name: copyName });
    expect((await widgetsOf(copy)).map((widget) => widget.name).sort()).toEqual(widgetNames);
  });
});
