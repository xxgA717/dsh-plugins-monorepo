/**
 * dsh-weixin-rich — 把微信里看不懂的公式回答变成看得懂的排版图。
 *
 * 问题：@xmanrui/dsh-im 的微信通道「保留完整文本」（README 第 256 行），
 * 于是 `$\lim_{x\to+\infty}x(\sqrt{x^2+1}-x)$` 原样发到手机，
 * 微信不认 LaTeX，用户看到的就是一堆反斜杠和美元符号。
 *
 * 这个插件做两件事，都挂在 globalThis.__dshWeixinRich 上等 dsh-im 来取：
 *   ① prepare(replyId, text)
 *      · 判断这条回答是否「手机读不了」（数学 / 表格 / 代码块）
 *      · 是 → 用 headless Edge 渲染成 PNG 排队，并把正文降级成 Unicode 纯文本返回
 *      · 否 → 返回 null，微信通道完全按原样走
 *   ② take(replyId)
 *      · dsh-im 发完文本后取走排队的那张图，用 api.sendImage 发出去
 *
 * 补丁在 @xmanrui/dsh-im 的 lib/index.js 里，只有两处、共三行调用；
 * 重新安装该插件后跑一次 scripts/patch-dsh-im.mjs 即可复贴。
 */

import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, promises as fs, readdirSync, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { needsRichRender, renderAnswerPng } from './lib/render.mjs'
import { markdownToPlain, truncatePlain } from './lib/plain.mjs'

export const name = 'weixin-rich'
export const VERSION = '1.1.0'

const PLUGIN_DIR = path.dirname(fileURLToPath(import.meta.url))
const PATCH_MARKER = '__dshWeixinRich'
const execFileAsync = promisify(execFile)

export const DEFAULTS = Object.freeze({
  /** 总开关：关掉后 dsh-im 取不到任何东西，行为与没装一样 */
  enabled: true,
  /** 是否发图；关掉就只剩纯文本降级 */
  image: true,
  /** 触发条件 */
  triggers: { math: true, table: true, code: false },
  /** 图片像素宽度（CSS px，实际输出会乘 scale） */
  width: 1000,
  /** 渲染倍率，2 = 视网膜清晰度 */
  scale: 2,
  /** light | dark */
  theme: 'light',
  /** 图片页脚文字，空字符串则不显示 */
  footer: 'DeepSeek Harness · 微信排版',
  /** 降级文本最多保留多少字 */
  maxTextChars: 1500,
  /** 超过这么多字的回答不渲染图片（太长，手机上也没法看） */
  maxRenderChars: 12000,
  /** 浏览器可执行文件路径，留空自动探测 Edge / Chrome */
  browserPath: '',
  /** 单次渲染超时（毫秒） */
  timeoutMs: 45000,
  /** 保留 HTML/PNG 到 ~/.dsh/weixin-rich/renders 便于排查 */
  debug: false,
  /**
   * dsh-im 升级会覆盖掉 lib/index.js 里的补丁：开着这个开关时，
   * 插件启动时自己发现补丁没了就重新贴一次（贴的是下一层 bundle，重启后生效）。
   */
  autoPatch: true,
})

const CONFIG_PATH = path.join(os.homedir(), '.dsh', 'weixin-rich.json')
const PENDING_TTL_MS = 2 * 60 * 1000
const PENDING_MATCH_MS = 15 * 1000

/** @type {Map<string, {bytes: Buffer, fileName: string, at: number, width: number, height: number}>} */
const pending = new Map()
const stats = {
  prepared: 0,
  rendered: 0,
  renderFailed: 0,
  taken: 0,
  lastError: null,
  lastRenderedAt: null,
}

let cachedConfig = null
let cachedMtimeMs = 0
let cachedAt = 0

function mergeConfig(base, extra) {
  if (!extra || typeof extra !== 'object') return base
  return {
    ...base,
    ...extra,
    triggers: { ...base.triggers, ...(extra.triggers ?? {}) },
  }
}

async function loadConfig(pluginConfig) {
  const now = Date.now()
  if (cachedConfig && now - cachedAt < 2000) return cachedConfig
  let fromFile = null
  let mtimeMs = 0
  try {
    const info = await fs.stat(CONFIG_PATH)
    mtimeMs = info.mtimeMs
    if (!cachedConfig || mtimeMs !== cachedMtimeMs) {
      fromFile = JSON.parse(await fs.readFile(CONFIG_PATH, 'utf8'))
    }
  } catch {
    fromFile = null
  }
  if (!cachedConfig || mtimeMs !== cachedMtimeMs || fromFile) {
    cachedConfig = mergeConfig(mergeConfig(DEFAULTS, pluginConfig), fromFile)
    cachedMtimeMs = mtimeMs
    cachedAt = now
  }
  return cachedConfig
}

function prunePending() {
  const now = Date.now()
  for (const [key, entry] of pending) {
    if (now - entry.at > PENDING_TTL_MS) pending.delete(key)
  }
}

function answerFileName(text) {
  const stamp = createHash('sha256').update(String(text)).digest('hex').slice(0, 8)
  return `dsh-answer-${stamp}.png`
}

/**
 * dsh-im 在把最终回答交给 sendText 之前调用。
 * @returns {Promise<{text: string, image: boolean} | null>} null = 不干预
 */
async function prepare(replyId, text) {
  const config = await loadConfig()
  if (!config.enabled) return null
  if (typeof text !== 'string' || !text.trim()) return null
  const triggers = {
    math: config.triggers?.math !== false,
    table: config.triggers?.table !== false,
    code: config.triggers?.code === true,
  }
  if (!needsRichRender(text, triggers)) return null

  stats.prepared += 1
  const plain = truncatePlain(markdownToPlain(text), config.maxTextChars)

  const wantImage = config.image !== false && text.length <= config.maxRenderChars
  if (!wantImage) return { text: plain, image: false }

  try {
    prunePending()
    const rendered = await renderAnswerPng(text, {
      theme: config.theme,
      width: config.width,
      scale: config.scale,
      footer: config.footer,
      browserPath: config.browserPath,
      timeoutMs: config.timeoutMs,
      debug: config.debug,
      debugDir: path.join(os.homedir(), '.dsh', 'weixin-rich', 'renders'),
    })
    const fileName = answerFileName(text)
    pending.set(String(replyId ?? ''), {
      bytes: rendered.buffer,
      fileName,
      at: Date.now(),
      width: rendered.width,
      height: rendered.height,
    })
    stats.rendered += 1
    stats.lastRenderedAt = new Date().toISOString()
    stats.lastError = null
    return { text: plain, image: true }
  } catch (error) {
    stats.renderFailed += 1
    stats.lastError = error?.message ?? String(error)
    console.warn?.(`[dsh-weixin-rich] 渲染失败，退回纯文本：${stats.lastError}`)
    return { text: plain, image: false }
  }
}

/**
 * dsh-im 发完文本后调用，取走这次要发的图。
 * @returns {{fileName: string, bytes: Buffer} | null}
 */
function take(replyId) {
  const key = String(replyId ?? '')
  let entry = pending.get(key)
  if (entry) {
    pending.delete(key)
  } else {
    // 兜底：replyId 对不上时，取 15 秒内唯一的一条，避免图丢在内存里
    const now = Date.now()
    const fresh = [...pending.entries()].filter(([, value]) => now - value.at < PENDING_MATCH_MS)
    if (fresh.length === 1) {
      entry = fresh[0][1]
      pending.delete(fresh[0][0])
    }
  }
  if (!entry) return null
  stats.taken += 1
  return { fileName: entry.fileName, bytes: entry.bytes }
}

function failed(replyId, error) {
  stats.lastError = `发送图片失败：${error?.message ?? error}`
  console.warn?.(`[dsh-weixin-rich] sendImage 失败（replyId=${replyId}）：${stats.lastError}`)
}

function status() {
  return {
    version: VERSION,
    pending: pending.size,
    configPath: CONFIG_PATH,
    config: cachedConfig,
    patch: patchState,
    stats: { ...stats },
  }
}

// ---------------------------------------------------------------------------
// 补丁健康检查
//
// 补丁贴在 @xmanrui/dsh-im 的 lib/index.js 里。只要 dsh-im 升级（pnpm 重装），
// 这个文件就换回官方原版，补丁消失——微信里立刻退回一堆反斜杠和美元符号，
// 而且不会有任何报错。所以插件启动时自己看一眼：没了就重贴，并写进日志。
// ---------------------------------------------------------------------------

function bundleCandidates() {
  const list = []
  if (process.env.DSH_IM_BUNDLE) list.push(process.env.DSH_IM_BUNDLE)
  const profilesRoot = path.join(os.homedir(), '.dsh', 'profiles')
  try {
    for (const entry of readdirSync(profilesRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      list.push(path.join(profilesRoot, entry.name, 'node_modules', '@xmanrui', 'dsh-im', 'lib', 'index.js'))
    }
  } catch {
    // 没有 profiles 目录就当没装
  }
  return list.filter((file) => existsSync(file))
}

function readDshImVersion(bundlePath) {
  try {
    return JSON.parse(readFileSync(path.join(path.dirname(bundlePath), '..', 'package.json'), 'utf8')).version
  } catch {
    return null
  }
}

function inspectPatch() {
  return bundleCandidates().map((bundlePath) => {
    let patched = null
    try {
      patched = readFileSync(bundlePath, 'utf8').includes(PATCH_MARKER)
    } catch {
      patched = null
    }
    return { bundlePath, version: readDshImVersion(bundlePath), patched }
  })
}

async function healPatch(config, logger) {
  const targets = inspectPatch()
  if (targets.length === 0) {
    logger?.warn?.('[dsh-weixin-rich] 没找到已安装的 @xmanrui/dsh-im，补丁无从贴起')
    return { attempted: false, results: targets }
  }
  const missing = targets.filter((item) => item.patched === false)
  if (missing.length === 0) return { attempted: false, results: targets }
  if (config?.autoPatch === false) {
    logger?.warn?.(
      `[dsh-weixin-rich] dsh-im 补丁不在了（${missing.map((i) => i.version ?? i.bundlePath).join(', ')}），autoPatch 已关闭，需要手动跑 node scripts/patch-dsh-im.mjs`,
    )
    return { attempted: false, results: targets }
  }

  const script = path.join(PLUGIN_DIR, 'scripts', 'patch-dsh-im.mjs')
  const results = []
  for (const item of missing) {
    try {
      const { stdout } = await execFileAsync(process.execPath, [script, '--file', item.bundlePath], {
        windowsHide: true,
        timeout: 120000,
      })
      const summary = String(stdout ?? '')
        .split(/\r?\n/)
        .filter((line) => line.startsWith('✓') || line.startsWith('✗'))
        .join(' ')
      logger?.info?.(
        `[dsh-weixin-rich] dsh-im ${item.version ?? '?'} 的补丁被覆盖了，已自动重贴（${summary}）。重启 DSH 后图片才会重新发出来。`,
      )
      results.push({ ...item, repatched: true, summary })
    } catch (error) {
      const detail = String(error?.stderr ?? error?.message ?? error).slice(0, 300)
      logger?.warn?.(`[dsh-weixin-rich] 自动重贴补丁失败：${detail}`)
      results.push({ ...item, repatched: false, error: detail })
    }
  }
  return { attempted: true, results: [...targets.filter((i) => i.patched !== false), ...results] }
}

let patchState = null

export async function apply(ctx, pluginConfig) {
  cachedConfig = mergeConfig(DEFAULTS, pluginConfig)
  try {
    await fs.mkdir(path.dirname(CONFIG_PATH), { recursive: true })
  } catch {
    // 配置目录建不出来不影响主流程
  }

  patchState = await healPatch(cachedConfig, ctx?.logger ?? console)

  globalThis.__dshWeixinRich = {
    version: VERSION,
    enabled: () => cachedConfig?.enabled !== false,
    prepare,
    take,
    failed,
    status,
    /** 现场再看一眼 dsh-im 的补丁还在不在（不重贴，只报告） */
    patch: () => inspectPatch(),
    /** 手动触发一次重贴，返回每次贴的结果 */
    healPatch: () => healPatch(cachedConfig, ctx?.logger ?? console),
    renderOnly: (markdown, overrides = {}) => renderAnswerPng(markdown, {
      ...cachedConfig,
      ...overrides,
      debug: true,
    }),
    toPlain: (markdown) => markdownToPlain(markdown),
    configPath: CONFIG_PATH,
  }
  ctx?.logger?.info?.(`[dsh-weixin-rich] 已就位（配置：${CONFIG_PATH}）`)

  return () => {
    if (globalThis.__dshWeixinRich?.version === VERSION) {
      delete globalThis.__dshWeixinRich
    }
  }
}