import { execFile } from "node:child_process";
import { promisify } from "node:util";
const run = promisify(execFile);
let pending = null,
  busy = false;
async function browser(action, account) {
  const moduleUrl = new URL("onboard.mjs", import.meta.url).href;
  const code =
    "const {onboard}=await import(" +
    JSON.stringify(moduleUrl) +
    ");console.log('FLOW_RESULT:'+JSON.stringify(await onboard(" +
    JSON.stringify(action) +
    "," +
    JSON.stringify(account ?? null) +
    ")))";
  try {
    const { stdout, stderr } = await run("ego-browser", ["nodejs", "-e", code], {
      windowsHide: true,
      timeout: 75000,
    });
    return JSON.parse(
      (stdout + "\n" + stderr)
        .split(/\r?\n/)
        .find((line) => line.startsWith("FLOW_RESULT:"))
        .slice(12),
    );
  } catch {
    throw Error(
      "无法连接登录窗口。请确认 ego lite 已启动。若窗口已关闭，请取消后重新添加。",
    );
  }
}
function keepLabels(data, accounts) {
  return Object.fromEntries(
    accounts.flatMap((a) =>
      typeof data?.labels?.[a.profileId] === "string"
        ? [[a.profileId, data.labels[a.profileId]]]
        : [],
    ),
  );
}
async function setup(body) {
  const data = (await json(configFile)) ?? {
    accounts: [],
    mode: "failover",
    preferred: 0,
  };
  if (body.action === "usage") {
    const { accounts } = validatePool(data);
    const rows = [];
    for (const account of accounts) {
      try {
        rows.push(await browser("usage", account));
      } catch {
        rows.push({ error: "无法连接 ego lite" });
      }
    }
    return { rows, time: Date.now() };
  }
  if (body.action === "cancel") {
    pending = null;
    return {};
  }
  if (body.action === "complete") {
    if (!pending) throw Error("请重新点击添加账号");
    const state = await browser("complete", pending);
    if (!state.project) return state;
    const { label, ...account } = pending;
    data.accounts.push({ ...account, project: state.project });
    data.labels = { ...data.labels, [account.profileId]: label };
    await atomic(configFile, JSON.stringify(validatePool(data), null, 2));
    pending = null;
    return { saved: true };
  }
  if (body.action !== "start") throw Error("操作无效");
  if (pending) return { waiting: true };
  if (data.accounts.length >= 12) throw Error("最多可添加 12 个账号");
  const choices = (await browser("profiles")).filter(
    (p) => !data.accounts.some((a) => a.profileId === p.id),
  );
  const selected = body.id
    ? choices.find((p) => p.id === body.id)
    : choices.length === 1
      ? choices[0]
      : null;
  if (!selected) return { choices };
  const account = {
    profileId: selected.id,
    space: "flow-" + randomUUID().slice(0, 12),
  };
  const result = await browser("start", account);
  pending = { ...account, label: selected.name };
  return result;
}
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { readFile, mkdir } from "node:fs/promises";
import { home, configFile, validatePool, choose } from "./pool.mjs";
import { atomic, json } from "./report.mjs";
import { gate, paused } from "./quota.mjs";
const token = "/" + randomUUID() + "/";
await mkdir(home, { recursive: true, mode: 0o700 });
const server = createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
  );
  try {
    const host = "127.0.0.1:" + server.address().port;
    if (
      req.headers.host !== host ||
      ![token, token + "pool", token + "setup"].includes(req.url)
    )
      return res.writeHead(404).end();
    if (req.url === token) {
      const html = await readFile(new URL("panel.html", import.meta.url));
      return res
        .writeHead(200, { "Content-Type": "text/html;charset=utf-8" })
        .end(html);
    }
    if (req.url === token + "setup" && req.method !== "POST")
      return res.writeHead(405).end();
    if (req.method === "POST") {
      if (
        req.headers.origin !== "http://" + host ||
        req.headers["content-type"] !== "application/json"
      )
        return res.writeHead(403).end();
      let body = "";
      req.setEncoding("utf8");
      for await (const part of req) {
        body += part;
        if (body.length > 32000) throw Error("配置过大");
      }
      if (busy) throw Error("正在处理，请稍后再试");
      busy = true;
      try {
        if (req.url === token + "setup") {
          res.setHeader("Content-Type", "application/json");
          return res.end(JSON.stringify(await setup(JSON.parse(body))));
        }
        const { mode, preferred, accounts, plans = {} } = validatePool(JSON.parse(body));
        const selected = Object.fromEntries(accounts.map(({ profileId }) => {
          const plan = Object.hasOwn(plans, profileId) ? plans[profileId] : "Pro";
          if (!["Free", "Plus", "Pro", "Ultra"].includes(plan)) throw Error("会员等级无效");
          return [profileId, plan];
        }));
        await atomic(
          configFile,
          JSON.stringify(
            {
              mode,
              preferred,
              accounts,
              labels: keepLabels(await json(configFile), accounts),
              plans: selected,
            },
            null,
            2,
          ),
        );
      } finally {
        busy = false;
      }
    }
    const data = await json(configFile);
    const flags = await Promise.all(
      (data?.accounts ?? []).map((a) => paused(gate(home, a.profileId))),
    );
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        data,
        flags,
        waiting: !!pending,
        next: data ? await choose(home, validatePool(data), new Set()) : -1,
      }),
    );
  } catch (e) {
    res.writeHead(400).end(e.message);
  }
});
server.listen(0, "127.0.0.1", () =>
  console.log("Flow Art  http://127.0.0.1:" + server.address().port + token),
);
