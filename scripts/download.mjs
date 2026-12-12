import {
  mkdir,
  readdir,
  readFile,
  writeFile,
  unlink,
  link,
  stat,
} from "node:fs/promises";
import { join, dirname, basename } from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

// ego rounds may share a PID. Every attempt owns a separate ticket; never
// steal a lock merely because a download has been running for a long time.
export async function queued(root, job, waitMs = 600000) {
  const dir = join(root, ".download-queue");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const start = Date.now(),
    name = start + "-" + randomUUID() + ".ticket";
  const ticket = join(dir, name),
    lock = join(dir, "active.lock");
  await writeFile(ticket, String(process.pid), { flag: "wx" });
  try {
    while (Date.now() - start < waitMs) {
      const first = (await readdir(dir))
        .filter((n) => n.endsWith(".ticket"))
        .sort()[0];
      if (first === name) {
        let acquired = false;
        try {
          await writeFile(lock, name, { flag: "wx" });
          acquired = true;
        } catch (e) {
          if (e.code !== "EEXIST") throw e;
        }
        if (acquired) {
          try {
            return await job();
          } finally {
            await unlink(lock);
          }
        }
      }
      await sleep(125);
    }
    throw Object.assign(
      Error(
        "Download queue timeout. Check .download-queue for abandoned tickets.",
      ),
      { code: "QUEUE_TIMEOUT" },
    );
  } finally {
    await unlink(ticket);
  }
}
export function fatal(e) {
  return /EGO_.*(CONTROL|OWNERSHIP|CLOSED|ENDED|CANCEL|DELEGAT|TAKEN|NOT_FOUND)|user.*(control|took over)|task.*ended|page.*closed|target closed|session closed|ENOSPC|EACCES|EPERM|QUEUE_TIMEOUT|ABORT_ERR|AbortError|FLOW_STOP/i.test(
    [e.code, e.error_code, e.name, e.message].join(" "),
  );
}
export async function dismiss(p) {
  for (let i = 0; i < 2; i++) {
    if (
      !(await p.evaluate(() =>
        [...document.querySelectorAll("[role=menu]")].some(
          (e) => e.getClientRects().length,
        ),
      ))
    )
      break;
    await p.keyboard.press("Escape");
  }
}
async function openMenu(p, id, hover) {
  if (hover) {
    const tile =
      'css=flow-grid-tile-container:has(img[data-media-id="' + id + '"])';
    await p.hover(tile);
    await p.click(tile + ' button:has-text("more_vert")');
  } else
    await p.click('css=flow-image-tile img[data-media-id="' + id + '"]', {
      button: "right",
    });
  await p.waitForSelector('css=[role="menuitem"]', { timeout: 4500 });
  const menu = await p.evaluate(() => {
    const all = [...document.querySelectorAll("[role=menuitem]")];
    const found = all.filter(
      (e) =>
        e.getBoundingClientRect().width &&
        e.getBoundingClientRect().height &&
        /下载|download/i.test(e.innerText),
    );
    if (found.length !== 1) return null;
    return {
      index: all.indexOf(found[0]),
      sub: found[0].getAttribute("aria-haspopup") === "menu",
    };
  });
  if (!menu) throw Error("Download menu missing or ambiguous");
  const sel = 'css=[role="menuitem"] >> nth=';
  if (!menu.sub) return sel + menu.index;
  await p.hover(sel + menu.index);
  await p.waitForFunction(
    () =>
      [...document.querySelectorAll("[role=menuitem]")].some(
        (x) =>
          x.getClientRects().length && /original|原始|原图/i.test(x.innerText),
      ),
    undefined,
    { timeout: 5000 },
  );
  const size = await p.evaluate(() =>
    [...document.querySelectorAll("[role=menuitem]")].findIndex(
      (x) =>
        x.getBoundingClientRect().height &&
        /original|原始|原图/i.test(x.innerText) &&
        !/upscale|升级|高清重塑/i.test(x.innerText),
    ),
  );
  if (size < 0) throw Error("Original resolution not found");
  return sel + size;
}
export function format(b) {
  if (
    b.length >= 45 &&
    b.toString("hex", 0, 8) === "89504e470d0a1a0a" &&
    b.toString("hex", b.length - 12) === "0000000049454e44ae426082"
  )
    return "png";
  if (
    b.length >= 32 &&
    b.toString("hex", 0, 3) === "ffd8ff" &&
    b.readUInt16BE(b.length - 2) === 0xffd9
  )
    return "jpg";
  if (
    b.length >= 24 &&
    b.toString("ascii", 0, 4) === "RIFF" &&
    b.toString("ascii", 8, 12) === "WEBP" &&
    b.readUInt32LE(4) + 8 === b.length
  )
    return "webp";
  throw Error("Unsupported or incomplete image");
}
async function verify(p, tmp) {
  const bytes = (await stat(tmp)).size;
  if (bytes > 64 * 1024 * 1024) throw Error("Oversized image");
  const b = await readFile(tmp),
    ext = format(b);
  // Decode only the newly downloaded bytes, never files from earlier batches.
  const { width, height, thumb } = await p.evaluate(async (data) => {
    const image = await createImageBitmap(
      new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))]),
    );
    try {
      const { width, height } = image;
      const canvas = document.createElement("canvas");
      const ratio = 256 / Math.max(width, height);
      canvas.width = Math.max(1, Math.round(width * ratio));
      canvas.height = Math.max(1, Math.round(height * ratio));
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      return {
        width,
        height,
        thumb: canvas.toDataURL("image/jpeg", 0.82).split(",")[1],
      };
    } finally {
      image.close();
    }
  }, b.toString("base64"));
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    Math.min(width, height) < 256 ||
    !thumb ||
    !/^[a-zA-Z0-9+/=]+$/.test(thumb)
  )
    throw Error("Invalid decoded image or resolution");
  return {
    bytes,
    ext,
    width,
    height,
    sha256: createHash("sha256").update(b).digest("hex"),
    thumb,
  };
}
export async function download(
  p,
  id,
  base,
  { timeout = 45000, guard = async () => {} } = {},
) {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw Error("Unsupported media ID");
  let target;
  try {
    target = await openMenu(p, id, false);
  } catch (e) {
    if (fatal(e)) throw e;
    await guard();
    await dismiss(p);
    target = await openMenu(p, id, true);
  }
  await guard();
  const waiting = p.waitForEvent("download", { timeout });
  waiting.catch(() => {});
  try {
    await p.click(target);
  } catch (e) {
    if (fatal(e)) throw e;
    // Drain the listener before releasing the shared download slot.
    const late = await waiting.catch(() => null);
    if (!late) throw e;
  }
  const file = await waiting;
  const tmp = base + "-" + randomUUID() + ".part";
  try {
    await file.saveAs(tmp);
    await guard();
    const { thumb, ...meta } = await verify(p, tmp);
    const path = base + "." + meta.ext;
    try {
      await link(tmp, path);
    } catch (e) {
      if (
        e.code !== "EEXIST" ||
        createHash("sha256")
          .update(await readFile(path))
          .digest("hex") !== meta.sha256
      )
        throw e;
    }
    const folder = join(dirname(base), ".thumbs");
    await mkdir(folder, { recursive: true });
    await writeFile(
      join(folder, basename(base) + ".jpg"),
      Buffer.from(thumb, "base64"),
    );
    return { file: path, ...meta };
  } finally {
    await unlink(tmp).catch((e) => {
      if (e.code !== "ENOENT") throw e;
    });
  }
}
