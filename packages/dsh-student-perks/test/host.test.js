import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'

const home = mkdtempSync(join(tmpdir(), 'student-perks-home-'))
process.env.DSH_HOME = home
const perks = await import('../index.js')
const { registerRoutes } = await import('../routes.js')

after(() => { rmSync(home, { recursive: true, force: true }) })

const now = new Date(2026, 10, 19, 12, 0, 0).getTime()

/** 假 fetch：按预设回答，并记下每次调用的 URL 与 Authorization。 */
function fakeFetch(answer) {
  const calls = []
  const impl = async (url, init) => {
    calls.push({ url: String(url), authorization: String(init?.headers?.authorization ?? '') })
    return answer(url, init)
  }
  impl.calls = calls
  return impl
}

const okBalance = () => ({
  ok: true,
  status: 200,
  async text() {
    return JSON.stringify({
      is_available: true,
      balance_infos: [
        { currency: 'USD', total_balance: '1.00', granted_balance: '0.00', topped_up_balance: '1.00' },
        { currency: 'CNY', total_balance: '12.34', granted_balance: '2.00', topped_up_balance: '10.34' },
      ],
    })
  },
})

// ── 配置 ────────────────────────────────────────────────────────────

test('normalizeConfig 给默认值并把坏值退回默认', () => {
  const cfg = perks.normalizeConfig(undefined)
  assert.equal(cfg.aliyunAmount, 300)
  assert.equal(cfg.aliyunLink, 'https://www.aliyun.com/activity/ecs/student-benefits')
  assert.equal(cfg.baseUrl, 'https://api.deepseek.com')
  assert.equal(cfg.refreshMs, 300_000)
  assert.equal(cfg.timeoutMs, 15_000)
  assert.equal(cfg.apiKeyEnv, 'DEEPSEEK_API_KEY')
  assert.equal(cfg.credentialsRef, 'DEEPSEEK_API_KEY')
  assert.equal(cfg.autoRefresh, true)
  assert.equal(cfg.controlRoute, true)
  assert.equal(cfg.stateFile, join(home, 'student-perks', 'state.json'))

  const odd = perks.normalizeConfig({
    aliyunAmount: 0,
    refreshMs: 1_000,
    timeoutMs: 999_999,
    apiKey: '   ',
    baseUrl: 'https://api.deepseek.com///',
    stateFile: 'relative/state.json',
    autoRefresh: false,
    controlRoute: false,
    aliyunLink: 42,
  })
  assert.equal(odd.aliyunAmount, 300) // 0 不在 1..1e6
  assert.equal(odd.refreshMs, 300_000) // 低于 30s 退回
  assert.equal(odd.timeoutMs, 15_000) // 高于 120s 退回
  assert.equal(odd.apiKey, '') // 空白当没填
  assert.equal(odd.baseUrl, 'https://api.deepseek.com')
  assert.equal(odd.stateFile, join(home, 'relative/state.json'))
  assert.equal(odd.autoRefresh, false)
  assert.equal(odd.controlRoute, false)
  assert.equal(odd.aliyunLink, 'https://www.aliyun.com/activity/ecs/student-benefits')
})

// ── 日期与券视图 ────────────────────────────────────────────────────

test('parseDay 只认真实存在的本地日历日', () => {
  assert.deepEqual(perks.parseDay('2026-11-19'), { year: 2026, month: 11, day: 19 })
  assert.equal(perks.parseDay('2026-02-31'), null)
  assert.equal(perks.parseDay('2026-13-01'), null)
  assert.equal(perks.parseDay('2026-1-1'), null)
  assert.deepEqual(perks.parseDay('  2026-11-19 '), { year: 2026, month: 11, day: 19 })
  assert.equal(perks.parseDay(20261119), null)
  assert.equal(perks.parseDay(null), null)
})

test('dayString 与 endOfDay 走本地日历', () => {
  assert.equal(perks.dayString(now), '2026-11-19')
  const end = perks.endOfDay('2026-11-19')
  const date = new Date(end)
  assert.equal(date.getDate(), 19)
  assert.equal(date.getHours(), 23)
  assert.equal(date.getMinutes(), 59)
  assert.equal(perks.endOfDay('2026-02-31'), null)
})

test('aliyunView 按有效期当天结束算剩余天数', () => {
  const cfg = perks.normalizeConfig({ aliyunAmount: 300 })
  const unclaimed = perks.aliyunView(perks.sanitizeAliyun(null), cfg, now)
  assert.equal(unclaimed.claimed, false)
  assert.equal(unclaimed.daysLeft, null)
  assert.equal(unclaimed.expired, false)
  assert.equal(unclaimed.amount, 300)

  const live = perks.aliyunView(perks.sanitizeAliyun({ claimed: true, expiresAt: '2026-11-19', amount: 500 }), cfg, now)
  assert.equal(live.claimed, true)
  assert.equal(live.daysLeft, 1)
  assert.equal(live.expired, false)
  assert.equal(live.amount, 500)

  const dead = perks.aliyunView(perks.sanitizeAliyun({ claimed: true, expiresAt: '2026-11-18' }), cfg, now)
  assert.equal(dead.expired, true)
  assert.equal(dead.daysLeft, 0)
})

test('applyAliyunPatch：勾选默认给一年，取消清空，坏值报错', () => {
  const claimed = perks.applyAliyunPatch(perks.sanitizeAliyun(null), { claimed: true }, now)
  assert.equal(claimed.claimed, true)
  assert.equal(claimed.claimedAt, now)
  assert.equal(claimed.expiresAt, perks.dayString(now + 365 * 86_400_000))

  const custom = perks.applyAliyunPatch(claimed, { expiresAt: '2027-01-31' }, now)
  assert.equal(custom.expiresAt, '2027-01-31')

  const off = perks.applyAliyunPatch(custom, { claimed: false }, now)
  assert.equal(off.claimed, false)
  assert.equal(off.expiresAt, null)
  assert.equal(off.claimedAt, null)

  assert.throws(() => perks.applyAliyunPatch(custom, { expiresAt: '2027-02-31' }, now), /YYYY-MM-DD/)
  assert.throws(() => perks.applyAliyunPatch(custom, { amount: -1 }, now), /正数/)
  assert.throws(() => perks.applyAliyunPatch(custom, { link: 'javascript:alert(1)' }, now), /http/)
})

// ── 密钥 ────────────────────────────────────────────────────────────

test('keyHint 只露首尾', () => {
  assert.equal(perks.keyHint('sk-1234567890abcdef'), 'sk-12…cdef')
  assert.equal(perks.keyHint('short'), 'sh…rt')
  assert.equal(perks.keyHint(''), '')
  assert.equal(perks.keyHint(undefined), '')
})

test('readCredentialRef 逐行捞 refs 标量', () => {
  const file = join(home, 'creds.yaml')
  writeFileSync(file, [
    'refs:',
    '  DEEPSEEK_API_KEY: sk-fromrefs000001',
    '  OTHER: "quoted value"   # 行尾注释',
    '  EMPTY: ""',
    '  CAST: !!binary abc',
    'tokens:',
    '  DEEPSEEK_API_KEY: sk-wrong',
  ].join('\n'), 'utf8')
  assert.equal(perks.readCredentialRef(file, 'DEEPSEEK_API_KEY'), 'sk-fromrefs000001')
  assert.equal(perks.readCredentialRef(file, 'OTHER'), 'quoted value')
  assert.equal(perks.readCredentialRef(file, 'EMPTY'), null)
  assert.equal(perks.readCredentialRef(file, 'CAST'), null)
  assert.equal(perks.readCredentialRef(file, 'MISSING'), null)
  assert.equal(perks.readCredentialRef(join(home, 'nope.yaml'), 'X'), null)
})

test('resolveKey 四层回退顺序', () => {
  const file = join(home, 'creds-priority.yaml')
  writeFileSync(file, 'refs:\n  DEEPSEEK_API_KEY: sk-refs-000002\n', 'utf8')
  const cfg = perks.normalizeConfig({ credentialsFile: file, apiKeyEnv: 'SP_TEST_KEY_UNSET' })
  delete process.env.SP_TEST_KEY_UNSET

  const bare = { deepseek: { apiKey: '' } }
  assert.deepEqual(perks.resolveKey({ state: bare, cfg }), { key: 'sk-refs-000002', source: 'credentials' })

  process.env.SP_TEST_KEY_UNSET = 'sk-env-000003'
  assert.deepEqual(perks.resolveKey({ state: bare, cfg }), { key: 'sk-env-000003', source: 'env' })

  const withConfig = { ...cfg, apiKey: 'sk-config-000004' }
  assert.deepEqual(perks.resolveKey({ state: bare, cfg: withConfig }), { key: 'sk-config-000004', source: 'config' })

  const withState = { deepseek: { apiKey: 'sk-state-000005' } }
  assert.deepEqual(perks.resolveKey({ state: withState, cfg: withConfig }), { key: 'sk-state-000005', source: 'state' })
  delete process.env.SP_TEST_KEY_UNSET
})

// ── 余额 ────────────────────────────────────────────────────────────

test('pickBalance 优先 CNY，没有就取第一条', () => {
  const cny = perks.pickBalance({ is_available: true, balance_infos: [{ currency: 'USD', total_balance: '1.00' }, { currency: 'CNY', total_balance: '12.34', granted_balance: '2.00', topped_up_balance: '10.34' }] })
  assert.deepEqual(cny, { available: true, currency: 'CNY', total: '12.34', granted: '2.00', toppedUp: '10.34' })

  const usd = perks.pickBalance({ is_available: false, balance_infos: [{ currency: 'usd', total_balance: '0.00' }] })
  assert.equal(usd.currency, 'USD')
  assert.equal(usd.available, false)

  assert.throws(() => perks.pickBalance({ balance_infos: [] }), /没有返回任何币种/)
  assert.throws(() => perks.pickBalance(null), /不是对象/)
})

test('fetchBalance 打官方路径并翻译错误', async () => {
  const good = fakeFetch(okBalance)
  const balance = await perks.fetchBalance({ apiKey: 'sk-x', baseUrl: 'https://api.deepseek.com/', timeoutMs: 5_000, fetchImpl: good })
  assert.equal(balance.total, '12.34')
  assert.equal(good.calls[0].url, 'https://api.deepseek.com/user/balance')
  assert.equal(good.calls[0].authorization, 'Bearer sk-x')

  const denied = fakeFetch(() => ({ ok: false, status: 401, async text() { return '{"error":"bad key"}' } }))
  await assert.rejects(perks.fetchBalance({ apiKey: 'sk-y', baseUrl: 'https://api.deepseek.com', timeoutMs: 5_000, fetchImpl: denied }), /401\/403/)

  const broken = fakeFetch(() => ({ ok: true, status: 200, async text() { return '<html>' } }))
  await assert.rejects(perks.fetchBalance({ apiKey: 'sk-y', baseUrl: 'https://api.deepseek.com', timeoutMs: 5_000, fetchImpl: broken }), /不是 JSON/)

  const down = fakeFetch(() => { throw new Error('ECONNRESET') })
  await assert.rejects(perks.fetchBalance({ apiKey: 'sk-y', baseUrl: 'https://api.deepseek.com', timeoutMs: 5_000, fetchImpl: down }), /连不上余额接口/)
})

// ── 宿主对象 ────────────────────────────────────────────────────────

test('createHost 存 Key、刷新、缓存、落盘', async () => {
  const stateFile = join(home, 'host-state', 'state.json')
  const fetchImpl = fakeFetch(okBalance)
  const host = perks.createHost(perks.normalizeConfig({ stateFile, refreshMs: 300_000 }), { fetchImpl })

  const empty = host.snapshot(now)
  assert.equal(empty.deepseek.configured, false)
  assert.equal(empty.deepseek.total, '')
  assert.equal(empty.storagePath, stateFile)

  await host.setDeepseek({ apiKey: 'sk-host-000006' })
  const afterKey = host.snapshot(now)
  assert.equal(afterKey.deepseek.configured, true)
  assert.equal(afterKey.deepseek.keyHint, perks.keyHint('sk-host-000006'))
  assert.equal(afterKey.deepseek.keySource, 'state')

  const first = await host.refresh({ force: true })
  assert.equal(first.deepseek.total, '12.34')
  assert.equal(first.deepseek.granted, '2.00')
  assert.equal(first.deepseek.error, null)
  assert.equal(fetchImpl.calls.length, 1)

  // 缓存期内非强制刷新不再打网络
  await host.refresh()
  assert.equal(fetchImpl.calls.length, 1)

  const onDisk = JSON.parse(readFileSync(stateFile, 'utf8'))
  assert.equal(onDisk.version, 2)
  assert.equal(onDisk.deepseek.apiKey, 'sk-host-000006')
  assert.equal(onDisk.cache.total, '12.34')
  assert.deepEqual(readdirSync(join(home, 'host-state')), ['state.json']) // 没有残留 .tmp

  // 换 Key 立刻丢掉旧余额
  await host.setDeepseek({ apiKey: 'sk-host-000007' })
  const afterSwap = host.snapshot(now)
  assert.equal(afterSwap.deepseek.total, '')
  assert.deepEqual(afterSwap.deepseek.keyHint, perks.keyHint('sk-host-000007'))

  await host.setDeepseek({ apiKey: '' })
  assert.equal(host.snapshot(now).deepseek.configured, false)
  await assert.rejects(host.setDeepseek({ apiKey: 'short' }), /长度应在/)
  await assert.rejects(host.setDeepseek({ baseUrl: 'ftp://x' }), /http/)

  host.stop()
})

test('余额查询失败时保留旧数字并记错误', async () => {
  const stateFile = join(home, 'host-fail', 'state.json')
  let answer = okBalance
  const fetchImpl = fakeFetch(() => answer())
  const host = perks.createHost(perks.normalizeConfig({ stateFile }), { fetchImpl })
  await host.setDeepseek({ apiKey: 'sk-host-000008' })
  await host.refresh({ force: true })
  assert.equal(host.snapshot(now).deepseek.total, '12.34')

  answer = () => ({ ok: false, status: 500, async text() { return 'boom' } })
  const failed = await host.refresh({ force: true })
  assert.match(String(failed.deepseek.error), /HTTP 500/)
  assert.equal(failed.deepseek.total, '12.34')
  host.stop()
})

test('没配 Key 时刷新只记一条提示', async () => {
  const stateFile = join(home, 'host-nokey', 'state.json')
  const fetchImpl = fakeFetch(okBalance)
  const host = perks.createHost(perks.normalizeConfig({ stateFile }), { fetchImpl })
  const out = await host.refresh({ force: true })
  assert.equal(fetchImpl.calls.length, 0)
  assert.match(String(out.deepseek.error), /没找到 DeepSeek 凭据/)
  host.stop()
})

// ── 端点 ────────────────────────────────────────────────────────────

function makeWeb() {
  const routes = new Map()
  const webCtx = {
    effect(fn) { return fn() },
    webServer: {
      register(route) {
        routes.set(route.path, route)
        return () => { routes.delete(route.path) }
      },
    },
  }
  return { webCtx, routes }
}

function makeReq(method, body, host = '127.0.0.1:7823') {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(body, 'utf8')])
  req.method = method
  req.headers = { host }
  return req
}

function makeRes() {
  return {
    status: 0,
    payload: null,
    writeHead(status) { this.status = status },
    end(text) { this.payload = JSON.parse(text) },
  }
}

test('routes：读快照、刷新、写券、写 Key、四种拒绝', async () => {
  const stateFile = join(home, 'routes', 'state.json')
  const host = perks.createHost(perks.normalizeConfig({ stateFile }), { fetchImpl: fakeFetch(okBalance) })
  const { webCtx, routes } = makeWeb()
  const dispose = registerRoutes(webCtx, host)
  assert.equal(routes.size, 8)
  assert.equal(dispose.length, 8)

  const get = routes.get('/dsh-student-perks/state.json')
  const res1 = makeRes()
  await get.handler(makeReq('GET'), res1)
  assert.equal(res1.status, 200)
  assert.equal(res1.payload.ok, true)

  const refresh = routes.get('/dsh-student-perks/refresh.json')
  const res2 = makeRes()
  await refresh.handler(makeReq('POST', '{}'), res2)
  assert.equal(res2.status, 200)
  assert.match(String(res2.payload.deepseek.error), /没找到 DeepSeek 凭据/)

  const aliyun = routes.get('/dsh-student-perks/aliyun.json')
  const res3 = makeRes()
  await aliyun.handler(makeReq('POST', JSON.stringify({ claimed: true, expiresAt: '2027-03-01' })), res3)
  assert.equal(res3.status, 200)
  assert.equal(res3.payload.aliyun.claimed, true)
  assert.equal(res3.payload.aliyun.expiresAt, '2027-03-01')

  const deepseek = routes.get('/dsh-student-perks/deepseek.json')
  const res4 = makeRes()
  await deepseek.handler(makeReq('POST', JSON.stringify({ apiKey: 'sk-routes-000009', refresh: false })), res4)
  assert.equal(res4.status, 200)
  assert.equal(res4.payload.deepseek.configured, true)
  assert.equal(res4.payload.deepseek.keyHint, perks.keyHint('sk-routes-000009'))
  assert.equal(JSON.stringify(res4.payload).includes('sk-routes-000009'), false) // 快照不回明文

  // 非回环 Host 一律 403
  const res5 = makeRes()
  await deepseek.handler(makeReq('POST', '{}', 'evil.example.com'), res5)
  assert.equal(res5.status, 403)
  assert.equal(res5.payload.error, 'forbidden')

  // 方法不对 405
  const res6 = makeRes()
  await deepseek.handler(makeReq('GET'), res6)
  assert.equal(res6.status, 405)

  // body 不是 JSON 400
  const res7 = makeRes()
  await aliyun.handler(makeReq('POST', '{oops'), res7)
  assert.equal(res7.status, 400)
  assert.match(String(res7.payload.error), /JSON/)

  // 业务校验失败 400
  const res8 = makeRes()
  await aliyun.handler(makeReq('POST', JSON.stringify({ expiresAt: '2027-02-31' })), res8)
  assert.equal(res8.status, 400)
  assert.match(String(res8.payload.error), /YYYY-MM-DD/)

  const prefs = routes.get('/dsh-student-perks/prefs.json')
  const res9 = makeRes()
  await prefs.handler(makeReq('POST', JSON.stringify({ balances: { antmass: false } })), res9)
  assert.equal(res9.status, 200)
  assert.deepEqual(res9.payload.prefs.balances, { deepseek: true, aliyun: true, antmass: false, antUsage: true })
  const res10 = makeRes()
  await prefs.handler(makeReq('POST', JSON.stringify({ balances: { deepseek: 'off' } })), res10)
  assert.equal(res10.status, 400)
  assert.match(String(res10.payload.error), /布尔值/)

  const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
  assert.equal(saved.deepseek.apiKey, 'sk-routes-000009')
  assert.equal(saved.aliyun.claimed, true)
  assert.deepEqual(saved.prefs.balances, { deepseek: true, aliyun: true, antmass: false, antUsage: true })
  host.stop()
})

test('主数字选哪个钱包：记住选择、落盘、坏值报错', async () => {
  const stateFile = join(home, 'metric', 'state.json')
  const host = perks.createHost(perks.normalizeConfig({ stateFile }), { fetchImpl: fakeFetch(okBalance) })

  assert.equal(host.snapshot().prefs.aliyunMetric, 'coupon') // 默认看券

  const picked = await host.setAliyun({ metric: 'credit' })
  assert.equal(picked.prefs.aliyunMetric, 'credit')
  const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
  assert.equal(saved.prefs.aliyunMetric, 'credit')
  assert.equal(saved.version, 2) // 加 prefs 没换版本号，旧文件照读

  await host.setAliyun({ metric: 'available' })
  assert.equal(JSON.parse(readFileSync(stateFile, 'utf8')).prefs.aliyunMetric, 'available')

  await assert.rejects(() => host.setAliyun({ metric: 'wallet' }), /metric 需要 coupon、available、cash 或 credit/)
  // 坏值没写进去
  assert.equal(JSON.parse(readFileSync(stateFile, 'utf8')).prefs.aliyunMetric, 'available')

  // 旧文件没有 prefs 也能读
  const allOn = { deepseek: true, aliyun: true, antmass: true, antUsage: true }
  assert.deepEqual(perks.mergeState({ version: 2, aliyun: {} }).prefs, { aliyunMetric: 'coupon', balances: allOn })
  assert.deepEqual(perks.sanitizePrefs({ aliyunMetric: 'nope' }), { aliyunMetric: 'coupon', balances: allOn })
  host.stop()
})

test('apply 挂满八个端点，controlRoute:false 时一个都不挂', () => {
  const runApply = (config) => {
    const routes = new Map()
    const webCtx = {
      effect(fn) { return fn() },
      webServer: { register(route) { routes.set(route.path, route); return () => {} } },
    }
    const ctx = {
      logger: { info() {}, warn() {} },
      effect(fn) { const dispose = fn(); return dispose },
      inject(names, callback) { assert.deepEqual(names, ['webServer']); callback(webCtx) },
    }
    perks.apply(ctx, config)
    return routes
  }

  const on = runApply({ stateFile: join(home, 'apply', 'state.json'), autoRefresh: false })
  assert.deepEqual([...on.keys()].sort(), [
    '/dsh-student-perks/aliyun.json',
    '/dsh-student-perks/antmass-login.json',
    '/dsh-student-perks/antmass-usage.json',
    '/dsh-student-perks/antmass.json',
    '/dsh-student-perks/deepseek.json',
    '/dsh-student-perks/prefs.json',
    '/dsh-student-perks/refresh.json',
    '/dsh-student-perks/state.json',
  ])

  const off = runApply({ stateFile: join(home, 'apply-off', 'state.json'), autoRefresh: false, controlRoute: false })
  assert.equal(off.size, 0)
})

test('没 Key 时用账号会话读钱包（credentials 里的 grant token）', async () => {
  const dir = join(home, 'account-mode')
  mkdirSync(dir, { recursive: true })
  const credFile = join(dir, 'credentials.yaml')
  writeFileSync(credFile, [
    'records:',
    '  deepseek-account-platform/default:',
    '    kind: grant',
    '    payload:',
    '      token: abcDEF123token',
    '      issuer: https://platform.deepseek.com',
    '    version: 1',
    'refs: {}',
  ].join('\n'))
  const cfg = perks.normalizeConfig({ stateFile: join(dir, 'state.json'), credentialsFile: credFile })
  assert.equal(perks.readAccountToken(credFile, 'deepseek-account-platform/default'), 'abcDEF123token')
  const resolved = perks.resolveDeepseek({ state: perks.emptyState(), cfg })
  assert.equal(resolved.mode, 'account')
  assert.equal(resolved.origin, 'https://platform.deepseek.com')

  const fetchImpl = fakeFetch(() => ({
    ok: true,
    status: 200,
    async text() {
      return JSON.stringify({
        code: 0,
        data: {
          biz_code: 0,
          biz_data: {
            normal_wallets: [{ currency: 'CNY', balance: '-0.00829482' }],
            bonus_wallets: [{ currency: 'CNY', balance: '0' }],
            total_costs: [{ currency: 'CNY', amount: '46.68' }],
          },
        },
      })
    },
  }))
  const host = perks.createHost(cfg, { fetchImpl })
  const snap = await host.refresh({ force: true })
  assert.equal(fetchImpl.calls[0].url, 'https://platform.deepseek.com/api/v0/users/get_user_summary')
  assert.equal(snap.deepseek.mode, 'account')
  assert.equal(snap.deepseek.total, '-0.00829482')
  assert.equal(snap.deepseek.spent, '46.68')
  assert.equal(snap.deepseek.configured, true)
  host.stop()
})

test('账号接口 401 时提示登录过期', async () => {
  const dir = join(home, 'account-expired')
  mkdirSync(dir, { recursive: true })
  const credFile = join(dir, 'credentials.yaml')
  writeFileSync(credFile, 'records:\n  deepseek-account-platform/default:\n    payload:\n      token: deadbeef\n')
  const cfg = perks.normalizeConfig({ stateFile: join(dir, 'state.json'), credentialsFile: credFile })
  const fetchImpl = fakeFetch(() => ({ ok: false, status: 401, async text() { return '{}' } }))
  const host = perks.createHost(cfg, { fetchImpl })
  const snap = await host.refresh({ force: true })
  assert.match(String(snap.deepseek.error), /登录已过期/)
  host.stop()
})

test('余额显示偏好：默认全开、部分更新、落盘并可重新读取', async () => {
  const stateFile = join(home, 'prefs', 'state.json')
  const host = perks.createHost(perks.normalizeConfig({ stateFile, autoRefresh: false }), { fetchImpl: fakeFetch(okBalance) })
  const allOn = { deepseek: true, aliyun: true, antmass: true, antUsage: true }
  assert.deepEqual(host.snapshot().prefs.balances, allOn)

  await host.setAliyun({ metric: 'cash' })
  const saved = await host.setPrefs({ balances: { aliyun: false } })
  assert.deepEqual(saved.prefs, { aliyunMetric: 'cash', balances: { deepseek: true, aliyun: false, antmass: true, antUsage: true } })
  assert.deepEqual(JSON.parse(readFileSync(stateFile, 'utf8')).prefs, saved.prefs)

  // 非布尔值整次拒绝，不会把原来的开关改掉。
  await assert.rejects(() => host.setPrefs({ balances: { deepseek: 'false' } }), /布尔值/)
  await assert.rejects(() => host.setPrefs({ balances: { antUsage: 'off' } }), /布尔值/)
  await assert.rejects(() => host.setPrefs({ balances: [] }), /需要对象/)
  assert.deepEqual(host.snapshot().prefs, saved.prefs)

  assert.deepEqual(perks.sanitizePrefs({ balances: { deepseek: false, aliyun: 'off', antmass: 0, antUsage: null } }).balances,
    { deepseek: false, aliyun: true, antmass: true, antUsage: true })
  assert.deepEqual(perks.sanitizePrefs({ aliyunMetric: 'cash', balances: null }).balances, allOn)

  const reloaded = perks.createHost(perks.normalizeConfig({ stateFile, autoRefresh: false }), { fetchImpl: fakeFetch(okBalance) })
  assert.deepEqual(reloaded.snapshot().prefs, saved.prefs)
  host.stop()
  reloaded.stop()
})

test('宿主侧按开关跳过查询：即使强制刷新，关闭的来源也不发请求', async () => {
  const stateFile = join(home, 'prefs-gating', 'state.json')
  const cfg = perks.normalizeConfig({
    stateFile,
    autoRefresh: false,
    apiKey: 'sk-synthetic-settings-0001',
    aliyunAccessKeyId: 'synthetic-aliyun-id',
    aliyunAccessKeySecret: 'synthetic-aliyun-secret',
    antCookie: 'sid=synthetic-cookie',
    antAccessKeyId: 'synthetic-ant-ak',
    antAccessKeySecret: 'synthetic-ant-secret',
  })
  const fetchImpl = fakeFetch((url) => {
    if (String(url).includes('/onexapi/common/spi/userInfo')) {
      return { ok: true, status: 200, async text() { return JSON.stringify({ data: { tenantId: 'synthetic-tenant' } }) } }
    }
    return okBalance()
  })
  const host = perks.createHost(cfg, { fetchImpl })
  const hostsSince = (start) => [...new Set(fetchImpl.calls.slice(start).map((call) => new URL(call.url).hostname))]
  const pathsSince = (start) => fetchImpl.calls.slice(start).map((call) => new URL(call.url).pathname)

  await host.setPrefs({ balances: { deepseek: false, aliyun: false, antmass: false, antUsage: false } })
  const silent = await host.refresh({ force: true })
  assert.equal(fetchImpl.calls.length, 0)
  assert.equal(silent.deepseek.error, null) // 主动关闭不等于缺 Key 报错
  assert.equal(silent.aliyun.error, null)
  assert.equal(silent.antmass.error, null)

  await host.setPrefs({ balances: { deepseek: true } })
  let start = fetchImpl.calls.length
  await host.refresh({ force: true })
  assert.deepEqual(hostsSince(start), ['api.deepseek.com'])

  await host.setPrefs({ balances: { deepseek: false, aliyun: true } })
  start = fetchImpl.calls.length
  await host.refresh({ force: true })
  assert.ok(fetchImpl.calls.length > start)
  assert.deepEqual(hostsSince(start), ['business.aliyuncs.com'])

  await host.setPrefs({ balances: { aliyun: false, antmass: true } })
  start = fetchImpl.calls.length
  await host.refresh({ force: true })
  assert.ok(fetchImpl.calls.length > start)
  assert.deepEqual(hostsSince(start), ['maas.antdigital.com'])
  assert.ok(pathsSince(start).some((path) => path.includes('/credit/plan/overview')))
  assert.ok(pathsSince(start).every((path) => !path.includes('/user-tokens/dropdown-options')))

  // 蚂蚁积分和官方 Token 用量是两个独立开关：只开官方用量时不查控制台积分。
  await host.setPrefs({ balances: { antmass: false, antUsage: true } })
  start = fetchImpl.calls.length
  await host.refresh({ force: true })
  assert.ok(fetchImpl.calls.length > start)
  assert.deepEqual(hostsSince(start), ['maas.antdigital.com'])
  assert.ok(pathsSince(start).every((path) => !path.includes('/credit/plan/')))
  assert.ok(pathsSince(start).some((path) => path.includes('/api/v1/user-tokens/dropdown-options')))

  // 两个蚂蚁开关都关闭后，普通刷新和强制刷新都不再访问任何来源。
  await host.setPrefs({ balances: { antUsage: false } })
  start = fetchImpl.calls.length
  await host.refresh()
  assert.equal(fetchImpl.calls.length, start)
  await host.refresh({ force: true })
  assert.equal(fetchImpl.calls.length, start)
  host.stop()
})
