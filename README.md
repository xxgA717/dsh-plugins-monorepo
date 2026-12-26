# xxgA717 的 DSH 插件集

这里收录我为 [DeepSeek Harness（DSH）](https://github.com/deepseek-ai/deepseek-harness) 写的 6 个插件。每个插件是 `packages/` 下的独立包，仓库根目录的 `index.json` 是一份可直接添加给 DSH 插件市场的 format-1 索引。

## 收录的插件

| 显示名称 | npm 包名 | 分类 | 功能 |
| --- | --- | --- | --- |
| 余额查询 | `@local/dsh-student-perks` | 用量与福利 | 底部常驻显示 DeepSeek API 余额、阿里云学生券与账户余额、蚂蚁 mass 积分、蚂蚁数科官方 Token 用量和 DeepSeek 峰谷计价时段；四项可独立开关，积分优先显示并支持一键重新登录 |
| 定时任务面板 | `@local/dsh-task-board` | 效率工具 | 在同一个面板管理 DSH 创建的 Windows 计划任务和 DSH 内部定时任务，支持运行、停用、启用、删除、新建、自动删除和批量操作 |
| 任务邮件提醒 | `@local/dsh-task-mail-notifier` | 通知提醒 | 会话回合结束时用 SMTP 发邮件到手机；侧边栏同时管理邮件提醒、IM 会话免打扰、完成语音和发信邮箱 |
| 微信富文本渲染 | `@local/dsh-weixin-rich` | 消息增强 | 把微信回答中的 LaTeX、表格和代码块渲染为适合手机阅读的 PNG，并保留 Unicode 纯文本兜底 |
| 工作区默认模型 | `dsh-workspace-model-defaults` | 配置增强 | 每个工作区独立设置新会话的默认模型与推理等级，也可调整全局默认 |
| 工作区技能管理 | `dsh-workspace-skills` | 效率工具 | 在侧栏以三列卡片展示并管理工作区与用户级技能：备注、工作区分配、全局开关、移动、重复副本合并，以及按需英译中并缓存译文 |

各插件的配置、权限、数据位置和已知边界见对应包内的 README。

## 给别人安装：使用离线包（推荐）

如果对方的电脑访问 GitHub 不稳定，**不要让对方添加下面的 Git 索引源，也不要把本机的 `127.0.0.1` 镜像地址发给对方**。发这个文件即可：

在仓库的 [Releases](https://github.com/xxgA717/dsh-plugins-monorepo/releases) 下载附件 `dsh-plugins-offline-v1.0.0.tgz`（约 197 KiB，内含目录和 5 个插件的 npm 包）。它是普通附件，传到另一台电脑后即可使用，不依赖发送方的 DSH 进程、本机镜像或 GitHub 网络。

> 离线附件按发布版本冻结：`v1.0.0` 是加入「工作区技能管理」之前的历史包，仍含当时的 5 个插件。在线 Git 市场索引已包含第 6 个插件；下面的离线包操作说明与校验值仅对应 `v1.0.0`。

1. 确认对方已经在 DSH 中使用可视化插件市场 `dshmarket`（本项目验证版本为 **1.88.6**）。
2. 打开 **插件市场 → 设置 → 插件目录**，点击 **导入离线包**，选择上面这个 `.tgz` 文件。成功后应显示 **「已导入，共 5 个插件」**，目录列表中会出现「xxgA717 的 DSH 插件集 · 离线包」。
3. 搜索并打开需要的插件，逐个点击安装。市场会从 DSH 自己解压到本机数据目录的包文件安装（`file:` 来源），**不需要拉取 GitHub，也不需要从 npm 下载这 5 个插件**。请保留导入后的 DSH 数据目录，不要只保留外层安装包后再清理 DSH 的离线目录。
4. 安装后按提示重启一次 DSH，让宿主入口和界面注册生效。如果电脑原来装过同名插件的本地链接版或 Git 版，先移除旧版本，避免重复加载。

> 导入和安装能力由对方的 `dshmarket` 提供，而不是由普通压缩包或 GitHub 仓库自动提供。对方的市场版本如果过旧、没有「导入离线包」按钮，先升级 `dshmarket`。本离线包通过了两项实际验证：用 `dshmarket` 1.88.6 的原生解析器导入目录，5 个条目全部识别且目标均为本地 `file:` 包；用 DSH 的隔离 profile 从这 5 个包完成安装，5 个依赖、bundle 入口和 `cordis.patch.yml` 均存在。当前电脑的界面没有在验证过程中被操作或重启。

### 离线包的来源与校验

仓库维护者运行 `npm run offline:build` 即可重新生成离线包。脚本用本机 npm 将 `packages/` 下的五个包分别打包，再按 `dshmarket` 的离线目录格式封装；不需要先推送 GitHub。产物位于 `release/`，该目录不提交进 Git，发布时附加到 Releases。本次产物的 SHA-256：

```text
BDC1C26A9A90F7F51ECEFCFF70E4F0891BCF9E3D6425DCAF191C15BD3362EB50
```

## 在线安装：使用 Git 索引源

向 DSH 插件市场添加下面这个 **Git 索引源**：

```text
git+https://github.com/xxgA717/dsh-plugins-monorepo.git
```

1. 打开 DSH 的插件市场，在索引源设置中添加该地址。
2. 保存后重新打开或刷新市场；新索引受市场缓存时间影响，最多约 10 分钟可见。
3. 搜索上表中的中文显示名称，打开插件详情并点击安装。

索引默认从 `main` 分支读取仓库根目录的 `index.json`，不需要 npm 发布。每个版本都用 **Git 提交 SHA + 子目录** 精确固定，例如 `packages/dsh-student-perks`；市场安装的是某个确定版本的代码。

本仓库是公开仓库，只读拉取不需要 GitHub 令牌。但这种方式要求对方能稳定访问 `github.com:443` 以及索引指定的 Git 源；在国内网络或受限网络里，市场可能能读出目录，却在安装阶段卡在 Git 下载。这种情况下请用上面的离线包。不要把个人访问令牌写进索引地址、插件清单或仓库文件。

首次从市场安装后，重启一次 DSH，让新插件的宿主入口和界面注册生效。已经通过本地目录链接安装的插件，如要改为市场版本或离线包版本，先在插件管理中移除本地版本，再安装新条目，避免同一插件同时加载两份。

### 插件提示

- **余额查询**：在设置页或底部胶囊打开面板，可分别开启或关闭 DeepSeek、阿里云、蚂蚁 mass 积分和官方 Token 用量的显示；积分刷新失败时保留上次缓存并提示，可在面板或设置里一键重新登录蚂蚁 mass。在界面里配置自己的账号或密钥，仓库不带任何 AccessKey、API Key 或登录会话。
- **定时任务面板**：主要面向 Windows；创建、修改和删除计划任务需要相应系统权限。
- **任务邮件提醒**：装好后在侧边栏「任务提醒」里填写发信邮箱和 SMTP 授权码。授权码只保存在本机 DSH 数据目录，不进仓库；如果不使用，请在邮箱或插件面板停用提醒。
- **微信富文本渲染**：供 `@xmanrui/dsh-im` 的微信通道使用，首次启用会按自身逻辑给本机已安装的 dsh-im 打补丁，详情见该包 README。普通网页对话不经过这条通道。
- **工作区技能管理**：安装后从侧栏「技能」进入，设置与译文缓存只保存在本机 DSH profile。英文描述默认不翻译，只有点击「翻译」或「翻译全部」时才匿名请求 Bing 翻译服务；原始 `SKILL.md` 不会被改写，翻译失败不影响技能管理。

## 仓库结构

```text
.
├─ index.json                 # DSH 插件市场读取的 format-1 索引
├─ market/catalog.json        # 索引的中文/英文展示信息与分类
├─ packages/
│  ├─ dsh-student-perks/
│  ├─ dsh-task-board/
│  ├─ dsh-task-mail-notifier/
│  ├─ dsh-weixin-rich/
│  ├─ dsh-workspace-model-defaults/
│  └─ dsh-workspace-skills/
├─ scripts/build-index.mjs    # 读取包清单和提交信息，生成 index.json
├─ scripts/build-offline-bundle.mjs # 生成可直接导入 dshmarket 的离线包
├─ scripts/check-index.mjs    # 不依赖第三方包的仓库与索引自检
└─ .github/workflows/validate.yml
```

## 发布一个新版本

需要 Node.js 22.5 或更新版本，生成索引只需要 Node.js 和 Git，生成离线包还需要 npm 与系统 `tar`，没有第三方 npm 依赖。修改插件后：

1. 更新对应包的 `package.json` 版本号，并更新包内 README。
2. 提交代码改动，例如 `git commit -am "feat(student-perks): ..."`。
3. 运行 `npm run index:build`，把新版本固定到刚提交的 SHA，并生成 `index.json`。
4. 运行 `npm run check` 确认索引中的版本、提交和包清单一致。
5. 提交 `index.json`（例如 `chore: publish plugin index`），然后 `git push`。
6. 运行 `npm run offline:build` 生成新版离线包，把 `release/` 下的 `.tgz` 附加到对应 GitHub Release，并更新本 README 中的附件版本与 SHA-256。

不要把修改后的包内容和旧索引一起直接推送；先提交包代码、再生成并提交索引，能保证市场中的精确版本始终指向已存在且清单一致的提交。GitHub Actions 在每次推送后运行同一套检查。

## 许可

根仓库与各插件均采用 MIT License，各包内保留自己的 LICENSE 文件。
