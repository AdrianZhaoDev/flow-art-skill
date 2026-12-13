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
    retryMs: 0,
    intervalMs: 0,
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

test("3 projects × 5 items, 4 initial failures, one active download, no resubmission", async (t) => {
  const failed = new Set();
  const jobs = await Promise.all([setup(t), setup(t), setup(t)]);
  let active = 0,
    peak = 0,
    tries = 0;
  const results = await Promise.all(
    jobs.map(({ p, opts }, i) =>
      runPage(
        p,
        {
          ...c,
          batch: "art" + i,
          space: "s" + i,
          project: c.project + i,
          prompts: ["a", "b", "c", "d", "e"],
        },
        {
          ...opts,
          root: jobs[0].opts.root,
          observe: async () => ({
            ...(await opts.observe()),
            url: c.project + i,
          }),
          save: async (...args) => {
            peak = Math.max(peak, ++active);
            try {
              await new Promise((r) => setTimeout(r, 8));
              tries++;
              if (failed.size < 4 && !failed.has(args[2])) {
                failed.add(args[2]);
                throw Error("download timed out");
              }
              return await opts.save(...args);
            } finally {
              active--;
            }
          },
        },
      ),
    ),
  );
  assert.equal(peak, 1);
  assert.equal(tries, 19);
  assert.deepEqual(
    results.map((r) => r.summary.saved),
    [5, 5, 5],
  );
  assert.deepEqual(
    jobs.map((j) => j.count()),
    [5, 5, 5],
  );
});
test("permanent failure leaves a gap, next image completes, recover only fills the gap", async (t) => {
  const { p, opts, count } = await setup(t);
  let attempts = 0;
  const r = await runPage(p, c, {
    ...opts,
    save: async (...args) => {
      if (args[1] === "new1") {
        attempts++;
        throw Error("hidden");
      }
      return opts.save(...args);
    },
  });
  assert.equal(attempts, 4);
  assert.equal(count(), 2);
  assert.equal(r.state, "partial");
  assert.equal(r.summary.saved, 1);
  assert.equal(r.pending[0].item, 1);
  const recovered = await runPage(p, c, { ...opts, downloadOnly: true });
  assert.equal(recovered.summary.saved, 2);
  assert.equal(count(), 2);
  assert.equal(
    await readFile(join(recovered.summary.archive, "001.png"), "utf8"),
    "new1",
  );
  assert.match(await readFile(recovered.summary.preview, "utf8"), /002/);
});
test("recover never submits queued prompts, user takeover stops all retries", async (t) => {
  const { p, opts, count } = await setup(t);
  await assert.rejects(
    runPage(p, c, { ...opts, downloadOnly: true }),
    /No existing/,
  );
  assert.equal(count(), 0);
  let attempts = 0;
  await assert.rejects(
    runPage(p, c, {
      ...opts,
      save: async () => {
        attempts++;
        throw Error("EGO_TASK_SPACE_USER_IN_CONTROL");
      },
    }),
    /CONTROL/,
  );
  assert.equal(attempts, 1);
  assert.equal(count(), 1);
});
test("right click first, fallback on hidden controls, check image trailer and decoded dimensions", async (t) => {
  const { p, opts } = await setup(t);
  let bytes = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
  let width = 512;
  const calls = [];
  Object.assign(p, {
    hover: async () => calls.push("hover"),
    waitForSelector: async () => {},
    click: async (sel, opt) => {
      calls.push(opt?.button || "left");
      if (opt?.button === "right") throw Error("hidden");
    },
    evaluate: async (fn, arg) =>
      arg
        ? { width, height: 512, thumb: "YWJj" }
        : fn.toString().includes("aria-haspopup")
          ? { index: 0, sub: false }
          : false,
    waitForEvent: async (name, opt) => {
      assert.equal(opt.timeout, 45000);
      return { saveAs: (path) => writeFile(path, bytes) };
    },
  });
  const base = join(opts.root, "result");
  const saved = await download(p, "media", base);
  assert.equal(saved.width, 512);
  assert.equal(saved.ext, "png");
  assert.deepEqual(calls, ["right", "hover", "left", "left"]);
  width = 0;
  await assert.rejects(download(p, "media", base), /resolution/);
  bytes = bytes.subarray(0, -2);
  await assert.rejects(download(p, "media", base), /incomplete/);
});
test("legacy saved markers remain valid without touching the page", async (t) => {
  const { p, opts, count } = await setup(t);
  await runPage(p, c, opts);
  const dir = join(opts.root, "batch-ocean");
  for (const name of ["001", "002"])
    await writeFile(
      join(dir, name + ".saved.json"),
      JSON.stringify({ file: join(dir, name + ".png") }),
    );
  const result = await runPage(p, c, {
    ...opts,
    observe: async () => {
      throw Error("unexpected browser access");
    },
  });
  assert.equal(result.summary.saved, 2);
  assert.equal(count(), 2);
});
test("missing file recovery never overwrites a modified file", async (t) => {
  const { p, opts, count } = await setup(t);
  const r = await runPage(p, c, opts);
  await rm(r.files[0]);
  await writeFile(r.files[1], "");
  const check = await runPage(p, c, { ...opts, downloadOnly: true });
  assert.equal(count(), 2);
  assert.equal(check.state, "partial");
  assert.equal(check.summary.saved, 1);
  assert.equal(await readFile(r.files[1], "utf8"), "");
  assert.equal(await readFile(r.files[0], "utf8"), "new1");
});
test("queue excludes downloads across separate Node processes", async (t) => {
  const { opts } = await setup(t);
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const script = [
    "import {queued} from " +
      JSON.stringify(new URL("../scripts/download.mjs", import.meta.url).href),
    'import {writeFile,unlink} from "node:fs/promises"',
    "const root=process.argv[1]",
    'await queued(root,async()=>{const file=root+"/exclusive";await writeFile(file,"",{flag:"wx"});await new Promise(resolve=>setTimeout(resolve,200));await unlink(file)})',
  ].join(";");
  await Promise.all(
    [0, 1, 2].map(() =>
      promisify(execFile)(
        process.execPath,
        ["--input-type=module", "-e", script, opts.root],
        { windowsHide: true },
      ),
    ),
  );
});

test("Flow usage warning pauses this profile, not other profiles or recovery", async (t) => {
  const { p, opts, state, count } = await setup(t);
  const { limitPattern, gate, unpause } = await import("../scripts/quota.mjs");
  assert.ok(
    limitPattern.test(
      "您已达到用量限额。请稍后重试，或升级以获享更高限额。本次生成不计费。",
    ),
  );
  assert.ok(limitPattern.test("You've reached your usage limit"));
  assert.ok(!limitPattern.test("生成将消耗 0 个点数"));
  const batch = { ...c, profileId: "profile-a" };
  const click = p.click;
  p.click = async (sel) => {
    if (sel.startsWith("loc=")) {
      state.limited = true;
      state.draft = "";
    } else await click(sel);
  };
  const r = await runPage(p, batch, opts);
  assert.equal(r.state, "quota_paused");
  assert.deepEqual(
    (
      await readFile(
        join(opts.root, "batch-ocean", "001.submitted.json"),
        "utf8",
      )
    ).length > 0,
    true,
  );
  state.limited = false;
  p.click = click;
  const other = { ...batch, batch: "second", space: "another" };
  assert.equal((await runPage(p, other, opts)).state, "quota_paused");
  assert.equal(count(), 0);
  assert.equal(
    (
      await runPage(
        p,
        { ...other, batch: "third", profileId: "profile-b" },
        opts,
      )
    ).state,
    "complete",
  );
  assert.equal(count(), 2);
  await unpause(gate(opts.root, "profile-a"));
  assert.equal((await runPage(p, other, opts)).state, "complete");
  assert.equal(count(), 4);
});
test("profile submission interval shared between jobs", async (t) => {
  const { opts } = await setup(t);
  const { gate, submit } = await import("../scripts/quota.mjs");
  const group = gate(opts.root, "shared");
  const times = [];
  const record = async () => {
    times.push(Date.now());
  };
  await submit(group, 100, record);
  await submit(group, 100, record);
  assert.ok(times[1] - times[0] >= 95);
});
function poolSetup(a, b, mode) {
  const accounts = ["a", "b"].map((profileId) => ({
    profileId,
    space: "art-" + profileId,
    project: c.project + profileId,
  }));
  a.state.url = accounts[0].project;
  b.state.url = accounts[1].project;
  const batch = { ...c, ...accounts[0], pool: { accounts, mode } };
  const opts = {
    ...a.opts,
    pageFor: async (x) => (x.profileId === "a" ? a.p : b.p),
    observe: (p) => (p === a.p ? a : b).opts.observe(),
  };
  return { batch, opts };
}
test("pool switches before click and stops when exhausted", async (t) => {
  const a = await setup(t),
    b = await setup(t),
    { batch, opts } = poolSetup(a, b);
  a.state.limited = true;
  assert.equal((await runPage(null, batch, opts)).state, "complete");
  assert.deepEqual([a.count(), b.count()], [0, 2]);
  b.state.limited = true;
  assert.equal(
    (await runPage(null, { ...batch, batch: "empty" }, opts)).state,
    "quota_paused",
  );
});
test("balanced cursor persists across batches and recovery uses original owner", async (t) => {
  const a = await setup(t),
    b = await setup(t),
    { batch, opts } = poolSetup(a, b, "balanced");
  batch.prompts = ["one"];
  const r = await runPage(null, batch, opts);
  await runPage(null, { ...batch, batch: "next" }, opts);
  assert.deepEqual([a.count(), b.count()], [1, 1]);
  await rm(r.files[0]);
  await runPage(null, batch, {
    ...opts,
    downloadOnly: true,
    save: async (p, ...args) => {
      assert.equal(p, a.p);
      return opts.save(p, ...args);
    },
  });
  assert.equal(await readFile(r.files[0], "utf8"), "new1");
  assert.deepEqual([a.count(), b.count()], [1, 1]);
});
test("rate limits and uncertain clicks never resubmit elsewhere", async (t) => {
  for (const rate of [true, false]) {
    const a = await setup(t),
      b = await setup(t),
      { batch, opts } = poolSetup(a, b);
    if (rate) Object.assign(a.state, { limited: true, rate: true });
    else
      a.p.click = async (selector) => {
        if (!selector.startsWith("css=")) a.state.limited = true;
      };
    for (let i = 0; i < 2; i++)
      assert.equal((await runPage(null, batch, opts)).state, "quota_paused");
    assert.equal(b.count(), 0);
  }
});
test("verified uncharged failure transfers one item and preserves original owner", async (t) => {
  const a = await setup(t),
    b = await setup(t),
    { batch, opts } = poolSetup(a, b);
  batch.approvedCount = 2;
  a.p.click = async (sel) => {
    if (!sel.startsWith("css=")) a.state.draft = "";
  };
  assert.equal((await runPage(null, batch, opts)).state, "pending_review");
  const retry = () => runPage(null, batch, { ...opts, retryItem: 1 });
  assert.equal((await retry()).state, "pending_review");
  a.state.failedFree = true;
  a.state.restricted = true;
  assert.equal((await retry()).state, "pending_review");
  a.state.restricted = false;
  a.state.ids.push("late");
  assert.equal((await retry()).state, "pending_review");
  a.state.ids.pop();
  assert.equal(b.count(), 0);
  assert.equal((await retry()).state, "retry_saved");
  assert.equal(b.count(), 1);
  const row = JSON.parse(
    await readFile(
      join(opts.root, "batch-ocean", "001.submitted.json"),
      "utf8",
    ),
  );
  assert.deepEqual([row.prior.slot, row.slot], [0, 1]);
  assert.equal((await runPage(null, batch, opts)).state, "complete");
  assert.equal(b.count(), 2);
});
test("failed backup cannot bounce back to original account", async (t) => {
  const a = await setup(t),
    b = await setup(t),
    { batch, opts } = poolSetup(a, b);
  batch.approvedCount = 2;
  let clicks = 0;
  for (const x of [a, b])
    x.p.click = async (sel) => {
      if (!sel.startsWith("css=")) {
        clicks++;
        x.state.draft = "";
        x.state.failedFree = true;
      }
    };
  await runPage(null, batch, opts);
  for (let n = 0; n < 2; n++)
    assert.equal(
      (await runPage(null, batch, { ...opts, retryItem: 1 })).state,
      "pending_review",
    );
  assert.equal(clicks, 2);
});
test("old failure notice cannot authorize retry of a later item", async (t) => {
  const a = await setup(t),
    b = await setup(t);
  const { batch, opts } = poolSetup(a, b);
  batch.approvedCount = 2;
  a.state.failedFree = true;
  a.p.click = async (selector) => {
    if (!selector.startsWith("css=")) a.state.draft = "";
  };
  await runPage(null, batch, opts);
  const result = await runPage(null, batch, { ...opts, retryItem: 1 });
  assert.equal(result.state, "pending_review");
  assert.equal(b.count(), 0);
});
async function noticeState(message) {
  const { inspect } = await import("../scripts/flow.mjs");
  const { runInNewContext } = await import("node:vm");
  return inspect({
    evaluate: (fn, args) =>
      runInNewContext("(" + fn.toString() + ")(args)", {
        args,
        location: new URL(c.project),
        document: { body: { innerText: message }, querySelectorAll: () => [] },
      }),
  });
}
test("quota notice with generic wait wording permits verified pool retry only", async (t) => {
  const notice = await noticeState("用量已达限额、稍后重试，未计费");
  assert.equal(notice.failedFree, true);
  assert.equal(notice.limited, true);
  assert.equal(notice.restricted, false);
  const a = await setup(t),
    b = await setup(t),
    { batch, opts } = poolSetup(a, b);
  batch.approvedCount = 2;
  a.p.click = async (sel) => {
    if (!sel.startsWith("css="))
      Object.assign(a.state, {
        draft: "",
        limited: notice.limited,
        failedFree: notice.failedFree,
        restricted: notice.restricted,
      });
  };
  assert.equal((await runPage(null, batch, opts)).state, "quota_paused");
  assert.equal(
    (await runPage(null, batch, { ...opts, retryItem: 1 })).state,
    "retry_saved",
  );
  assert.equal(b.count(), 1);
});
test("independent restrictions and missing charge evidence still block retry", async () => {
  const q = "您已达到用量限额。请稍后重试。本次生成不计费。";
  assert.equal((await noticeState(q)).restricted, false);
  for (const text of [
    "稍后重试",
    q + " 安全验证",
    q + " 异常活动",
    q + " 请稍后重试",
  ]) {
    assert.equal((await noticeState(text)).restricted, true);
  }
  assert.equal((await noticeState(q + " 请求过于频繁")).rate, true);
  assert.equal((await noticeState("用量已达限额、稍后重试")).failedFree, false);
});
