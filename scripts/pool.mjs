import { join } from "node:path";
import { homedir } from "node:os";
import { json, atomic } from "./report.mjs";
import { gate, paused } from "./quota.mjs";
export const home = join(homedir(), "FlowArt");
export const configFile = join(home, "accounts.json");
export function validatePool(pool) {
  const { accounts, mode = "failover", preferred = 0 } = pool;
  if (
    !Array.isArray(accounts) ||
    !accounts.length ||
    accounts.length > 12 ||
    !["failover", "balanced"].includes(mode) ||
    !Number.isInteger(preferred) ||
    !accounts[preferred]
  )
    throw Error("请检查账号数量、首选账号和模式");
  if (
    accounts.some(
      (a) =>
        !a ||
        Object.keys(a).some(
          (k) => !["profileId", "space", "project"].includes(k),
        ),
    )
  )
    throw Error("每个账号只允许 Profile ID、Space 和项目地址");
  for (const field of ["profileId", "space", "project"]) {
    const values = accounts.map((a) => a[field]);
    if (
      values.some(
        (v) =>
          typeof v !== "string" ||
          !v.trim() ||
          v.trim() !== v ||
          v.length > 200,
      ) ||
      new Set(values).size !== values.length
    )
      throw Error(field + " 不能为空或重复");
  }
  if (
    accounts.some(
      (a) =>
        a.space.length > 100 ||
        !/^https:\/\/flow\.google\.com\/project\/[A-Za-z0-9_-]+$/.test(
          a.project,
        ),
    )
  )
    throw Error("请检查 Space 名称和 Flow 项目链接");
  return pool;
}
export const identity = (accounts) =>
  accounts.map((a) => [a.project, a.space, a.profileId]);
export async function loadPool() {
  const data = await json(configFile);
  if (!data) throw Error("请先运行 node scripts/panel.mjs 配置账号池");
  return validatePool(data);
}
export async function choose(root, pool, skip) {
  const { accounts, preferred = 0, mode } = pool;
  const last = await json(join(root, "rotation.json"));
  const start =
    mode === "balanced" && last?.key === JSON.stringify(identity(accounts))
      ? last.next
      : preferred;
  for (let i = 0; i < accounts.length; i++) {
    const slot = (start + i) % accounts.length;
    if (skip.has(slot)) continue;
    const flag = await paused(gate(root, accounts[slot].profileId));
    if (!flag) return slot;
    if (flag.reason !== "quota") return -1;
  }
  return -1;
}
export async function advance(root, pool, slot) {
  if (pool.mode === "balanced")
    await atomic(
      join(root, "rotation.json"),
      JSON.stringify({
        key: JSON.stringify(identity(pool.accounts)),
        next: (slot + 1) % pool.accounts.length,
      }),
    );
}
