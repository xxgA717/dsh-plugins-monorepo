# 任务邮件提醒 · dsh-task-mail-notifier

回合（turn）一结束，就把结果用 SMTP 发到你的手机邮箱。默认走 163 邮箱
`smtp.163.com:465`（隐式 TLS + AUTH LOGIN），换成任何 SMTP 服务器只需改配置。
侧边栏底部带一个「任务提醒」入口：邮件提醒、IM 会话免打扰、鲸鱼挂件的完成语音，都在那一键开关。

- **Host + Client 两半**：宿主侧发信、存开关状态；客户端只在侧边栏底部挂一行入口，不注册工具、不拦截模型请求。
- **零依赖**：SMTP 客户端写在 `smtp.js` 里，只用 `node:tls` / `node:net`，不安装任何 npm 包。
- **只读事件流**：从 `session/event` 折叠状态，不调用已废弃的 `ownEvents()` / `snapshotEvents()`。

## 安装

本插件收录在 [xxgA717 的 DSH 插件集](../../README.md#在-dsh-中安装)。在 DSH 插件市场的索引源中添加该仓库的 Git 索引地址，搜索「任务邮件提醒」即可安装固定提交的市场版本，不需要 npm 发布。

本地改代码时不必推仓库，直接链目录：

```bash
dsh plugin add link:<本包目录的绝对路径>
```

装完**重启一次 DSH**：宿主侧的路由（`/account.json`、`/setup.html`、`/test.json`）只在启动时注册，
不重启就只有界面、点保存会看到 405。重启后侧边栏底部出现「📬 任务提醒」，点开填一次邮箱地址和授权码就能用。

仓库里**没有**任何授权码或真实邮箱凭据：生效的那份在本机 `%DSH_HOME%\task-mail-notifier\account.json`（0600），
或者走环境变量 `passwordEnv`。

## 装好之后长什么样

手机上收到的信：

```
✅ 任务完成
任务完成邮件提醒插件
会话      任务完成邮件提醒插件
说明      模型已经结束这一回合，可以查看结果了
模型      qwen-token-plan-cn/deepseek-v4.1-flash
耗时      31 分 10 秒
工具调用  9 次
结束时间  2026-11-19 00:12:47
工作目录  D:\work\my-project
会话 ID   9f3c1a2b7d

你的请求
生成一个插件，当任务完成后，在手机邮箱上提醒我……

最后回答（结尾）
插件 dsh-task-mail-notifier 已就绪：每个回合结束时……
```

状态徽章有五种：✅ 任务完成、⏸️ 等待你处理、❌ 任务失败、⚠️ 输出超限、⏹️ 已中止。

## 侧边栏的开关

侧边栏最底下、**设置**那一行旁边多出一行「📬 任务提醒」——点开是一个小面板：

| 面板里的东西 | 做什么 |
| --- | --- |
| **邮件提醒** 开关 | 关掉之后，任务结束不再发信（`turn/end` 的第一道闸门就把它拦掉，连日志都只记一行 `skip/disabled`） |
| **IM 会话不打扰** 开关 | 从聊天软件（dsh-im 之类）发起的会话，结束后**不发信** —— 回答已经推回聊天窗口了，再来封邮件是重复。默认开 |
| **完成语音** 开关 | 鲸鱼挂件（`dsh-whale-widget`）任务结束时响不响 |
| **发送测试邮件** | 立刻用当前配置发一封，验证授权码/网络通不通，不用等一个真回合 |
| **邮箱账号** › | 点进去是第二个界面：换发信邮箱、换授权码；「授权码去哪拿？」点一下就在同一块面板里展开教程（见下节） |

- 三个开关都是**一点就生效**，不重启、不刷新；状态落在磁盘上，重启 DSH 之后还记得。
- 侧边栏收成 56px 铁轨时，这一行只剩图标（📬 / 📪），点开面板的途径不变。
- 每 10 秒对一次真实状态：你在鲸鱼自己的面板里改、或者换个标签页改，这里会跟上。
- 没装鲸鱼挂件时，「完成语音」这一行自动消失，不会留个按不动的开关。
- 语音这一行要真正**立刻**安静，靠的是给鲸鱼客户端打的一行补丁（见下节）；没打补丁也能写设置文件，但要等页面刷新才生效。

### 面板里换发信邮箱

点「邮箱账号」进去，是一个小表单 —— 不用改配置文件、不用重启：

| 字段 | 说明 |
| --- | --- |
| 邮箱地址 | **必填**，也是新的登录账号。改域名会自动带出下面对应的服务器/端口 |
| 授权码 | `type=password`，**留空 = 不改**；换了邮箱地址就必须重新填（拿的还是 `535` 就是这个错） |
| 收件人 | 逗号分隔，留空就发给发信地址自己 |
| SMTP 服务器 / 端口 / 加密 | 收在「高级」里，一般不用碰；465 勾「隐式 TLS」，587/25 不勾（自动 STARTTLS） |

一个按钮：**保存**（写盘 + 立刻换掉内存里的账号，下一封信就走新邮箱）。要验证授权码和网络通不通，
回主面板点那一个**发送测试邮件** —— 表单里不再放第二个试发按钮。旁边「授权码去哪拿？」点一下就在面板里
展开 163 / QQ / Gmail / Outlook 各自的取码路径，不跳页、也不依赖宿主接口；完整版仍在
`/dsh-task-mail-notifier/setup.html`。

- 账号写在 `%DSH_HOME%\task-mail-notifier\account.json`，权限 0600，**授权码是明文**（和 `cordis.patch.yml` 里那份一样）。
- 这个文件优先于配置里的 `host`/`user`/`password`；删掉它、重启，就回到配置文件里的账号。
- 接口只回 `hasPassword: true/false`，任何时候都不回授权码 —— 面板里那个密码框永远是空的。
- 图文教程（含 163 / QQ / Gmail / Outlook 的授权码在哪、报错怎么读）：[`docs/EMAIL-SETUP.zh.md`](docs/EMAIL-SETUP.zh.md)。

### 「IM 会话」是怎么认出来的

宿主的消息来源里，浏览器输入和 IM 插件发来的 prompt 都是 `{ kind: 'user', rpcId }`，
`rpcId` 分不出是谁 —— 所以这里不看消息，看**会话自己的工作目录**：dsh-im 给每个渠道
单开一个目录（实测 `C:\Users\<你>\.dsh\im\dsh-im-weixin`），会话 header 里带着它。

- 默认正则：`[/\\](\.dsh[/\\]im|\.dsh-im)([/\\]|$)`（大小写不敏感），认 `%DSH_HOME%\im\*` 与 `~\.dsh-im\*`。
- IM 把工作目录挪到别处了？把 `imSessionPattern` 改成你自己的正则即可（照样是「cwd 命中就不发信」）。
- 想彻底关掉这道闸门：`skipIm: false`，或直接拨面板里那个开关。
- 判定只发生在本地，不上报、不外发。

### 完成语音为什么需要打补丁

`dsh-whale-widget` 只在页面加载时读一次自己的设置（`loadUsageSettings()` 的唯一次调用点在初始化里，没有轮询），
所以外部改设置文件要等下次刷新才生效。插件装好后会在鲸鱼客户端里插一行守卫：

```js
function playTaskEndSound(opts) {
  if (soundOn === false) return
  if (!o.preview && window.__dshwVoiceMuted === true) return // dsh-task-mail-notifier: 快捷开关即时静音
  ...
```

- 首次打补丁前把原文件备份成 `whale-widget.js.orig`，补丁是幂等的（重复运行不会叠加）。
- 手工管理：`node tools\patch-whale.mjs`（只检查）、`--apply`、`--revert`。
- 想彻底不管：把 `patchWhaleVoice` 设成 `false`，插件就不碰鲸鱼的文件，开关退化成「要刷新才生效」。

## 什么时候会发信

只在 **`turn/end` 事件**上触发——也就是模型这一轮真的停下来了。几道闸门避免刷屏：

| 闸门 | 默认 | 作用 |
| --- | --- | --- |
| 邮件提醒开关 | 开 | 面板里关掉就完全不发（`skip/disabled`） |
| `skipIm` | 开 | IM 会话结束后不发（`skip/im`） |
| `settleMs` | 3000 | 回合结束后先等 3 秒；这期间又开始了新回合，说明任务没结束，这封信直接取消。**可以运行时调**：`POST /dsh-task-mail-notifier/state.json {"settleMs":600}`，写盘即生效，不用重启 |
| `minTurnMs` | 4000 | 短于 4 秒的回合（闲聊、试探）不发信 |
| `cooldownMs` | 60000 | 同一会话 60 秒内不重复发信 |
| `maxPerHour` | 12 | 所有会话合计每小时上限 |

子代理（subagent）的回合不单独发信，只发主会话；`includeSubagents: true` 可以打开。

## 一封信要走多久

从「回合结束」到「手机响」，中间有四段，只有前两段归这个插件管：

| 段 | 典型耗时 | 归谁 |
| --- | --- | --- |
| 静默窗口 `settleMs` | 3 秒 | 插件（可调，见下） |
| SMTP 握手 + 认证 + 投递 | 1–2 秒 | 插件（`smtpMs`） |
| 163 排队 → 投进收件箱 | 秒级，偶尔更久 | 163 |
| 手机邮件客户端取信 / 推送 | 取决于 App，常见 15 分钟一档 | 手机 |

日志里每条 `sent` 都带着这三段的实测值，出问题先看它：

```json
{"event":"sent","subject":"【DSH】✅ 任务完成 · …","waitedMs":3018,"latencyMs":4021,"smtpMs":1003}
```

- `waitedMs` = 回合结束到开始投递（就是静默窗口，正常应 ≈ `settleMs`）；
- `latencyMs` = 回合结束到 163 收下（上面两段之和）；
- `smtpMs` = 单纯那一次 SMTP 事务。

**觉得慢先调窗口**，不用重启：

```powershell
# 1 秒：几乎立刻发，代价是「刚结束又追问一句」时那封信可能已经出去了
Invoke-RestMethod http://127.0.0.1:PORT/dsh-task-mail-notifier/state.json -Method Post `
  -ContentType application/json -Body '{"settleMs":1000}'
```

`settleMs` 写进 `state.json` 后立刻对下一轮生效，也扛重启；想彻底不等就写 `0`。
如果 `latencyMs` 只有几秒而手机上还是十几分钟才响，那不是插件——去 163 网页版开「新邮件到达提醒」，
或让手机邮件 App 打开推送/把拉取间隔调短。

## 配置

配置文件在插件包的 `cordis.patch.yml`，也可以在 profile 的 `cordis.patch.yml` 里用同一个
`id: task-mail-notifier` 覆盖任意字段。

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `host` | `smtp.163.com` | SMTP 服务器 |
| `port` | `465` | 465 隐式 TLS；587/25 走 STARTTLS |
| `secure` | `true` | `true` = 连上就是 TLS；`false` = 明文连接后强制 STARTTLS |
| `user` | — | 登录账号（完整邮箱） |
| `password` | — | 授权码（**不是**登录密码）；也可用 `passwordEnv: DSH_MAIL_PASSWORD` 或 `passwordFile: C:\path\mail.txt` |
| `from` | = `user` | 发件地址，163 要求与登录账号一致 |
| `fromName` | `DSH 任务提醒` | 发件人显示名 |
| `to` | — | 收件人，字符串或数组 |
| `notifyOn` | `completed, blocked, error, max-tokens` | 哪些结束原因发信，可选 `aborted` / `interrupted` / `forked` |
| `settleMs` | `3000` | 静默窗口（毫秒）。可在运行时改（`state.json` 里写 `settleMs`），立刻生效 |
| `minTurnMs` | `4000` | 最短回合时长 |
| `cooldownMs` | `60000` | 同会话冷却 |
| `maxPerHour` | `12` | 每小时总上限 |
| `timeoutMs` | `20000` | 单次 SMTP 操作超时 |
| `retries` | `2` | 失败重试次数（1.5s、6s 退避） |
| `includePrompt` | `true` | 信里是否带你的原始请求 |
| `excerptChars` | `600` | 请求/回答各自截取多少字 |
| `includeSubagents` | `false` | 是否给子代理回合发信 |
| `notifyOnStart` | `false` | 启动确认信。**默认关**；就算打开，同一台机器也只发一次（成功后写 `startup-announced.json`，之后重启不再发） |
| `dryRun` | `false` | 只写日志不发信 |
| `logFile` | `%DSH_HOME%\logs\task-mail-notifier.jsonl` | 发送日志（超过 4 MiB 自动轮转） |
| `queueFile` | `%DSH_HOME%\task-mail-notifier\pending.jsonl` | 发送失败后的积压队列，下次启动补发 |
| `stateFile` | `%DSH_HOME%\task-mail-notifier\state.json` | 侧边栏那两个开关的记忆（`enabled` / `skipIm`） |
| `accountFile` | `%DSH_HOME%\task-mail-notifier\account.json` | 面板里保存的发信账号（优先于 `host`/`user`/`password`；删掉即回到配置） |
| `controlRoute` | `true` | 是否注册控制端点：`state.json`、`test.json`、`account.json`、`account/test.json`、`setup.html`（侧边栏靠它） |
| `patchWhaleVoice` | `true` | 启动时给 `dsh-whale-widget` 打「即时静音」补丁 |
| `skipIm` | `true` | IM 会话（dsh-im 之类）结束后不发信；侧边栏面板里可随时拨 |
| `imSessionPattern` | `[/\\](\.dsh[/\\]im\|\.dsh-im)([/\\]\|$)` | 认「IM 会话」的 cwd 正则，大小写不敏感 |

### 换成别的邮箱

最快的方法是在侧边栏面板里改（见上文「面板里换发信邮箱」）。想留在配置文件里：

```yaml
# QQ 邮箱
host: smtp.qq.com
port: 465
secure: true
# Gmail（应用专用密码）
host: smtp.gmail.com
port: 465
secure: true
# Outlook / 企业邮箱，走 STARTTLS
host: smtp.office365.com
port: 587
secure: false
```

各家的授权码在哪、界面长什么样、报错码怎么读：[`docs/EMAIL-SETUP.zh.md`](docs/EMAIL-SETUP.zh.md)
（英文版 [`docs/EMAIL-SETUP.en.md`](docs/EMAIL-SETUP.en.md)；DSH 跑着的时候也可以直接开
`http://127.0.0.1:PORT/dsh-task-mail-notifier/setup.html`）。

## 排错

日志：`C:\Users\<你>\.dsh\logs\task-mail-notifier.jsonl`，每行一个 JSON，
`event` 取值 `activate` / `sent` / `send/failed` / `skip/reason` / `skip/short` /
`skip/cooldown` / `skip/quota` / `skip/disabled` / `skip/im` / `dry-run` / `queue/delivered` /
`startup/sent` / `startup/skip` / `toggle` / `control/ready` / `client/online` / `whale/patch` /
`account/saved` / `account/test-sent` / `account/test-failed`。

`client/online` 是**界面那半连上控制面的第一条证据**：侧边栏的行渲染出来以后
会立刻 GET 一次状态，宿主就记这一行（只记一次，带浏览器的 User-Agent）。
日志里有它 = 行挂上了；没有 = 模块没被页面加载。

| 现象 | 原因 |
| --- | --- |
| `535 Error: authentication failed` | 用了登录密码而不是授权码，或 163 后台没开 SMTP 服务 |
| `553 Mail from must equal authorized user` | `from` 与 `user` 不一致 |
| `554 DT:SPM` | 163 判为垃圾邮件：内容过于模板化或发得太密，调大 `cooldownMs` / `minTurnMs` |
| `connection failed: ETIMEDOUT` | 端口被封（公司网/校园网常见），换 465 或换网络 |
| `does not advertise STARTTLS` | 该服务器要求明文，确认可信后再加 `requireTls: false` |
| 一封信都没有 | 看日志有没有 `activate`；没有就是 bundle 没启用，有 `skip/*` 就是闸门挡住了 |
| 每次重启 / 重开界面都收到一封 `📬 任务邮件提醒已启用` | 旧版本的 `notifyOnStart` 是开着的。1.2.3 起默认 `false`，且整机只发一次（marker：`%DSH_HOME%\task-mail-notifier\startup-announced.json`）；想手动验证配置就拨「发送测试邮件」 |
| 侧边栏没有「任务提醒」 | 客户端半是装机时打包的，装完必须重启一次 DSH；查日志有没有 `control/ready`，再看有没有 `client/online` |
| 从微信/飞书起的任务还是收到邮件 | 看日志有没有 `skip/im`。没有 ⇒ 那个会话的 cwd 没命中 `imSessionPattern`（把你实际的 IM 目录追加进正则）；有 `skip/im` 却还是收到 ⇒ 那封信可能是别的会话发的，看 `sent` 里的 `sessionId` |
| 点了开关但没反应 | ① 日志里没有 `client/online` ⇒ 行没渲染，重启 DSH；② 有 `client/online` 但点了没日志 ⇒ 界面半没跑起来，看浏览器控制台的报错；③ 控制台报 403 ⇒ 非回环 Host 的写请求被拒，`controlRoute: false` 时同样没反应 |
| 信来得慢 | 先看日志最新一条 `sent` 的 `latencyMs`：几秒 ⇒ 是手机邮件 App 的取信间隔，不是插件；十几秒 ⇒ `settleMs` 太大，见上文「一封信要走多久」，可以运行时调小 |
| 保存账号时提示「换了邮箱地址，需要重新填新邮箱的授权码」 | 这是有意的：换了登录地址却不给新地址的授权码，十有八九是旧授权码，发出去必然 `535`。填上新邮箱的授权码即可 |
| 密码框每次打开都是空的 | 设计如此 —— 接口从不返回授权码。留空保存 = 沿用磁盘里那份 |
| 保存成功了，但下一封信还是从旧地址发 | 看日志有没有 `account/saved`（带新 user）；没有就是请求没到宿主（403 / `controlRoute: false`），有就看 `sent` 里 `from` 是否已经变了 |
| 保存后发不出信 | 「保存」不验证网络；回主面板点「发送测试邮件」，按提示的错误码处理（见 `docs/EMAIL-SETUP.zh.md` 第 6 节），别把没验证的配置留在盘上 |
| 明明配过邮箱，面板却说「还没配过」 | 面板读的是 `/account.json`，这个端点是 1.4.0 才有的：宿主那半没重启（或 `controlRoute: false`）时它是 404，界面就只能瞎猜。1.4.1 起会退一步用 `state.json` 里的收件人显示成「已配置：xxx」，并把表单预填好；但**要能保存还是得重启一次 DSH** |

## 隐私与副作用

- 所有路由都先问一遍 DSH 的 `connection.requestRejection`：Host/Origin 不对、或浏览器没带登录态，直接回 401/403；跨站页面调不动。

- 只读会话事件流（`turn/start`、`user/message`、`assistant/message`、`tool/call`、
  `request/context`、`session/title`、`turn/end`），不写会话日志、不追加事件。
- 不发模型请求、不注册工具、不往任何第三方发数据；唯一的出站流量是发给你自己邮箱的这封信。
- 信里包含你最近一次请求和回答结尾，因此**邮件服务器能看到这些内容**；不想带就设
  `includePrompt: false` 并把 `excerptChars` 调小。
- 授权码只存在一处：面板里保存过的 `%DSH_HOME%\task-mail-notifier\account.json`（0600）。
  仓库里的 `cordis.patch.yml` 不含账号，想只用配置文件就设 `userEnv` / `passwordEnv` 走环境变量。
  侧边栏面板与所有接口只显示「有没有授权码」，从不回传授权码本身。

## 停用

- 关掉侧边栏那个「邮件提醒」开关：立刻不再发信，但插件仍在跑（鲸鱼语音独立）。
- 在 **Plugins** 面板关掉这个 bundle，或从 profile 的 `dsh.profile.bundles` 里删掉
  `@local/dsh-task-mail-notifier`。宿主侧的监听、定时器、路由、连接都会随 dispose 一起清掉。
- 想把鲸鱼客户端恢复成原样：`node tools\patch-whale.mjs --revert`（或直接从
  `whale-widget.js.orig` 复制回去）。
