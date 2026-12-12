import { join, resolve, dirname, basename } from "node:path";
import {
  readFile,
  writeFile,
  mkdir,
  stat,
  constants,
  copyFile,
  rename,
} from "node:fs/promises";
import { randomUUID, createHash } from "node:crypto";
export async function json(file) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}
export async function atomic(file, text) {
  const tmp = file + "." + randomUUID() + ".part";
  await writeFile(tmp, text, { mode: 0o600 });
  await rename(tmp, file);
}
const digest = async (path) =>
  createHash("sha256")
    .update(await readFile(path))
    .digest("hex");
export async function validFile(saved) {
  const info = await stat(saved.file).catch(() => null);
  return !!(
    info?.isFile() &&
    info.size > 0 &&
    (!saved.bytes || info.size === saved.bytes) &&
    (!saved.sha256 || (await digest(saved.file)) === saved.sha256)
  );
}
export async function states(dir, c) {
  const rows = [];
  for (let i = 1; i <= c.prompts.length; i++) {
    const n = String(i).padStart(3, "0"),
      base = join(dir, n);
    const saved = await json(base + ".saved.json");
    const pending = await json(base + ".pending.json");
    const row = { n };
    const submission = await json(base + ".submitted.json");
    if (Number.isInteger(submission?.slot)) row.account = submission.slot + 1;
    if (saved) {
      row.state = (await validFile(saved)) ? "saved" : "check_file";
      Object.assign(row, saved);
    } else if (await json(base + ".media.json")) {
      row.state = "download_pending";
      if (pending) Object.assign(row, pending);
    } else row.state = submission ? "check_before_retry" : "queued";
    rows.push(row);
  }
  return rows;
}
export async function report(dir, c) {
  const rows = await states(dir, c);
  const category = c.category || c.batch;
  const archive = join(dir, "archive", "group-" + category);
  await mkdir(archive, { recursive: true });
  const tiles = [];
  for (const row of rows) {
    const { n, file, state, width, height } = row;
    const x = Number(n) - 1;
    let image = "";
    if (
      state === "saved" &&
      dirname(resolve(file)) === resolve(dir) &&
      /^\d{3}\.(png|jpg|webp)$/.test(basename(file))
    ) {
      const dest = join(archive, basename(file));
      try {
        await copyFile(
          file,
          dest,
          constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE,
        );
      } catch (e) {
        if (e.code !== "EEXIST") throw e;
        if ((await digest(dest)) !== (row.sha256 || (await digest(file))))
          row.archiveConflict = true;
      }
      const thumb = await readFile(join(dir, ".thumbs", n + ".jpg")).catch(
        () => null,
      );
      const src = thumb
        ? "data:image/jpeg;base64," + thumb.toString("base64")
        : basename(file);
      image = '<image width="246" height="246" href="' + src + '"/>';
    }
    const label =
      n + " · " + (width && height ? width + " × " + height : state);
    tiles.push(
      '<g transform="translate(' +
        (12 + (x % 4) * 260) +
        " " +
        (12 + Math.floor(x / 4) * 285) +
        ')"><rect width="246" height="246" fill="#edf0f5"/>' +
        image +
        '<text x="123" y="267" text-anchor="middle" font-family="sans-serif" font-size="14">' +
        label.replaceAll("&", "&amp;").replaceAll("<", "&lt;") +
        "</text></g>",
    );
  }
  const summary = {
    batch: c.batch,
    category,
    total: rows.length,
    saved: rows.filter((r) => r.state === "saved").length,
    rows,
  };
  const preview = join(dir, "overview.svg");
  await atomic(
    preview,
    '<svg xmlns="http://www.w3.org/2000/svg" width="1050" height="' +
      (Math.ceil(rows.length / 4) * 285 + 16) +
      '"><rect width="100%" height="100%" fill="white"/>' +
      tiles.join("") +
      "</svg>",
  );
  await atomic(join(dir, "summary.json"), JSON.stringify(summary, null, 2));
  return { preview, archive, saved: summary.saved, total: summary.total };
}
