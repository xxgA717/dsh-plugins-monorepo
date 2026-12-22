import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  isConsoleCookieDomain,
  cookieHeaderFromJar,
  persistentJarCookies,
  browserCandidates,
  findBrowser,
  defaultAntLoginProfileDir,
  createAntLogin,
} from '../antmass-login.js'

const delay = (ms) => new Promise((resolve) => { setTimeout(resolve, ms) })
async function waitFor(condition, timeoutMs = 1500) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await condition()) return
    await delay(5)
  }
  throw new Error('waitFor timed out')
}

const reply = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  async text() { return JSON.stringify(body) },
})

function installFakeBrowser(root) {
  const dir = join(root, 'Microsoft', 'Edge', 'Application')
  mkdirSync(dir, { recursive: true })
  const executable = join(dir, 'msedge.exe')
  writeFileSync(executable, '')
  return executable
}

class FakeChild extends EventEmitter {
  constructor() {
    super()
    this.killed = false
    this.exitEmitted = false
  }

  finish(code = 0) {
    if (this.exitEmitted) return
    this.exitEmitted = true
    this.emit('exit', code, null)
  }

  kill() {
    this.killed = true
    this.finish()
    return true
  }
}

function makeHarness({ profileDir, cookies = [], fetchImpl, socketError = false }) {
  const child = new FakeChild()
  const state = { spawnCalls: [], sockets: [], child }
  class FakeSocket {
    constructor(url) {
      this.url = url
      this.jar = typeof cookies === 'function' ? cookies : () => cookies
      this.listeners = new Map()
      this.sent = []
      this.closed = false
      state.sockets.push(this)
      queueMicrotask(() => {
        if (socketError) this.dispatch('error', {})
        else this.dispatch('open', {})
      })
    }

    addEventListener(type, callback, options = {}) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set())
      this.listeners.get(type).add({ callback, once: options.once === true })
    }

    dispatch(type, event) {
      for (const entry of [...(this.listeners.get(type) ?? [])]) {
        if (entry.once) this.listeners.get(type).delete(entry)
        entry.callback(event)
      }
    }

    send(text) {
      const message = JSON.parse(text)
      this.sent.push(message)
      const respond = (result, error) => queueMicrotask(() => {
        if (this.closed) return
        this.dispatch('message', { data: JSON.stringify(error === undefined ? { id: message.id, result } : { id: message.id, error }) })
      })
      if (message.method === 'Storage.getCookies') {
        respond({ cookies: this.jar() })
      } else if (message.method === 'Storage.setCookies') {
        this.persistedCookies = message.params?.cookies
        respond({})
      } else if (message.method === 'Browser.close') {
        child.finish()
        respond({})
      }
    }

    close() {
      if (this.closed) return
      this.closed = true
      queueMicrotask(() => this.dispatch('close', {}))
    }
  }
  const spawnImpl = (executable, args, options) => {
    state.spawnCalls.push({ executable, args, options })
    writeFileSync(join(profileDir, 'DevToolsActivePort'), '9222\n/devtools/browser/test-session\n')
    return child
  }
  return { state, FakeSocket, spawnImpl, child, fetchImpl }
}

test('Cookie jar 只保留控制台域名，按路径与域名选同名项，过滤空值与过期', () => {
  assert.equal(isConsoleCookieDomain('maas.antdigital.com'), true)
  assert.equal(isConsoleCookieDomain('.maas.antdigital.com'), true)
  assert.equal(isConsoleCookieDomain('.ANTDIGITAL.COM'), true)
  assert.equal(isConsoleCookieDomain('antdigital.com'), false)
  assert.equal(isConsoleCookieDomain('evil.antdigital.com'), false)
  assert.equal(isConsoleCookieDomain('maas.antdigital.com.evil.test'), false)
  assert.equal(isConsoleCookieDomain(null), false)

  const now = 1_800_000_000_000
  const jar = [
    { name: 'sid', value: 'root', domain: '.antdigital.com', path: '/', expires: 0 },
    { name: 'sid', value: 'console', domain: '.antdigital.com', path: '/console', expires: now / 1000 + 60 },
    { name: 'sid', value: 'expired', domain: '.antdigital.com', path: '/console', expires: now / 1000 - 1 },
    { name: 'token', value: 'wrong-domain', domain: 'evil.test', path: '/console' },
    { name: 'theme', value: '', domain: '.antdigital.com', path: '/' },
    { name: '', value: 'nameless', domain: '.antdigital.com', path: '/' },
    null,
    { name: 'auth', value: 'generic', domain: '.antdigital.com', path: '/', expires: 0 },
    { name: 'auth', value: 'specific', domain: 'maas.antdigital.com', path: '/', expires: 0 },
  ]
  assert.equal(cookieHeaderFromJar(jar, now), 'auth=specific; sid=console')
  assert.equal(cookieHeaderFromJar(null, now), '')
  assert.equal(cookieHeaderFromJar([{ name: 'a', value: 'b', domain: '.antdigital.com', expires: now / 1000 }], now), '')
})

test('浏览器候选路径与可执行文件发现，以及默认 profile 目录', () => {
  const win = browserCandidates({ ProgramFiles: 'C:\\PF', 'ProgramFiles(x86)': 'C:\\PF86', LOCALAPPDATA: 'C:\\Local' }, 'win32')
  assert.ok(win.includes(join('C:\\PF86', 'Microsoft', 'Edge', 'Application', 'msedge.exe')))
  assert.ok(win.includes(join('C:\\Local', 'Google', 'Chrome', 'Application', 'chrome.exe')))
  const linux = browserCandidates({ PATH: '/usr/bin:/snap/bin' }, 'linux')
  assert.deepEqual(linux.slice(0, 2), [join('/usr/bin', 'microsoft-edge'), join('/usr/bin', 'google-chrome')])
  assert.ok(linux.includes(join('/snap/bin', 'chromium')))
  const mac = browserCandidates({}, 'darwin')
  assert.ok(mac.includes('/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'))

  const dir = mkdtempSync(join(tmpdir(), 'dsh-browser-pick-'))
  try {
    const edge = join(dir, 'Microsoft', 'Edge', 'Application', 'msedge.exe')
    mkdirSync(join(dir, 'Microsoft', 'Edge', 'Application'), { recursive: true })
    writeFileSync(edge, '')
    const env = { LOCALAPPDATA: dir }
    assert.equal(findBrowser(env, 'win32'), edge)
    assert.equal(findBrowser({ LOCALAPPDATA: join(dir, 'none') }, 'win32'), undefined)
    assert.match(defaultAntLoginProfileDir(), /dsh-student-perks.*antmass-browser-profile/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('一键登录：复用专用 profile，轮询只在 Cookie 变化或复查间隔到后验活，成功后保存并关闭浏览器', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ant-login-flow-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const profileDir = join(dir, 'profile')
  mkdirSync(profileDir)
  const executable = installFakeBrowser(dir)
  const loginUrl = 'https://login.test/console'
  let valid = false
  let cookieList = [
    { name: 'sid', value: 'root-expired', domain: '.antdigital.com', path: '/', expires: 1 },
    { name: 'keep', value: 'yes', domain: '.antdigital.com', path: '/' },
    { name: 'sid', value: 'qa-console', domain: 'maas.antdigital.com', path: '/', expires: 0 },
    { name: 'evil', value: 'no', domain: 'other.test', path: '/' },
  ]
  let probes = 0
  const fetchImpl = async (url, init) => {
    assert.equal(String(url), 'https://maas.antdigital.com/onexapi/common/spi/userInfo')
    assert.equal(init.headers.cookie, valid ? 'keep=yes; sid=qa-console; token=fresh' : 'keep=yes; sid=qa-console')
    probes += 1
    return valid
      ? reply({ success: true, data: { tenantId: 't-1' } })
      : reply({ success: false, errorCode: 10002 })
  }
  const harness = makeHarness({ profileDir, cookies: () => cookieList, fetchImpl })
  let saved
  const login = createAntLogin({
    onCookie: async (cookie) => { saved = cookie },
    profileDir,
    env: { LOCALAPPDATA: dir },
    platform: 'win32',
    spawnImpl: harness.spawnImpl,
    WebSocketImpl: harness.FakeSocket,
    fetchImpl,
    loginUrl,
    pollMs: 5,
    loginTimeoutMs: 1000,
    startTimeoutMs: 500,
  })
  t.after(() => login.stop())

  const started = login.start()
  assert.equal(started.active, true)
  assert.ok(['starting', 'waiting'].includes(started.state))
  assert.equal(login.start().state, started.state)
  assert.equal(harness.state.spawnCalls.length, 1)
  const spawnCall = harness.state.spawnCalls[0]
  assert.equal(spawnCall.executable, executable)
  assert.deepEqual(spawnCall.args.slice(0, 7), [
    '--remote-debugging-port=0',
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-sync',
    '--window-size=1180,860',
    '--new-window',
  ])
  assert.equal(spawnCall.args[7], loginUrl)

  await waitFor(() => probes === 1 && login.snapshot().state === 'waiting')
  await delay(40)
  assert.equal(probes, 1, '相同 Cookie 在复查间隔内不应反复请求')
  assert.equal(saved, undefined)

  valid = true
  cookieList = [...cookieList, { name: 'token', value: 'fresh', domain: '.antdigital.com', path: '/' }]
  await waitFor(() => login.snapshot().state === 'success')
  assert.equal(saved, 'keep=yes; sid=qa-console; token=fresh')
  assert.ok(probes >= 2)
  const final = login.snapshot()
  assert.equal(final.active, false)
  assert.equal(final.message, undefined)
  assert.equal(final.code, undefined)
  const socket = harness.state.sockets[0]
  assert.equal(socket.url, 'ws://127.0.0.1:9222/devtools/browser/test-session')
  assert.ok(socket.sent.some((message) => message.method === 'Browser.close'))
  assert.equal(harness.child.exitEmitted, true)
  await waitFor(() => socket.closed)

  // 登录成功时把整个已验证的浏览器 Cookie jar 保留在专用 profile，供专用登录窗口继续使用。
  const setCall = socket.sent.find((message) => message.method === 'Storage.setCookies')
  assert.ok(setCall, '应把完整登录态持久化到专用 profile')
  const names = setCall.params.cookies.map((cookie) => `${cookie.domain}:${cookie.name}`)
  assert.ok(names.includes('.antdigital.com:keep'))
  assert.ok(names.includes('.antdigital.com:token'))
  // 持久化的是专用 profile 自己的 Cookie 罐（跨域 SSO 也需要）；真正发请求时仍只取控制台 Cookie。
  assert.ok(!cookieHeaderFromJar(cookieList).includes('evil='))
  const persistedToken = setCall.params.cookies.find((cookie) => cookie.name === 'token')
  assert.ok(persistedToken.expires > Date.now() / 1000 + 29 * 86400, '会话 Cookie 应延成可跨重启的持久 Cookie')
})

test('一键登录：等待登录超时后标记失败并关闭浏览器', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ant-login-timeout-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const profileDir = join(dir, 'profile')
  mkdirSync(profileDir)
  installFakeBrowser(dir)
  let fetchCalls = 0
  const harness = makeHarness({ profileDir, cookies: [], fetchImpl: async () => { fetchCalls += 1; return reply({}) } })
  const login = createAntLogin({
    onCookie: async () => { assert.fail('没有 Cookie 不应保存') },
    profileDir,
    env: { LOCALAPPDATA: dir },
    platform: 'win32',
    spawnImpl: harness.spawnImpl,
    WebSocketImpl: harness.FakeSocket,
    fetchImpl: harness.fetchImpl,
    pollMs: 5,
    loginTimeoutMs: 30,
    startTimeoutMs: 500,
  })
  t.after(() => login.stop())
  login.start()
  await waitFor(() => login.snapshot().state === 'failed')
  assert.equal(fetchCalls, 0)
  assert.equal(login.snapshot().code, 'login-timeout')
  assert.equal(login.snapshot().active, false)
  assert.equal(typeof login.snapshot().finishedAt, 'number')
  assert.equal(harness.child.exitEmitted, true)
  const socket = harness.state.sockets[0]
  await waitFor(() => socket.closed)
})

test('一键登录：取消、重复 start、stop 清理定时器并回到 idle', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ant-login-cancel-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const profileDir = join(dir, 'profile')
  mkdirSync(profileDir)
  installFakeBrowser(dir)
  const harness = makeHarness({ profileDir, cookies: [], fetchImpl: async () => reply({}) })
  const login = createAntLogin({
    onCookie: async () => {},
    profileDir,
    env: { LOCALAPPDATA: dir },
    platform: 'win32',
    spawnImpl: harness.spawnImpl,
    WebSocketImpl: harness.FakeSocket,
    fetchImpl: harness.fetchImpl,
    pollMs: 5,
    loginTimeoutMs: 1000,
    startTimeoutMs: 500,
  })
  t.after(() => login.stop())
  login.start()
  await waitFor(() => login.snapshot().state === 'waiting')
  assert.equal(login.start().active, true)
  assert.equal(harness.state.spawnCalls.length, 1)
  const cancelled = await login.cancel()
  assert.equal(cancelled.state, 'cancelled')
  assert.equal(cancelled.code, 'cancelled')
  assert.equal(cancelled.active, false)
  assert.equal(harness.state.sockets[0].closed, true)
  assert.equal((await login.cancel()).state, 'cancelled')

  login.start()
  await waitFor(() => login.snapshot().state === 'waiting')
  assert.equal(harness.state.spawnCalls.length, 2)
  login.stop()
  assert.deepEqual(login.snapshot(), { active: false, state: 'idle' })
})

test('一键登录：找不到浏览器、spawn 抛错、DevTools 连不上和启动超时都有明确失败码', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ant-login-errors-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))

  const missing = createAntLogin({
    onCookie: async () => {},
    env: { LOCALAPPDATA: dir, ProgramFiles: dir, 'ProgramFiles(x86)': dir },
    platform: 'win32',
  })
  const noBrowser = missing.start()
  assert.equal(noBrowser.state, 'failed')
  assert.equal(noBrowser.code, 'browser-not-found')
  assert.match(noBrowser.message, /Microsoft Edge 或 Google Chrome/)
  missing.stop()

  const profileDir = join(dir, 'profile')
  mkdirSync(profileDir)
  installFakeBrowser(dir)
  const throwing = createAntLogin({
    onCookie: async () => {},
    profileDir,
    env: { LOCALAPPDATA: dir },
    platform: 'win32',
    spawnImpl: () => { throw new Error('spawn EACCES') },
  })
  const notStarted = throwing.start()
  assert.equal(notStarted.state, 'failed')
  assert.equal(notStarted.code, 'browser-start')
  assert.equal(notStarted.message, '登录浏览器启动失败')
  throwing.stop()

  const harness = makeHarness({ profileDir, socketError: true, fetchImpl: async () => reply({}) })
  const socketFailed = createAntLogin({
    onCookie: async () => {},
    profileDir,
    env: { LOCALAPPDATA: dir },
    platform: 'win32',
    spawnImpl: harness.spawnImpl,
    WebSocketImpl: harness.FakeSocket,
    fetchImpl: harness.fetchImpl,
    pollMs: 5,
    loginTimeoutMs: 1000,
    startTimeoutMs: 500,
  })
  const failedSocket = socketFailed.start()
  await waitFor(() => socketFailed.snapshot().state === 'failed')
  assert.equal(socketFailed.snapshot().code, 'browser-start')
  assert.equal(socketFailed.snapshot().message, '连不上登录浏览器')
  assert.ok(failedSocket.active)
  // 浏览器子进程随后退出，收尾完成后才允许再次 start。
  harness.child.finish()
  await waitFor(() => harness.child.exitEmitted)
  await delay(10)
  socketFailed.stop()

  const slow = makeHarness({ profileDir: join(dir, 'slow-profile'), fetchImpl: async () => reply({}) })
  // slow 的 profile 目录由 start() 负责创建；这里只把 DevToolsActivePort 写入改成永不写入。
  const originalSpawn = slow.spawnImpl
  const slowSpawn = (executable, args, options) => {
    const child = originalSpawn(executable, args, options)
    rmSync(join(dir, 'slow-profile', 'DevToolsActivePort'), { force: true })
    // 浏览器进程还活着，只是一直没有写出 DevToolsActivePort；等启动超时后由收尾流程关闭它。
    setTimeout(() => child.finish(), 300)
    return child
  }
  const startTimeout = createAntLogin({
    onCookie: async () => {},
    profileDir: join(dir, 'slow-profile'),
    env: { LOCALAPPDATA: dir },
    platform: 'win32',
    spawnImpl: slowSpawn,
    WebSocketImpl: slow.FakeSocket,
    fetchImpl: slow.fetchImpl,
    startTimeoutMs: 60,
    pollMs: 5,
  })
  const starting = startTimeout.start()
  assert.equal(starting.state, 'starting')
  await waitFor(() => startTimeout.snapshot().state === 'failed')
  assert.equal(startTimeout.snapshot().code, 'browser-start')
  assert.equal(startTimeout.snapshot().message, '没有等到登录浏览器就绪')
  startTimeout.stop()
})
