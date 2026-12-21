import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TestCaseStepsResponse } from "../../src/types/entities.js";
import { asArrayContent, callSafe, callTool, getProjectId, integrationEnabled, pickId, uniqueName } from "./setup.js";

interface StepView {
  body?: string;
  expected?: Array<string | undefined>;
  children?: StepView[];
}

/** The scenario as the user sees it: texts only, in order. */
function view({ scenarioSteps = {}, root }: TestCaseStepsResponse, ids = root?.children): StepView[] {
  return (ids ?? []).map((id) => {
    const step = scenarioSteps[String(id)];
    const container = step.expectedResultId === undefined ? undefined : scenarioSteps[String(step.expectedResultId)];
    return {
      body: step.body,
      ...(container ? { expected: (container.children ?? []).map((line) => scenarioSteps[String(line)].body) } : {}),
      ...(step.children?.length ? { children: view({ scenarioSteps }, step.children) } : {}),
    };
  });
}

describe.skipIf(!integrationEnabled)("test case scenario tools integration", () => {
  let testCaseId = 0;
  let login = 0;
  let logout = 0;

  const readScenario = () => callTool<TestCaseStepsResponse>("get_test_case_steps", { id: testCaseId });
  const addStep = async (args: Record<string, unknown>) =>
    (await callTool<{ createdStepId: number }>("create_test_case_step", { testCaseId, ...args })).createdStepId;

  beforeAll(async () => {
    testCaseId = pickId(await callTool("create_test_case", { payload: { name: uniqueName("it-scenario"), projectId: getProjectId() } })) as number;
    login = await addStep({ body: "Log in", expectedResult: "Home is open; Name is shown" });
    await addStep({ body: "Type the name", parentId: login });
    logout = await addStep({ body: "Log out" });
  });

  afterAll(async () => {
    if (testCaseId) await callSafe("delete_test_case", { id: testCaseId });
  });

  it("update_test_case_step with body only keeps the expected result and sub-steps", async () => {
    await callTool("update_test_case_step", { testCaseId, stepId: login, body: "Sign in" });
    expect(view(await readScenario())).toEqual([
      { body: "Sign in", expected: ["Home is open", "Name is shown"], children: [{ body: "Type the name" }] },
      { body: "Log out" },
    ]);
  });

  it("set_test_case_step_expected_result appends lines and creates a missing container", async () => {
    await callTool("set_test_case_step_expected_result", { testCaseId, stepId: login, expectedResult: "Menu is shown" });
    await callTool("set_test_case_step_expected_result", { testCaseId, stepId: logout, expectedResult: "Login page is open" });
    expect(view(await readScenario())).toEqual([
      { body: "Sign in", expected: ["Home is open", "Name is shown", "Menu is shown"], children: [{ body: "Type the name" }] },
      { body: "Log out", expected: ["Login page is open"] },
    ]);
  });

  it("update_test_case_step replaces and removes the expected result", async () => {
    await callTool("update_test_case_step", { testCaseId, stepId: login, expectedResult: "Only line" });
    await callTool("update_test_case_step", { testCaseId, stepId: logout, expectedResult: "" });
    expect(view(await readScenario())).toEqual([
      { body: "Sign in", expected: ["Only line"], children: [{ body: "Type the name" }] },
      { body: "Log out" },
    ]);
  });

  it("delete_test_case_step removes the step with everything below it", async () => {
    await callTool("delete_test_case_step", { stepId: login });
    const scenario = await readScenario();
    expect(view(scenario)).toEqual([{ body: "Log out" }]);
    expect(Object.keys(scenario.scenarioSteps ?? {})).toEqual([String(logout)]);
  });

  it("delete_test_case_attachment removes only the given file", async () => {
    const upload = async (filename: string) =>
      pickId((await callTool<unknown[]>("upload_test_case_attachment", {
        testCaseId, filename, contentType: "text/plain", contentBase64: Buffer.from(filename).toString("base64"),
      }))[0]) as number;
    const removed = await upload("a.txt");
    const kept = await upload("b.txt");
    await callTool("delete_test_case_attachment", { attachmentId: removed });
    expect(asArrayContent(await callTool("list_test_case_attachments", { id: testCaseId })).map(pickId)).toEqual([kept]);
  });

  it("restore_test_cases_bulk brings a deleted test case back with its scenario", async () => {
    const isDeleted = async () => (await callTool<{ deleted?: boolean }>("get_test_case", { id: testCaseId })).deleted === true;
    await callTool("delete_test_case", { id: testCaseId });
    await expect.poll(isDeleted, { timeout: 15000 }).toBe(true);
    await callTool("restore_test_cases_bulk", { projectId: getProjectId(), testCaseIds: [testCaseId] });
    await expect.poll(isDeleted, { timeout: 15000 }).toBe(false);
    expect(view(await readScenario())).toEqual([{ body: "Log out" }]);
  });
});
