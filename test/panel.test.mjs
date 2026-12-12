import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
test(
  "local panel validates, saves and reads pool configuration",
  { timeout: 10000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "flow-panel-"));
    const child = spawn(
      process.execPath,
      [fileURLToPath(new URL("../scripts/panel.mjs", import.meta.url))],
      {
        env: { ...process.env, USERPROFILE: dir, HOME: dir },
        windowsHide: true,
      },
    );
    t.after(async () => {
      if (child.exitCode === null) {
        const done = once(child, "exit");
        child.kill();
        await done;
      }
      await rm(dir, { recursive: true, force: true });
    });
    const url = String((await once(child.stdout, "data"))[0])
      .trim()
      .split(" ")
      .pop();
    const page = await (await fetch(url)).text();
    assert.match(page, /账号池/);
    new Function(page.match(/<script>([\s\S]*?)<\/script>/)[1]);
    const account = {
      profileId: "abc",
      space: "art",
      project: "https://flow.google.com/project/test",
    };
    const post = (accounts, origin = new URL(url).origin) =>
      fetch(url + "pool", {
        method: "POST",
        headers: { origin, "Content-Type": "application/json" },
        body: JSON.stringify({ accounts, mode: "balanced", preferred: 0 }),
      });
    assert.equal((await post([account], "https://example.com")).status, 403);
    assert.equal((await post([account, account])).status, 400);
    assert.equal((await post([account])).status, 200);
    const saved = await (await fetch(url + "pool")).json();
    assert.deepEqual(saved.data.accounts, [account]);
    assert.equal(saved.next, 0);
  },
);
