import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asArrayContent, callSafe, callTool, getProjectId, integrationEnabled, pickId, uniqueName } from "./setup.js";

type JsonRecord = Record<string, unknown>;

describe.skipIf(!integrationEnabled)("release tools integration", () => {
  let projectId = 0;
  let releaseId = 0;
  let filledReleaseId = 0;
  let launchId = 0;
  const testCaseIds: number[] = [];

  // Selections and launch links are applied asynchronously.
  const casesOf = (id: number) => async () =>
    asArrayContent(await callTool("get_release_test_case_tree", { id }))
      .map((leaf) => (leaf as JsonRecord).testCaseId ?? pickId(leaf))
      .sort();

  beforeAll(async () => {
    projectId = getProjectId();
    releaseId = pickId(await callTool("create_release", { projectId, payload: { name: uniqueName("it-release") } })) as number;
    launchId = pickId(await callTool("create_launch", { payload: { name: uniqueName("it-release-launch"), projectId } })) as number;
    for (let i = 0; i < 2; i += 1) {
      testCaseIds.push(pickId(await callTool("create_test_case", { payload: { name: uniqueName("it-release-case"), projectId } })) as number);
    }
    await callTool("create_test_result", {
      payload: { launchId, testCaseId: testCaseIds[0], name: uniqueName("it-release-result"), status: "passed" },
    });
  });

  afterAll(async () => {
    if (releaseId) await callSafe("delete_release", { id: releaseId });
    if (filledReleaseId) await callSafe("delete_release", { id: filledReleaseId });
    if (launchId) await callSafe("delete_launch", { id: launchId });
    for (const id of testCaseIds) await callSafe("delete_test_case", { id });
  });

  it("update_release changes the given fields", async () => {
    const name = uniqueName("it-release-renamed");
    const dueDate = 1893456000000;
    await callTool("update_release", { id: releaseId, payload: { name, dueDate } });
    expect(await callTool("get_release", { id: releaseId })).toMatchObject({ name, dueDate });
  });

  it("set_release_tags adds tags and keeps the existing ones", async () => {
    const tags = async () => asArrayContent(await callTool("list_release_tags", { releaseId })).map((tag) => (tag as JsonRecord).name).sort();
    await callTool("set_release_tags", { releaseId, tags: ["it-a", "it-b"] });
    expect(await tags()).toEqual(["it-a", "it-b"]);
    await callTool("set_release_tags", { releaseId, tags: [{ name: "it-c" }] });
    expect(await tags()).toEqual(["it-a", "it-b", "it-c"]);
  });

  it("add_launch_to_release and remove_launch_from_release link and unlink the launch", async () => {
    const releases = async () => (((await callTool<JsonRecord>("get_launch", { id: launchId })).releases ?? []) as unknown[]).map(pickId);
    await callTool("add_launch_to_release", { releaseId, launchId });
    await expect.poll(releases, { timeout: 15000 }).toEqual([releaseId]);
    await callTool("remove_launch_from_release", { releaseId, launchId });
    await expect.poll(releases, { timeout: 15000 }).toEqual([]);
  });

  it("update_release_test_case_selection sets the release scope", async () => {
    await callTool("update_release_test_case_selection", {
      releaseId, payload: { treeSelection: { leafsInclude: [testCaseIds[0]], inverted: false } },
    });
    await expect.poll(casesOf(releaseId), { timeout: 15000 }).toEqual([testCaseIds[0]]);
  });

  it("create_release_from_test_cases creates a filled release", async () => {
    const name = uniqueName("it-release-filled");
    const created = await callTool("create_release_from_test_cases", { projectId, release: { name }, selection: { leafsInclude: testCaseIds } });
    filledReleaseId = pickId(created) ??
      pickId(asArrayContent(await callTool("list_releases", { projectId, query: name }))[0]) as number;
    expect(await callTool("get_release", { id: filledReleaseId })).toMatchObject({ name });
    await expect.poll(casesOf(filledReleaseId), { timeout: 15000 }).toEqual([...testCaseIds].sort());
  });
});
