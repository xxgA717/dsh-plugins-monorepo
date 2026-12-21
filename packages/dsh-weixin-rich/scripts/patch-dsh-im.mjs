#!/usr/bin/env node
/**
 * patch-dsh-im.mjs — 给 @xmanrui/dsh-im 的微信通道补上「排版图」能力。
 *
 * 适配版本：@xmanrui/dsh-im 5.14.x（5.14.0 / 5.14.1 均已实测）。
 * 锚点全部用正则推断变量名，尾号改名（#oe → #oe1 之类）照样能贴；
 * 换大版本时先跑 `--check` / `--dry-run`，锚点命中数不为 1 就不会写盘。
 *
 * 只做两处插入，都是「有 __dshWeixinRich 就调用，没有就完全走原逻辑」：
 *
 *   ① 最终回答交给共享出站引擎之前：把正文交给插件降级（LaTeX → Unicode 纯文本），
 *      插件顺便把排版好的 PNG 排进队列。
 *   ② 文本发完之后：把队列里的图用 api.sendImage 补发出去。
 *
 * 两处互不依赖：①成功 ②失败时，用户拿到的仍然是能读的纯文本。
 *
 * 用法：
 *   node scripts/patch-dsh-im.mjs              # 打补丁（自动备份 .bak-rich，刷新过期备份）
 *   node scripts/patch-dsh-im.mjs --check      # 只检查：版本 / 两处钩子 / 备份 / 语法
 *   node scripts/patch-dsh-im.mjs --dry-run    # 只解析锚点，报告会插在哪，不写盘
 *   node scripts/patch-dsh-im.mjs --revert     # 从备份还原
 *   node scripts/patch-dsh-im.mjs --file <path-to-lib/index.js>
 *
 * 退出码：0 成功/已打补丁，1 --check 发现未打补丁，2 找不到文件，3 锚点不匹配，4 语法自检失败。
 */

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const MARKER = '__dshWeixinRich'
/** 已实测的 dsh-im 版本；不在名单里也能贴，但会打一行提醒 */
const TESTED_VERSIONS = ['5.14.0', '5.14.1']
const TESTED_RANGE = '5.14.x'

const DEFAULT_BUNDLE =
  process.env.DSH_IM_BUNDLE ||
  path.join(os.homedir(), '.dsh', 'profiles', 'desktop', 'node_modules', '@xmanrui', 'dsh-im', 'lib', 'index.js')

const argv = process.argv.slice(2)
const option = (name) => {
  const index = argv.indexOf(name)
  return index === -1 ? null : argv[index + 1] ?? null
}
const bundlePath = option('--file') ?? DEFAULT_BUNDLE
const mode = argv.includes('--check')
  ? 'check'
  : argv.includes('--dry-run')
    ? 'dryRun'
    : argv.includes('--revert')
      ? 'revert'
      : 'apply'
const backupPath = `${bundlePath}.bak-rich`
const backupMetaPath = `${backupPath}.json`

if (!existsSync(bundlePath)) {
  console.error(`找不到 dsh-im 的包文件：${bundlePath}`)
  console.error('（用 --file <path> 或环境变量 DSH_IM_BUNDLE 指过去）')
  process.exit(2)
}

const readVersion = () => {
  try {
    return JSON.parse(readFileSync(path.join(path.dirname(bundlePath), '..', 'package.json'), 'utf8')).version
  } catch {
    return 'unknown'
  }
}
const version = readVersion()
const versionNote = TESTED_VERSIONS.includes(version) ? '' : `（未实测，脚本按 ${TESTED_RANGE} 的锚点工作）`

const sha256 = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16)

if (mode === 'revert') {
  if (!existsSync(backupPath)) {
    console.error(`没有备份可还原：${backupPath}`)
    process.exit(2)
  }
  let meta = null
  try {
    meta = JSON.parse(readFileSync(backupMetaPath, 'utf8'))
  } catch {
    meta = null
  }
  if (meta?.version && meta.version !== version) {
    console.warn(`⚠ 备份来自 dsh-im ${meta.version}，当前是 ${version} —— 还原后版本会回退。`)
  }
  copyFileSync(backupPath, bundlePath)
  console.log(`已还原：${bundlePath}${meta?.version ? `（备份版本 ${meta.version}）` : ''}`)
  process.exit(0)
}

let source = readFileSync(bundlePath, 'utf8')
const markerCount = source.split(MARKER).length - 1
const patchedBefore = markerCount > 0

// ---------------------------------------------------------------------------
// 两处钩子的指纹：--check 用它们判断「打了补丁」还是「只是文件里恰好有这个词」
// ---------------------------------------------------------------------------

const HOOK_1 = /globalThis\.__dshWeixinRich\)\{const __wrP=await globalThis\.__dshWeixinRich\.prepare\(/
const HOOK_2 = /const __wrQ=globalThis\.__dshWeixinRich\?\.take\(/
const HOOK_3 = /this\.#\w+\.sendImage\(\{baseUrl:/
const hookReport = () => ({
  downgrade: HOOK_1.test(source),
  queueImage: HOOK_2.test(source),
  sendImage: HOOK_3.test(source),
})
const syntaxOk = () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'dsh-im-check-'))
  const probe = path.join(tempDir, 'probe.mjs')
  try {
    writeFileSync(probe, source, 'utf8')
    execFileSync(process.execPath, ['--check', probe], { stdio: 'pipe' })
    return { ok: true }
  } catch (error) {
    const text = String(error.stderr ?? error.message)
    return { ok: false, message: text.split(/\r?\n/).find((line) => /SyntaxError|Error:/.test(line)) ?? text.slice(0, 400) }
  } finally {
    rmSync(tempDir, { recursive: true, force: true })
  }
}

if (mode === 'check') {
  const hooks = hookReport()
  const syntax = syntaxOk()
  let meta = null
  try {
    meta = JSON.parse(readFileSync(backupMetaPath, 'utf8'))
  } catch {
    meta = null
  }
  console.log(`bundle:   ${bundlePath}`)
  console.log(`版本:     dsh-im ${version}${versionNote}`)
  console.log(`大小:     ${source.length} 字符 / ${Buffer.byteLength(source)} 字节`)
  console.log(`已打补丁: ${patchedBefore ? `是（${markerCount} 处引用）` : '否'}`)
  console.log(`① 正文降级钩子: ${hooks.downgrade ? '✓' : '✗'}`)
  console.log(`② 图片补发钩子: ${hooks.queueImage ? (hooks.sendImage ? '✓' : '✗（缺 sendImage 调用）') : '✗'}`)
  console.log(`语法:     ${syntax.ok ? '✓ node --check 通过' : `✗ ${syntax.message ?? ''}`}`)
  console.log(
    `备份:     ${existsSync(backupPath) ? `${backupPath}${meta?.version ? `（${meta.version}）` : '（无版本戳）'}` : '（无）'}`,
  )
  const healthy = patchedBefore && hooks.downgrade && hooks.queueImage && hooks.sendImage && syntax.ok
  if (!healthy) console.log('\n结论：补丁不完整 —— 跑一次 `node scripts/patch-dsh-im.mjs`（先 --revert 再打更干净）。')
  process.exit(healthy ? 0 : 1)
}

if (patchedBefore) {
  console.log(`已经是打过补丁的版本（${markerCount} 处引用），跳过。用 --revert 可以先还原。`)
  process.exit(0)
}

const die = (message) => {
  console.error(`✗ ${message}`)
  process.exit(3)
}
const exactlyOne = (re, label) => {
  const matches = [...source.matchAll(new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`))]
  if (matches.length !== 1) die(`${label} 锚点匹配 ${matches.length} 处（应为 1），dsh-im 版本可能变了。`)
  return matches[0]
}

// ---------------------------------------------------------------------------
// 体素材质：微信 api 的媒体投递参数里已经写好了 baseUrl / token / contextToken / signal
//   {baseUrl:this.#t,token:this.#A,toUserId:t,file:P,contextToken:this.#c.contextToken(t)??i,runId:A,signal:this.#p}
// 用它反推私有字段，避免尾号改名后失效。
// ---------------------------------------------------------------------------

const MEDIA_RE =
  /\{baseUrl:this\.#(\w+),token:this\.#(\w+),toUserId:(\w+),file:(\w+),contextToken:this\.#(\w+)\.contextToken\(\3\)\?\?(\w+),runId:(\w+),signal:this\.#(\w+)\}/
const media = exactlyOne(MEDIA_RE, '媒体投递参数')
const [, baseUrlField, tokenField, toUserVar, , engineField, ctxTokenVar, runIdVar, signalField] = media

// api 对象（sendImage / sendFile / sendVideo 的宿主）：只在上面这段媒体投递的正确邻域里找，
// 否则钉钉/飞书/微信三个通道的同形代码会一起命中。
const apiWindow = source.slice(media.index, media.index + 1200)
const apiRel = /sendImage:typeof this\.#(\w+)\.sendImage=="function"/.exec(apiWindow)
if (!apiRel) die('媒体投递邻域里找不到 api.sendImage，结构可能变了。')
const apiField = apiRel[1]

if (apiField === engineField) die('api 与出站引擎字段相同，结构与预期不符。')

// ---------------------------------------------------------------------------
// ① 回答正文降级 + 图片入队
// ---------------------------------------------------------------------------

// async#oe({toUserId:t,deliveryId:o,text:a,artifacts:e,contextToken:i,runId:A}){
const HEADER_RE = /async#(\w+)\(\{toUserId:(\w+),deliveryId:(\w+),text:(\w+),artifacts:(\w+),contextToken:(\w+),runId:(\w+)\}\)\{/
const header = exactlyOne(HEADER_RE, '最终回答投递方法')
const [, methodName, headerToUser, replyIdVar, textVar, artifactsVar, headerCtx, headerRun] = header

if (headerToUser !== toUserVar || headerCtx !== ctxTokenVar || headerRun !== runIdVar) {
  die('回答投递方法的参数与媒体投递参数对不上，结构可能变了。')
}

// await this.#c.send(t,a,u,y) —— 用上面推出的变量名精确匹配这一次调用
const sendCall = `await this.#${engineField}.send(${toUserVar},${textVar},`
const sendIndex = source.indexOf(sendCall)
if (sendIndex === -1) die(`找不到「回答交给出站引擎」的调用（${sendCall}…）。`)

const prepareBlock =
  `try{if(globalThis.${MARKER}){const __wrP=await globalThis.${MARKER}.prepare(${replyIdVar},${textVar});` +
  `__wrP&&typeof __wrP.text=="string"&&(${textVar}=__wrP.text)}}` +
  `catch(__wrE){globalThis.console?.warn?.("[dsh-weixin-rich] prepare failed:",__wrE?.message)}`

// ---------------------------------------------------------------------------
// ② 发完文本后补发排版图
// ---------------------------------------------------------------------------

/** 从 'openIndex' 处的 '(' 出发找配对的 ')'，返回它的下标 */
const matchParen = (text, openIndex) => {
  let depth = 0
  for (let i = openIndex; i < text.length; i += 1) {
    const ch = text[i]
    if (ch === '(') depth += 1
    else if (ch === ')') {
      depth -= 1
      if (depth === 0) return i
    }
  }
  return -1
}

const openParen = sendIndex + sendCall.indexOf('(')
const callEnd = matchParen(source, openParen)
if (callEnd === -1) die('定位不到回答投递调用的结尾。')

const imageBlock =
  `;const __wrQ=globalThis.${MARKER}?.take(${replyIdVar});` +
  `if(__wrQ&&typeof this.#${apiField}.sendImage=="function"){try{` +
  `await this.#${apiField}.sendImage({baseUrl:this.#${baseUrlField},token:this.#${tokenField},` +
  `toUserId:${toUserVar},file:__wrQ,contextToken:this.#${engineField}.contextToken(${toUserVar})??${ctxTokenVar},` +
  `runId:${runIdVar},signal:this.#${signalField}})` +
  `}catch(__wrE){globalThis.${MARKER}?.failed?.(${replyIdVar},__wrE)}}`

if (mode === 'dryRun') {
  console.log(`bundle:  ${bundlePath}`)
  console.log(`版本:    dsh-im ${version}${versionNote}`)
  console.log(`① 插入点 ${sendIndex}（#${methodName} 内，replyId=${replyIdVar}，正文=${textVar}）`)
  console.log(`   降级块 ${prepareBlock.length} 字符`)
  console.log(`② 插入点 ${callEnd + prepareBlock.length + 1}（api=#${apiField}.sendImage，收件人=${toUserVar}，runId=${runIdVar}）`)
  console.log(`   图片块 ${imageBlock.length} 字符`)
  console.log('\n(--dry-run) 未写入任何更改。')
  process.exit(0)
}

source = source.slice(0, sendIndex) + prepareBlock + source.slice(sendIndex)
console.log(`✓ ① 正文降级钩子已插入（#${methodName}，replyId=${replyIdVar}，正文=${textVar}）`)

source = source.slice(0, callEnd + prepareBlock.length + 1) + imageBlock + source.slice(callEnd + prepareBlock.length + 1)
console.log(`✓ ② 图片补发钩子已插入（api=#${apiField}.sendImage，收件人=${toUserVar}）`)

// ---------------------------------------------------------------------------
// 语法自检 → 写盘
// ---------------------------------------------------------------------------

const checked = syntaxOk()
if (!checked.ok) {
  console.error('✗ 打补丁后的文件语法检查失败，未写入任何更改。')
  console.error(checked.message ?? '')
  process.exit(4)
}

// 备份永远对应「当前未打补丁的 bundle」：dsh-im 升级后旧备份已经过期，
// 留着它 --revert 会把版本退回去，所以直接覆盖。
copyFileSync(bundlePath, backupPath)
writeFileSync(
  backupMetaPath,
  `${JSON.stringify({ version, at: new Date().toISOString(), bundle: bundlePath, sha16: sha256(readFileSync(backupPath, 'utf8')) }, null, 2)}\n`,
  'utf8',
)
writeFileSync(bundlePath, source, 'utf8')

const hooks = hookReport()
console.log(`\n完成（dsh-im ${version}${versionNote}）：${bundlePath}`)
console.log(`备份：${backupPath}（${version}）`)
console.log(`大小：${readFileSync(bundlePath).length} 字节`)
console.log(`自检：① ${hooks.downgrade ? '✓' : '✗'}  ② ${hooks.queueImage && hooks.sendImage ? '✓' : '✗'}  语法 ✓`)
console.log('\n重启 DSH 后生效。')