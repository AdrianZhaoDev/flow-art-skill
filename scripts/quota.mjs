import { join } from "node:path";
import { mkdir, unlink } from "node:fs/promises";
import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { queued } from "./download.mjs";
import { atomic, json } from "./report.mjs";

export const ratePattern =
  /请求过于频繁|生成过于频繁|too many requests|rate limit exceeded|try again in a few|操作频繁/i;
export const usagePattern =
  /(?:用量|配额|生成次数)已达(?:到)?(?:了)?(?:每日)?(?:限额|上限|限制)|已达(?:到)?(?:了)?(?:每日)?(?:用量|配额|生成次数)(?:限额|上限|限制)|(?:reached|hit|exceeded).{0,35}(?:usage limit|daily limit|generation limit|quota)|quota exhausted/i;
export const limitPattern = new RegExp(
  usagePattern.source +
    "|" +
    /额度已用完|配额已耗尽|out of (?:AI )?credits|insufficient (?:AI )?credits|已达到(?:了)?(?:用量|使用|每日|今天的|图片生成|生成次数|配额)(?:限制|限额|上限)?|已用完.{0,12}(?:额度|限额|次数)|请求过于频繁|生成过于频繁|too many requests|(?:reached|hit|exceeded).{0,45}(?:usage limit|daily limit|generation limit|quota)|rate limit exceeded/i
      .source,
  "i",
);

export function gate(root, profile) {
  const group = createHash("sha256")
    .update(profile || "default")
    .digest("hex");
  return join(root, ".submission", group);
}
export async function pause(dir, reason = "quota") {
  await mkdir(dir, { recursive: true });
  await atomic(
    join(dir, "paused.json"),
    JSON.stringify({ reason, time: new Date().toISOString() }),
  );
}
export async function unpause(dir) {
  await unlink(join(dir, "paused.json")).catch((e) => {
    if (e.code !== "ENOENT") throw e;
  });
}
export function paused(dir) {
  return json(join(dir, "paused.json"));
}
export async function submit(dir, interval, fn) {
  return queued(dir, async () => {
    if (await paused(dir)) return "quota_paused";
    const file = join(dir, "last.json");
    const last = await json(file);
    const remaining = (last?.time || 0) + interval - Date.now();
    if (remaining > 0) await sleep(Math.min(interval, remaining));
    if (await paused(dir)) return "quota_paused";
    const state = await fn();
    if (!state) await atomic(file, JSON.stringify({ time: Date.now() }));
    return state;
  });
}
