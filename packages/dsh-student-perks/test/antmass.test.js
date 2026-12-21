import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  normalizeAntCookie,
  antCookieHint,
  numberOrNull,
  findTenantId,
  sessionInvalid,
  consoleGet,
  probeAntCookie,
  parseAntTime,
  earliestAntExpiry,
  formatAntBalance,
  summarizeAntCredits,
  fetchAntCredits,
} from '../antmass.js'
import * as perks from '../index.js'
import { registerRoutes } from '../routes.js'

const jsonResponse = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  async text() { return typeof body === 'string' ? body : JSON.stringify(body) },
})

const OVERVIEW = {
  success: true,
  data: {
    totalCredit: 1000,
    totalConsumedCredit: 250,
    totalRemainingCredit: 750,
    activePackages: [{ packageDisplayName: '限量包' }],
  },
}
const PACKAGES = {
  data: { list: [{ remainingCredit: 750, expireTime: '2027-01-15T00:00:00Z' }] },
}
const CASH = { data: { balance: 12.5, currencyValue: '156' } }
const USER = { success: true, data: { tenantId: 'tenant/测试' } }

function fakeConsole(overrides = {}) {
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init })
    if (typeof overrides.fetch === 'function') {
      const custom = await overrides.fetch(String(url), init)
      if (custom !== undefined) return custom
    }
    if (String(url).endsWith('/onexapi/common/spi/userInfo')) return jsonResponse(200, overrides.user ?? USER)
    if (String(url).endsWith('/credit/plan/overview')) return jsonResponse(200, overrides.overview ?? OVERVIEW)
    if (String(url).endsWith('/credit/plan/packages')) return jsonResponse(200, overrides.packages ?? PACKAGES)
    if (String(url).endsWith('/balance')) return jsonResponse(200, overrides.balance ?? CASH)
    return jsonResponse(404, {})
  }
  return { calls, fetchImpl }
}

test('normalizeAntCookie 接受原始值、DevTools、cURL、JSON 与多行粘贴', () => {
  assert.equal(normalizeAntCookie(' a=1; b=2 '), 'a=1; b=2')
  assert.equal(normalizeAntCookie("cookie: a=1;  b=2\n"), 'a=1; b=2')
  assert.equal(normalizeAntCookie("curl 'https://x' -H 'cookie: sid=abc; x=1'"), 'sid=abc; x=1')
  assert.equal(normalizeAntCookie('curl -b "sid=abc; x=1" https://x'), 'sid=abc; x=1')
  assert.equal(normalizeAntCookie('{"cookie":"sid=abc; x=1"}'), 'sid=abc; x=1')
  assert.equal(normalizeAntCookie('Cookie: a=1\r\nb=2'), 'a=1 b=2')
  assert.equal(normalizeAntCookie(null), '')
  assert.equal(normalizeAntCookie(42), '')
  assert.equal(antCookieHint('a=1; b=2'), '已保存 2 项')
  assert.equal(antCookieHint(''), '')
})

test('数值、tenantId、会话失效识别与时间解析', () => {
  assert.equal(numberOrNull(12), 12)
  assert.equal(numberOrNull(' 12.5 '), 12.5)
  assert.equal(numberOrNull('12px'), null)
  assert.equal(numberOrNull(Number.NaN), null)
  assert.equal(findTenantId({ data: { nested: [{ tenantId: 0 }, { tenantId: 12345 }] } }), '12345')
  assert.equal(findTenantId({ data: { tenant_id: 'nope' } }), '')

  assert.equal(sessionInvalid({ status: 401, body: null }), true)
  assert.equal(sessionInvalid({ status: 403, body: null }), true)
  assert.equal(sessionInvalid({ status: 200, body: { success: false, errorCode: 10002 } }), true)
  assert.equal(sessionInvalid({ status: 200, body: { success: false, errorMsg: 'Forbidden' } }), true)
  assert.equal(sessionInvalid({ status: 200, body: { success: false, errorDetail: 'VerifyUserSession Failed' } }), true)
  assert.equal(sessionInvalid({ status: 200, body: { success: false, errorCode: 5 } }), false)
  assert.equal(sessionInvalid({ status: 500, body: null }), false)

  assert.equal(parseAntTime(1_800_000_000), 1_800_000_000_000)
  assert.equal(parseAntTime(1_800_000_000_000), 1_800_000_000_000)
  assert.equal(parseAntTime('2027-01-15T00:00:00Z'), Date.UTC(2027, 0, 15))
  assert.equal(parseAntTime(0), null)
  assert.equal(parseAntTime('later'), null)
})

test('到期时间只要还有剩余的包；按量余额按币种格式化', () => {
  const packages = {
    data: {
      list: [
        { remainingCredit: 10, expireTime: '2027-02-01T00:00:00Z' },
        { remainingCredit: 5, expireTime: '2027-01-15T00:00:00Z' },
        { remainingCredit: 0, expireTime: '2026-12-01T00:00:00Z' },
      ],
    },
  }
  assert.equal(earliestAntExpiry(packages, {}, 0), '2027-01-15T00:00:00.000Z')
  const now = Date.UTC(2027, 0, 1)
  assert.equal(earliestAntExpiry(null, { activePackages: [{ remainingCredit: 4, expireDays: 2 }] }, now), '2027-01-03T00:00:00.000Z')
  assert.equal(earliestAntExpiry(null, { nearestExpireDays: 3 }, now), '2027-01-04T00:00:00.000Z')
  assert.equal(earliestAntExpiry(null, {}, now), undefined)

  assert.deepEqual(formatAntBalance({ data: { balance: 12.5, currencyValue: 156 } }), { amount: 12.5, text: '¥12.50', currency: 'CNY' })
  assert.deepEqual(formatAntBalance({ data: { balance: '3.2', currencyValue: '840' } }), { amount: 3.2, text: '$3.20', currency: 'USD' })
  assert.deepEqual(formatAntBalance({ data: { balance: 8, currencyValue: '978' } }), { amount: 8, text: '8.00 978', currency: '978' })
  assert.equal(formatAntBalance({ data: { currencyValue: '156' } }), undefined)
  assert.equal(formatAntBalance(null), undefined)
})

test('summarizeAntCredits 合并额度、方案、到期日与按量余额，并补齐缺失项', () => {
  const now = Date.UTC(2027, 0, 1)
  const full = summarizeAntCredits({ overview: OVERVIEW, packages: PACKAGES, balance: CASH, now })
  assert.deepEqual(full, {
    plan: '限量包',
    credits: { remaining: 750, total: 1000, consumed: 250, usedPercent: 25, expiresAt: '2027-01-15T00:00:00.000Z' },
    balance: { amount: 12.5, text: '¥12.50', currency: 'CNY' },
  })
  const derivedTotal = summarizeAntCredits({ overview: { data: { totalConsumedCredit: 20, totalRemainingCredit: 80 } }, now })
  assert.deepEqual(derivedTotal.credits, { remaining: 80, total: 100, consumed: 20, usedPercent: 20 })
  assert.equal(derivedTotal.plan, 'Token Plan for Agent')
  assert.equal('balance' in derivedTotal, false)
  const derivedRemaining = summarizeAntCredits({ overview: { data: { totalCredit: 100, totalConsumedCredit: 30 } }, now })
  assert.deepEqual(derivedRemaining.credits, { remaining: 70, total: 100, consumed: 30, usedPercent: 30 })
  assert.throws(() => summarizeAntCredits({ overview: { data: { totalCredit: 100 } } }), /缺少额度数值/)
  assert.throws(() => summarizeAntCredits({ overview: null }), /格式异常/)
})

test('probeAntCookie：有效会话带 tenantId；空、失效、断网、无 tenantId 都有明确 code', async () => {
  const good = fakeConsole()
  assert.deepEqual(await probeAntCookie('sid=x', { fetchImpl: good.fetchImpl }), { ok: true, tenantId: 'tenant/测试' })
  assert.equal(good.calls.length, 1)
  assert.equal(good.calls[0].init.headers.cookie, 'sid=x')
  assert.equal(good.calls[0].init.headers.referer, 'https://maas.antdigital.com/')
  assert.deepEqual(await probeAntCookie('', { fetchImpl: good.fetchImpl }), { ok: false, code: 'empty' })
  const invalid = fakeConsole({ user: { success: false, errorCode: 10002 } })
  assert.deepEqual(await probeAntCookie('sid=x', { fetchImpl: invalid.fetchImpl }), { ok: false, code: 'cookie-invalid' })
  const missing = fakeConsole({ user: { success: true, data: {} } })
  assert.deepEqual(await probeAntCookie('sid=x', { fetchImpl: missing.fetchImpl }), { ok: false, code: 'no-tenant' })
  const down = fakeConsole({ fetch: () => { throw new Error('socket closed') } })
  assert.deepEqual(await probeAntCookie('sid=x', { fetchImpl: down.fetchImpl }), { ok: false, code: 'network' })
  const limited = fakeConsole({ user: { message: 'slow down' }, fetch: (url) => jsonResponse(429, {}) })
  assert.deepEqual(await probeAntCookie('sid=x', { fetchImpl: limited.fetchImpl }), { ok: false, code: 'console-error', status: 429 })
})

test('consoleGet 容忍空响应 / 坏 JSON，非 2xx 仍带状态返回', async () => {
  const a = await consoleGet('/x', 'sid=x', { baseUrl: 'https://example.test/', fetchImpl: async () => jsonResponse(502, '') })
  assert.deepEqual(a, { status: 502, ok: false, body: null })
  const b = await consoleGet('/x', 'sid=x', { baseUrl: 'https://example.test', fetchImpl: async () => jsonResponse(200, '<html>') })
  assert.deepEqual(b, { status: 200, ok: true, body: null })
})

test('fetchAntCredits：先拿租户，再查额度，附加接口失败不影响主积分', async () => {
  const fake = fakeConsole()
  const result = await fetchAntCredits({ cookie: 'Cookie: sid=abc', fetchImpl: fake.fetchImpl, baseUrl: 'https://ant.test' })
  assert.equal(result.plan, '限量包')
  assert.equal(result.credits.remaining, 750)
  assert.equal(result.balance.text, '¥12.50')
  assert.deepEqual(fake.calls.map((call) => new URL(call.url).pathname), [
    '/onexapi/common/spi/userInfo',
    '/api/v1/tenants/tenant%2F%E6%B5%8B%E8%AF%95/credit/plan/overview',
    '/api/v1/tenants/tenant%2F%E6%B5%8B%E8%AF%95/credit/plan/packages',
    '/api/v1/tenants/tenant%2F%E6%B5%8B%E8%AF%95/balance',
  ])
  assert.ok(fake.calls.every((call) => call.init.headers.cookie === 'sid=abc'))

  const partial = await fetchAntCredits({
    cookie: 'sid=abc',
    baseUrl: 'https://ant.test',
    fetchImpl: fakeConsole({
      packages: { error: 'nope' },
      balance: { message: 'down' },
      fetch: (url) => {
        if (url.endsWith('/credit/plan/packages')) throw new Error('network')
        if (url.endsWith('/balance')) return jsonResponse(503, {})
        return undefined
      },
    }).fetchImpl,
  })
  assert.equal(partial.credits.remaining, 750)
  assert.equal('balance' in partial, false)
  assert.equal('expiresAt' in partial.credits, false)
})

test('fetchAntCredits：空 Cookie、登录失效、HTTP 错、缺租户与断网都给可读错误', async () => {
  await assert.rejects(() => fetchAntCredits({ cookie: '' }), /还没配置/)
  await assert.rejects(() => fetchAntCredits({ cookie: 'sid=x', fetchImpl: fakeConsole({ user: { success: false, errorCode: 10002 } }).fetchImpl }), /登录已失效/)
  await assert.rejects(() => fetchAntCredits({ cookie: 'sid=x', fetchImpl: fakeConsole({ overview: { success: false, errorCode: 10002 } }).fetchImpl }), /登录已失效/)
  await assert.rejects(() => fetchAntCredits({ cookie: 'sid=x', fetchImpl: fakeConsole({ user: { data: {} } }).fetchImpl }), /没有 tenantId/)
  await assert.rejects(() => fetchAntCredits({ cookie: 'sid=x', fetchImpl: fakeConsole({ overview: 'bad', fetch: (url) => (url.endsWith('/overview') ? jsonResponse(500, '') : undefined) }).fetchImpl }), /积分接口返回 HTTP 500/)
  await assert.rejects(() => fetchAntCredits({ cookie: 'sid=x', fetchImpl: fakeConsole({ fetch: () => { throw new Error('offline') } }).fetchImpl }), /连不上蚂蚁 mass 控制台：offline/)
})

test('normalizeConfig / resolveAntmass：四层回退与 Cookie 归一化', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ant-resolve-'))
  const prev = process.env.DSH_ANT_TEST_COOKIE
  process.env.DSH_ANT_TEST_COOKIE = 'env=1'
  try {
    const cfg = perks.normalizeConfig({ antCookie: 'cfg=1', antCookieEnv: 'DSH_ANT_TEST_COOKIE', credentialsFile: join(dir, 'none') })
    assert.equal(cfg.antBaseUrl, 'https://maas.antdigital.com')
    assert.equal(perks.normalizeConfig({ antBaseUrl: 'https://ant.test///' }).antBaseUrl, 'https://ant.test')
    assert.equal(perks.normalizeConfig({ antBaseUrl: '' }).antBaseUrl, 'https://maas.antdigital.com')
    assert.equal(perks.resolveAntmass({ state: perks.emptyState(), cfg }).source, 'config')
    assert.deepEqual(perks.resolveAntmass({ state: { antmass: { cookie: 'state=1' } }, cfg }), { cookie: 'state=1', source: 'state' })
    const noCfg = { ...cfg, antCookie: '' }
    assert.equal(perks.resolveAntmass({ state: perks.emptyState(), cfg: noCfg }).source, 'env')
    delete process.env.DSH_ANT_TEST_COOKIE
    const credFile = join(dir, 'credentials.yaml')
    writeFileSync(credFile, 'refs:\n  ANTDIGITAL_CONSOLE_COOKIE: "sid=cred; x=2"\n')
    assert.deepEqual(perks.resolveAntmass({ state: perks.emptyState(), cfg: { ...noCfg, credentialsFile: credFile } }), { cookie: 'sid=cred; x=2', source: 'credentials' })
    assert.deepEqual(perks.resolveAntmass({ state: perks.emptyState(), cfg: { ...noCfg, credentialsFile: join(dir, 'none') } }), { cookie: '', source: null })
  } finally {
    if (prev === undefined) delete process.env.DSH_ANT_TEST_COOKIE
    else process.env.DSH_ANT_TEST_COOKIE = prev
    rmSync(dir, { recursive: true, force: true })
  }
})

test('createHost：保存 Cookie 后立即查积分、快照脱敏、落盘、清除与失败保留旧值', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ant-host-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const stateFile = join(dir, 'state.json')
  const fake = fakeConsole()
  let counter = 0
  const fetchImpl = async (url, init) => {
    if (String(url).includes('/credit/plan/overview')) counter += 1
    return fake.fetchImpl(url, init)
  }
  const host = perks.createHost(perks.normalizeConfig({ stateFile, autoRefresh: false }), { fetchImpl })
  t.after(() => host.stop())
  assert.equal(host.snapshot().antmass.configured, false)

  const saved = await host.setAntmass({ cookie: "curl 'x' -H 'cookie: sid=secret-1; theme=dark'" })
  assert.equal(saved.antmass.configured, true)
  assert.equal(saved.antmass.cookieHint, '已保存 2 项')
  assert.equal(saved.antmass.cookieSource, 'state')
  assert.equal(saved.antmass.plan, '限量包')
  assert.equal(saved.antmass.credits.remaining, 750)
  assert.equal(saved.antmass.error, null)
  assert.equal(JSON.stringify(saved).includes('secret-1'), false)
  assert.equal(counter, 1)
  const disk = JSON.parse(readFileSync(stateFile, 'utf8'))
  assert.equal(disk.antmass.cookie, 'sid=secret-1; theme=dark')
  assert.equal(disk.antmassCache.credits.remaining, 750)
  assert.equal(JSON.stringify(disk).includes('sid=secret-1') && disk.antmass.cookie === 'sid=secret-1; theme=dark', true)

  // 再保存同一个 Cookie：仍会强制刷新一次，但不清空旧缓存。
  await host.setAntmass({ cookie: 'sid=secret-1; theme=dark' })
  assert.equal(counter, 2)

  const failed = perks.createHost(perks.normalizeConfig({ stateFile, autoRefresh: false }), {
    fetchImpl: fakeConsole({ fetch: () => { throw new Error('offline') } }).fetchImpl,
  })
  t.after(() => failed.stop())
  const afterFail = await failed.setAntmass({ cookie: 'sid=secret-2' })
  assert.equal(afterFail.antmass.credits, null) // 新账号绝不能沿用旧账号积分
  assert.match(afterFail.antmass.error, /offline/)

  await assert.rejects(() => host.setAntmass({ cookie: 123 }), /cookie 需要字符串或 null/)
  await assert.rejects(() => host.setAntmass({ cookie: 'x'.repeat(32_769) }), /长度不能超过/)
  const cleared = await host.setAntmass({ cookie: null })
  assert.equal(cleared.antmass.configured, false)
  assert.equal(cleared.antmass.credits, null)
  assert.equal(JSON.parse(readFileSync(stateFile, 'utf8')).antmass.cookie, '')
})

test('createHost：查询失败保留同一账号的旧数字并标记 error；清空会丢弃', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ant-keep-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const stateFile = join(dir, 'state.json')
  let down = false
  const fake = fakeConsole({ fetch: (url) => (down ? jsonResponse(503, {}) : undefined) })
  const host = perks.createHost(perks.normalizeConfig({ stateFile, autoRefresh: false }), { fetchImpl: fake.fetchImpl })
  t.after(() => host.stop())
  await host.setAntmass({ cookie: 'sid=keep' })
  down = true
  const after = await host.refresh({ force: true })
  assert.equal(after.antmass.credits.remaining, 750)
  assert.equal(after.antmass.error, '蚂蚁 mass 控制台返回 HTTP 503')
  assert.equal(after.antmass.stale, false)
  const cleared = await host.setAntmass({ cookie: '' })
  assert.equal(cleared.antmass.credits, null)
  assert.equal(cleared.antmass.error, null)
})

test('createHost：旧 Cookie 的慢请求不能覆盖新 Cookie 的结果', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ant-race-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const firstStarted = Promise.withResolvers()
  const releaseFirst = Promise.withResolvers()
  let overviewCalls = 0
  const fetchImpl = async (url, init) => {
    if (String(url).includes('/credit/plan/overview')) {
      overviewCalls += 1
      if (overviewCalls === 1) {
        firstStarted.resolve()
        await releaseFirst.promise
        return jsonResponse(200, { data: { totalCredit: 100, totalConsumedCredit: 0, totalRemainingCredit: 100 } })
      }
      return jsonResponse(200, { data: { totalCredit: 900, totalConsumedCredit: 100, totalRemainingCredit: 800 } })
    }
    return fakeConsole().fetchImpl(url, init)
  }
  const host = perks.createHost(perks.normalizeConfig({ stateFile: join(dir, 'state.json'), autoRefresh: false, antCookie: 'sid=old-account' }), { fetchImpl })
  t.after(() => host.stop())
  void host.refresh()
  await firstStarted.promise
  const saving = host.setAntmass({ cookie: 'sid=new-account' })
  await new Promise((resolve) => { setTimeout(resolve, 10) })
  releaseFirst.resolve()
  const result = await saving
  assert.equal(result.antmass.credits.remaining, 800)
  assert.equal(overviewCalls, 2)
})

test('路由：保存 / 清除 / 刷新蚂蚁积分；失效登录动作与非法动作', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ant-routes-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const fake = fakeConsole()
  const host = perks.createHost(perks.normalizeConfig({ stateFile: join(dir, 'state.json'), autoRefresh: false }), { fetchImpl: fake.fetchImpl })
  t.after(() => host.stop())
  const routes = new Map()
  const webCtx = { effect(fn) { return fn() }, webServer: { register(route) { routes.set(route.path, route); return () => {} } } }
  const dispose = registerRoutes(webCtx, host)
  t.after(() => { for (const fn of dispose) fn() })

  const request = (path, body, hostName = '127.0.0.1:3000') => {
    const req = {
      method: 'POST', headers: { host: hostName }, body, listeners: {},
      on(name, callback) { this.listeners[name] = callback },
      destroy() {},
    }
    const res = { status: 0, payload: null, writeHead(status) { this.status = status }, end(text) { this.payload = JSON.parse(text) } }
    const pending = routes.get(path).handler(req, res)
    queueMicrotask(() => {
      req.listeners.data?.(Buffer.from(body))
      req.listeners.end?.()
    })
    return pending.then(() => res)
  }

  const saved = await request('/dsh-student-perks/antmass.json', JSON.stringify({ cookie: 'sid=route-secret' }))
  assert.equal(saved.status, 200)
  assert.equal(saved.payload.antmass.configured, true)
  assert.equal(saved.payload.antmass.credits.total, 1000)
  assert.equal(JSON.stringify(saved.payload).includes('route-secret'), false)
  assert.equal(fake.calls.filter((call) => call.url.endsWith('/overview')).length, 1)

  const refreshed = await request('/dsh-student-perks/antmass.json', JSON.stringify({ refresh: true }))
  assert.equal(refreshed.status, 200)
  assert.equal(refreshed.payload.antmass.credits.remaining, 750)
  assert.equal(fake.calls.filter((call) => call.url.endsWith('/overview')).length, 2)

  const bad = await request('/dsh-student-perks/antmass.json', JSON.stringify({ cookie: 7 }))
  assert.equal(bad.status, 400)
  assert.match(bad.payload.error, /cookie 需要字符串或 null/)
  const forbidden = await request('/dsh-student-perks/antmass-login.json', '{}', 'evil.example')
  assert.equal(forbidden.status, 403)
  const badAction = await request('/dsh-student-perks/antmass-login.json', JSON.stringify({ action: 'dance' }))
  assert.equal(badAction.status, 400)
  assert.match(badAction.payload.error, /start、cancel 或 status/)
  const status = await request('/dsh-student-perks/antmass-login.json', JSON.stringify({ action: 'status' }))
  assert.equal(status.status, 200)
  assert.equal(status.payload.antmass.login.state, 'idle')
  const cleared = await request('/dsh-student-perks/antmass.json', JSON.stringify({ cookie: null }))
  assert.equal(cleared.status, 200)
  assert.equal(cleared.payload.antmass.configured, false)
})

test('路由：允许 16–32 KiB 的大 Cookie 请求体（与宿主上限一致）', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ant-big-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const host = perks.createHost(perks.normalizeConfig({ stateFile: join(dir, 'state.json'), autoRefresh: false }), { fetchImpl: fakeConsole().fetchImpl })
  t.after(() => host.stop())
  const routes = new Map()
  const webCtx = { effect(fn) { return fn() }, webServer: { register(route) { routes.set(route.path, route); return () => {} } } }
  registerRoutes(webCtx, host)
  const value = `sid=${'x'.repeat(20_000)}`
  const body = JSON.stringify({ cookie: value })
  const req = {
    method: 'POST', headers: { host: 'localhost' }, listeners: {},
    on(name, callback) { this.listeners[name] = callback },
    destroy() {},
  }
  const res = { status: 0, payload: null, writeHead(status) { this.status = status }, end(text) { this.payload = JSON.parse(text) } }
  const pending = routes.get('/dsh-student-perks/antmass.json').handler(req, res)
  queueMicrotask(() => {
    req.listeners.data?.(Buffer.from(body))
    req.listeners.end?.()
  })
  await pending
  assert.equal(res.status, 200)
  assert.equal(res.payload.antmass.configured, true)
  const { cookie } = JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8')).antmass
  assert.equal(cookie, value)
})
