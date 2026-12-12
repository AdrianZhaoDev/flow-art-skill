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
- status 查询本地进度。stop 写入停止标记，当前项结束后停止。用户明确要求恢复时移除该批次的 STOP 文件。
- handoff 交给用户。用户接管时停止。仅在目标成功完成后另起一轮 finish，保留用户自己的页面。出错时保留现场。

## 恢复

在同一 Space、同一项目使用原清单。若已提交但结果不确定，先核对页面和下载目录。确认没有其他新增图片后才恢复 run，脚本不会重发带提交记录的项。下载菜单不匹配时用 snapshot 检查真实控件，先用 page.waitForEvent("download") 再点击，在本轮结束前 saveAs。不要清除提交记录。若项目锁残留，先确认所有关联进程已结束。用户接管、验证、限额或结果归属不清时停止。

报告已保存的文件路径、未完成项和需要人工核实的问题。不要把生成成功和下载成功混为一谈。
