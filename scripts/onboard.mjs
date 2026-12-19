// Runs inside ego-browser. Return only the selected configuration and project.
export async function onboard(action, account, api = globalThis) {
  if (action === "usage") {
    const { usage } = await import("./usage.mjs");
    return usage(account, api);
  }
  if (action === "profiles") {
    const raw = await api.profiles();
    return (Array.isArray(raw) ? raw : raw.profiles)
      .map((p, i) => ({
        id: p.profileId ?? p.id,
        name:
          p.name || p.displayName || p.profileName || "浏览器配置 " + (i + 1),
      }))
      .filter((p) => typeof p.id === "string" && p.id.trim());
  }
  const { space, profileId } = account;
  const verify = async () => {
    const found = (await api.listTaskSpaces()).find((s) => s.name === space);
    if (!found || found.profileId !== profileId) throw Error("Wrong profile");
  };
  if (action === "start") {
    const task = await api.createTaskSpace(space, { profileId });
    await verify();
    try {
      await task.page("p1").goto("https://flow.google.com/");
    } finally {
      await task.handOff();
    }
    return { waiting: true };
  }
  if (action !== "complete") throw Error("Invalid action");
  await verify();
  const task = await api.takeOverTaskSpace(space);
  let done = false;
  try {
    const page = task.userPage() ?? task.page("p1");
    const project = async (p) => {
      const url = new URL(await p.url());
      return url.origin === "https://flow.google.com" &&
        /^\/project\/[A-Za-z0-9_-]+\/?$/.test(url.pathname)
        ? url.origin + url.pathname.replace(/\/$/, "")
        : null;
    };
    const url = new URL(await page.url());
    if (url.origin !== "https://flow.google.com") return { waiting: true };
    if (!(await project(page))) {
      const snap = await page.snapshot();
      const buttons = String(snap)
        .split("\n")
        .filter(
          (line) =>
            /\bbutton\b/i.test(line) &&
            /(新建项目|新项目|创建项目|new project|create project)/i.test(line),
        );
      const ref = buttons.length === 1 && buttons[0].match(/@\d+|ref=\d+/)?.[0];
      if (!ref) return { manual: true };
      await page.click(ref);
      await page.waitForFunction(
        () => /^\/project\/[A-Za-z0-9_-]+\/?$/.test(location.pathname),
        undefined,
        { timeout: 15000 },
      );
    }
    const link = await project(page);
    if (!link) return { manual: true };
    const primary = task.page("p1");
    if ((await project(primary)) !== link) await primary.goto(link);
    await primary.waitForFunction(
      () =>
        [
          ...document.querySelectorAll(
            '[contenteditable="true"][role="textbox"]',
          ),
        ].some((e) => e.getClientRects().length),
      undefined,
      { timeout: 15000 },
    );
    if ((await project(primary)) !== link) return { manual: true };
    done = true;
    return { project: link };
  } catch {
    return { manual: true };
  } finally {
    if (!done) await task.handOff();
  }
}
