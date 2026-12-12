import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { runPage, validate, download } from "../scripts/flow.mjs";

const c = {
  space: "art",
  project: "https://flow.google.com/project/demo",
  batch: "ocean",
  prompts: ["one", "two"],
};
async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), "flow-ego-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const state = {
    draft: "",
    editor: true,
    url: c.project,
    model: "Nano Banana 3 x1",
    submit: "开始生成",
    ids: ["old"],
    ready: ["old"],
  };
  let count = 0;
  const p = {
    keyboard: { insertText: async (text) => (state.draft = text) },
    waitForFunction: async () => {},
    click: async (selector) => {
      if (selector.startsWith("css=")) return;
      count++;
      state.draft = "";
      state.ids.push("new" + count);
      state.ready = [...state.ids];
    },
  };
  const opts = {
    root,
    timeout: 1,
    observe: async () => structuredClone(state),
    save: async (p, id, base) => {
      await writeFile(base + ".png", id);
      return base + ".png";
    },
  };
  return { state, p, opts, count: () => count };
}
test("reject path traversal and non Flow hosts", () => {
  for (const arg of [
    { batch: "../x" },
    { project: "https://flow.google.com.example.org/project/demo" },
    { prompts: [] },
  ]) {
    assert.throws(() => validate({ ...c, ...arg }));
  }
});
test("serial generation, replay, immutable manifest", async (t) => {
  const { p, opts, count } = await setup(t);
  const r = await runPage(p, c, opts);
  assert.equal(r.state, "complete");
  assert.equal(await readFile(r.files[1], "utf8"), "new2");
  await runPage(p, c, opts);
  assert.equal(count(), 2);
  await assert.rejects(
    runPage(p, { ...c, prompts: ["other"] }, opts),
    /changed/,
  );
});
test("wrong project, x2, draft and blocked page never submit", async (t) => {
  for (const change of [
    { model: "x2" },
    { draft: "private" },
    { blocked: true },
    { url: "https://example.com/" },
  ]) {
    const { p, opts, count, state } = await setup(t);
    Object.assign(state, change);
    await assert.rejects(runPage(p, c, opts));
    assert.equal(count(), 0);
  }
});
test("failed download resumes without new generation", async (t) => {
  const { p, opts, count } = await setup(t);
  await assert.rejects(
    runPage(p, c, {
      ...opts,
      save: async () => {
        throw Error("interrupted");
      },
    }),
  );
  assert.equal(count(), 1);
  await runPage(p, c, opts);
  assert.equal(count(), 2);
});
test("uncertain submit never retries click", async (t) => {
  const { p, opts } = await setup(t);
  let n = 0;
  p.click = async (sel) => {
    if (sel.startsWith("loc=")) {
      n++;
      throw Error("offline");
    }
  };
  await assert.rejects(runPage(p, c, opts), /offline/);
  assert.equal((await runPage(p, c, opts)).state, "pending_review");
  assert.equal(n, 1);
});
test("STOP prevents a new submission", async (t) => {
  const { p, opts, count } = await setup(t);
  const dir = join(opts.root, "batch-ocean");
  await mkdir(dir);
  await writeFile(join(dir, "STOP"), "");
  assert.equal((await runPage(p, c, opts)).state, "stopped");
  assert.equal(count(), 0);
});
test("download handler saves only recognized image headers", async (t) => {
  const { p, opts } = await setup(t);
  let bytes = Buffer.from("89504e470d0a1a0a00000000", "hex");
  Object.assign(p, {
    hover: async () => {},
    waitForSelector: async () => {},
    click: async () => {},
    evaluate: async () => ({ index: 0 }),
    waitForEvent: async () => ({ saveAs: (path) => writeFile(path, bytes) }),
  });
  const base = join(opts.root, "result");
  assert.equal(await download(p, "media", base), base + ".png");
  bytes = Buffer.from("error");
  await assert.rejects(download(p, "media", base), /Unexpected/);
});
