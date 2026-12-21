# dsh-task-board（定时任务面板）

DSH 窗口最底下那行状态栏里多一枚「定时任务」胶囊（在余额那几枚胶囊旁边），点开是一整块面板，把**这台机器上会自己跑起来的东西**放在一起。入口只有这一处：侧栏不再放第二个入口，避免同一个面板在界面上出现两回。

| 区块 | 数据来源 | 为什么需要它 |
| --- | --- | --- |
| Windows 计划任务 | `Get-ScheduledTask`，只留名字 / 路径 / 动作里带 `dsh` `deepseek` `harness` 的 | 官方「自动化任务」页只看 DSH 内部的 schedule。11 月 20 日那次瓦罗兰特闪退，就是旧会话注册的 `dsh-restart-*` 计划任务在 23:55/23:56/23:58 弹出可见 PowerShell 窗口抢了前台 —— 那些任务在 GUI 里原本一个都看不见 |
| DSH 内部定时任务 | `ctx.schedule.list()`（和「自动化任务」页同一份数据） | 在这里能一次看到全部，不用来回切页 |

两边都支持：立即运行 / 停用 / 启用 / 删除。新建有两种：

- **Windows 计划任务**：一次性、每天、每隔 N 分钟。脚本写到 `$DSH_HOME/task-board/scripts/<名字>.ps1`，任务动作固定为
  `powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "<脚本>"`，并默认把任务本身也标成 Hidden。
  「隐藏窗口」这个勾选框就是上次闪退的解药。
- **DSH 内部任务**：每天 HH:mm / 每隔 N 秒 / 五字段 cron，走 `ctx.schedule.create()`。

### 任务完成后自动删除

两边都有这个勾选框，落法不同，因为它俩的「完成」不是一回事：

| 哪边 | 勾上之后 | 实现 |
| --- | --- | --- |
| Windows 计划任务 | 脚本跑到最后把自己 `Unregister-ScheduledTask` 掉，列表里立刻消失 | 创建时把这段追加进 `scripts/<名字>.ps1` 尾部；列表里带「跑完即删」徽章的是脚本尾巴里有 `Unregister-ScheduledTask` 的（宿主读脚本文件判断，带 mtime 缓存） |
| DSH 内部任务 | 任务跑到 `ended`（规则没有下一次了，比如一次性 / COUNT 用完）时自动删掉 | `schedule` 服务不接受自定义字段，标记只能自己记：`$DSH_HOME/task-board/auto-delete.json`。宿主每 20 秒扫一遍 `schedule.list()`，面板关着也照跑；顺手把已经不存在的 id 从清单里清掉 |

注意「每天 / 每隔 N 分钟」的 Windows 任务勾上它，等于**只跑第一次** —— 跑完就 unregister 自己，循环也就没了。要长期循环就不要勾。

行内还有一个 `自动删：开/关` 按钮，能对**已经建好**的 DSH 内部任务补勾或取消，不用重建。

### 多选批量操作

两块列表的左上都有一枚「全选」，每行左边也有自己的多选框。选中之后卡片标题行右边冒出批量按钮：

- Windows：批量启用 / 批量停用 / 批量删除
- DSH 内部：批量暂停 / 批量恢复 / 批量删除

批量删除是两步（点一下变「确认删除 N 个？」，6 秒不点自动收回，和单条删除一致）。批量执行是一条一条打原来的单条接口（两边都没有真正的批处理入口），所以会照实报「成功几个、失败几个、哪几个失败」，个别失败不影响其余的。

## 布局

```
index.js            宿主半：注册 /dsh-task-board/* 路由，调 ps/board.ps1 与 ctx.schedule
client.js           浏览器半：状态栏胶囊（DOM 注入）+ 浮层面板，不占任何侧栏槽位
ps/board.ps1        Windows 计划任务的全部真实操作（list / windows-op / windows-create）
cordis.patch.yml    bundle 补丁：insert 一个 id=task-board
```

`ps/board.ps1` 必须存成 **UTF-8 with BOM**：Windows PowerShell 5.1 读无 BOM 的 .ps1 会按 GBK 解码，中文全变乱码并直接语法报错。

## 接口

- 所有路由都先问一遍 DSH 的 `connection.requestRejection`：Host/Origin 不对、或浏览器没带登录态，直接回 401/403；跨站页面调不动。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/dsh-task-board/state.json` | `{ ok, windows: [{ …, autoDelete }], native: { ok, items, total }, autoDelete: [id] }` |
| POST | `/dsh-task-board/windows.json` | `{ op: run\|enable\|disable\|delete\|harden, path, name }` |
| POST | `/dsh-task-board/windows-create.json` | `{ name, kind: once\|daily\|every, at\|time\|everyMinutes, script, hidden, deleteAfterRun }` |
| POST | `/dsh-task-board/native.json` | `{ op: run\|pause\|resume\|delete, id }` |
| POST | `/dsh-task-board/native-create.json` | `{ title, prompt, kind: daily\|every\|cron, time\|everySeconds\|expression }` |
| POST | `/dsh-task-board/auto.json` | `{ id, autoDelete: boolean }` → `{ ok, autoDelete: [id] }`，只有 DSH 内部任务用得上 |

所有写操作只接受回环 Host（`127.0.0.1` / `localhost` / `::1`），别的机器连上端口也改不了计划任务。

## 安装

本插件收录在 [xxgA717 的 DSH 插件集](../../README.md#在-dsh-中安装)。在 DSH 插件市场的索引源中添加该仓库的 Git 索引地址，搜索「定时任务面板」即可从市场安装固定到精确提交的版本。

首次安装后重启一次 DSH。本地改源码时，可在 `packages/dsh-task-board` 目录运行 `dsh plugin add link:<本包目录的绝对路径>`；如果此前装过本地链接版本，先移除本地版再安装市场版，避免重复加载。

## 自检

```powershell
# 列表（应返回一行 JSON 数组）
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ps\board.ps1 list

# 建一个隐藏窗口的每日任务再删掉
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ps\board.ps1 windows-create < body.json
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ps\board.ps1 windows-op < body.json
```

已实测：`list` / `windows-create`（daily + hidden，落在 `\dsh-board\`）/ `windows-op delete` 三条路径都返回 `{"ok":true}`。

## 更新记录

- **0.2.0** — 两件事。① 新建时多一个「任务完成后自动删除」：Windows 侧是脚本尾巴追加 `Unregister-ScheduledTask`（原来只有一次性任务能勾，现在每天 / 每隔几分钟也能勾，等于只跑一次）；DSH 内部侧是宿主记一份 id 清单（`$DSH_HOME/task-board/auto-delete.json`），每 20 秒扫一遍 `schedule.list()`，任务到 `ended` 就摘掉。行内另加 `自动删：开/关`，能给已存在的任务补勾。② 两块列表都加了多选框和「全选」，选中后可以批量启用 / 停用（Windows）或批量暂停 / 恢复 / 删除（DSH 内部），批量删除要二次确认。
- **0.1.1** — 只保留底部状态栏那一枚「定时任务」胶囊。以前底部胶囊 2.5 秒内没挂上就会顺手往侧栏底部注册一个文字入口，而状态栏稍后渲染出来时胶囊又挂上了，于是侧栏和状态栏各有一个入口。现在侧栏入口整段删掉（连同 `sidebar.footer.action` 的注册与对应的 CSS），挂不上就只是不显示，不再补第二个。
