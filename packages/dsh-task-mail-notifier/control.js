/**
 * 通知开关的宿主侧：一个持久化的布尔量 + 三个 HTTP 端点 + 一条写栅栏。
 *
 * 为什么是 HTTP 而不是 cordis service：开关由**浏览器里的客户端半**驱动，
 * Web 界面与宿主同源（DSH 的 SPA 就由 `webServer` 提供），所以同源的
 * `fetch('/dsh-task-mail-notifier/state.json')` 是最短路径 —— 不需要 typert
 * 远程命名空间，也不需要在客户端半里依赖宿主类型定义。
 *
 * 栅栏：只允许回环地址发起**写**请求。桌面端 SPA 走 127.0.0.1，正常；
 * 一旦有人把界面暴露到局域网，别人就没法替你关掉/打开邮件提醒。
 * 读请求不设限（它只返回开关状态与收件人，不含授权码）。
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { renderGuide } from './guide.js'

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
}
const HTML_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
}
const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
const BODY_LIMIT = 8 * 1024

/**
 * 读开关状态文件。两个开关各是一个布尔量，缺哪个就返回 null（= 没设置过）；
 * `settleMs` 是可选的静默窗口（毫秒），没写过也是 null。
 * @param {string} file - state.json 路径。
 * @returns {Promise<{ enabled: boolean | null, skipIm: boolean | null, settleMs: number | null, updatedAt: number | null }>} 落盘状态。
 */
export async function readState(file) {
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8'))
    if (parsed !== null && typeof parsed === 'object') {
      const enabled = typeof parsed.enabled === 'boolean' ? parsed.enabled : null
      const skipIm = typeof parsed.skipIm === 'boolean' ? parsed.skipIm : null
      const settleMs = Number.isFinite(parsed.settleMs) ? parsed.settleMs : null
      if (enabled !== null || skipIm !== null || settleMs !== null) {
        return { enabled, skipIm, settleMs, updatedAt: Number(parsed.updatedAt) || null }
      }
    }
  } catch { /* 缺失或损坏一律按「没设置过」处理 */ }
  return { enabled: null, skipIm: null, settleMs: null, updatedAt: null }
}

/**
 * 原子写开关状态（先写临时文件再 rename，断电不会留下半截 JSON）。
 * 只传一个字段时，其他字段沿用磁盘上的值 —— 几个开关互不覆盖。
 * @param {string} file - state.json 路径。
 * @param {{ enabled?: boolean, skipIm?: boolean, settleMs?: number }} patch - 要落的开关。
 * @returns {Promise<{ enabled: boolean, skipIm: boolean, settleMs: number | null, updatedAt: number }>} 落盘后的完整状态。
 */
export async function writeState(file, patch) {
  const previous = await readState(file)
  const record = {
    enabled: typeof patch?.enabled === 'boolean' ? patch.enabled : previous.enabled === true,
    skipIm: typeof patch?.skipIm === 'boolean' ? patch.skipIm : previous.skipIm === true,
    settleMs: Number.isFinite(patch?.settleMs) ? Math.max(0, Math.min(600_000, Math.round(patch.settleMs))) : previous.settleMs,
    updatedAt: Date.now(),
  }
  await mkdir(dirname(file), { recursive: true })
  const temp = `${file}.tmp-${String(process.pid)}`
  await writeFile(temp, `${JSON.stringify(record, null, 2)}\n`, 'utf8')
  await rename(temp, file)
  return record
}

/** 判断一个主机名是否回环。 */
function isLoopback(hostname) {
  const host = String(hostname ?? '').toLowerCase().replace(/^\[|\]$/g, '')
  return host === 'localhost' || host === '::1' || host === '0:0:0:0:0:0:0:1' || host.startsWith('127.')
}

/** 写栅栏：非回环 Host 一律 403。 */
function rejectWrite(req) {
  if (!WRITE_METHODS.has(String(req?.method ?? 'GET').toUpperCase())) return false
  try {
    const url = new URL(`http://${String(req?.headers?.host ?? '')}`)
    return !isLoopback(url.hostname)
  } catch { return true }
}

/**
 * DSH 自己的访问栅栏：Host/Origin 校验 + 浏览器登录态（挡 DNS rebinding 与跨站调用）。
 * 返回 true 表示这个请求已经被挡掉（401/403），调用方直接 return。
 * @param {any} ctx - 能读到 connection 服务的上下文。
 * @param {any} req - 请求。
 * @param {any} res - 响应。
 */
function rejectConnection(ctx, req, res) {
  let service
  try { service = ctx?.get?.('connection') ?? ctx?.connection } catch { service = undefined }
  const rejection = service?.requestRejection?.(req)
  if (rejection === undefined || rejection === null) return false
  res.statusCode = rejection
  res.setHeader('cache-control', 'no-store')
  res.end()
  return true
}

/** 读完请求体，超过上限直接抛错。 */
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > BODY_LIMIT) { reject(new Error('body too large')); req.destroy(); return }
      chunks.push(chunk)
    })
    req.on('end', () => { resolve(Buffer.concat(chunks).toString('utf8')) })
    req.on('error', reject)
  })
}

/** 统一回包。 */
function send(res, status, payload) {
  res.writeHead(status, JSON_HEADERS)
  res.end(JSON.stringify(payload))
}

/** 回一页 HTML（教程页）。 */
function sendHtml(res, status, html) {
  res.writeHead(status, HTML_HEADERS)
  res.end(html)
}

/**
 * 注册全部端点并把它们挂在 ctx.effect 上（effect 返回 disposer，卸载时自动摘路由）。
 * @param {any} webCtx - `ctx.inject(['webServer'], …)` 拿到的子上下文。
 * @param {object} options - { stateFile, controller }。
 * @param {{ setFlags: (patch: object) => Promise<void>, snapshot: () => object, sendTest: () => Promise<{ subject: string }>, getAccount: () => object, saveAccount: (payload: object) => Promise<object>, testAccount: (payload: object) => Promise<object>, onClientSeen?: (userAgent: string) => void }} options.controller - 由 index.js 提供的控制面。
 * @param {string} options.stateFile - state.json 路径。
 */
export function registerControl(webCtx, { stateFile, controller }) {
  const routes = []
  void stateFile

  /**
   * 邮箱账号：GET 看当前用哪个、POST 换一个。
   * POST 的响应里也只有摘要（`hasPassword`），授权码永远不会从这里出去。
   */
  routes.push(webCtx.effect(() => webCtx.webServer.register({
    kind: 'exact',
    path: '/dsh-task-mail-notifier/account.json',
    handler: async (req, res) => {
      if (rejectConnection(webCtx, req, res)) return
      if (rejectWrite(req)) { send(res, 403, { ok: false, error: 'forbidden' }); return }
      if (String(req.method).toUpperCase() === 'GET') {
        send(res, 200, { ok: true, ...controller.getAccount() })
        return
      }
      let payload
      try { payload = JSON.parse(await readBody(req) || '{}') } catch {
        send(res, 400, { ok: false, error: 'bad body' })
        return
      }
      if (payload === null || typeof payload !== 'object') {
        send(res, 400, { ok: false, error: 'bad body' })
        return
      }
      try {
        const saved = await controller.saveAccount(payload)
        send(res, 200, { ok: true, ...saved })
      } catch (error) {
        // 校验失败是 400（能改），发信失败是 502（服务器/账号的问题）。
        send(res, error?.name === 'AccountError' ? 400 : 502, {
          ok: false,
          error: String(error?.message ?? error),
          field: error?.field,
        })
      }
    },
  }), 'task-mail-notifier: /account.json'))

  /** 用「还没保存的那组参数」真发一封，证明填对了。 */
  routes.push(webCtx.effect(() => webCtx.webServer.register({
    kind: 'exact',
    path: '/dsh-task-mail-notifier/account/test.json',
    handler: async (req, res) => {
      if (rejectConnection(webCtx, req, res)) return
      if (rejectWrite(req)) { send(res, 403, { ok: false, error: 'forbidden' }); return }
      if (String(req.method).toUpperCase() !== 'POST') { send(res, 405, { ok: false, error: 'use POST' }); return }
      let payload
      try { payload = JSON.parse(await readBody(req) || '{}') } catch {
        send(res, 400, { ok: false, error: 'bad body' })
        return
      }
      try {
        const result = await controller.testAccount(payload === null ? {} : payload)
        send(res, 200, { ok: true, ...result })
      } catch (error) {
        send(res, error?.name === 'AccountError' ? 400 : 502, {
          ok: false,
          error: String(error?.message ?? error),
          field: error?.field,
        })
      }
    },
  }), 'task-mail-notifier: /account/test.json'))

  /** 授权码教程：面板里那个「怎么拿授权码？」点开就是这个。 */
  routes.push(webCtx.effect(() => webCtx.webServer.register({
    kind: 'exact',
    path: '/dsh-task-mail-notifier/setup.html',
    handler: async (req, res) => {
      if (rejectConnection(webCtx, req, res)) return
      if (String(req.method).toUpperCase() !== 'GET') { send(res, 405, { ok: false, error: 'use GET' }); return }
      sendHtml(res, 200, renderGuide())
    },
  }), 'task-mail-notifier: /setup.html'))

  routes.push(webCtx.effect(() => webCtx.webServer.register({
    kind: 'exact',
    path: '/dsh-task-mail-notifier/state.json',
    handler: async (req, res) => {
      if (rejectConnection(webCtx, req, res)) return
      if (rejectWrite(req)) { send(res, 403, { ok: false, error: 'forbidden' }); return }
      if (String(req.method).toUpperCase() !== 'GET') {
        let payload
        try { payload = JSON.parse(await readBody(req) || '{}') } catch {
          send(res, 400, { ok: false, error: 'bad body' })
          return
        }
        const patch = {}
        if (payload !== null && typeof payload === 'object') {
          if (typeof payload.enabled === 'boolean') patch.enabled = payload.enabled
          if (typeof payload.skipIm === 'boolean') patch.skipIm = payload.skipIm
          if (Number.isFinite(payload.settleMs)) patch.settleMs = payload.settleMs
        }
        if (Object.keys(patch).length === 0) {
          send(res, 400, { ok: false, error: 'enabled/skipIm must be a boolean, settleMs a number' })
          return
        }
        await controller.setFlags(patch)
        send(res, 200, { ok: true, ...controller.snapshot() })
        return
      }
      // 侧边栏那半在启动时会 GET 一次，此后每 10 秒轮询一次 —— 第一次命中
      // 就说明客户端半真的挂在页面上了，值得在日志里留一笔（只记第一条）。
      try { controller.onClientSeen?.(req?.headers?.['user-agent']) } catch { /* 记账失败不影响回包 */ }
      send(res, 200, { ok: true, ...controller.snapshot() })
    },
  }), 'task-mail-notifier: /state.json'))

  routes.push(webCtx.effect(() => webCtx.webServer.register({
    kind: 'exact',
    path: '/dsh-task-mail-notifier/test.json',
    handler: async (req, res) => {
      if (rejectConnection(webCtx, req, res)) return
      if (rejectWrite(req)) { send(res, 403, { ok: false, error: 'forbidden' }); return }
      if (String(req.method).toUpperCase() !== 'POST') { send(res, 405, { ok: false, error: 'use POST' }); return }
      try {
        const result = await controller.sendTest()
        send(res, 200, { ok: true, subject: result.subject })
      } catch (error) {
        send(res, 502, { ok: false, error: String(error?.message ?? error) })
      }
    },
  }), 'task-mail-notifier: /test.json'))

  return () => { for (const dispose of routes) dispose() }
}