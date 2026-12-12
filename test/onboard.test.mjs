import test from "node:test";
import assert from "node:assert/strict";
import { onboard } from "../scripts/onboard.mjs";
const account = { space: "flow-demo", profileId: "a" };
function mock() {
  let url = "https://flow.google.com/",
    handoffs = 0;
  const page = {
    url: async () => url,
    goto: async (u) => (url = u),
    snapshot: async () => '@7 button "新建项目"',
    click: async (ref) => {
      assert.equal(ref, "@7");
      url += "project/abc?test=1";
    },
    waitForFunction: async () => {},
  };
  const task = {
    page: () => page,
    userPage: () => page,
    handOff: async () => handoffs++,
  };
  const api = {
    listTaskSpaces: async () => [{ name: account.space, profileId: "a" }],
    createTaskSpace: async () => task,
    takeOverTaskSpace: async () => task,
  };
  return { api, page, count: () => handoffs };
}
test("onboarding hands off, creates a project once and strips query", async () => {
  const { api, page, count } = mock();
  assert.deepEqual(await onboard("start", account, api), { waiting: true });
  assert.equal(count(), 1);
  assert.deepEqual(await onboard("complete", account, api), {
    project: "https://flow.google.com/project/abc",
  });
  page.click = async () => assert.fail();
  assert.ok((await onboard("complete", account, api)).project);
  assert.equal(count(), 1);
});
test("unverified login and ambiguous buttons return control", async () => {
  const { api, page, count } = mock();
  page.snapshot = async () =>
    '@1 button "New project"\n@2 button "New project"';
  assert.ok((await onboard("complete", account, api)).manual);
  await page.goto("https://accounts.google.com/");
  assert.ok((await onboard("complete", account, api)).waiting);
  assert.equal(count(), 2);
  await assert.rejects(
    onboard("complete", { ...account, profileId: "b" }, api),
    /Wrong profile/,
  );
});
