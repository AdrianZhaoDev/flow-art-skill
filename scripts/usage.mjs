// Read a fresh gallery without changing the working tab, filters or draft.
async function gallery() {
  const box = document.querySelector('.cdk-virtual-scrollable.page-container');
  if (!box) return null;
  const images = new Set(), videos = new Set();
  let today = false;
  for (let step = 0; step < 120; step++) {
    for (const row of box.querySelectorAll('.virtual-scroll-container > .virtual-item-container')) {
      if (row.classList.contains('date-header')) {
        const label = row.innerText.trim();
        if (!/^(Today|今天|今日)$/i.test(label)) {
          if (!today && !/yesterday|昨天|\d/i.test(label)) return null;
          return { images: images.size, videos: videos.size };
        }
        today = true;
      } else if (today) {
        for (const tile of row.querySelectorAll('flow-grid-tile-container')) {
          if (/\.(png|jpe?g|webp|gif|bmp|avif|heic|mov|mp4|webm|m4v)$/i.test(tile.ariaLabel?.trim())) continue;
          const id = tile.querySelector('flow-image-tile img[data-media-id]')?.dataset.mediaId;
          const video = tile.querySelector('flow-video-tile img.thumbnail')?.src;
          if (id) images.add(id);
          if (video) videos.add(video);
        }
      }
    }
    if (!today) return null;
    const before = box.scrollTop;
    box.scrollTop += box.clientHeight * 0.8;
    await new Promise(resolve => setTimeout(resolve, 160));
    if (before === box.scrollTop && before + box.clientHeight >= box.scrollHeight - 1)
      return { images: images.size, videos: videos.size };
  }
  return null;
}

export async function usage(account, api) {
  const space = (await api.listTaskSpaces()).find(s => s.name === account.space && s.profileId === account.profileId);
  if (!space) return { error: '请先打开绑定项目' };
  if (space.ownership !== 'agent') return { error: '等待交回浏览器控制权' };
  const task = await api.useTaskSpace(account.space);
  const page = await task.newPage();
  const result = {};
  try {
    await page.goto(account.project);
    await page.waitForFunction(() => document.querySelector('.virtual-scroll-container .date-header, [contenteditable=true][role=textbox]') !== null, undefined, {timeout: 12000});
    if ((await page.url()).split('?')[0] !== account.project) return {error:'请检查项目或登录'};
    const snap = await page.snapshot();
    const ref = snap.match(/button "Google (?:账号|帐号|Account).*?(ref=\d+)/i)?.[1];
    if (ref) {
      await page.click(ref);
      const menu = await page.snapshot();
      const value = menu.match(/([\d,]+)\s*(?:个?\s*Google Flow\s*(?:credits?|积分|点数)|(?:个|点)?\s*(?:AI )?积分)/i)?.[1];
      if (value) result.credits = Number(value.replaceAll(',', ''));
      await page.keyboard.press('Escape');
    }
    await page.waitForFunction(() => !!document.querySelector('.virtual-scroll-container .date-header'), undefined, {timeout: 8000});
    const counts = await page.evaluate(gallery);
    if (counts) Object.assign(result, counts);
    if (!counts || result.credits == null) result.error = !counts ? '图库未完整读取' : '积分未读取';
  } catch {
    result.error = '请检查登录或项目加载状态';
  } finally {
    await page.close();
  }
  return result;
}
