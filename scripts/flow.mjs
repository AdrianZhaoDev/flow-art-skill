import { loadPool, validatePool, identity, choose, advance } from "./pool.mjs";
import { ratePattern, usagePattern } from "./quota.mjs";
const digest = (c) =>
  hash(
    c.pool
      ? [identity(c.pool.accounts), c.prompts]
      : [c.project, c.prompts, c.space, c.profileId],
  );
const mark = (group, s) =>
  pause(
    group,
    s.rate ? "rate" : s.blocked || s.restricted ? "review" : "quota",
  );
import {
  limitPattern,
  gate,
  pause,
  paused,
  unpause,
  submit,
} from "./quota.mjs";
import { download, queued, fatal, dismiss } from "./download.mjs";
export { download };
import { report, states, atomic, validFile } from "./report.mjs";
import { setTimeout as sleep } from "node:timers/promises";
import { readFile, mkdir, writeFile, unlink, stat } from "node:fs/promises";
import { join, isAbsolute } from "node:path";
import { homedir } from "node:os";
import { createHash } from "node:crypto";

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
function validateBatch(c) {
  if (
    !/^[a-z][a-z0-9_-]{0,47}$/.test(c.batch || "") ||
    typeof c.batch !== "string"
  )
    throw Error("Invalid batch");
}
export function validate(c) {
  validateBatch(c);
  if (c.pool) validatePool(c.pool);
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
  if (
    c.category !== undefined &&
    (typeof c.category !== "string" ||
      !/^[a-z][a-z0-9_-]{0,47}$/.test(c.category))
  )
    throw Error("Invalid category");
  if (
    c.minIntervalSeconds !== undefined &&
    (!Number.isInteger(c.minIntervalSeconds) ||
      c.minIntervalSeconds < 1 ||
      c.minIntervalSeconds > 120)
  )
    throw Error("minIntervalSeconds must be 1–120");
  return c;
}
const editor = '[contenteditable="true"][role="textbox"]';
// The operator must also match this failure to the current prompt in Flow.
function canRetryFailure(s, previous) {
  return (
    !previous.prior &&
    !previous.hadFailure &&
    !s.rate &&
    !s.blocked &&
    !s.draft &&
    !s.restricted &&
    s.failedFree &&
    hash(s.ids) === hash(previous.before)
  );
}
export async function inspect(p) {
  return p.evaluate(
    ({ editor, pattern, rate, usage }) => {
      const visible = (e) =>
        e.getClientRects().length &&
        getComputedStyle(e).visibility !== "hidden";
      const boxes = [...document.querySelectorAll(editor)].filter(visible);
      const buttons = [...document.querySelectorAll("button")].filter(visible);
      const models = buttons
        .map((b) => b.innerText)
        .filter((t) => /Nano Banana/i.test(t));
      const submit = buttons.filter((b) =>
        /^(开始生成|Generate|Start generation|Create)$/i.test(
          b.ariaLabel || "",
        ),
      );
      const media = [
        ...document.querySelectorAll("flow-image-tile img[data-media-id]"),
      ];
      const text = document.body.innerText.replace(
        boxes[0]?.innerText || "",
        "",
      );
      // Only a quota notice can qualify its own generic "try later" wording.
      const quota = new RegExp(usage, "i");
      const notices = text.split(/\n\s*\n/);
      const quotaFree = notices.some((part) => {
        const match = quota.exec(part);
        return (
          match &&
          /未计费|不计费|未扣费|未扣除点数|未收取费用|not charged|weren.t charged|no credits were charged/i.test(
            part.slice(match.index, match.index + 180),
          )
        );
      });
      const retryLater = notices.some((part) =>
        /稍后重试|try again later/i.test(
          part.replace(
            new RegExp(
              "(?:" +
                usage +
                ")[，。、,.!！：:\\s]*(?:请|please\\s+)?(?:稍后重试|try again later)",
              "gi",
            ),
            "",
          ),
        ),
      );
      const failedFree =
        quotaFree ||
        text
          .split(/\n\s*\n/)
          .some((part) =>
            /(?:生成失败|未能生成|检测到异常活动|检测到了异常活动|unusual activity detected|无法生成|generation failed|failed to generate|couldn.t generate|生成出错)[\s\S]{0,180}(?:未计费|不计费|不会收取费用|不会扣除点数|未扣费|未扣除点数|未收取费用|no credits (?:were )?(?:used|charged)|not charged|weren.t charged)/i.test(
              part,
            ),
          );
      const restricted =
        retryLater ||
        /验证码|安全验证|正在生成|正在处理|生成中|generation in progress|账号受限|异常流量|异常活动|unusual activity|verify (?:your|that)|captcha|unusual traffic|account restricted|suspicious activity/i.test(
          text,
        );
      return {
        failedFree,
        restricted,
        url: location.origin + location.pathname.replace(/\/$/, ""),
        rate: new RegExp(rate, "i").test(
          document.body.innerText.replace(boxes[0]?.innerText || "", ""),
        ),
        limited: new RegExp(pattern, "i").test(
          document.body.innerText.replace(boxes[0]?.innerText || "", ""),
        ),
        editor: boxes.length === 1,
        draft: boxes[0]?.innerText.trim() || "",
        model: models.length === 1 ? models[0] : "",
        submit: submit.length === 1 ? submit[0].ariaLabel : null,
        blocked: [
          ...document.querySelectorAll(
            '[role=dialog],iframe[src*="recaptcha"]',
          ),
        ].some(visible),
        ids: [...new Set(media.map((i) => i.dataset.mediaId).filter(Boolean))],
        ready: media
          .filter((i) => i.complete && i.naturalWidth > 0)
          .map((i) => i.dataset.mediaId),
      };
    },
    {
      editor,
      usage: usagePattern.source,
      rate: ratePattern.source,
      pattern: limitPattern.source,
    },
  );
}
function check(s, c) {
  if (s.url !== c.project || s.blocked)
    throw Error("Wrong project or blocked. Inspect the current space.");
  if (!s.editor || !s.submit || !/[x×]\s*1\b/i.test(s.model))
    throw Error("Select Nano Banana x1 and check the editor");
}
export async function runPage(
  p,
  c,
  {
    root = join(homedir(), "FlowArt"),
    observe = inspect,
    save = download,
    timeout = 180000,
    downloadOnly = false,
    retryMs = 1000,
    profile = c.profileId,
    pageFor,
    retryItem,
    intervalMs = (c.minIntervalSeconds ?? 15) * 1000,
  } = {},
) {
  validate(c);
  if (
    retryItem !== undefined &&
    (!c.pool ||
      downloadOnly ||
      !Number.isInteger(retryItem) ||
      retryItem < 1 ||
      retryItem > c.prompts.length ||
      c.approvedCount !== c.prompts.length)
  )
    throw Error("Invalid retry item or approval");
  const dir = join(root, "batch-" + c.batch);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const batch = c,
    pool = c.pool,
    locks = [];
  try {
    for (const account of pool?.accounts ?? [c]) {
      const lock = join(root, "project-" + hash(account.project) + ".lock");
      await once(lock, { batch: c.batch, time: new Date().toISOString() });
      locks.push(lock);
    }
    const manifest = join(dir, "manifest.json");
    if ((downloadOnly || retryItem) && !(await exists(manifest)))
      throw Error("No existing batch to recover");
    if (!(await exists(manifest)))
      await once(manifest, {
        digest: digest(c),
        count: c.prompts.length,
      });
    if ((await read(manifest)).digest !== digest(c))
      throw Error("Batch changed");
    const files = [],
      pending = [];
    async function result(state, more = {}) {
      const output = { state, files, pending, ...more };
      try {
        output.summary = await report(dir, c);
      } catch (e) {
        output.reportError = e.code || "Report failed";
      }
      return output;
    }
    const skip = new Set();
    for (let i = 0; i < batch.prompts.length; i++) {
      if (retryItem && retryItem !== i + 1) continue;
      const prompt = batch.prompts[i],
        c = { ...batch };
      const base = join(dir, String(i + 1).padStart(3, "0"));
      const submitted = base + ".submitted.json",
        generated = base + ".media.json",
        done = base + ".saved.json";
      if (pool && (await exists(submitted))) {
        const record = await read(submitted);
        if (record.prior) skip.add(record.prior.slot);
      }
      const replay = await exists(done);
      if (replay) {
        const saved = await read(done);
        if (await validFile(saved)) {
          files.push(saved.file);
          continue;
        }
        if ((await exists(saved.file)) || !(await exists(generated))) {
          pending.push({ item: i + 1, reasons: ["check_file"] });
          continue;
        }
      }
      if (await exists(join(dir, "STOP"))) return result("stopped");
      if (downloadOnly && !(await exists(generated))) continue;
      let slot, prior;
      if (pool) {
        if (retryItem) {
          if (replay || (await exists(generated)) || !(await exists(submitted)))
            throw Error("Expected unresolved submission");
          prior = await read(submitted);
          const owner = pool.accounts[prior.slot];
          if (!owner || !Number.isInteger(prior.slot))
            throw Error("Unknown submission owner");
          const original = await observe(await pageFor({ ...batch, ...owner }));
          check(original, owner);
          if (!canRetryFailure(original, prior))
            return result("pending_review", { item: retryItem });
          skip.add(prior.slot);
          slot = await choose(root, pool, skip);
          if (slot === -1) return result("no_backup", { item: retryItem });
        } else if (await exists(submitted)) slot = (await read(submitted)).slot;
        else if (await exists(generated))
          throw Error("Missing submission owner");
        else {
          slot = await choose(root, pool, skip);
          if (slot === -1) return result("quota_paused", { item: i + 1 });
        }
        if (!Number.isInteger(slot) || !pool.accounts[slot])
          throw Error("Unknown submission owner");
        Object.assign(c, pool.accounts[slot]);
        p = await pageFor(c);
      }
      const group = gate(root, pool ? c.profileId : profile);
      const retryAccount = async () => {
        if (
          !pool ||
          (!prior && (await exists(submitted))) ||
          (await paused(group))?.reason !== "quota"
        )
          return false;
        skip.add(slot);
        return true;
      };
      let s = await observe(p);
      if (s.url === c.project && s.limited && !(await exists(generated))) {
        await mark(group, s);
        if (!s.blocked && (await retryAccount())) {
          i--;
          continue;
        }
        return result("quota_paused", { item: i + 1 });
      }
      if (s.url !== c.project || s.blocked)
        throw Error("Check project and login");
      if (!(await exists(generated))) {
        if (prior || !(await exists(submitted))) {
          const halted = await submit(group, intervalMs, async () => {
            if (await exists(join(dir, "STOP"))) return "stopped";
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
            if (s.url === c.project && s.limited) {
              await mark(group, s);
              if (s.blocked) throw Error("Check project and login");
              return "quota_paused";
            }
            check(s, c);
            if (s.draft) throw Error("Unsent draft present");
            if (s.restricted || s.rate || (prior && s.failedFree))
              return "pending_review";
            await p.click("css=" + editor);
            await p.keyboard.insertText(prompt.trim());
            const ready = await observe(p);
            if (ready.limited || (await paused(group))) {
              if (ready.url !== c.project || ready.blocked)
                throw Error("Check project and login");
              if (ready.limited) await mark(group, ready);
              return "quota_paused";
            }
            check(ready, c);
            if (
              ready.draft !== prompt.trim() ||
              hash(ready.ids) !== hash(s.ids)
            )
              throw Error("Prompt or gallery changed");
            // A crash after this marker must never cause an automatic second click.
            if (prior) {
              const owner = pool.accounts[prior.slot];
              const original = await observe(
                await pageFor({ ...batch, ...owner }),
              );
              check(original, owner);
              if (
                !canRetryFailure(original, prior) ||
                ready.restricted ||
                ready.failedFree ||
                ready.rate
              )
                return "pending_review";
              if (await exists(join(dir, "STOP"))) return "stopped";
              await atomic(
                submitted,
                JSON.stringify({ before: s.ids, slot, prior }),
              );
            } else
              await once(submitted, {
                before: s.ids,
                slot,
                hadFailure: s.failedFree || undefined,
              });
            await p.click('loc=role:button[name="' + ready.submit + '"]');
          });
          if (halted === "quota_paused" && (await retryAccount())) {
            i--;
            continue;
          }
          if (!halted && pool) await advance(root, pool, slot);
          if (halted) return result(halted, { item: i + 1 });
        }
        const { before, hadFailure } = await read(submitted);
        {
          await p.waitForFunction(
            ({ previous, pattern, oldFailure }) =>
              new RegExp(pattern, "i").test(document.body.innerText) ||
              (!oldFailure &&
                /异常活动|unusual activity|本次生成不计费|本次未计费/i.test(
                  document.body.innerText,
                )) ||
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
            {
              previous: before,
              pattern: limitPattern.source,
              oldFailure: !!hadFailure,
            },
            { timeout, polling: 1000 },
          );
          const next = await observe(p);
          if (next.url === c.project && next.limited) {
            await mark(group, next);
            if (!next.ids.some((id) => !before.includes(id)) || next.blocked)
              return result("quota_paused", { item: i + 1 });
          }
          if (next.url !== c.project || next.blocked)
            throw Error("Review project");
          const fresh = next.ids.filter((id) => !before.includes(id));
          if (fresh.length > 1) throw Error("Ambiguous gallery changes");
          if (fresh.length === 1 && next.ready.includes(fresh[0])) {
            await once(generated, { id: fresh[0] });
          }
        }
        if (!(await exists(generated)))
          return result("pending_review", { item: i + 1 });
      }
      const { id } = await read(generated);

      const guard = async () => {
        const current = await observe(p);
        if (current.url === c.project && current.limited)
          await mark(group, current);
        if (current.url !== c.project || current.blocked)
          throw Object.assign(Error("Check project and login"), {
            code: "FLOW_STOP",
          });
        if (!current.ids.includes(id))
          throw Object.assign(Error("Result not visible in project"), {
            code: "NOT_VISIBLE",
          });
      };
      const reasons = [];
      let record;
      for (let attempt = 1; attempt <= 4; attempt++) {
        try {
          record = await queued(root, async () => {
            await guard();
            try {
              return await save(p, id, base, { guard, timeout: 45000 });
            } catch (e) {
              if (fatal(e)) throw e;
              if (save === download) {
                await guard();
                await dismiss(p);
              }
              throw e;
            }
          });
          break;
        } catch (e) {
          if (fatal(e)) throw e;
          const reason = /timeout|timed out/i.test(e.message)
            ? "timeout"
            : /zero.sized|0x0/i.test(e.message)
              ? "hidden_control"
              : /image|decode/i.test(e.message)
                ? "invalid_image"
                : e.code || "download_error";
          reasons.push(reason);
          await atomic(
            base + ".pending.json",
            JSON.stringify({ attempts: attempt, reasons }),
          );
          if (["NOT_VISIBLE", "EEXIST"].includes(e.code) || attempt === 4)
            break;
          await sleep(retryMs * attempt);
        }
      }
      if (!record) {
        pending.push({ item: i + 1, reasons });
        continue;
      }
      const info = typeof record === "string" ? { file: record } : record;
      const saved = { ...info, attempts: reasons.length + 1, reasons };
      if (replay) await atomic(done, JSON.stringify(saved));
      else await once(done, saved);
      if (await exists(base + ".pending.json"))
        await unlink(base + ".pending.json");
      files.push(info.file);
      console.log("Saved", info.file);
    }
    return result(
      retryItem && !pending.length
        ? "retry_saved"
        : pending.length
          ? "partial"
          : downloadOnly
            ? "download_pass_complete"
            : "complete",
    );
  } finally {
    await Promise.all(locks.map((lock) => unlink(lock)));
  }
}
async function connect(c, open) {
  const existing = (await listTaskSpaces()).find((s) => s.name === c.space);
  if (existing && c.profileId && existing.profileId !== c.profileId)
    throw Error("Verify profile in ego lite");
  const create = open && !existing;
  const task = create
    ? await createTaskSpace(
        c.space,
        c.profileId ? { profileId: c.profileId } : {},
      )
    : await useTaskSpace(c.space);
  const profile = (await listTaskSpaces()).find(
    (s) => s.name === c.space,
  )?.profileId;
  if (c.profileId && profile !== c.profileId)
    throw Error("Verify profile in ego lite");
  if (create) await task.page("p1").goto(c.project);
  return { task, profile };
}
export async function flow(action, path, number) {
  if (!isAbsolute(path)) throw Error("Absolute JSON path required");
  const raw = await read(path);
  validateBatch(raw);
  const dir = join(homedir(), "FlowArt", "batch-" + raw.batch);
  if (action === "stop") {
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "STOP"), "");
    return;
  }
  const pool = raw.pool === true ? await loadPool() : undefined;
  if (raw.pool !== undefined && !pool) throw Error("Expected pool: true");
  const c = validate({ ...raw, ...pool?.accounts[0], pool });
  if (action === "status") {
    const rows = await states(dir, c);
    console.log({
      dir,
      states: rows.map((x) => x.state),
      ...(pool ? { accounts: rows.map((x) => x.account ?? null) } : {}),
      stop: await exists(join(dir, "STOP")),
      pending: rows.filter((r) => r.state === "download_pending"),
    });
    return;
  }
  if (action === "report") {
    const manifest = await read(join(dir, "manifest.json"));
    if (manifest.digest !== digest(c)) throw Error("Batch changed");
    console.log(await report(dir, c));
    return;
  }
  if (pool && ["run", "recover", "retryFailed"].includes(action)) {
    if (action === "retryFailed" && !Number.isInteger(number))
      throw Error("Specify failed item number");
    if (action !== "recover" && c.approvedCount !== c.prompts.length)
      throw Error("Check user authorization and approvedCount");
    const pages = new Map();
    console.log(
      await runPage(null, c, {
        downloadOnly: action === "recover",
        retryItem: action === "retryFailed" ? number : undefined,
        pageFor: async (a) => {
          if (!pages.has(a.space))
            pages.set(a.space, (await connect(a, false)).task.page("p1"));
          return pages.get(a.space);
        },
      }),
    );
    return;
  }
  if (pool && number === undefined) {
    if (!["open", "check", "finish"].includes(action))
      throw Error("Specify account number");
    for (let i = 1; i <= pool.accounts.length; i++) await flow(action, path, i);
    return;
  }
  if (pool) {
    if (!Number.isInteger(number) || !pool.accounts[number - 1])
      throw Error("Invalid account number");
    Object.assign(c, pool.accounts[number - 1]);
    console.log({ account: number });
  }
  const { task, profile } = await connect(c, action === "open");
  const group = gate(join(homedir(), "FlowArt"), profile);
  if (action === "finish") {
    await task.finish({ keep: [] });
    return;
  }
  const p = task.page("p1");

  if (action === "unpause") {
    const s = await inspect(p);
    check(s, c);
    if (s.limited || s.draft)
      throw Error("Resolve limit notice or draft first");
    await unpause(group);
    console.log({ paused: false });
    return;
  }
  if (action === "open" || action === "check") {
    const s = await inspect(p);
    if (s.url === c.project && s.limited) await mark(group, s);
    console.log({
      project: s.url === c.project,
      limited: s.limited,
      failedFree: s.failedFree,
      restricted: s.restricted,
      paused: !!(await paused(group)),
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
  if (
    action !== "recover" &&
    (action !== "run" || c.approvedCount !== c.prompts.length)
  )
    throw Error("Check user authorization and approvedCount");
  console.log(
    await runPage(p, c, { downloadOnly: action === "recover", profile }),
  );
}
