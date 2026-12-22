# dsh-student-perks

窗口**最底部状态栏**常驻的四枚小胶囊（`shell.bottom` 槽，root 作用域，布局单独让出一行）：

- 🎓 **阿里云券 / 账户余额**：配了 AccessKey 就自动查——显示学生券面额、剩余天数，点开还有账户可用余额、现金余额与全部代金券；没配就退回手动记账。
  - 面板大数字**可切换口径**（卡片顶部 `券 / 账户 / 现金 / 信控` 四段选择器）：券看的是代金券余额（独立记账，和账户余额不是一回事，所以账户显示 `¥0.00`、券还有一百多是正常的）；账户 / 现金 / 信控看的是 `QueryAccountBalance` 那三个字段。选过的口径记在本机 `localStorage`，宿主重启后还会写进 `state.json` 的 `prefs.aliyunMetric`（跨设备一起记）。
- 💳 **DeepSeek API 余额**：CNY 总额，点开面板还有赠金、充值余额与更新时间。
- 🐜 **蚂蚁数科用量与积分**：面板里是一个合并区块，配置方式和阿里云类似，只填服务账号 AK/SK。官方模型 Token 用量始终在这里；已有授权仍有效时，同一区块还显示 mass 剩余积分、总额、已用比例、方案、最早到期与按量余额。胶囊优先显示有效积分，其次显示官方 Token 总量；不显示 Cookie、登录或重新登录入口。积分会话失效后隐藏过期积分和旧错误，官方用量继续正常查询。
- 🌙/☀️ **DeepSeek 计价时段**：谷期（绿）或峰期（红），后面是当前时段还剩多久（`剩 13h04m`）。纯本地按北京时间算，不打接口：官方价目表规定**周一至周五 9:00–12:00、14:00–18:00 是高峰价**，其余时段（含周末）是空闲价，价格只有高峰的一半。法定节假日官方也按空闲价，但插件不认识节假日表，那几天会误显示成峰期。

面板里的蚂蚁数科区块用服务账号的长期 AK/SK 调用官方 OpenAPI，显示模型调用的 Token（总／输入／输出／缓存）和调用次数，支持按多个 API Key 分开看；它与仍有效的积分共用一个区块，不新增底部胶囊。官方用量**不是积分余额**，详见下面「长期 AK/SK 能查到什么」。

### 余额显示开关

打开 DSH **设置 → 余额查询**（英文界面为 **Settings → Balance lookup**），可分别开启或关闭 **DeepSeek 余额、阿里云余额、蚂蚁 mass 积分**。偏好保存在本机状态文件的 `prefs.balances`，刷新或重启后保持；三路默认全部开启。关闭后对应数字会从底部状态栏和余额查询面板同时隐藏，宿主也暂停查询该来源；重新开启后立即恢复，若缓存已旧会补查一次。计价时段、余额查询面板入口和蚂蚁数科官方 OpenAPI Token 用量不受这三路开关影响。

> 为什么不挂在会话里、也不浮在右下角：`conversation.session.header.actions` 属于 session 作用域，新建对话、空会话时没有那个 header，胶囊会整组消失；`sidebar.footer.action` 被别的插件占了，且 Windows 标题栏模式下侧边栏折叠会隐藏。`shell.overlay` 是浮层（`position:absolute` 盖在内容上），在窗口右下角正好压在输入框的发送按钮上。`shell.bottom` 是 `.frame` 网格里 `minmax(0,1fr) auto` 的第二行、`grid-column:1/-1`，属于真正的布局行：状态栏占自己的高度，聊天区自动让位，永远不会遮挡任何控件。

## 安装

```bash
dsh plugin add github:ixxgal/dsh-student-perks
```

装完**重启一次 DSH**（宿主侧要挂 `/dsh-student-perks/*.json` 八个端点），状态栏底部才会出现胶囊，设置中也会出现「余额查询」页。

也可以从插件索引装（`插件 → 实验性插件 → 打开「自定义插件索引」→ 插件 → 发现 → 添加索引源`）：

```
https://ixxgal.github.io/dsh-plugins/index.json
```

本地开发用 `dsh plugin add link:<插件目录的绝对路径>`。

**这个仓库里没有任何钥匙。** 阿里云 AccessKey、DeepSeek API Key、桌面版账号会话都不进 git（见下面「密钥放哪」与 `.gitignore`），装完是「未配置」状态，你在面板里填一次就行。

## 数据从哪来

- **阿里云**（自动）：费用与成本 OpenAPI `BssOpenApi 2017-12-14`
  - `QueryAccountBalance` → 可用余额 / 现金余额 / 信控额度（`Data.AvailableAmount` 等）
  - `QueryCashCoupons` → 代金券列表（面额 `NominalValue`、余额 `Balance`、状态 `Available|Expired|Cancelled`、`ExpiryTime`）
  - 签名是 RPC 那套：参数排序 → `GET&%2F&percentEncode(query)` → `HMAC-SHA1(secret + "&")` → base64，见 `aliyun.js`。
  - 需要的权限：`AliyunBSSReadOnlyAccess`（只读就够）。国内站 `business.aliyuncs.com`，国际站 `business.ap-southeast-1.aliyuncs.com`。
  - 学生券规则：学生认证后每年 1 张 300 元无门槛券，领券起 1 年内有效，不与 99 元学生机叠加；活动页 <https://www.aliyun.com/activity/ecs/student-benefits>。接口里它只是一张 `NominalValue=300` 的代金券，面板会优先挑它来显示。
- **DeepSeek**：两种口径，优先用 Key，没有就用桌面版登录的账号会话
  - 有 API Key：`GET https://api.deepseek.com/user/balance`，`Authorization: Bearer <key>`，返回 CNY/USD 各自的总额、赠金、充值余额；面板优先显示 CNY。
  - 没有 Key：`GET https://platform.deepseek.com/api/v0/users/get_user_summary`，带 `x-dsh-auth-token: <token>`，token 取自 `$DSH_HOME/.credentials.yaml` 的 `records["deepseek-account-platform/default"].payload.token`（D·S·H 自己登录桌面版时写下的）。这就是「用量」页那个钱包：`normal_wallets` + `bonus_wallets`，外加 `total_costs` 当累计消耗显示。只读，不发到别处。
  - 想彻底用 API Key 口径：面板里填 Key，或在 `cordis.patch.yml` 里把 `useAccountBalance` 设成 `false`。
- **蚂蚁 mass（AntDigital Token Plan）**（宿主机内部仍支持已保存的控制台会话 Cookie）：
  - `GET /onexapi/common/spi/userInfo` → 从账号信息里取 `tenantId`（同时用于验活 Cookie）。
  - `GET /api/v1/tenants/{tenantId}/credit/plan/overview` → `totalRemainingCredit` / `totalConsumedCredit` / `totalCredit`、当前套餐名。三项里缺一项时用另外两项补齐。
  - `GET .../credit/plan/packages` → 只统计还有剩余积分的包，取最早到期时间；没有明细时退回 `activePackages` 的 `expireDays` / `nearestExpireDays`。
  - `GET .../balance` → 按量余额；`currencyValue` 为 `156` 或空按 CNY 显示，`840` 按 USD 显示。
   - 到期时间与按量余额是附加信息，这两个接口失败不影响主积分显示。它们仍是控制台会话接口，不能用下面的官方用量 AK/SK 替代；Cookie 只发给 `https://maas.antdigital.com`。
   - 当前面板不再绘制 Cookie 输入框、一键登录或重新登录按钮；已保存的有效积分授权继续在后台查询并与官方用量合并显示。宿主保留原有的登录路由供旧配置或程序调用，它们不属于正常面板操作。
- **蚂蚁数科官方 OpenAPI（模型用量）**（自动，需要服务账号 AK/SK）：
  - 网关 `https://openapi.antdigital.com/gateway.do`，方法 `antdigital.dtmaas.apikey.usage.query`（产品实例 ID `dtmaas-prod`），对应官方 Java SDK `com.antgroup.antchain.openapi:openapi-antdigital-dtmaas:1.0.0`。插件直接用 Node 内置 `crypto` 实现同一套请求、HMAC-SHA1 签名和分页，不需要安装 Java/Maven。
  - 签的是网关 API 请求，**AK/SK 只发送到 `openapi.antdigital.com`**；不把服务账号密钥发给控制台。AK/SK 是「管理控制台 → 账号管理 → 服务账号」的 OpenAPI 凭证，不是模型调用用的 `MASS_API_KEY`，也不是另一个叫 KMS 的密钥。
  - 每个 API Key 的 `token-…` ID 可以手动填，也可以由插件通过已有控制台会话只读获取 API Key 下拉列表。获取列表用的是控制台 Cookie；调用官方用量接口只用 AK/SK。已有保存的 ID 时，即使 Cookie 后来过期也照样查询官方用量。
  - 时间范围遵守官方限制：截至现在的最近 3 个月内、单次最多 90 天、按完整 5 分钟边界汇总，请求参数用 UTC。插件先取当前已结束的上一个完整 5 分钟窗口，再逐页汇总每个 API Key 下各模型的 `callCount`、`totalTokens`、输入／输出／缓存 Token，并自动翻页。官方汇总有延迟，刚调用完的用量可能要过一会才出现。
   - **官方用量接口不返回 Credits 余额、最早到期时间或按量付费余额**。仍有效的「积分」来自后台保存的控制台会话；官方用量只展示 Token 和调用次数，不能按固定倍率拿它倒推积分余量。两种查询各自缓存，用量请求失败不会清空有效积分；清除或更换 AK/SK 会丢弃旧账号的用量缓存，旧请求结果不会再写回来。

### 长期 AK/SK 能查到什么（以及为什么积分仍要 Cookie）

两条余额的授权方式不同：

- **阿里云**有正式的 `BssOpenApi`。插件用只读 AccessKey 对每次请求签名，密钥长期有效，过期或泄露时可在阿里云控制台轮换。
- **蚂蚁数科**也有正式的开放平台长期凭证：用「管理控制台 → 账号管理 → 服务账号」创建服务账号，取得 AK/SK（沿用官方文档的字段名，实际请求参数为 `access_key_id` / `access_key_secret`），再调用官方 OpenAPI。插件已接入其中的模型用量查询，所以**用量现在和阿里云一样可以自动查**。
- 但截至 2026-12-22，在本插件查阅的官方平台 API 列表中，DTMaaS 只有获取 AK/SK 与查询模型用量等接口，**没有能查询 Token Plan 积分／Credits 余额的服务账号 OpenAPI**。模型调用用的 `MASS_API_KEY` 也不是这套服务账号凭据。余额三个字段仍只出现在控制台会话接口里；Cookie 失效后，有再长期有效的 AK/SK 也不能拿来调余额接口。

2026-12-22 实测过专用 Edge 无头保活：把浏览器里的 `authorization` 换成失效值后，控制台会跳转到 `cloudauth.cloud.alipay.com` 的统一登录页，无法凭已保存的 Cookie 静默换出新授权。该实验方案已移除，插件不会另起常驻无头浏览器。

现在的处理是：临时断网、超时、限流不丢弃缓存，也不算登录失效；确认会话失效后立即停止无意义的轮询，并隐藏过期积分，不再保留「已过期」胶囊、旧积分缓存或登录按钮。官方用量与它互不影响，仍有 Token 用量就继续显示 Token 胶囊和用量卡。若没有官方用量，胶囊才退回中性的「积分暂不可用」。若要积分也免登录自动查询，需要蚂蚁侧提供能返回积分余额的服务账号 OpenAPI。Cookie 请求头只发给 `https://maas.antdigital.com`；浏览器状态保存在专用配置目录，和 `state.json` 一样属于本机敏感数据。

## 密钥放哪

阿里云 AccessKey（ID + Secret 必须成对）与 DeepSeek API Key 都按同一个顺序取：

1. 面板里填的（存 `$DSH_HOME/student-perks/state.json`，本地明文，注意备份权限）
2. 配置里的 `aliyunAccessKeyId`/`aliyunAccessKeySecret`、`apiKey`
3. 环境变量 `ALIBABA_CLOUD_ACCESS_KEY_ID`/`ALIBABA_CLOUD_ACCESS_KEY_SECRET`、`DEEPSEEK_API_KEY`
4. `$DSH_HOME/.credentials.yaml` 的 `refs[...]`

DeepSeek 这一路还有第 5 层兜底：以上都没有、且 `useAccountBalance !== false` 时，直接用 `.credentials.yaml` 里桌面版账号的 `grant` token 读钱包（面板会标「本机账号会话」，不可「清除」，因为那不是你填的密钥）。

蚂蚁 mass 控制台 Cookie 是宿主机内部兼容路径，单独按同一类顺序取：后台保存的（`state.json` 的 `antmass.cookie`）→ 配置 `antCookie` → 环境变量 `antCookieEnv`（默认 `ANTDIGITAL_CONSOLE_COOKIE`）→ `.credentials.yaml` 的 `refs[antCookieRef]`（默认同名）。Cookie 支持 `a=1; b=2`、`Cookie: ...`、cURL 的 `-H 'cookie: ...'` / `-b '...'`、以及 JSON 的 `"cookie": "..."`。`antCookie` 建议留空；填了就会进配置文件。日常界面只需配置下面的服务账号 AK/SK。

官方用量及面板的服务账号 AK/SK 也必须成对，顺序是：面板保存的（`state.json` 的 `antUsage.accessKeyId` / `accessKeySecret`）→ 配置 `antAccessKeyId` / `antAccessKeySecret` → 环境变量 `ANTDIGITAL_ACCESS_KEY_ID` / `ANTDIGITAL_ACCESS_KEY_SECRET` → `.credentials.yaml` 的 `refs[antKeyIdRef]` / `refs[antKeySecretRef]`（默认同名）。面板中的 AK 只回显首尾脱敏值（如 `ACDK…SLq`），SK 永不回显；保存后不回传明文，清除不必再输入 SK。API Key ID 列表单独存在 `antUsage.tokens` 里，不是密钥，也不会随 Cookie 过期一起丢失。

HTTP 响应只回 `LTAI…abcd` / `sk-…abcd`、`ACDK…SLq` 或蚂蚁的 `已保存 N 项` 这种提示，不回明文密钥 / Cookie。服务账号 SK 和 Cookie 一样保存到本机 `state.json`（明文，只靠文件权限保护）；不写进仓库配置或日志。

### 凭据和插件本体怎么隔开

凡是「绑第三方账号」的插件都按同一条规矩做，这个插件是第一个落地样本：

| 层 | 放哪 | 有没有进仓库 |
| --- | --- | --- |
| 面板里填的密钥 / Cookie | `$DSH_HOME/student-perks/state.json`（默认 `%USERPROFILE%\.dsh\student-perks\state.json`） | 永不进 —— 这个路径在插件目录之外 |
| 环境变量 | `ALIBABA_CLOUD_ACCESS_KEY_ID` / `_SECRET`、`DEEPSEEK_API_KEY`、`ANTDIGITAL_CONSOLE_COOKIE`、`ANTDIGITAL_ACCESS_KEY_ID` / `ANTDIGITAL_ACCESS_KEY_SECRET` | 不进 —— 只写变量名，不写值 |
| 账号会话 token | `$DSH_HOME/.credentials.yaml`（DSH 登录桌面版时自己写的） | 不进 —— 只读引用 |
| 配置文件 | `cordis.patch.yml` 里 `aliyunAccessKeyId` / `aliyunAccessKeySecret` / `apiKey` / `antCookie` 留空 | 进仓库，但值是空串 |

仓库侧的防线有三道：`.gitignore` 拦掉 `state.json` / `.env` / `cookies*.json` / `*.pem` 这类文件；`cordis.patch.yml` 只允许出现**变量名**（`aliyunKeyIdEnv: ALIBABA_CLOUD_ACCESS_KEY_ID`），出现明文值就被拦；发布脚本 `dsh-plugins/scripts/add-plugin.mjs` 在登记前再扫一遍明文密钥与凭据文件，命中直接中止。

所以：**换了电脑，插件照装，钥匙要重新填一次**；反过来说，仓库被人看光也拿不到任何账号。

共享这台机器的第二个人要注意：`state.json` 是本机明文（写权限 0600），能读你用户目录的人就能读到——那已经不是插件该管的边界了。

## 端点

- 所有路由都先问一遍 DSH 的 `connection.requestRejection`：Host/Origin 不对、或浏览器没带登录态，直接回 401/403；跨站页面调不动。

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET | `/dsh-student-perks/state.json` | 快照（券视图 + 阿里云账户 + DeepSeek 余额 + 后台积分状态 + 官方模型用量，全部不含明文密钥或 Cookie）；客户端只把有效积分和官方用量画进同一区块 |
| POST | `/dsh-student-perks/refresh.json` | 已开启的阿里云、DeepSeek、后台仍配置的积分与官方模型用量各自强制刷新；关闭的余额来源跳过；面板的一个刷新按钮调用它 |
| POST | `/dsh-student-perks/deepseek.json` | 存/清 API Key、改 baseUrl（`{"apiKey":null}` 清空） |
| POST | `/dsh-student-perks/aliyun.json` | 存/清 AccessKey（`accessKeyId`/`accessKeySecret`/`endpoint`）或改手动券状态（`claimed`/`expiresAt`/`amount`/`link`），带 `"refresh":true` 时立刻重查 |
| POST | `/dsh-student-perks/antmass.json` | 兼容旧配置的宿主接口：存/清后台控制台会话（`{"cookie":null}` 或空串清除），`{"refresh":true}` 强制重查；当前面板不调用、不展示此入口 |
| POST | `/dsh-student-perks/antmass-login.json` | 兼容旧配置的宿主登录控制：`{"action":"start"}` / `{"action":"cancel"}` / `{"action":"status"}`；当前面板不调用、不展示此入口 |
| POST | `/dsh-student-perks/antmass-usage.json` | 存/清官方用量服务账号 AK/SK 和要统计的 `tokenIds`：`{"accessKeyId":"…","accessKeySecret":"…","tokenIds":["token-…"]}`（ID 也接受逗号／空白分隔字符串，留空会尝试通过控制台只读发现）；只更新 AK/SK 时可省略 `tokenIds`；`{"clear":true}` 或三个字段都为 null / 空会清除；传 `"refresh":true` 强制立即查询。快照只回脱敏 AK 和 Key 名称 |
| POST | `/dsh-student-perks/prefs.json` | 保存余额显示开关：`{"balances":{"deepseek":false}}` 可只改其中一路，每个值必须是布尔值；返回更新后的完整快照。只影响显示和该路余额查询，不会清除凭据或缓存；不影响官方 Token 用量 |

写请求只接受回环 Host；快照里没有明文密钥或 Cookie。缓存默认 5 分钟（`refreshMs`），阿里云、DeepSeek、后台积分与官方用量各算各的；某个接口失败时保留**同一账号**的上一轮数字，只把错误写进 `error`。蚂蚁 mass 的宿主快照仍有 `errorCode` 与 `sessionExpired`（会话确认失效时为 `true`，不包含任何 Cookie），客户端据此隐藏过期积分、停止对应自动刷新，并在有官方用量时改用 Token 胶囊。清除或更换后台 Cookie 时会立刻丢弃旧账号的积分缓存，旧 Cookie 还在路上的慢请求结果也会被丢弃，避免串号。官方用量在快照的 `antUsage` 里独立返回 `totals`、按 API Key 的 `keys`、`tokens`、查询区间和 `error`；它的错误码不会影响有效积分的显示或刷新。

## 配置

见 `cordis.patch.yml`：`aliyunAmount`、`aliyunLink`、`aliyunAccessKeyId`、`aliyunAccessKeySecret`、`aliyunKeyIdEnv`、`aliyunKeySecretEnv`、`aliyunKeyIdRef`、`aliyunKeySecretRef`、`aliyunEndpoint`、`apiKey`、`apiKeyEnv`、`credentialsRef`、`baseUrl`、`antCookie`、`antCookieEnv`、`antCookieRef`、`antBaseUrl`、`antLoginProfileDir`、`refreshMs`、`timeoutMs`、`autoRefresh`、`controlRoute`。官方用量服务账号还可选配 `antAccessKeyId`、`antAccessKeySecret`、`antKeyIdEnv`、`antKeySecretEnv`、`antKeyIdRef`、`antKeySecretRef`；推荐面板保存或用 `ANTDIGITAL_ACCESS_KEY_ID` / `ANTDIGITAL_ACCESS_KEY_SECRET` 环境变量，不把明文写进配置。

`controlRoute: false` 时不注册任何端点，胶囊退化成静态提示（券状态与余额都读不到，显示 `…` / 未配置）。

## 本地状态

```json
{
  "version": 2,
  "aliyun": { "claimed": false, "claimedAt": null, "expiresAt": null, "amount": null, "link": null },
  "aliyunCreds": { "accessKeyId": "LTAI…", "accessKeySecret": "…", "endpoint": "cn", "updatedAt": 1763500000000 },
  "aliyunCache": {
    "at": 1763500000000,
    "cash": { "available": "12.34", "cash": "10.00", "credit": "0.00", "mybankCredit": "0.00", "currency": "CNY" },
    "coupons": [{ "id": 123, "no": "…", "amount": 300, "balance": 300, "state": "available", "expiresAt": 1820000000000, "note": "高校学生 300 元无门槛券" }],
    "error": null
  },
  "antmass": { "cookie": "…", "updatedAt": 1763500000000 },
  "antmassCache": {
    "at": 1763500000000,
    "plan": "Token Plan for Agent",
    "credits": { "remaining": 750, "total": 1000, "consumed": 250, "usedPercent": 25, "expiresAt": "2027-01-15T00:00:00.000Z" },
    "balance": { "amount": 12.5, "text": "¥12.50", "currency": "CNY" },
    "error": null,
    "errorCode": null
  },
  "antUsage": {
    "accessKeyId": "ACDK…",
    "accessKeySecret": "…",
    "tokens": [{ "id": "token-…", "name": "默认应用" }],
    "updatedAt": 1763500000000
  },
  "antUsageCache": {
    "at": 1763500000000,
    "periodStart": 1763499900000,
    "periodEnd": 1763500200000,
    "totals": { "totalCalls": 12, "totalTokens": 3456, "inputTokens": 2345, "outputTokens": 678, "cacheTokens": 433 },
    "keys": [{ "id": "token-…", "name": "默认应用", "totalCalls": 12, "totalTokens": 3456, "inputTokens": 2345, "outputTokens": 678, "cacheTokens": 433 }],
    "error": null
  },
  "prefs": {
    "aliyunMetric": "coupon",
    "balances": { "deepseek": true, "aliyun": true, "antmass": true }
  },
  "deepseek": { "apiKey": "sk-…", "baseUrl": "", "updatedAt": 1763500000000 },
  "cache": { "at": 1763500000000, "currency": "CNY", "total": "12.34", "granted": "0.00", "toppedUp": "12.34", "available": true, "error": null }
}
```

原子写（先写 `.tmp-<pid>` 再 rename）。删掉这个文件等于恢复出厂设置。

## 开发

```bash
npm test
```

测试全用假 fetch（一键登录用假浏览器进程与假 WebSocket），不会打真接口、不会启动真浏览器，也不需要任何密钥。
