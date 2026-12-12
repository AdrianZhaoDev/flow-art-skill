# Flow Art Skill

让 AI 在 Google Flow 里批量生图，自动下载到电脑。你只需描述想要的图片、风格和数量。可以让一个项目按顺序出图，也可以让多个 ego lite Space 同时处理不同项目。

[让 AI 安装](#让-ai-安装) · [生成第一张图](#生成第一张图) · [四个空间并行](#四个空间并行) · [中断后继续](#中断后继续)

![ego lite 的四个 Space 同时运行，分别制作卡包、徽章、场景和像素插画](docs/images/flow-spaces.png)

*同一浏览器配置下的四个工作空间。每个空间有独立的 Flow 项目和批次，方便随时查看进度或接管。截图展示的是工作方式，Google 并未承诺固定的并发数。*

## 让 AI 安装

**复制下面整段，发给能在你电脑上运行命令、读写文件并加载 Skills 的 AI 助手。** 适用于 Windows 和 macOS。只需在系统弹出安装授权、首次设置、Google 登录或验证时亲自操作。日常使用无需配置 API Key 或额外安装 Node.js。

```text
请在我的电脑上安装并配置 Flow Art Skill，供当前 AI 客户端的所有项目使用。
仓库 https://github.com/AdrianZhaoDev/flow-art-skill

请直接执行以下步骤，无需让我手动敲命令。
1. 检测系统和当前客户端的用户级技能目录，检查是否已有 ego-browser 和 flow-art。
2. 如果缺少 ego lite，按 https://github.com/citrolabs/ego-lite 的
   skills/ego-browser/references/install.md 和对应系统说明安装官方应用。
   检查官方 ego-browser 技能是否就绪。不要自行导入我的浏览器数据或修改默认浏览器。
3. 下载上面 Flow Art 仓库的源码，检查 SKILL.md 和 scripts/flow.mjs。
   把技能安装到客户端识别的用户级 flow-art 文件夹，确保 SKILL.md 直接位于该目录下。
   保留 scripts、examples 和 docs。若已有本地改动，先备份，不要覆盖我的任务和图片。
4. 刷新技能，运行 ego-browser skill，按本机说明验证内置运行环境，
   导入 flow.mjs 并对 examples/batch.json 执行 status，只检查，不提交生图。
5. 打开 Google Flow 检查登录状态。遇到系统授权、首次设置、登录、验证码或必须重启客户端时，
   告诉我需要操作的那一步，等我完成后继续。不要索取密码或 Cookie。
6. 最后报告两个技能的安装位置、实际验证结果和未完成项。不要生成图片或购买服务。
```

<details>
<summary>已经装过？复制这段让 AI 更新或修复</summary>

```text
请检查当前客户端能否识别 ego-browser 和 flow-art，定位用户级安装目录。
从 https://github.com/AdrianZhaoDev/flow-art-skill 获取最新版本，
对比本地文件，备份差异后更新。保留我的 FlowArt 图片、批次、登录状态和其他技能。
运行 ego-browser skill，再用内置环境导入脚本，对示例清单执行 status。
如果发现多份安装，告诉我当前实际加载的是哪一份。只检查和修复，不提交生图。
```

</details>

## 生成第一张图

```text
用 flow-art 新建一个 Google Flow 项目，生成 1 张正方形蓝宝石章鱼徽章。
八条卷曲触腕，蓝色珐琅、抛光金边、纯白背景，正面居中，四周留白，无文字。
使用 Nano Banana 3，输出数量 x1。仅在页面明确显示本次消耗 0 点数时提交。
自动下载，检查文件能否打开，告诉我图片尺寸和本地路径。
```

Windows 上已用 ego-browser v2.3.1 跑通一次真实单图生成和下载，得到 2048 × 2048 的 JPG。实际分辨率取决于页面设置和账号可用选项。**0 点数仍可能计入每日用量**，具体限制见 [Google Flow 图片生成说明](https://support.google.com/flow/answer/16729550?hl=zh-Hans)。

## 四个空间并行

下面的任务共生成 **8 张图**。同一账号可复用登录状态，使用不同项目分开处理。每个项目内部按顺序生成，每批支持 1 至 50 条提示词。

```text
使用 flow-art，在同一个 ego lite 浏览器配置下开 4 个独立 Space。
每个 Space 新建一个 Flow 项目，分别使用唯一的批次名，四组并行，每组顺序生成 2 张。
1. packs：珍珠白卡包、赤焰金箔卡包，各 1 张，竖版 2:3。
2. badges：水晶矿石徽章、星系徽章，各 1 张，正方形，珐琅金边。
3. scenes：星空剧场、红幕舞台，各 1 张，竖版 9:16，中央留空。
4. pixel：像素风书房、像素风咖啡馆，各 1 张，横版 16:9。
合计 8 张，使用 Nano Banana 3，每次 x1。仅在页面显示 0 点数时提交。
每组按批次单独保存。遇到限流、验证、扣点提示或结果不确定时暂停对应批次，不重复提交。
最后按项目汇总已下载数量、文件夹路径和未完成项。
```

- **Space 管理项目，Profile 管理登录。** 同一 Profile 下的 Space 共享登录状态。使用多个账号时，请明确指定各自的 Profile。新建 Space 不增加账号额度。
- **一次只让一个批次操作同一项目。** 运行中避免在其他设备修改项目。脚本通过新增媒体 ID 识别结果，旧图延迟加载或外部操作可能造成误判。
- **设置检查失败时**，让 AI 关闭设置面板，确认编辑器没有草稿、模型为 Nano Banana、数量为 x1，再检查项目。脚本本身无法保证价格或余额，需要 AI 核对页面。

## 中断后继续

图片与进度保存在用户主目录下的 `FlowArt/batch-批次名/`。点击生成前会写入提交记录。停止任务会阻止下一次提交，已经发出的请求无法撤回。

```text
请用 flow-art 检查我上次的批次，先核对原清单、原项目和本地文件。
如果有多个未完成批次，先列出让我选。跳过已保存的图片，已生成的只补下载。
对提交结果不明确的项目先核查，不能确认就停下，不要改批次名重发。
只在原授权数量和费用范围内继续，最后给我文件路径和缺失项。
```

| 进度 | 含义 |
|---|---|
| queued | 尚未记录提交 |
| check_before_retry | 可能已提交，先核对项目 |
| download_pending | 已记录媒体 ID，等待下载 |
| saved | 已记录本地文件路径 |

## 开发与许可

- [技能操作说明](SKILL.md) · [示例清单](examples/batch.json) · [页面适配脚本](scripts/flow.mjs) · [ego lite](https://github.com/citrolabs/ego-lite)
- 开发测试使用 Node.js 22+，运行 `node --test`。CI 只测试模拟页面，不调用 Google Flow。多项目并发的完整下载结果与 macOS 实机体验仍待验证。
- 本项目与 Google、Citro Labs 无官方关联。代码采用 [MIT 许可](LICENSE)。请勿提交私人任务清单、项目链接、账号数据或生成记录。
