import {
  readFile,
  mkdir,
  writeFile,
  unlink,
  link,
  open,
  stat,
} from "node:fs/promises";
import { join, isAbsolute } from "node:path";
import { homedir } from "node:os";
import { createHash, randomUUID } from "node:crypto";

const hash = (x) =>
  createHash("sha256").update(JSON.stringify(x)).digest("hex");
const read = async (path) =>
  JSON.parse((await readFile(path, "utf8")).replace(/^\uFEFF/, ""));
const once = (path, value) =>
  writeFile(path, JSON.stringify(value), { flag: "wx", mode: 0o600 });
async function exists(file) {
  try {
    await stat(file);
    return true;
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
    return false;
  }
}
export function validate(c) {
  if (
    !/^[a-z][a-z0-9_-]{0,47}$/.test(c.batch || "") ||
    typeof c.batch !== "string"
  )
    throw Error("Invalid batch");
  if (
    !/^https:\/\/flow\.google\.com\/project\/[A-Za-z0-9_-]+$/.test(c.project) ||
    typeof c.project !== "string"
  )
    throw Error("Expected Flow project URL without query or trailing slash");
  if (
    !Array.isArray(c.prompts) ||
    !c.prompts.length ||
    c.prompts.length > 50 ||
    c.prompts.some((s) => typeof s !== "string" || !s.trim() || s.length > 6000)
  )
    throw Error("Expected 1–50 prompts");
  if (typeof c.space !== "string" || !c.space.trim() || c.space.length > 100)
    throw Error("Invalid space");
  if (
    c.profileId !== undefined &&
    (typeof c.profileId !== "string" || !c.profileId.trim())
  )
    throw Error("Invalid profileId");
  return c;
}
const editor = '[contenteditable="true"][role="textbox"]';
export async function inspect(p) {
  return p.evaluate((editor) => {
    const visible = (e) =>
      e.getClientRects().length && getComputedStyle(e).visibility !== "hidden";
    const boxes = [...document.querySelectorAll(editor)].filter(visible);
    const buttons = [...document.querySelectorAll("button")].filter(visible);
    const models = buttons
      .map((b) => b.innerText)
      .filter((t) => /Nano Banana/i.test(t));
    const submit = buttons.filter((b) =>
      /^(开始生成|Generate|Start generation|Create)$/i.test(b.ariaLabel || ""),
    );
    const media = [
      ...document.querySelectorAll("flow-image-tile img[data-media-id]"),
    ];
    return {
      url: location.origin + location.pathname.replace(/\/$/, ""),
      editor: boxes.length === 1,
      draft: boxes[0]?.innerText.trim() || "",
      model: models.length === 1 ? models[0] : "",
      submit: submit.length === 1 ? submit[0].ariaLabel : null,
      blocked: [
        ...document.querySelectorAll('[role=dialog],iframe[src*="recaptcha"]'),
      ].some(visible),
      ids: [...new Set(media.map((i) => i.dataset.mediaId).filter(Boolean))],
      ready: media
        .filter((i) => i.complete && i.naturalWidth > 0)
        .map((i) => i.dataset.mediaId),
    };
  }, editor);
}
function check(s, c) {
  if (s.url !== c.project || s.blocked)
    throw Error("Wrong project or blocked. Inspect the current space.");
  if (!s.editor || !s.submit || !/[x×]\s*1\b/i.test(s.model))
    throw Error("Select Nano Banana x1 and check the editor");
}
export async function download(p, id, base) {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw Error("Unsupported media ID");
  const tile =
    'css=flow-grid-tile-container:has(img[data-media-id="' + id + '"])';
  await p.hover(tile);
  await p.click(tile + ' button:has-text("more_vert")');
  await p.waitForSelector('css=[role="menuitem"]');
  const menu = await p.evaluate(() => {
    const items = [...document.querySelectorAll("[role=menuitem]")].filter(
      (x) => x.getClientRects().length && /下载|download/i.test(x.innerText),
    );
    if (items.length !== 1) return null;
    return {
      index: [...document.querySelectorAll("[role=menuitem]")].indexOf(
        items[0],
      ),
      sub: items[0].getAttribute("aria-haspopup") === "menu",
    };
  });
  if (!menu) throw Error("Review download menu");
  const selector = 'css=[role="menuitem"] >> nth=' + menu.index;
  if (menu.sub) await p.hover(selector);
  const waiting = p.waitForEvent("download", { timeout: 30000 });
  waiting.catch(() => {});
  if (!menu.sub) await p.click(selector);
  if (menu.sub)
    await p.waitForFunction(
      () =>
        [...document.querySelectorAll("[role=menuitem]")].some(
          (x) =>
            x.getClientRects().length &&
            /original|原始|原图|^1k\b/i.test(x.innerText.trim()),
        ),
      undefined,
      { timeout: 5000 },
    );
  const size = await p.evaluate(() =>
    [...document.querySelectorAll("[role=menuitem]")].findIndex(
      (x) =>
        x.getClientRects().length &&
        /original|原始|原图|^1k\b/i.test(x.innerText.trim()),
    ),
  );
  if (size >= 0) await p.click('css=[role="menuitem"] >> nth=' + size);
  const file = await waiting;
  const tmp = base + "-" + randomUUID() + ".part";
  await file.saveAs(tmp);
  const fd = await open(tmp, "r");
  const b = Buffer.alloc(16);
  try {
    await fd.read(b);
  } finally {
    await fd.close();
  }
  const ext =
    b.toString("hex", 0, 8) === "89504e470d0a1a0a"
      ? "png"
      : b.toString("hex", 0, 3) === "ffd8ff"
        ? "jpg"
        : b.toString("ascii", 0, 4) === "RIFF" &&
            b.toString("ascii", 8, 12) === "WEBP"
          ? "webp"
          : null;
  if (!ext) throw Error("Unexpected file type");
  const path = base + "." + ext;
  await link(tmp, path);
  await unlink(tmp);
  return path;
}
export async function runPage(
  p,
  c,
  {
    root = join(homedir(), "FlowArt"),
    observe = inspect,
    save = download,
    timeout = 180000,
  } = {},
) {
  validate(c);
  const dir = join(root, "batch-" + c.batch);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const lock = join(root, "project-" + hash(c.project) + ".lock");
  await once(lock, { batch: c.batch, time: new Date().toISOString() });
  try {
    const manifest = join(dir, "manifest.json");
    if (!(await exists(manifest)))
      await once(manifest, {
        digest: hash([c.project, c.prompts, c.space, c.profileId]),
        count: c.prompts.length,
      });
    if (
      (await read(manifest)).digest !==
      hash([c.project, c.prompts, c.space, c.profileId])
    )
      throw Error("Batch changed");
    const files = [];
    for (const [i, prompt] of c.prompts.entries()) {
      const base = join(dir, String(i + 1).padStart(3, "0"));
      const submitted = base + ".submitted.json",
        generated = base + ".media.json",
        done = base + ".saved.json";
      if (await exists(done)) {
        const { file } = await read(done);
        if (!(await exists(file)))
          throw Error("Saved file missing. Check local folder");
        files.push(file);
        continue;
      }
      if (await exists(join(dir, "STOP"))) return { state: "stopped", files };
      let s = await observe(p);
      if (s.url !== c.project || s.blocked)
        throw Error("Check project and login");
      if (!(await exists(generated))) {
        if (!(await exists(submitted))) {
          check(s, c);
          if (s.draft) throw Error("Unsent draft present");
          await p.waitForFunction(
            () =>
              document.readyState === "complete" &&
              [...document.querySelectorAll("flow-image-tile img")].every(
                (i) => i.complete,
              ),
            undefined,
            { timeout: 15000 },
          );
          s = await observe(p);
          check(s, c);
          if (s.draft) throw Error("Unsent draft present");
          await p.click("css=" + editor);
          await p.keyboard.insertText(prompt.trim());
          const ready = await observe(p);
          check(ready, c);
          if (ready.draft !== prompt.trim() || hash(ready.ids) !== hash(s.ids))
            throw Error("Prompt or gallery changed");
          // A crash after this marker must never cause an automatic second click.
          await once(submitted, { before: s.ids });
          await p.click('loc=role:button[name="' + ready.submit + '"]');
        }
        const { before } = await read(submitted);
        {
          await p.waitForFunction(
            (previous) =>
              [
                ...document.querySelectorAll(
                  "flow-image-tile img[data-media-id]",
                ),
              ].some(
                (i) =>
                  i.complete &&
                  i.naturalWidth > 0 &&
                  !previous.includes(i.dataset.mediaId),
              ) ||
              [...document.querySelectorAll("[role=dialog]")].some(
                (e) => e.getClientRects().length,
              ),
            before,
            { timeout, polling: 1000 },
          );
          const next = await observe(p);
          if (next.url !== c.project || next.blocked)
            throw Error("Review project");
          const fresh = next.ids.filter((id) => !before.includes(id));
          if (fresh.length > 1) throw Error("Ambiguous gallery changes");
          if (fresh.length === 1 && next.ready.includes(fresh[0])) {
            await once(generated, { id: fresh[0] });
          }
        }
        if (!(await exists(generated)))
          return { state: "pending_review", item: i + 1, files };
      }
      const { id } = await read(generated);
      const current = await observe(p);
      if (
        current.url !== c.project ||
        current.blocked ||
        !current.ids.includes(id)
      )
        throw Error("Result not visible in project");
      const file = await save(p, id, base);
      await once(done, { file });
      files.push(file);
      console.log("Saved", file);
    }
    return { state: "complete", files };
  } finally {
    await unlink(lock);
  }
}
export async function flow(action, path) {
  if (!isAbsolute(path)) throw Error("Absolute JSON path required");
  const c = validate(await read(path));
  const dir = join(homedir(), "FlowArt", "batch-" + c.batch);
  if (action === "stop") {
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "STOP"), "");
    return;
  }
  if (action === "status") {
    const states = [];
    for (let i = 1; i <= c.prompts.length; i++) {
      const base = join(dir, String(i).padStart(3, "0"));
      states.push(
        (await exists(base + ".saved.json"))
          ? "saved"
          : (await exists(base + ".media.json"))
            ? "download_pending"
            : (await exists(base + ".submitted.json"))
              ? "check_before_retry"
              : "queued",
      );
    }
    console.log({ dir, states, stop: await exists(join(dir, "STOP")) });
    return;
  }
  const task =
    action === "open"
      ? await createTaskSpace(
          c.space,
          c.profileId ? { profileId: c.profileId } : {},
        )
      : await useTaskSpace(c.space);
  if (
    c.profileId &&
    !(await listTaskSpaces()).some(
      (s) => s.name === c.space && s.profileId === c.profileId,
    )
  )
    throw Error("Verify profile in ego lite");
  if (action === "finish") {
    await task.finish({ keep: [] });
    return;
  }
  const p = task.page("p1");
  if (action === "open") await p.goto(c.project);
  if (action === "open" || action === "check") {
    const s = await inspect(p);
    console.log({
      project: s.url === c.project,
      editor: s.editor,
      model: s.model,
      blocked: s.blocked,
      draft: !!s.draft,
      images: s.ids.length,
    });
    return;
  }
  if (action === "handoff") {
    await task.handOff();
    return;
  }
  if (action !== "run" || c.approvedCount !== c.prompts.length)
    throw Error("Check user authorization and approvedCount");
  console.log(await runPage(p, c));
}
