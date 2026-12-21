# dsh-weixin-rich — 微信里把公式回答变成看得懂的图

DSH 通过 `@xmanrui/dsh-im` 回微信时，走的是纯文本通道：`$\lim_{x\to+\infty}x(\sqrt{x^2+1}-x)$`
原样发出去，微信不认 LaTeX，手机上就是一堆反斜杠和美元符号。

这个插件把这类回答**排版成一张 PNG 发过去**，同时**把正文降级成 Unicode 纯文本**兜底
（`√`、`x²`、`1/2`、`∞`），两条路都能让手机读懂。

---

## 装上之后是什么效果

一条含公式的回答，微信里会收到两条消息：

1. 一张排版图（标题、段落、公式、表格、代码块都在），宽 1000 CSS px、2 倍屏清晰度；
2. 一段降级后的纯文本，方便复制、搜索、转发。

不含公式/表格的普通回答（"已经改完了，重启生效"）**完全不受影响**，一个字都不动。

---

## 安装

本插件收录在 [xxgA717 的 DSH 插件集](../../README.md#在-dsh-中安装)。在 DSH 插件市场的索引源中添加该仓库的 Git 索引地址，搜索「微信富文本渲染」即可安装固定提交的市场版本。它是微信通道的增强组件，使用前需已有可用的 `@xmanrui/dsh-im` 微信通道。

---

## 它由两部分组成

| 部分 | 位置 | 作用 |
| --- | --- | --- |
| 插件本体 | `packages/dsh-weixin-rich`（本包） | 判断要不要处理、渲图、降级文本，能力挂在 `globalThis.__dshWeixinRich` |
| 三行补丁 | `@xmanrui/dsh-im/lib/index.js` | 发最终回答前问一句「要不要降级」，发完文本后把图补发出去 |

补丁是**可断的**：插件不在时 `globalThis.__dshWeixinRich` 是 `undefined`，dsh-im 完全走原逻辑，
和没装一样。

### 补丁具体插在哪

```
async #handleInbound(...)                       // 最终回答那一段
  H = answerText
+ if (globalThis.__dshWeixinRich) {            // ① 降级正文 + 排队一张图
+   const p = await globalThis.__dshWeixinRich.prepare(replyId, H)
+   if (p?.text) H = p.text
+ }
  receipt = createDeliveryReceipt({ presentation: 'weixin-text', providerMessageIds: await this.#send(...) })

async #deliverArtifacts(toUserId, replyTo, ...)
+ const q = globalThis.__dshWeixinRich?.take(replyTo)   // ② 把排队的图发出去
  const sendArtifact = (method, file) => this.#api[method]({...})
  const result = await deliverOutboundArtifacts({ ..., sendImage: f => sendArtifact('sendImage', f) })
+ if (q) await sendArtifact('sendImage', q)
```

---

## 配置

`%USERPROFILE%\.dsh\weixin-rich.json`（不存在就用默认值；改完 2 秒内生效，不用重启）：

```json
{
  "enabled": true,
  "image": true,
  "triggers": { "math": true, "table": true, "code": false },
  "width": 1000,
  "scale": 2,
  "theme": "light",
  "footer": "DeepSeek Harness · 微信排版",
  "maxTextChars": 1500,
  "maxRenderChars": 12000,
  "browserPath": "",
  "timeoutMs": 45000,
  "debug": false
}
```

| 键 | 说明 |
| --- | --- |
| `enabled` | 总开关，关掉 = 微信回答恢复原样 |
| `image` | 关掉只发降级文本，不发图 |
| `triggers.math/table/code` | 命中哪一类才处理；`code` 默认关（纯代码回答微信也能看） |
| `width` / `scale` | 图片 CSS 宽与倍率，最终像素 = `width × scale` |
| `maxTextChars` | 降级文本保留多少字，超了截断并注明 |
| `maxRenderChars` | 回答超过这么多字就不渲图（太长手机上没法看） |
| `browserPath` | 留空自动找 Edge / Chrome |
| `debug` | 把 HTML 和 PNG 留在 `~/.dsh/weixin-rich/renders` |
| `autoPatch` | 默认 `true`：dsh-im 升级把补丁冲掉时，插件启动自己重贴（重启后生效）；关掉就只告警不动文件 |

---

## 渲染原理

```
markdown ──① 抽数学──▶ 占位符 + 待排版公式列表
         ──② marked──▶ HTML（表格/代码/列表/标题）
         ──③ temml───▶ MathML（浏览器原生排版，无需 KaTeX 的 web 字体）
         ──④ 整页 HTML（CSP 锁死外部资源）
         ──⑤ headless Edge --screenshot（1920 宽，2x）
         ──⑥ sharp 裁掉底部空白 + 补 11px 白边
```

- 公式用 **MathML**（temml），不依赖 KaTeX 的 web 字体文件，离线也能渲；
- 字体走微软雅黑 / Segoe UI，中文和 `√`、`∞`、分式线都是系统字体原生形状；
- 拿不到浏览器时（`browserPath` 不对、Edge 被卸载）**自动退回纯文本**，不会让消息发不出去。

依赖（`marked` / `temml` / `sharp`）直接复用 DSH profile 里已有的版本，插件自己不带 `node_modules`。

---

## 维护

### dsh-im 升级后补丁会丢（现在会自愈）

`node_modules` 被 pnpm 重装后 `lib/index.js` 回到原版，补丁消失。**插件启动时会自己发现并重贴**：
`apply()` 里扫一遍 `~/.dsh/profiles/*/node_modules/@xmanrui/dsh-im/lib/index.js`，
文件里没有 `__dshWeixinRich` 就调用补丁脚本贴回去，并在日志里留一行

```
[dsh-weixin-rich] dsh-im 5.14.1 的补丁被覆盖了，已自动重贴（✓ ① … ✓ ② …）。重启 DSH 后图片才会重新发出来。
```

补丁写的是磁盘上的文件，所以**升级后的第一次启动仍跑原版**，重启一次图片才恢复。
不想让它动文件就把配置里的 `autoPatch` 设成 `false`（只告警）。

手工操作照旧：

```powershell
cd C:\path\to\dsh-plugins-monorepo\packages\dsh-weixin-rich
node scripts/patch-dsh-im.mjs --check    # 体检：版本 / 两处钩子 / 备份版本 / node --check 语法
node scripts/patch-dsh-im.mjs --dry-run  # 只解析锚点，报告会插在哪，不写盘
node scripts/patch-dsh-im.mjs            # 打补丁（备份 .bak-rich + 版本戳 .bak-rich.json）
node scripts/patch-dsh-im.mjs --revert   # 还原
```

脚本做四件事：按锚点插入（不靠行号）、写盘前用 `node --check` 验语法（失败一个字节都不改）、
每次贴补丁都**刷新备份**并写版本戳（旧版本的备份留着会让 `--revert` 把 dsh-im 退版本）、
贴完再做一遍钩子自检。

锚点按变量名推断（不写死 `#oe` / `#e` 这类压缩后尾号），当前适配 **@xmanrui/dsh-im 5.14.x**：

- ① 抓 `async#X({toUserId:T,deliveryId:R,text:X,artifacts:…,contextToken:…,runId:…}){` 的回答投递方法；
- ② 从媒体投递参数 `{baseUrl:this.#…,token:this.#…,toUserId:T,file:…,contextToken:this.#….contextToken(T)??…,runId:…,signal:this.#…}` 反推 `sendImage` 所在 api 字段与 signal。

升级后先 `--check`：三处锚点必须各命中一次，命中数不为 1 时脚本会直接报错退出，不会写坏 bundle。

### 版本适配状态

| dsh-im 版本 | 状态 |
| --- | --- |
| 5.14.0 | ✅ 在装、补丁已贴、`--check` 通过（2026-12-15） |
| 5.14.1 | ✅ 拿官方 tarball 实测：锚点各命中一次，补丁后 `node --check` 通过、两处钩子就位（5.14.0→5.14.1 只改了压缩后的标识符） |
| ≤ 5.13 | 未测；锚点结构可能不同，先 `--dry-run` |

### 自测

```powershell
node test/hook.mjs     # 走一遍 apply → prepare → take，产物在 test/out/
node test/smoke.mjs    # 只测渲染管线
```

### 卸载

1. 从 `~\.dsh\profiles\desktop\package.json` 的 `dependencies` 和 `dsh.profile.bundles` 里删掉 `@local/dsh-weixin-rich`；
2. 删掉 `node_modules\@local\dsh-weixin-rich` junction；
3. `node scripts/patch-dsh-im.mjs --revert`；
4. 重启 DSH。

---

## 已知边界

- 微信通道只处理**最终回答**；过程提示（onNotice）、主动推送不走这套逻辑。
- 一次回答一张图（超长回答会截断到 `maxRenderChars`）。
- `$5 与 $6` 这种「美元符号 + 数字」不会被当成公式（有 `looksLikeInlineMath` 判据）。
- 微信机器人需要有图片消息权限；发图失败会在日志里留 `[dsh-weixin-rich] sendImage 失败`，正文照常到达。
