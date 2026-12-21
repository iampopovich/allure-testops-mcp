import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asArrayContent, callSafe, callTool, getProjectId, integrationEnabled, pickId, uniqueName } from "./setup.js";

type JsonRecord = Record<string, unknown>;

describe.skipIf(!integrationEnabled)("defect and launch export tools integration", () => {
  let projectId = 0;
  let launchId = 0;
  let testCaseId = 0;
  let testResultId = 0;
  let defectId = 0;
  const message = uniqueName("Timeout waiting for login");

  beforeAll(async () => {
    projectId = getProjectId();
    launchId = pickId(await callTool("create_launch", { payload: { name: uniqueName("it-defect-launch"), projectId } })) as number;
    testCaseId = pickId(await callTool("create_test_case", { payload: { name: uniqueName("it-defect-testcase"), projectId } })) as number;
    testResultId = pickId(await callTool("create_test_result", {
      payload: { launchId, testCaseId, name: uniqueName("it-defect-result"), status: "failed", message },
    })) as number;
  });

  afterAll(async () => {
    // There is no delete tool for defects: leave a closed one behind.
    if (defectId) await callSafe("update_defect", { id: defectId, payload: { closed: true } });
    if (launchId) await callSafe("delete_launch", { id: launchId });
    if (testCaseId) await callSafe("delete_test_case", { id: testCaseId });
  });

  // The 26.4.1.3 spec documents DefectCreateDto without projectId and matcher, but the server
  // still requires the former and applies the latter.
  it("create_defect saves the automation rule", async () => {
    const name = uniqueName("it-defect");
    const defect = await callTool<JsonRecord>("create_defect", {
      payload: { name, projectId, description: "text", matcher: { name: "rule", messageRegex: `.*${message}.*` } },
    });
    defectId = pickId(defect) as number;
    expect(defect).toMatchObject({ name, projectId, description: "text" });

    const similar = await callTool("find_similar_failures", { launchId, defectId });
    expect(asArrayContent(similar).map(pickId)).toContain(testResultId);
  });

  it("apply_defect_matchers links results by the automation rule", async () => {
    const otherLaunch = pickId(await callTool("create_launch", { payload: { name: uniqueName("it-matcher-launch"), projectId } })) as number;
    try {
      const matching = pickId(await callTool("create_test_result", {
        payload: { launchId: otherLaunch, testCaseId, name: uniqueName("it-matching"), status: "failed", message },
      }));
      const other = pickId(await callTool("create_test_result", {
        payload: { launchId: otherLaunch, testCaseId, name: uniqueName("it-other"), status: "failed", message: "something else" },
      }));
      await callTool("apply_defect_matchers", { id: otherLaunch });
      const linked = async () => asArrayContent(await callTool("get_defect_test_results", { id: defectId })).map(pickId);
      await expect.poll(linked, { timeout: 15000 }).toContain(matching);
      expect(await linked()).not.toContain(other);
    } finally {
      await callSafe("delete_launch", { id: otherLaunch });
    }
  });

  // A successful link needs an issue tracker, which a test instance does not have.
  it("link_issue_to_defect reports an unknown integration, unlink_issue_from_defect accepts a defect without an issue", async () => {
    await expect(callTool("link_issue_to_defect", { id: defectId, payload: { integrationId: 999999, name: "IT-1" } }))
      .rejects.toThrow(/999999/);
    await callTool("unlink_issue_from_defect", { id: defectId });
    expect(pickId(await callTool("get_defect", { id: defectId }))).toBe(defectId);
  });

  it("link_defect_to_test_results links the result", async () => {
    await callTool("link_defect_to_test_results", { projectId, launchId, defectId, testResultIds: [testResultId] });
    // Linking is asynchronous.
    const idsFrom = (tool: string, id: number) => async () => asArrayContent(await callTool(tool, { id })).map(pickId);
    await expect.poll(idsFrom("get_defect_test_results", defectId), { timeout: 15000 }).toContain(testResultId);
    await expect.poll(idsFrom("get_launch_defects", launchId), { timeout: 15000 }).toContain(defectId);
    // Results reach their test cases when the launch is closed.
    await callTool("close_launch", { id: launchId });
    await expect.poll(idsFrom("get_defect_test_cases", defectId), { timeout: 15000 }).toContain(testCaseId);
  });

  it("bulk_close_defects and bulk_reopen_defects change the closed flag", async () => {
    const closed = async () => (await callTool<JsonRecord>("get_defect", { id: defectId })).closed;
    await callTool("bulk_close_defects", { projectId, ids: [defectId] });
    await expect.poll(closed, { timeout: 15000 }).toBe(true);
    await callTool("bulk_reopen_defects", { projectId, ids: [defectId] });
    await expect.poll(closed, { timeout: 15000 }).toBe(false);
  });

  it("export_launch_csv returns the launch result", async () => {
    const exported = await callTool<{ rows: number; csv: string }>("export_launch_csv", { launchId });
    expect(exported.rows).toBe(1);
    expect(exported.csv).toContain(message);
  });
});
