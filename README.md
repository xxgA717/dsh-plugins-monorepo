# xxgA717 的 DSH 插件集

这里收录我为 [DeepSeek Harness（DSH）](https://github.com/deepseek-ai/deepseek-harness) 写的 5 个插件。每个插件是 `packages/` 下的独立包，仓库根目录的 `index.json` 是一份可直接添加给 DSH 插件市场的 format-1 索引。

## 收录的插件

| 显示名称 | npm 包名 | 分类 | 功能 |
| --- | --- | --- | --- |
| 学生福利状态栏 | `@local/dsh-student-perks` | 用量与福利 | 底部常驻显示阿里云学生券与账户余额、DeepSeek API 余额、蚂蚁 mass 积分和 DeepSeek 峰谷计价时段 |
| 定时任务面板 | `@local/dsh-task-board` | 效率工具 | 在同一个面板管理 DSH 创建的 Windows 计划任务和 DSH 内部定时任务，支持运行、停用、启用、删除、新建、自动删除和批量操作 |
| 任务邮件提醒 | `@local/dsh-task-mail-notifier` | 通知提醒 | 会话回合结束时用 SMTP 发邮件到手机；侧边栏同时管理邮件提醒、IM 会话免打扰、完成语音和发信邮箱 |
| 微信富文本渲染 | `@local/dsh-weixin-rich` | 消息增强 | 把微信回答中的 LaTeX、表格和代码块渲染为适合手机阅读的 PNG，并保留 Unicode 纯文本兜底 |
| 工作区默认模型 | `dsh-workspace-model-defaults` | 配置增强 | 每个工作区独立设置新会话的默认模型与推理等级，也可调整全局默认 |

各插件的配置、权限、数据位置和已知边界见对应包内的 README。

## 在 DSH 中安装

向 DSH 插件市场添加下面这个 **Git 索引源**：

```text
git+https://github.com/xxgA717/dsh-plugins-monorepo.git
```

1. 打开 DSH 的插件市场，在索引源设置中添加该地址。
2. 保存后重新打开或刷新市场；新索引受市场缓存时间影响，最多约 10 分钟可见。
3. 搜索上表中的中文显示名称，打开插件详情并点击安装。

索引默认从 `main` 分支读取仓库根目录的 `index.json`，不需要 npm 发布。每个版本都用 **Git 提交 SHA + 子目录** 精确固定，例如 `packages/dsh-student-perks`；市场安装的是某个确定版本的代码。

本仓库是私有仓库。DSH 宿主机上的 Git 需要已有读取该仓库的权限：

- 在桌面端使用同一 Windows 用户运行即可复用 Git Credential Manager 中已保存的 GitHub 登录；
- 如果市场提示 Git authentication / permissions 错误，先用该用户执行一次 `git ls-remote https://github.com/xxgA717/dsh-plugins-monorepo.git` 完成认证，再刷新市场；
- 不要把个人访问令牌写进索引地址、插件清单或仓库文件。

首次从市场安装后，重启一次 DSH，让新插件的宿主入口和界面注册生效。已经通过本地目录链接安装的插件，如要改为市场版本，先在插件管理中移除本地版本，再安装市场条目，避免同一插件同时加载两份。

### 插件提示

- **学生福利状态栏**：装好后从底部胶囊打开对应面板，在界面里配置自己的账号或密钥。仓库不带任何 AccessKey、API Key 或登录会话。
- **定时任务面板**：主要面向 Windows；创建、修改和删除计划任务需要相应系统权限。
- **任务邮件提醒**：装好后在侧边栏「任务提醒」里填写发信邮箱和 SMTP 授权码。授权码只保存在本机 DSH 数据目录，不进仓库；如果不使用，请在邮箱或插件面板停用提醒。
- **微信富文本渲染**：供 `@xmanrui/dsh-im` 的微信通道使用，首次启用会按自身逻辑给本机已安装的 dsh-im 打补丁，详情见该包 README。普通网页对话不经过这条通道。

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
│  └─ dsh-workspace-model-defaults/
├─ scripts/build-index.mjs    # 读取包清单和提交信息，生成 index.json
├─ scripts/check-index.mjs    # 不依赖第三方包的仓库与索引自检
└─ .github/workflows/validate.yml
```

## 发布一个新版本

需要 Node.js 22.5 或更新版本，生成索引只需要 Node.js 和 Git，没有第三方 npm 依赖。修改插件后：

1. 更新对应包的 `package.json` 版本号，并更新包内 README。
2. 提交代码改动，例如 `git commit -am "feat(student-perks): ..."`。
3. 运行 `npm run index:build`，把新版本固定到刚提交的 SHA，并生成 `index.json`。
4. 运行 `npm run check` 确认索引中的版本、提交和包清单一致。
5. 提交 `index.json`（例如 `chore: publish plugin index`），然后 `git push`。

不要把修改后的包内容和旧索引一起直接推送；先提交包代码、再生成并提交索引，能保证市场中的精确版本始终指向已存在且清单一致的提交。GitHub Actions 在每次推送后运行同一套检查。

## 许可

根仓库与各插件均采用 MIT License，各包内保留自己的 LICENSE 文件。
