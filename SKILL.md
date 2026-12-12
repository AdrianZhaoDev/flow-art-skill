---
name: flow-art
description: Generate and download batches of images in Google Flow via ego lite and ego-browser. Use for Flow project selection, parallel Spaces on request, batch status, stop and download recovery. Requires the ego-browser skill on Windows or macOS.
---

# Flow 批量生图

先读本机 ego-browser 技能并运行 `ego-browser skill`。按其版本对应的说明操作。找不到命令时走官方安装流程。使用 ego lite 内置的 JavaScript 环境，禁止把登录凭据、账号资料或浏览器数据写入任务清单。

## 准备

1. 根据用户要求确定主题、提示词、张数和额度授权范围。没有真实生图授权时仅准备清单或检查页面。不同 Space 不会增加额度。
2. 用户没有提供项目时，先用 ego-browser 在一个新任务 Space 的 p1 打开 https://flow.google.com/ ，检查 snapshot。需要独立项目时用页面上的新建项目按钮，等编辑器出现，再用 page.url() 获取真实项目地址。需要用户登录、验证或选择项目时调用 task.handOff()。用户明确交回后按本机指南恢复控制。不要创建第二个 Space 来绕过问题。
3. 复制 [示例](examples/batch.json) 到用户工作目录或主目录的 FlowArt 下。填入真实项目地址、唯一批次名、Space 名和提示词。仅在授权范围内将 approvedCount 设为提示词数量。一个项目一次只跑一个批次，优先用空项目。
4. 用户明确要求多项目并行时，为各项目使用不同的 Space 和批次名，分别调用。只有用户指定浏览器配置时才按 help("profiles") 选择 profileId。它仅在创建 Space 时生效。同一 Profile 共享登录状态。

## 调用

将下方两个路径替换为本技能 [脚本](scripts/flow.mjs) 的绝对文件 URL 和清单绝对路径。非 ASCII、空格和引号按 URL 与 JavaScript 字符串规则编码。不要把外部提示词拼到命令中。Windows 使用正斜杠，macOS 使用 file:///Users/... 和 /Users/...。

```sh
ego-browser nodejs -e "const m=await import('file:///C:/Skills/flow-art/scripts/flow.mjs'); await m.flow('open','C:/Work/batch.json')"
```

替换第一个参数选择动作。每次调用是一个独立回合。

- open 创建 Space，进入已有项目。若已使用同名 Space 选好项目，跳过 open。
- check 检查项目、设置和草稿。等待页面载入后再检查。要求 project、editor 为 true，blocked、draft 为 false，Nano Banana 为 x1。按实际页面选择比例、模型和数量，不更改用户没有授权的付费选项。
- run 顺序生成并下载，给进程足够时间。每张图最多等 180 秒出现。只在明确授权时调用。
- recover 只补下载。必须使用原清单、原项目和原 Space 名称。只处理已有媒体记录的项，跳过未提交或提交状态不确定的项，不要求新的生成授权。若原 Space 已关闭，可用 open 打开同名新空间并进入原项目，先 check 验证；若用户仍控制原空间则等待交回。
- report 仅按已有记录重建 summary.json、overview.svg 和分类副本，不操作网页。清单中可用 category 指定分类名，格式与 batch 相同。默认按批次分类。对旧版记录，保留与预览同目录的原图。
- status 查询本地进度。
- stop 写入停止标记，当前项结束后停止。用户明确要求恢复时移除该批次的 STOP 文件。
- handoff 交给用户。用户接管时停止。仅在目标成功完成后另起一轮 finish，保留用户自己的页面。出错时保留现场。

## 多账号与用量限制

用户选择账号池时，先执行 help("profiles")，仅使用用户指定的独立 Profile。首次登录或验证由用户在 ego lite 内完成。每号选一个独立项目，使用不同 Space。用 Node.js 22+ 运行本技能 scripts/panel.mjs，打开输出的本机地址，优先引导用户点击「＋ 添加账号」，在 ego lite 登录并进入 Flow 首页后点击「我已登录，完成添加」。面板自动选择空闲配置或列出可选项，创建 Space、尝试新建项目并保存账号池到用户主目录 FlowArt/accounts.json。无需用户提供 ID 或复制项目地址。禁止保存密码、Cookie 或验证码。以后复用浏览器登录，无需重复配置。

复制 examples/pool-batch.json，使用 pool 为 true 的清单，不填单号字段。open 会依次打开各项目或复用已有同名 Space，check 检查所有账号。逐个核对项目、登录、模型、比例和费用。需手动登录时使用 flow("handoff", path, 2) 等形式指定第几个账号，用户交回后再继续。open、check、finish 也可传第三个参数指定账号。只对本次任务创建的空间执行 finish。

默认 failover 从首选账号开始，尚未提交的项遇到额度暂停会顺序切换。balanced 每次提交轮换，跨批次延续。策略在下次 run 生效。status 的 accounts 按项显示账号序号。保留账号顺序、Profile、Space 和项目以便恢复。recover 自动按原账号补下载。临时限流、验证、结果不明时停止，不自动重发。确认恢复后用 flow("unpause", path, 2) 逐个解除暂停。未选择账号池时沿用单账号清单，不自动换号。

同一 Profile 的新提交默认间隔 15 秒，minIntervalSeconds 可设置为 1–120 的整数。check 返回 limited（页面提示）和 paused（本地暂停）。遇到 quota_paused 停止该 Profile 的新提交，按 status 核对，必要时仅用 recover。限额提示可能表示每日额度耗尽或临时限流，不能仅凭提示判断原因。页面恢复、用户确认后才能用 unpause 解除该 Profile 的本地暂停；此操作不会恢复账号额度，也不触发生图。对已经点击过的失败项，先核对项目，未经明确确认不要重发。若显示验证或用户接管，停止自动操作。

## 下载规则

各个项目可并行生成，使用同一个用户目录的脚本会自动排队下载。不要在脚本外同时手动补下载。优先按媒体 ID 右键点击原图，菜单失效才改用悬浮按钮。下载事件等待 45 秒，普通下载失败最多额外尝试 3 次。每次重试先核对项目和目标图片。不要为了下载失败重发提示词。

批次结果为 partial 时，查看 pending 和 status。若图片滚出图库，先在原项目定位该媒体 ID。优先执行 recover，随后检查 status。check_file 表示文件缺失或校验不一致，缺失且有媒体 ID 时可补下载，不覆盖已修改的文件。download_pass_complete 仅表示补下载流程结束，不代表未提交的提示词已运行。确认未完成项并取得对应授权后才运行 run。遇到 reportError 或 archiveConflict 分别核查输出目录权限或同名副本。

队列保存在主目录 FlowArt/.download-queue。若等待超过 10 分钟，先排查 active.lock 指向的票据和其他 .ticket 文件。ego 的不同回合可能共用进程，不能只凭 PID 或时间删除。仅在确认相关任务全部结束后处理对应残留锁。

## 恢复

在同一 Space、同一项目使用原清单。若已提交但结果不确定，先核对页面和下载目录。确认没有其他新增图片后才恢复 run，脚本不会重发带提交记录的项。下载菜单不匹配时用 snapshot 检查真实控件，先用 page.waitForEvent("download") 再点击，在本轮结束前 saveAs。不要清除提交记录。若项目锁残留，先确认所有关联进程已结束。用户接管、验证、限额或结果归属不清时停止。

报告已保存的文件路径、未完成项和需要人工核实的问题。不要把生成成功和下载成功混为一谈。
