# dsh-workspace-skills

DeepSeek Harness（DSH）本地插件：把已经下载到各工作区的 Skills 以及用户级 Skills 单独列出来，按**工作区**管理每个 Skill 在哪些工作区的对话中可用，也支持设为全局、写备注，以及在工作区之间移动工作区技能。

## 功能

- 在左侧栏底部增加 **「技能」** 图标（English UI 下为 **Skills**），打开后是一张平铺的 Skill 列表。
- 每个 Skill 默认收起为一张类似插件市场的圆角长方形卡片，**三个并排**显示（等宽三列；可用宽度不足时自动变为两列或单列），卡片内显示 **名称**、**备注**（未填写时显示「暂无备注」）和 **描述**（未提供时显示「暂无描述」）。名称单行，备注最多三行，描述最多五行，超出以省略号截断；描述取自 Skill 元数据，悬停可看全文。点击卡片才展开该 Skill 的全部功能，展开的卡片会占满整行以便操作，再次点击收起。各卡片独立展开，不互相影响。含英文描述或已有译文的卡片，会在收起状态的右下角直接显示翻译操作。
- 展开后展示：描述与校验提示、来源（工作区名称与路径，或「用户技能 · .dsh / .agents」）、相对技能目录的路径、类型（目录技能 / 单文件技能）、文件数与占用大小、更新时间，以及备注编辑、工作区分配、全局开关和移动控件。
- **英文描述一键翻译为简体中文**：收起卡片上最多显示五行中文译文，并带「译」标记；不必先展开卡片，直接点右下角的「翻译」即可翻译这一个技能。翻译完成后同一位置变为「显示原文」，可随时切回中文；点卡片本体仍可展开查看完整描述和全部管理功能。标题栏的「翻译全部」会逐个翻译当前仍为英文的描述并显示进度。原文 `SKILL.md` 和接口中的原始 `description` 不会被改写，只把译文保存在本机缓存中，重启后仍可使用。
- 翻译按需触发，不会在打开页面时自动把描述发到外部：点击翻译后，英文描述（混合文本中只发送英文句子）会以匿名请求发送到 Microsoft Bing 翻译服务，不携带 DSH 账号、Cookie 或本地路径。失败时不会缓存半成品，可以重试；服务不可用或超时不影响技能管理、原文显示和其他功能。
- 支持搜索（名称、描述、备注、工作区、用户级来源）以及筛选：全部 / 已启用 / 全局 / 未启用。
- 每个 Skill 独立设置：
  - **适用工作区**：勾选一个或多个已注册工作区；也可以打开「全局启用」，让它在所有现有和以后新建的工作区中自动启用。
  - **备注**：最多 4000 字的个人备注，可写用途、来源、启用建议等。备注只保存在本机并显示在卡片上，不会注入模型提示词，也不会改写 `SKILL.md`。
- 工作区里的 Skill 仍可「移动」到另一个工作区；移动后自动刷新列表，并通过 Skills 注册表让技能缓存失效。用户级 Skill 的卡片不显示移动控件，因为它们是全局共享文件，不属于某个工作区。
- 设置保存在当前 DSH profile 的 `plugin-data/dsh-workspace-skills/settings.json`，译文缓存保存在同目录的 `translations.json`（损坏时自动备份并重建），重启后保留。

## 工作区可见性规则

DSH 每次为某个对话（agent）组装技能目录、或模型调用 `skill` 工具读取技能时，本插件都会按该对话的工作目录确定它所属的工作区，再通过 `ctx.skills.registerProvider` 返回结果。工作区归属取**包含该目录的最深一层已注册工作区**。

对每个校验通过的工作区 Skill：

1. **未单独设置（默认）**：只在它自己所属工作区的对话中启用，包括该工作区下的子目录。
2. **全局启用开启**：在所有已注册工作区中启用，包括以后新建或加入的工作区；界面里的具体工作区勾选会显示为全选并锁定，之前保存的勾选仍保留但不生效，关闭全局后恢复。
3. **指定工作区**：只在被勾选的工作区内的对话中启用；即使对话就在 Skill 所属工作区，没有勾选也不可用。空列表表示在所有工作区都关闭。
4. **未启用**：不会进入该对话的技能目录，`skill` 工具也取不到它。

对每个校验通过的用户级 Skill（默认来自 `~/.dsh/skills` 与 `~/.agents/skills`）：

1. **未单独设置（默认）**：在所有已注册工作区的对话中启用。这是用户级 Skill 原本的共享范围，因此新增此面板后，之前下载到用户目录但没显示出来的 Skill 会直接恢复可用。
2. **全局启用开启**：同样在所有工作区启用，并覆盖具体工作区列表。
3. **指定工作区**：只在被勾选的工作区启用；空列表表示在所有工作区关闭。
4. **未启用**：该对话中返回禁用占位，`skill` 工具取不到它。

设置的是工作区，不是单个对话：某个工作区被勾选后，该工作区里现有及以后新建的普通对话都会使用这个 Skill。本插件不改动磁盘上的 `SKILL.md` 或 frontmatter。

**关于同名优先级与遮蔽**：DSH 注册表按技能名称去重，rank 越小越优先。本插件统一用 rank 50，并按以下顺序为每个名称选出一个候选：

1. 当前工作区里已启用的工作区技能；
2. 当前工作区里被关闭的工作区技能（禁用占位）；
3. 已启用的用户级技能；
4. 被关闭的用户级技能（禁用占位）。

因此，同一个工作区技能和用户级技能重名时，工作区技能优先；关闭该工作区技能后，它的禁用占位仍然优先于用户级技能，不会意外回退到用户级版本。关闭用户级技能同样会遮住原生文件系统 provider 或更低优先级的同名运行时 / 插件技能。校验不通过的 Skill 永远不会被暴露给模型。用户级目录按 `.dsh`、`.agents` 的顺序扫描，同名时先出现的根优先。

**内容完全相同的重复副本只显示一张卡片。** 扫描时会校验通过校验的每个 Skill 的整个目录内容（递归包含 `SKILL.md`、脚本、参考资料等所有文件；单文件技能按文件内容），生成 SHA-256 指纹。名称和指纹都相同的副本视为同一份 Skill：优先保留第一个用户级副本（扫描顺序为 `.dsh` → `.agents`），并隐藏其他用户级副本以及所有工作区中的相同副本。工作区里只是同名的不同版本不会被合并，仍按上面的优先级生效。

- 备注跟着这张唯一的卡片走。如果之前只在被隐藏的工作区副本上写过备注、而用户级卡片还没有备注，插件会自动把备注迁移并保存到用户级副本；已有用户级备注不会被覆盖，原工作区副本的备注记录也会保留。
- 之后如果修改了工作区副本（哪怕只改一个附属文件，使指纹不同），它就会作为独立的同工作区版本重新显示出来，并恢复使用自己的备注。两个用户级目录中的完全相同的副本也按先出现的根合并，隐藏副本的禁用状态不会让 Skill 重新出现。
- 指纹只用于本地面板的去重展示，不会修改或删除磁盘上的任何 Skill 文件。

## 扫描范围

扫描两类目录：

- 工作区技能：每个已注册工作区的 `<工作区路径>/.dsh/skills`；
- 用户级技能：`~/.dsh/skills`（遵循 `DSH_HOME`，默认 `~/.dsh`）与 `~/.agents/skills`（遵循 `DSH_AGENTS_HOME`，默认 `~/.agents`）。环境变量中的 `~` 会按当前用户主目录展开。

识别的条目：

- `<skills>/<name>/SKILL.md` 的目录技能（整个目录一起移动，包含附属脚本、参考资料等）；
- `<skills>/<name>.md` 的单文件技能。

不会改动用户级技能文件，也不会移动它们；不会扫描工作区内的 `.agents/skills` / `.claude/skills`、DSH 内置技能或任何插件自带技能。以点开头的隐藏条目（包括 `.system`）不会被当成技能。

## 设置与移动规则

- 设置按「来源 ID + skills 目录下的条目名」保存：工作区技能用工作区 ID，用户级技能用 `user:dsh` / `user:agents`。记录结构为 `{ note?, global?, workspaces? }`：
  - `workspaces` 省略或为 `null`：默认；工作区技能只在所属工作区启用，用户级技能在所有已注册工作区启用；
  - `workspaces: []`：在所有工作区关闭；
  - `workspaces: ["ws-a", "ws-b"]`：只在列出的工作区启用；
  - `global: true`：全局启用，覆盖具体工作区列表但不删除它。
- 移动工作区 Skill 时，备注、全局开关和具体工作区列表一起迁移到新位置。若原设置是默认（未指定工作区），移动后默认跟随到新工作区；显式勾选和全局设置保持不变。如果目标位置残留了更早同名条目的旧设置，会被本次移动的设置覆盖；移动一个没有设置的 Skill 会清掉目标位置的残留设置，不会让新来的 Skill 继承别人的备注。用户级 Skill 不能移动。
- 同一 Skill 的名称在校验通过后由 frontmatter 的 `name` 决定。显式启用或设为全局前会检查目标工作区里是否已有**另一个同名的已启用工作区 Skill**，有则拒绝（`SKILL_CONFLICT`）。默认 Skill 始终算在自己的所属工作区启用；设为全局会与任何仍可能启用的同名 Skill 冲突；空列表不启用任何工作区，因此不会制造冲突。移动一个默认 Skill 会改变它启用的工作区，所以移动前也会做同样的冲突检查，冲突时不会改动磁盘。内容不同的用户级 Skill 与工作区 Skill 或另一个用户级根重名时不报冲突，按上面的优先级取一个；内容完全相同则按指纹合并为一张卡片。元数据无效的 Skill 会被拒绝显式启用（`SKILL_INVALID`），但仍可写备注、查看校验提示或移动（仅工作区技能）。
- 设置文件采用「写临时文件再重命名」的原子替换；损坏的 JSON 会被改名保留为 `settings.json.corrupt-<时间戳>`，然后从空设置开始，不会静默覆盖原文件。
- 源工作区与目标工作区不能相同；目标工作区必须存在；只允许移动可识别的技能条目；目标已有同名条目时直接拒绝（`NAME_CONFLICT` 或 `SKILL_NAME_CONFLICT`），不会覆盖。
- 同一磁盘卷内移动使用原子 `rename`；跨卷时复制到目标目录的隐藏临时条目，再重命名到最终位置，最后删除源条目；若删除源失败会回滚目标副本。
- 所有移动请求在进程内串行执行；如果磁盘移动成功但设置迁移写盘失败，响应会带 `settingsWarning`，界面也会提示，不会假装完全成功。
- 移动的是磁盘上的技能文件本身，不是 DSH 的会话记录或工作区注册信息；工作区列表来自 DSH 的 `workspaceRegistry`。本插件不读取会话列表。

## 安装到 DSH Desktop

独立源码仓库：<https://github.com/xxgA717/dsh-workspace-skills>。本包也收录在插件合集 <https://github.com/xxgA717/dsh-plugins-monorepo/tree/main/packages/dsh-workspace-skills>。插件只用 Node.js 内置模块，不需要安装第三方依赖或构建。

```powershell
git clone https://github.com/xxgA717/dsh-workspace-skills.git
```

1. 把克隆下来的 `dsh-workspace-skills` 目录放到任意固定位置；后续升级前先确认该目录没有未提交的本地修改。
2. 在目标 profile 的 `package.json`（Windows 默认 `C:\Users\<你>\.dsh\profiles\desktop\package.json`）中：
   - `dependencies` 增加 `"dsh-workspace-skills": "link:<本目录绝对路径>"`；
   - `dsh.profile.bundles` 数组末尾追加 `"dsh-workspace-skills"`。
3. 确保 profile 的 `node_modules\dsh-workspace-skills` 指向本目录（包管理器 link 会自动创建；Windows 也可用 `mklink /J` 创建目录联接）。
4. 保存 `package.json` 后，DSH 的 HMR 会监听 profile 清单并重新组合插件（通常几秒内生效）；若当前版本未启用 HMR 或未自动生效，重启 DSH 即可。
5. 打开左侧栏底部的「技能」图标。若侧栏面板处于折叠状态，先展开侧栏面板托盘。

卸载：从 `dsh.profile.bundles` 与 `dependencies` 中移除本插件，删除对应的 `node_modules` 链接，然后重启 DSH。卸载不会删除工作区里的技能文件或已保存的设置。

## 本地接口

插件在 DSH Web 服务器上注册 `/dsh-workspace-skills` 前缀路由，沿用 DSH 自身的登录认证，不额外暴露端口。请求体上限 64 KiB，`POST` 必须使用 `Content-Type: application/json`。

- `GET /dsh-workspace-skills/state`：返回版本 3 快照。
- 顶层含 `ok`、`version`（当前为 3）、`generatedAt`、`revision`、`settingsAvailable`、`workspaces[]`、`skills[]`、`totals`。
- `workspaces[]`：仅真实已注册工作区，含 `id`、`title`、`path`、`workspaceExists`、`skillsDir`、`skillsDirExists`、`skills[]`（可能带 `error`）。用户级根是合成来源，不放在这里。
- `skills[]` 是平铺列表，包含工作区技能和用户级技能。每个 Skill 含 `id`、`workspaceId`、`workspaceTitle`、`workspacePath`、`rootLabel`、`userLevel`、`entry`、`kind`、`name`、`declaredName`、`description`、`descriptionTranslation`（命中的缓存译文 `{ text, targetLanguage }`，未翻译时为 `null`）、`translationNeeded`（描述是否含需要翻译的英文）、`whenToUse`、`valid`、`issues`、`sizeBytes`、`fileCount`、`updatedAt`、`note`、`global`、`workspaces`（`null` 或工作区 ID 数组）、`effectiveWorkspaceIds`（按当前设置实际启用的已注册工作区）、`enabledCount`、`defaultAll`。用户级 Skill 的 `workspaceId` 为 `user:dsh` / `user:agents`，`rootLabel` 为 `.dsh/skills` / `.agents/skills`。
- `totals`：`workspaces`、`skills`、`validSkills`、`globals`。
- `POST /dsh-workspace-skills/update`：请求体 `{ "workspaceId": "...", "entry": "...", "note"?: "...", "global"?: true/false, "workspaces"?: ["..."] | null }`，只修改出现的字段；`workspaceId` 可以是真实工作区 ID，也可以是用户级来源 ID `user:dsh` / `user:agents`。`workspaces` 里的 ID 必须来自已注册工作区，不能写用户级来源 ID。`workspaces: null` 表示清除具体工作区设置、恢复默认（工作区技能仅在所属工作区启用；用户级技能在所有工作区启用）。成功返回 `{ ok: true, state: {...} }`。
- `POST /dsh-workspace-skills/move`：只用于工作区技能。请求体 `{ "fromWorkspaceId": "...", "toWorkspaceId": "...", "entry": "<skills 目录下的条目名>" }`，成功返回 `{ ok: true, moved: { entry, name, kind, crossDevice }, state: {...} }`（设置迁移写盘失败时另有 `settingsWarning`，此时磁盘已移动但旧设置未能迁移）。用户级来源 ID 会被拒绝为未知工作区。
- `POST /dsh-workspace-skills/translate`：按需翻译一个技能的英文描述。请求体 `{ "id": "<state 中技能的 id>" }`，成功返回 `{ ok: true, id, translation: { text, targetLanguage: "zh-CN" }, cached, cacheSaved }`。同一描述的并发请求只调用一次翻译服务，后续请求直接命中本机缓存；`cacheSaved: false` 表示译文仅在内存中可用，尚未写入磁盘。原始描述不会被修改。错误码包括 `NOTHING_TO_TRANSLATE`（400）、`TRANSLATION_TOO_LONG`（400）、`TRANSLATION_TIMEOUT`（504）、`TRANSLATION_UNAVAILABLE` / `TRANSLATION_FAILED` / `TRANSLATION_INVALID_RESPONSE`（503/502/502）；失败不写缓存。
- 错误统一为 `{ ok: false, code: "...", message: "..." }`，例如 `BAD_REQUEST`、`INVALID_NOTE`、`NOTE_TOO_LONG`、`INVALID_GLOBAL`、`INVALID_WORKSPACES`、`TOO_MANY_WORKSPACES`、`SKILL_INVALID`、`SKILL_CONFLICT`、`NAME_CONFLICT`、`SKILL_NAME_CONFLICT`、`SAME_WORKSPACE`、`UNKNOWN_WORKSPACE`、`SOURCE_MISSING`、`TARGET_MISSING` 等。

## 开发与测试

要求 Node.js >= 22.5（仅使用内置模块，无第三方运行时依赖）。

```powershell
cd dsh-workspace-skills
node --check lib.js
node --check store.js
node --check translate.js
node --check index.js
node --check client.js
node --test test/*.test.mjs
```

测试覆盖：

- 工作区技能扫描、frontmatter 与 invocation 解析校验；
- 同卷移动、跨卷复制回退、删除源失败回滚、同名冲突、非技能拒绝；
- 设置的规范化、清洗、备注/全局/工作区更新、移动时迁移与残留清理、损坏文件恢复、原子保存；
- 真实 Skills provider 契约（通过 DSH 注册表的候选校验规则）：全局 / 指定多个工作区 / 工作区默认 / 全部关闭，最深工作区归属，禁用遮蔽仅限当前工作区，远端执行主机查询不返回本地技能；
- 用户级根扫描与展示、默认在所有工作区启用、指定工作区 / 全局 / 恢复默认 / 全部关闭、备注与分配持久化、无效用户技能拒绝启用、用户级与工作区同名时的优先级和禁用遮蔽；
- 整个技能目录的 SHA-256 指纹、完全相同的用户级 / 工作区副本合并为一张卡片、备注自动迁移、隐藏副本不会在关闭后重新启用、修改附属文件后恢复为独立版本、多个用户级根之间的相同副本去重；
- 英文 / 中英混合描述识别、逐句翻译并保留排版、匿名翻译请求与响应校验、超时和错误映射、并发请求合并、失败不缓存、译文缓存持久化 / 淘汰 / 损坏恢复、服务重启后仍能读取译文、原文不被覆盖；
- `POST /update` 持久化、校验与按工作区判断的同名冲突；`POST /move` 迁移备注与工作区分配并失效缓存、拒绝会制造同名冲突的移动；
- HTTP 方法、内容类型、请求体上限、错误码、并发移动串行化、设置不可用与工作区注册表不可用降级；
- 客户端模块在桩环境下的注册（`main` 与 `sidebar.panellist` 两个槽位）；收起卡片的翻译操作位于摘要按钮之外，点击「翻译」调用单卡翻译，翻译中禁用并显示进度，已有译文时可切换原文 / 中文，展开后操作不重复显示，纯中文卡片不显示翻译按钮。

## 目录结构

| 文件 | 作用 |
| --- | --- |
| `index.js` | 宿主端 Cordis 插件：HTTP 路由、请求校验、串行队列、Skills provider、工作区映射、缓存失效 |
| `lib.js` | 纯逻辑：技能扫描、frontmatter 解析、移动（可注入文件系统操作便于测试） |
| `translate.js` | 按需翻译：英文句子识别、匿名翻译请求、译文缓存与原子持久化 |
| `store.js` | 设置模型：备注、全局开关、工作区分配、规范化、原子读写与损坏恢复 |
| `client.js` | Web 客户端模块：侧栏入口、Skill 卡片列表、备注与工作区分配界面（React，无构建步骤） |
| `cordis.patch.yml` | 把插件插入 DSH profile 的 bundle patch |
| `test/` | Node 内置测试运行器的单元测试、设置测试与路由测试 |
