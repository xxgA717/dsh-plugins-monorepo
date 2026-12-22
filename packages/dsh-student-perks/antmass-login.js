/**
 * 蚂蚁 mass 控制台的一键登录：开一个只给本插件用的浏览器配置目录，
 * 等用户在窗口里完成登录，从 DevTools 的 Cookie jar 里取出
 * maas.antdigital.com 能用的会话 Cookie，交给宿主保存并立即查一次积分。
 *
 * 不依赖第三方包：Node 22+ 自带 WebSocket，够跟 Chromium 的 CDP 说话。
 * 登录窗口用完即关；配置目录保留，下次打开通常还是登录态。
 * 参考：dsh-antdigital-credits（MIT）的登录方式。
 */

import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { ANTDIGITAL_CONSOLE_LOGIN_URL, probeAntCookie } from './antmass.js'

const LOGIN_TIMEOUT_MS = 10 * 60 * 1000
const LOGIN_POLL_MS = 2000
const LOGIN_RECHECK_MS = 10_000
const LOGIN_START_TIMEOUT_MS = 20_000
// 会话 Cookie 原本没有到期时间，浏览器一关就丢。给它续成持久 Cookie，
// 让后面常驻的无头浏览器还能带着同一套登录态去换新的授权 Cookie。
const PERSIST_COOKIE_SECONDS = 30 * 24 * 60 * 60

/** 只回放浏览器会发给 maas.antdigital.com 的 Cookie。 */
export function isConsoleCookieDomain(domain) {
  if (typeof domain !== 'string') return false
  const normalized = domain.toLowerCase()
  if (normalized === '.antdigital.com') return true
  return normalized.replace(/^\./, '') === 'maas.antdigital.com'
}

/**
 * 从 CDP 的 Cookie jar 拼请求头：过滤域名与过期项，同名取路径最长（最具体）的。
 * @param {unknown} cookies - Storage.getCookies 的 cookies。
 * @param {number} [now] - 当前毫秒时间戳。
 * @returns {string} `a=1; b=2`；没有可用 Cookie 为空串。
 */
export function cookieHeaderFromJar(cookies, now = Date.now()) {
  if (!Array.isArray(cookies)) return ''
  const byName = new Map()
  for (const cookie of cookies) {
    if (cookie === null || typeof cookie !== 'object') continue
    if (typeof cookie.name !== 'string' || typeof cookie.value !== 'string') continue
    if (cookie.name === '' || cookie.value === '') continue
    if (!isConsoleCookieDomain(cookie.domain)) continue
    if (typeof cookie.expires === 'number' && cookie.expires > 0 && cookie.expires * 1000 <= now) continue
    const cookiePath = typeof cookie.path === 'string' && cookie.path !== '' ? cookie.path : '/'
    // RFC 6265：同名 Cookie 先取路径更长的；路径一样长时，主机名更具体的优先。
    const pathScore = cookiePath === '/' ? 0 : cookiePath.length
    const domainScore = String(cookie.domain).replace(/^\./, '').toLowerCase() === 'maas.antdigital.com' ? 1 : 0
    const previous = byName.get(cookie.name)
    if (previous === undefined
      || pathScore > previous.pathScore
      || (pathScore === previous.pathScore && domainScore > previous.domainScore)) {
      byName.set(cookie.name, { cookie, pathScore, domainScore })
    }
  }
  return [...byName.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([name, entry]) => `${name}=${entry.cookie.value}`)
    .join('; ')
}

/**
 * 把浏览器里的全部 Cookie 转成 Storage.setCookies 能写回的持久 Cookie（跨域 SSO 也保留）。
 * 只延长原本的会话 Cookie；已有到期时间的保持原样，已过期的丢掉。
 * @param {unknown} cookies - Storage.getCookies 的 cookies。
 * @param {number} [now] - 当前毫秒时间戳。
 */
export function persistentJarCookies(cookies, now = Date.now()) {
  if (!Array.isArray(cookies)) return []
  const nowSeconds = Math.floor(now / 1000)
  const result = []
  for (const cookie of cookies) {
    if (cookie === null || typeof cookie !== 'object') continue
    if (typeof cookie.name !== 'string' || cookie.name === '' || typeof cookie.value !== 'string') continue
    if (typeof cookie.domain !== 'string' || cookie.domain === '') continue
    if (typeof cookie.expires === 'number' && cookie.expires > 0 && cookie.expires <= nowSeconds) continue
    const entry = {
      name: cookie.name,
      value: cookie.value,
      domain: cookie.domain,
      path: typeof cookie.path === 'string' && cookie.path !== '' ? cookie.path : '/',
      secure: cookie.secure === true,
      httpOnly: cookie.httpOnly === true,
      expires: typeof cookie.expires === 'number' && cookie.expires > nowSeconds
        ? cookie.expires
        : nowSeconds + PERSIST_COOKIE_SECONDS,
    }
    if (cookie.sameSite === 'Strict' || cookie.sameSite === 'Lax' || cookie.sameSite === 'None') entry.sameSite = cookie.sameSite
    if (cookie.partitionKey !== null && typeof cookie.partitionKey === 'object' && typeof cookie.partitionKey.topLevelSite === 'string') {
      entry.partitionKey = cookie.partitionKey
    }
    result.push(entry)
  }
  return result
}

/** Windows / macOS / Linux 上可能装着的 Chromium 系浏览器。 */
export function browserCandidates(env = process.env, platform = process.platform) {
  const candidates = []
  if (platform === 'win32') {
    const roots = [env['ProgramFiles(x86)'], env.ProgramFiles, env.LOCALAPPDATA]
      .filter((root) => typeof root === 'string' && root !== '')
    for (const root of roots) {
      candidates.push(join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
      candidates.push(join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'))
    }
  } else if (platform === 'darwin') {
    candidates.push('/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge')
    candidates.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
    candidates.push('/Applications/Chromium.app/Contents/MacOS/Chromium')
  } else {
    const dirs = String(env.PATH || '').split(':').filter((dir) => dir !== '')
    for (const dir of dirs) {
      for (const name of ['microsoft-edge', 'google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
        candidates.push(join(dir, name))
      }
    }
  }
  return candidates
}

/** 找一个真实存在的浏览器可执行文件。 */
export function findBrowser(env = process.env, platform = process.platform) {
  for (const candidate of browserCandidates(env, platform)) {
    try {
      if (statSync(candidate).isFile()) return candidate
    } catch { /* 继续找下一个 */ }
  }
  return undefined
}

/** 默认给一键登录留的专用浏览器配置目录（不在系统默认浏览器里读写 Cookie）。 */
export function defaultAntLoginProfileDir() {
  const home = homedir()
  if (process.platform === 'win32') {
    const base = process.env.LOCALAPPDATA || join(home, 'AppData', 'Local')
    return join(base, 'dsh-student-perks', 'antmass-browser-profile')
  }
  if (process.platform === 'darwin') return join(home, 'Library', 'Application Support', 'dsh-student-perks', 'antmass-browser-profile')
  return join(process.env.XDG_CONFIG_HOME || join(home, '.config'), 'dsh-student-perks', 'antmass-browser-profile')
}

/** 小型 CDP 客户端：读取可见登录窗口的 Cookie。 */
export function connectCdp(wsUrl, WebSocketImpl) {
  return new Promise((resolve, reject) => {
    const Socket = WebSocketImpl ?? globalThis.WebSocket
    if (typeof Socket !== 'function') {
      reject(new Error('当前运行时没有 WebSocket'))
      return
    }
    let socket
    try {
      socket = new Socket(wsUrl)
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)))
      return
    }
    const pending = new Map()
    let nextId = 1
    let closed = false
    let opened = false
    const settlePending = (error) => {
      for (const entry of pending.values()) entry.reject(error)
      pending.clear()
    }
    const connectTimer = setTimeout(() => {
      if (opened) return
      try { socket.close() } catch { /* ignore */ }
      reject(new Error('DevTools 连接超时'))
    }, 5000)
    socket.addEventListener('open', () => {
      opened = true
      clearTimeout(connectTimer)
      resolve({
        call(method, params = {}) {
          if (closed) return Promise.reject(new Error('DevTools 连接已断开'))
          const id = nextId
          nextId += 1
          return new Promise((resolveCall, rejectCall) => {
            const callTimer = setTimeout(() => {
              pending.delete(id)
              rejectCall(new Error('DevTools 调用超时'))
            }, 5000)
            pending.set(id, {
              resolve: (value) => { clearTimeout(callTimer); resolveCall(value) },
              reject: (error) => { clearTimeout(callTimer); rejectCall(error) },
            })
            try {
              socket.send(JSON.stringify({ id, method, params }))
            } catch (error) {
              clearTimeout(callTimer)
              pending.delete(id)
              rejectCall(error instanceof Error ? error : new Error(String(error)))
            }
          })
        },
        close() {
          if (closed) return
          closed = true
          try { socket.close() } catch { /* ignore */ }
        },
      })
    }, { once: true })
    socket.addEventListener('message', (event) => {
      let message
      try {
        message = JSON.parse(typeof event.data === 'string' ? event.data : Buffer.from(event.data).toString('utf8'))
      } catch {
        return
      }
      if (message === null || typeof message !== 'object' || typeof message.id !== 'number') return
      const entry = pending.get(message.id)
      if (entry === undefined) return
      pending.delete(message.id)
      if (message.error !== undefined) entry.reject(new Error(message.error.message || 'DevTools 调用失败'))
      else entry.resolve(message.result)
    })
    socket.addEventListener('error', () => {
      if (!opened) {
        clearTimeout(connectTimer)
        reject(new Error('DevTools 连接失败'))
      }
      settlePending(new Error('DevTools 连接失败'))
    })
    socket.addEventListener('close', () => {
      closed = true
      clearTimeout(connectTimer)
      if (!opened) reject(new Error('DevTools 连接已断开'))
      settlePending(new Error('DevTools 连接已断开'))
    })
  })
}

const delay = (ms) => new Promise((resolve) => { setTimeout(resolve, ms) })

/**
 * 创建一键登录管理器。
 * @param {{
 *   onCookie: (cookie: string) => Promise<void> | void,
 *   profileDir?: string,
 *   logger?: { info?: Function, warn?: Function },
 *   fetchImpl?: typeof fetch,
 *   fetchTimeoutMs?: number,
 *   baseUrl?: string,
 *   env?: NodeJS.ProcessEnv,
 *   platform?: NodeJS.Platform,
 *   spawnImpl?: typeof spawn,
 *   WebSocketImpl?: typeof WebSocket,
 *   loginUrl?: string,
 * }} options
 */
export function createAntLogin(options) {
  const logger = options?.logger ?? {}
  const warn = typeof logger.warn === 'function' ? logger.warn.bind(logger) : () => {}
  const profileDir = options.profileDir || defaultAntLoginProfileDir()
  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  const spawnImpl = options.spawnImpl ?? spawn
  const loginUrl = options.loginUrl || ANTDIGITAL_CONSOLE_LOGIN_URL
  const loginTimeoutMs = Number.isFinite(options.loginTimeoutMs) && options.loginTimeoutMs > 0 ? options.loginTimeoutMs : LOGIN_TIMEOUT_MS
  const pollMs = Number.isFinite(options.pollMs) && options.pollMs > 0 ? options.pollMs : LOGIN_POLL_MS
  const startTimeoutMs = Number.isFinite(options.startTimeoutMs) && options.startTimeoutMs > 0 ? options.startTimeoutMs : LOGIN_START_TIMEOUT_MS
  let session
  let sequence = 0

  const snapshot = (target = session) => {
    if (target === undefined) return { active: false, state: 'idle' }
    const active = target.state === 'starting' || target.state === 'waiting'
    const result = { active, state: target.state }
    if (target.code !== undefined) result.code = target.code
    if (target.message !== undefined) result.message = target.message
    if (target.startedAt !== undefined) result.startedAt = target.startedAt
    if (target.finishedAt !== undefined) result.finishedAt = target.finishedAt
    return result
  }
  const active = (target) => target !== undefined && (target.state === 'starting' || target.state === 'waiting')

  const setState = (target, state, code, message) => {
    target.state = state
    target.code = code
    target.message = message
    if (state === 'starting' || state === 'waiting') {
      target.finishedAt = undefined
      return
    }
    target.finishedAt = Date.now()
    if (target.pollTimer !== undefined) {
      clearInterval(target.pollTimer)
      target.pollTimer = undefined
    }
    if (target.timeoutTimer !== undefined) {
      clearTimeout(target.timeoutTimer)
      target.timeoutTimer = undefined
    }
  }

  const notifyClosed = (target) => {
    if (target.notified === true) return
    target.notified = true
    if (typeof options.onClosed !== 'function') return
    try {
      const pending = options.onClosed(snapshot(target))
      if (pending !== null && typeof pending?.catch === 'function') {
        pending.catch((error) => { warn(`student-perks: 蚂蚁 mass 登录收尾失败：${String(error?.message ?? error)}`) })
      }
    } catch (error) {
      warn(`student-perks: 蚂蚁 mass 登录收尾失败：${String(error?.message ?? error)}`)
    }
  }

  const closeBrowser = async (target) => {
    if (target.closing === true) return
    target.closing = true
    const cdp = target.cdp
    if (cdp !== undefined) {
      try { await Promise.race([cdp.call('Browser.close'), delay(2000)]) } catch { /* ignore */ }
      try { cdp.close() } catch { /* ignore */ }
      target.cdp = undefined
    }
    if (target.child !== undefined && target.exited !== true) {
      await Promise.race([target.exitedPromise, delay(2500)])
      if (target.exited !== true) {
        try { target.child.kill() } catch { /* ignore */ }
        await Promise.race([target.exitedPromise, delay(1000)])
      }
    }
    target.closing = false
    notifyClosed(target)
  }

  const failLogin = (target, code, message) => {
    if (session !== target || !active(target)) return
    setState(target, 'failed', code, message)
    void closeBrowser(target)
  }

  const pollLogin = async (target) => {
    if (session !== target || target.state !== 'waiting' || target.polling === true) return
    target.polling = true
    try {
      const cdp = target.cdp
      if (cdp === undefined) return
      const result = await cdp.call('Storage.getCookies')
      if (session !== target || target.state !== 'waiting') return
      const cookie = cookieHeaderFromJar(result && result.cookies)
      if (cookie === '') return
      if (cookie === target.lastCookie && Date.now() - target.lastCheckAt < LOGIN_RECHECK_MS) return
      target.lastCookie = cookie
      target.lastCheckAt = Date.now()
      const check = await probeAntCookie(cookie, {
        fetchImpl: options.fetchImpl,
        timeoutMs: options.fetchTimeoutMs,
        baseUrl: options.baseUrl,
      })
      if (session !== target || target.state !== 'waiting') return
      if (!check.ok) return
      // 查询用的 Cookie 仍是内存里的完整浏览器 jar；落盘延长的只是它的有效期。
      try {
        const persistent = persistentJarCookies(result.cookies)
        if (persistent.length > 0) await cdp.call('Storage.setCookies', { cookies: persistent })
      } catch (error) {
        warn(`student-perks: 蚂蚁 mass 登录 Cookie 持久化失败：${String(error?.message ?? error)}`)
      }
      if (session !== target || target.state !== 'waiting') return
      await options.onCookie(cookie)
      if (session !== target || target.state !== 'waiting') return
      setState(target, 'success')
      void closeBrowser(target)
    } catch (error) {
      warn(`student-perks: 蚂蚁 mass 登录轮询失败：${String(error?.message ?? error)}`)
    } finally {
      target.polling = false
    }
  }

  const runLoginSession = async (target) => {
    const portFile = join(target.profileDir, 'DevToolsActivePort')
    let port
    let wsPath
    const deadline = Date.now() + startTimeoutMs
    while (Date.now() < deadline) {
      if (session !== target || target.state !== 'starting') return
      if (target.exited === true) return
      try {
        if (existsSync(portFile)) {
          const lines = readFileSync(portFile, 'utf8').split(/\r?\n/)
          const parsed = Number.parseInt(lines[0], 10)
          if (Number.isFinite(parsed) && parsed > 0 && typeof lines[1] === 'string' && lines[1].trim() !== '') {
            port = parsed
            wsPath = lines[1].trim()
            break
          }
        }
      } catch { /* 继续等浏览器写端口 */ }
      await delay(200)
    }
    if (port === undefined || wsPath === undefined) {
      failLogin(target, 'browser-start', '没有等到登录浏览器就绪')
      return
    }
    let cdp
    try {
      cdp = await connectCdp(`ws://127.0.0.1:${String(port)}${wsPath}`, options.WebSocketImpl)
    } catch {
      failLogin(target, 'browser-start', '连不上登录浏览器')
      return
    }
    if (session !== target || target.state !== 'starting') {
      try { cdp.close() } catch { /* ignore */ }
      return
    }
    target.cdp = cdp
    target.state = 'waiting'
    target.lastCookie = ''
    target.lastCheckAt = 0
    target.pollTimer = setInterval(() => { void pollLogin(target) }, pollMs)
    target.timeoutTimer = setTimeout(() => {
      failLogin(target, 'login-timeout', '等待登录超时')
    }, loginTimeoutMs)
    void pollLogin(target)
  }

  const start = () => {
    if (active(session)) return snapshot(session)
    // 上一次会话的浏览器还在收尾时先不复用同一个配置目录，等它关完再点一次。
    if (session !== undefined && session.closing === true) return snapshot(session)
    const target = {
      sequence: ++sequence,
      state: 'starting',
      startedAt: Date.now(),
      child: undefined,
      cdp: undefined,
      profileDir: undefined,
      exited: false,
      exitedPromise: undefined,
      resolveExit: undefined,
      closing: false,
      notified: false,
      polling: false,
      lastCookie: '',
      lastCheckAt: 0,
      pollTimer: undefined,
      timeoutTimer: undefined,
    }
    target.exitedPromise = new Promise((resolve) => { target.resolveExit = resolve })
    session = target

    const executable = findBrowser(env, platform)
    if (executable === undefined) {
      setState(target, 'failed', 'browser-not-found', '没有找到 Microsoft Edge 或 Google Chrome')
      notifyClosed(target)
      return snapshot(target)
    }
    try {
      mkdirSync(profileDir, { recursive: true, mode: 0o700 })
    } catch {
      setState(target, 'failed', 'browser-start', '无法创建登录浏览器配置目录')
      notifyClosed(target)
      return snapshot(target)
    }
    target.profileDir = profileDir
    // 上一次浏览器留下的 DevToolsActivePort 可能是旧端口，先清掉再启动。
    try { rmSync(join(profileDir, 'DevToolsActivePort'), { force: true }) } catch { /* best effort */ }

    let child
    try {
      child = spawnImpl(executable, [
        '--remote-debugging-port=0',
        `--user-data-dir=${profileDir}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-sync',
        '--window-size=1180,860',
        '--new-window',
        loginUrl,
      ], { stdio: 'ignore', windowsHide: false })
    } catch (error) {
      warn(`student-perks: 登录浏览器启动失败：${String(error?.message ?? error)}`)
      setState(target, 'failed', 'browser-start', '登录浏览器启动失败')
      notifyClosed(target)
      return snapshot(target)
    }
    target.child = child
    child.once('error', (error) => {
      warn(`student-perks: 登录浏览器出错：${String(error?.message ?? error)}`)
      if (session === target && active(target)) failLogin(target, 'browser-start', '登录浏览器启动失败')
    })
    child.once('exit', () => {
      target.exited = true
      if (typeof target.resolveExit === 'function') target.resolveExit()
      if (session !== target || target.closing) return
      if (target.state === 'starting') {
        failLogin(target, 'browser-start', '登录浏览器启动失败')
      } else if (target.state === 'waiting') {
        setState(target, 'cancelled', 'login-closed', '登录窗口已关闭，登录未完成')
        if (target.cdp !== undefined) {
          try { target.cdp.close() } catch { /* ignore */ }
          target.cdp = undefined
        }
        notifyClosed(target)
      }
    })
    void runLoginSession(target)
    return snapshot(target)
  }

  const cancel = async () => {
    const target = session
    if (target === undefined) return snapshot()
    if (active(target)) {
      setState(target, 'cancelled', 'cancelled', '已取消登录')
      await closeBrowser(target)
    }
    return snapshot(target)
  }

  const stop = () => {
    const target = session
    if (target === undefined) return
    if (active(target)) setState(target, 'cancelled', 'disposed', '已停止登录')
    const cdp = target.cdp
    if (cdp !== undefined) {
      try { void cdp.call('Browser.close').catch(() => {}) } catch { /* ignore */ }
      try { cdp.close() } catch { /* ignore */ }
      target.cdp = undefined
    }
    if (target.child !== undefined && target.exited !== true) {
      try { target.child.kill() } catch { /* ignore */ }
    }
    session = undefined
  }

  return { start, cancel, stop, snapshot }
}
