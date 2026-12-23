/**
 * 客户端半的冒烟测试：Electron 里有真 React，这里只有假 React 和一个假 __ModuleLoader__，
 * 所以只验证「模块能被加载、slot 注册对、没数据 / 有数据两种宽度都渲染出期待的文字」，不测交互。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

/** 收集所有文本 / 节点，便于断言。 */
function walk(node, visit) {
  if (node === null || node === undefined || typeof node === 'boolean') return
  if (Array.isArray(node)) { for (const item of node) walk(item, visit); return }
  if (typeof node === 'string' || typeof node === 'number') { visit({ text: String(node) }); return }
  if (typeof node === 'object' && typeof node.type === 'function') {
    walk(node.type(node.props ?? {}), visit) // 嵌套组件：按函数调一次
    return
  }
  visit({ node })
  walk(node.props?.children, visit)
}

const texts = (tree) => {
  const out = []
  walk(tree, (item) => { if (item.text !== undefined) out.push(item.text) })
  return out.join(' | ')
}

const nodes = (tree) => {
  const out = []
  walk(tree, (item) => { if (item.node !== undefined) out.push(item.node) })
  return out
}

const byRole = (tree, value) => nodes(tree).filter((node) => node.props?.['data-student-perks'] === value)

const fakeReact = {
  createElement(type, props, ...children) {
    return { type, props: { ...(props ?? {}), children: children.length === 1 ? children[0] : children } }
  },
  useState(initial) {
    return [typeof initial === 'function' ? initial() : initial, () => {}]
  },
  useRef(initial) { return { current: initial ?? null } },
  useEffect(fn) { return fn() },
}

const loads = []
globalThis.window = { __ModuleLoader__: { load(entry) { loads.push(entry) } } }
globalThis.document = {
  addEventListener() {},
  removeEventListener() {},
  createElement() { return { setAttribute() {}, textContent: '', remove() {} } },
  querySelector() { return null },
  body: { nodeType: 1 },
  head: { appendChild() {} },
}
globalThis.fetch = async () => ({ ok: true, status: 200, async json() { return {} }, async text() { return '{}' } })

await import('../client.js')

const require_ = (name) => {
  if (name === 'react') return fakeReact
  if (name === 'react-dom') return { createPortal: (node) => node }
  throw new Error(`unexpected require: ${String(name)}`)
}
const mod = loads[0].factory(require_)

test('client 半向 __ModuleLoader__ 注册了自己', () => {
  assert.equal(loads.length, 1)
  assert.equal(loads[0].id, '@local/dsh-student-perks')
  assert.equal(typeof loads[0].factory, 'function')
  assert.deepEqual(mod.inject, ['slots'])
  assert.equal(typeof mod.apply, 'function')
})

test('计价时段：谷期 / 峰期的判定与当前时段倒计时', () => {
  // 北京时间 → 时间戳（中国没有夏令时，减 8 小时正好是 UTC）。
  const bj = (y, m, d, hour, minute) => Date.UTC(y, m - 1, d, hour - 8, minute)

  // 2026-11-19 周四 19:56 → 谷期，下一个高峰是周五 09:00，还有 13h04m。
  let phase = mod.pricingPhase(bj(2026, 11, 19, 19, 56))
  assert.equal(phase.peak, false)
  assert.equal(mod.periodText(phase.remainMs), '13h04m')

  // 周五 09:30 → 峰期，12:00 结束，剩 2h30m。
  phase = mod.pricingPhase(bj(2026, 11, 20, 9, 30))
  assert.equal(phase.peak, true)
  assert.equal(mod.periodText(phase.remainMs), '2h30m')

  // 周五 13:00 → 午休算谷期，14:00 又进高峰，剩 1h。
  phase = mod.pricingPhase(bj(2026, 11, 20, 13, 0))
  assert.equal(phase.peak, false)
  assert.equal(mod.periodText(phase.remainMs), '1h00m')

  // 周六 10:00 → 全天空闲，一直到周一 09:00，共 47h。
  phase = mod.pricingPhase(bj(2026, 11, 21, 10, 0))
  assert.equal(phase.peak, false)
  assert.equal(Math.round(phase.remainMs / 3_600_000), 47)

  // 周五 18:00 整已经下班，算谷期。
  assert.equal(mod.pricingPhase(bj(2026, 11, 20, 18, 0)).peak, false)
  assert.equal(mod.periodText(0), '1m') // 倒计时不显示 0m
})

test('slot 注册 + 空状态渲染', (t) => {
  const cleanups = []
  t.after(() => { for (const cleanup of cleanups) cleanup() })

  const registrations = new Map()
  const ctx = {
    effect(fn) {
      const cleanup = fn()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
      return cleanup
    },
    get() { return undefined },
    slots: {
      inject(name, callback) {
        assert.ok(['shell.bottom', 'settings.section', 'settings.section.icon'].includes(name))
        callback()
      },
      register(definition, component) {
        registrations.set(definition.name, { definition, component })
        return () => {}
      },
    },
  }
  mod.apply(ctx)

  const registered = registrations.get('shell.bottom')
  assert.ok(registered)
  assert.equal(registered.definition.name, 'shell.bottom')
  assert.equal(registered.definition.id, 'student-perks')
  assert.equal(typeof registered.definition.order, 'number')
  assert.equal(typeof registered.definition.locale, 'string')
  assert.equal(typeof registered.component, 'function')
  const settings = registrations.get('settings.section')
  assert.ok(settings)
  assert.equal(settings.definition.id, 'student-perks')
  assert.match(settings.definition.label(), /Balance lookup|余额查询/)
  assert.equal(typeof settings.component, 'function')
  const settingsIcon = registrations.get('settings.section.icon')
  assert.ok(settingsIcon)
  assert.equal(typeof settingsIcon.component, 'function')
  assert.equal(texts(settingsIcon.component({})), '')

  // 常驻 HUD：不管有没有会话，四枚胶囊都在，外层是 overlay 里那块自绘的 dock。
  const view = registered.component({})
  const chips = byRole(view, 'chip')
  assert.equal(chips.length, 4) // 阿里云券 / 蚂蚁积分 / DeepSeek 余额 / 计价时段
  assert.equal(byRole(view, 'trigger').length, 1)
  assert.equal(byRole(view, 'trigger')[0].props['data-surface'], 'dock')
  assert.equal(byRole(view, 'dock').length, 1)
  const emptyText = texts(view)
  assert.match(emptyText, /…/) // 券：还没有快照
  assert.match(emptyText, /未配置|no key/i) // 余额：没有 Key
  assert.match(texts(byRole(view, 'antmass-chip')[0] ?? view), /…/)
})

test('拿到快照后：胶囊显示 ¥300 与余额，tooltip 带两边摘要', async (t) => {
  const cleanups = []
  t.after(() => { for (const cleanup of cleanups) cleanup() })

  const snapshot = {
    ok: true,
    aliyun: { amount: 300, claimed: true, claimedAt: 1_760_000_000_000, expiresAt: '2026-12-01', expired: false, daysLeft: 12, link: 'https://www.aliyun.com/activity/ecs/student-benefits' },
    antmass: { configured: true, cookieHint: '已保存 2 项', cookieSource: 'state', plan: '限量包', credits: { total: 1000, consumed: 250, remaining: 750, usedPercent: 25 }, balance: null, refreshedAt: 1_763_500_000_000, error: null, stale: false, login: { active: false, state: 'idle' } },
    deepseek: { configured: true, keyHint: 'sk-12…cdef', keySource: 'state', currency: 'CNY', total: '12.34', granted: '2.00', toppedUp: '10.34', available: true, refreshedAt: 1_763_500_000_000, error: null, stale: false },
    refreshMs: 300_000,
    storagePath: 'C:/Users/x/.dsh/student-perks/state.json',
    now: 1_763_500_000_000,
  }
  globalThis.fetch = async () => ({ ok: true, status: 200, async json() { return snapshot }, async text() { return JSON.stringify(snapshot) } })

  let registered = null
  const ctx = {
    effect(fn) {
      const cleanup = fn()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
      return cleanup
    },
    get() { return undefined },
    slots: {
      inject(_name, callback) { callback() },
      register(definition, component) {
        if (definition.name === 'shell.bottom') registered = { definition, component }
        return () => {}
      },
    },
  }
  mod.apply(ctx)
  await new Promise((resolve) => { setTimeout(resolve, 30) }) // 等 loadState() 回来

  const view = registered.component({})
  const text = texts(view)
  assert.match(text, /¥300/) // 券面额
  assert.match(text, /12/) // 剩余天数
  assert.match(text, /¥12\.34/) // 余额
  assert.equal(byRole(view, 'chip')[0].props['data-tone'], 'warn') // 不足 30 天就该提醒
  assert.match(text, /750/) // 蚂蚁积分剩余
  assert.match(texts(byRole(view, 'chip')[1]), /积分 750/)

  // 第四枚胶囊是 DeepSeek 的计价时段：谷期 / 峰期 + 当前时段剩余时间。
  const periodChip = byRole(view, 'chip')[3]
  assert.ok(['off', 'peak'].includes(periodChip.props['data-period']))
  assert.equal(periodChip.props['data-period'], mod.pricingPhase(Date.now()).peak ? 'peak' : 'off')
  assert.match(text, /谷期|峰期|off-peak|peak/i)
  assert.match(text, /\d+h\d{2}m|\d+m/)

  const trigger = byRole(view, 'trigger')[0]
  assert.match(String(trigger.props.title), /300/)
  assert.match(String(trigger.props.title), /12\.34/)
  assert.match(String(trigger.props.title), /750/)
})

/**
 * 带真状态的假 React：useState / useRef / useEffect 都按调用顺序存取，
 * 这样才点得开面板、看得到阿里云那一段到底渲染成什么。
 */
function statefulReact() {
  const store = new Map()
  let cursor = 0
  let rerender = null
  const pending = []
  const sameDeps = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, i) => Object.is(item, b[i]))
  return {
    createElement(type, props, ...children) {
      const element = { type, props: { ...(props ?? {}), children: children.length === 1 ? children[0] : children } }
      // 假 React 也把 ref 填上，好让面板算出 left/top（真 React 由渲染器赋值）。
      if (element.props.ref !== null && typeof element.props.ref === 'object') {
        element.props.ref.current = { getBoundingClientRect: () => ({ left: 900, top: 40, right: 1180, bottom: 68, width: 280, height: 28 }) }
      }
      return element
    },
    useState(initial) {
      const key = cursor++
      if (!store.has(key)) store.set(key, typeof initial === 'function' ? initial() : initial)
      const set = (value) => {
        const next = typeof value === 'function' ? value(store.get(key)) : value
        if (Object.is(next, store.get(key))) return // 真 React 对同值 setState 也会跳过重渲染
        store.set(key, next)
        if (rerender !== null) rerender()
      }
      return [store.get(key), set]
    },
    useRef(initial) {
      const key = cursor++
      if (!store.has(key)) store.set(key, { current: initial ?? null })
      return store.get(key)
    },
    useEffect(fn, deps) {
      const key = cursor++
      const prev = store.get(key)
      if (prev !== undefined && sameDeps(prev.deps, deps)) return
      if (typeof prev?.cleanup === 'function') prev.cleanup()
      // 真 React 是渲染后再跑 effect；这里排到渲染结束再跑，ref 才有 current。
      store.set(key, { deps, cleanup: undefined })
      pending.push(() => { store.get(key).cleanup = fn() })
    },
    /** 渲染一次，返回「拿当前树」的闭包；setState 会让它换成新树。 */
    __render(Component, props) {
      let tree
      const renderOnce = () => {
        cursor = 0
        tree = Component(props)
        while (pending.length > 0) pending.shift()()
      }
      rerender = renderOnce
      renderOnce()
      return () => tree
    },
    /** 结束假组件树：把已登记的 effect cleanup（轮询定时器等）全部执行掉。 */
    __cleanup() {
      for (const entry of store.values()) {
        if (entry !== null && typeof entry === 'object' && typeof entry.cleanup === 'function') {
          entry.cleanup()
          entry.cleanup = undefined
        }
      }
    },
  }
}

test('点开面板：阿里云自动查询那一段渲染出余额与券清单', async (t) => {
  const snapshot = {
    ok: true,
    aliyun: {
      amount: 300, claimed: true, expiresAt: '2027-01-20', expired: false, daysLeft: 62,
      link: 'https://www.aliyun.com/activity/ecs/student-benefits',
      source: 'api', configured: true, keyHint: 'LTAI…9x2f', keySource: 'state', endpoint: 'cn',
      cash: { available: '48.60', cash: '20.00', credit: '0.00', mybankCredit: '0.00', currency: 'CNY' },
      coupons: [
        { id: 1, no: 'CPN-1', amount: 300, balance: 300, state: 'available', expiresAt: Date.UTC(2027, 0, 20), daysLeft: 62, note: '高校学生 300 元无门槛券' },
        { id: 2, no: 'CPN-2', amount: 50, balance: 50, state: 'expired', expiresAt: Date.UTC(2025, 0, 1), daysLeft: 0, note: '老券' },
      ],
      refreshedAt: 1_763_500_000_000, error: null, stale: false, hasApi: true, available: true, remaining: 300, couponState: 'available',
    },
    antmass: {
      configured: true, cookieHint: '已保存 2 项', cookieSource: 'state', plan: '限量包',
      credits: { total: 1000, consumed: 250, remaining: 750, usedPercent: 25, expiresAt: '2027-01-15T00:00:00.000Z' },
      balance: { amount: 12.5, text: '¥12.50', currency: 'CNY' },
      refreshedAt: 1_763_500_000_000, error: null, stale: false, login: { active: false, state: 'idle' },
    },
    deepseek: { configured: true, keyHint: 'sk-12…cdef', keySource: 'state', currency: 'CNY', total: '12.34', granted: '2.00', toppedUp: '10.34', available: true, refreshedAt: 1_763_500_000_000, error: null, stale: false },
    refreshMs: 300_000,
    storagePath: 'C:/Users/x/.dsh/student-perks/state.json',
    now: 1_763_500_000_000,
  }
  globalThis.fetch = async () => ({ ok: true, status: 200, async json() { return snapshot }, async text() { return JSON.stringify(snapshot) } })
  globalThis.window.addEventListener = () => {}
  globalThis.window.removeEventListener = () => {}
  globalThis.window.innerWidth = 1280
  globalThis.window.innerHeight = 900

  const react = statefulReact()
  const own = loads[0].factory((name) => {
    if (name === 'react') return react
    if (name === 'react-dom') return { createPortal: (node) => node }
    throw new Error(`unexpected require: ${String(name)}`)
  })
  let registered = null
  own.apply({
    effect(fn) { const cleanup = fn(); t.after(() => { if (typeof cleanup === 'function') cleanup() }); return cleanup },
    get() { return undefined },
    slots: {
      inject(_name, callback) { callback() },
      register(definition, component) {
        if (definition.name === 'shell.bottom') registered = { definition, component }
        return () => {}
      },
    },
  })
  await new Promise((resolve) => { setTimeout(resolve, 30) })

  const current = react.__render(registered.component, {})
  const trigger = byRole(current(), 'trigger')[0]
  trigger.props.onClick({ stopPropagation() {}, preventDefault() {} })
  const panel = current()
  const panelText = texts(panel)
  assert.match(panelText, /48\.60/) // 阿里云可用余额
  assert.match(panelText, /高校学生 300 元无门槛券/) // 券清单
  assert.match(panelText, /已过期|过期/) // 第二张过期券
  assert.match(panelText, /谷期|峰期|off-peak|peak/i) // 面板里也有当前计价时段
  assert.match(panelText, /蚂蚁数科/)
  assert.match(panelText, /750/) // 蚂蚁积分剩余
  assert.match(panelText, /限量包/) // 当前积分方案
  assert.match(panelText, /12\.50/) // 可选的按量余额
  assert.match(panelText, /总额 1000 · 已用 250/)
  assert.match(panelText, /2027-01-15/) // 最早到期日
  assert.equal(nodes(panel).filter((node) => node.props?.['data-card'] === 'antmass').length, 1)
  assert.equal(nodes(panel).filter((node) => node.props?.['data-kind'] === 'ant').length, 1)
  assert.equal(nodes(panel).filter((node) => ['antmass', 'antusage'].includes(node.props?.['data-kind'])).length, 0)
  assert.doesNotMatch(panelText, /Cookie|cookie|登录|login/i)
  const alerts = nodes(panel).filter((node) => node.props?.['data-student-perks'] === 'error')
  assert.equal(alerts.length, 0) // 没错误就别渲染红行

  // 主数字默认看券，四个钱包（券 / 账户 / 现金 / 信控）随时切，点了就发 metric 给宿主记住。
  const metrics = byRole(panel, 'metric')
  assert.equal(metrics.length, 4)
  assert.equal(metrics[0].props['data-metric-active'], '')
  assert.equal(metrics[3].props['data-metric-active'], undefined)
  assert.match(panelText, /主数字显示/)
  const posted = []
  globalThis.fetch = async (url, init) => {
    posted.push({ url: String(url), body: String(init?.body ?? '') })
    return { ok: true, status: 200, async json() { return snapshot }, async text() { return JSON.stringify(snapshot) } }
  }
  metrics[3].props.onClick()
  await new Promise((resolve) => { setTimeout(resolve, 30) })
  assert.match(posted.at(-1).url, /aliyun\.json$/)
  assert.match(posted.at(-1).body, /"metric":"credit"/)

  // 面板要脱离 dock（overlay 层只负责摆位），走 portal；坐标按视口从右下角往上量。
  const panelNode = byRole(panel, 'panel')[0]
  assert.ok(panelNode, 'panel should render')
  assert.equal(panelNode.props.role, 'dialog')
  assert.match(String(panelNode.props.style.left), /^\d+px$/)
  assert.match(String(panelNode.props.style.bottom), /^\d+px$/)
})

test('快照里的缓存过期时自动补刷，不用等用户点「刷新」', async (t) => {
  const cleanups = []
  t.after(() => { for (const cleanup of cleanups) cleanup() })

  const stale = {
    ok: true,
    aliyun: { configured: false, refreshedAt: null, stale: true, amount: 300, hasApi: false },
    deepseek: { configured: true, currency: 'CNY', total: '1.00', granted: '', toppedUp: '', available: true, refreshedAt: null, error: null, stale: true },
    refreshMs: 30_000,
    storagePath: 'C:/Users/x/.dsh/student-perks/state.json',
    now: 1_763_500_000_000,
  }
  const fresh = { ...stale, deepseek: { ...stale.deepseek, total: '2.50', refreshedAt: 1_763_500_060_000, stale: false } }
  const calls = []
  globalThis.fetch = async (url, init) => {
    const href = String(url)
    calls.push({ url: href, method: String(init?.method ?? 'GET') })
    const body = href.endsWith('/refresh.json') ? fresh : stale
    return { ok: true, status: 200, async json() { return body }, async text() { return JSON.stringify(body) } }
  }
  globalThis.window.addEventListener = () => {}
  globalThis.window.removeEventListener = () => {}
  globalThis.window.innerWidth = 1280
  globalThis.window.innerHeight = 900

  const own = loads[0].factory(require_)
  own.apply({
    effect(fn) {
      const cleanup = fn()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
      return cleanup
    },
    get() { return undefined },
    slots: {
      inject(_name, callback) { callback() },
      register() { return () => {} },
    },
  })
  await new Promise((resolve) => { setTimeout(resolve, 60) })

  assert.ok(calls.some((call) => call.url.endsWith('/state.json')), 'should poll the snapshot')
  const refresh = calls.find((call) => call.url.endsWith('/refresh.json'))
  assert.ok(refresh, `stale snapshot should trigger a refresh, got ${JSON.stringify(calls)}`)
  assert.equal(refresh.method, 'POST')
})

test('宿主 refreshMs 配得很大时，客户端按自己的时限补刷', async (t) => {
  const cleanups = []
  t.after(() => { for (const cleanup of cleanups) cleanup() })

  const old = Date.now() - 5 * 60_000
  const stale = {
    ok: true,
    aliyun: { configured: false, refreshedAt: null, stale: true, amount: 300, hasApi: false },
    deepseek: { configured: true, currency: 'CNY', total: '1.00', granted: '', toppedUp: '', available: true, refreshedAt: old, error: null, stale: false },
    refreshMs: 300_000,
    storagePath: 'C:/Users/x/.dsh/student-perks/state.json',
    now: old,
  }
  const calls = []
  globalThis.fetch = async (url, init) => {
    const href = String(url)
    calls.push({ url: href, method: String(init?.method ?? 'GET') })
    return { ok: true, status: 200, async json() { return stale }, async text() { return JSON.stringify(stale) } }
  }
  globalThis.window.addEventListener = () => {}
  globalThis.window.removeEventListener = () => {}
  globalThis.window.innerWidth = 1280
  globalThis.window.innerHeight = 900

  const own = loads[0].factory(require_)
  own.apply({
    effect(fn) {
      const cleanup = fn()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
      return cleanup
    },
    get() { return undefined },
    slots: {
      inject(_name, callback) { callback() },
      register() { return () => {} },
    },
  })
  await new Promise((resolve) => { setTimeout(resolve, 60) })

  assert.ok(calls.some((call) => call.url.endsWith('/refresh.json')), `old snapshot should still auto refresh, got ${JSON.stringify(calls)}`)
})

test('积分授权失效时仍显示上次缓存并优先占底栏，面板提供一键重新登录且不展示 Cookie', async (t) => {
  const now = Date.now()
  const snapshot = {
    ok: true,
    aliyun: { configured: false, refreshedAt: null, stale: false, amount: 300, hasApi: false },
    antmass: {
      configured: true, cookieHint: '已保存 2 项', cookieSource: 'state', plan: '限量包',
      credits: { total: 1000, consumed: 250, remaining: 750, usedPercent: 25, expiresAt: '2027-01-15T00:00:00.000Z' },
      balance: null, refreshedAt: now - 120_000, error: '蚂蚁 mass 控制台登录已失效，请重新登录或更换 Cookie',
      errorCode: 'cookie-invalid', sessionExpired: true, stale: true,
      login: { active: false, state: 'idle' },
    },
    antUsage: {
      configured: true, keyHint: 'synt…-ak', keySource: 'state', tokens: [{ name: '主要调用' }],
      totals: { totalCalls: 1234, totalTokens: 1234567, inputTokens: 1000000, outputTokens: 200000, cacheTokens: 34567 },
      keys: [{ name: '主要调用', totalCalls: 1234, totalTokens: 1234567, inputTokens: 1000000, outputTokens: 200000, cacheTokens: 34567 }],
      refreshedAt: now - 30_000, error: null, stale: false,
    },
    deepseek: { configured: false, currency: 'CNY', total: '', refreshedAt: null, error: null, stale: false },
    refreshMs: 300_000,
    storagePath: 'C:/Users/x/.dsh/student-perks/state.json',
    now,
  }
  const calls = []
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), method: String(init?.method ?? 'GET') })
    return { ok: true, status: 200, async json() { return snapshot }, async text() { return JSON.stringify(snapshot) } }
  }
  globalThis.window.addEventListener = () => {}
  globalThis.window.removeEventListener = () => {}
  globalThis.window.innerWidth = 1280
  globalThis.window.innerHeight = 900
  const react = statefulReact()
  const own = loads[0].factory((name) => {
    if (name === 'react') return react
    if (name === 'react-dom') return { createPortal: (node) => node }
    throw new Error(`unexpected require: ${String(name)}`)
  })
  let registered = null
  own.apply({
    effect(fn) {
      const cleanup = fn()
      t.after(() => { react.__cleanup(); if (typeof cleanup === 'function') cleanup() })
      return cleanup
    },
    get() { return undefined },
    slots: {
      inject(_name, callback) { callback() },
      register(definition, component) {
        if (definition.name === 'shell.bottom') registered = { definition, component }
        return () => {}
      },
    },
  })
  await new Promise((resolve) => { setTimeout(resolve, 30) })

  const current = react.__render(registered.component, {})
  const chip = byRole(current(), 'chip')[1]
  assert.match(texts(chip), /积分 750|Credits 750/)
  assert.doesNotMatch(texts(chip), /1\.2M|用量|Tokens/i)
  assert.equal(chip.props['data-tone'], 'warn')
  assert.match(byRole(current(), 'trigger')[0].props.title, /积分 750.*缓存/)
  byRole(current(), 'trigger')[0].props.onClick({ stopPropagation() {}, preventDefault() {} })
  const panel = current()
  const panelText = texts(panel)
  assert.match(panelText, /蚂蚁数科/)
  assert.match(panelText, /1\.2M/)
  assert.equal(nodes(panel).filter((node) => node.props?.['data-card'] === 'antusage').length, 1)
  const creditsCard = nodes(panel).filter((node) => node.props?.['data-card'] === 'antmass')
  assert.equal(creditsCard.length, 1)
  assert.equal(creditsCard[0].props['data-stale'], 'true')
  assert.equal(nodes(panel).filter((node) => node.props?.['data-kind'] === 'ant').length, 1)
  assert.match(panelText, /750/)
  assert.match(panelText, /限量包/)
  assert.match(panelText, /积分暂未更新.*上次缓存|Credits could not refresh.*cached/i)
  const loginPrompt = byRole(panel, 'login')[0]
  assert.ok(loginPrompt)
  assert.equal(loginPrompt.props['data-login-state'], 'idle')
  assert.match(texts(loginPrompt), /蚂蚁 mass 登录已失效/)
  const loginButton = nodes(loginPrompt).find((node) => node.props?.['data-login-action'] === 'start')
  assert.equal(texts(loginButton), '重新登录')
  assert.equal(loginButton.props.disabled, false)
  assert.doesNotMatch(panelText, /Cookie|cookie|密码|password/i)
  assert.equal(byRole(panel, 'error').length, 0)
  await new Promise((resolve) => { setTimeout(resolve, 50) })
  assert.equal(calls.some((call) => call.url.endsWith('/refresh.json')), false)
  assert.ok(calls.some((call) => call.url.endsWith('/state.json')))
})

test('蚂蚁数科合并面板：同一区块同时显示官方 Token 用量与仍有效的积分，不出现 Cookie 或登录', async (t) => {
  const now = Date.now()
  const snapshot = {
    ok: true,
    aliyun: { configured: false, refreshedAt: null, stale: false, amount: 300, hasApi: false },
    antmass: {
      configured: true, cookieHint: '已保存 2 项', cookieSource: 'state', plan: '限量包',
      credits: { total: 1000, consumed: 250, remaining: 750, usedPercent: 25, expiresAt: '2027-01-15T00:00:00.000Z' },
      balance: null, refreshedAt: now - 60_000, error: null, errorCode: null, sessionExpired: false, stale: false,
      login: { active: false, state: 'idle' },
    },
    antUsage: {
      configured: true, keyHint: 'synt…-ak', keySource: 'state',
      tokens: [{ name: '主要调用' }, { name: '备用 Key' }],
      totals: { totalCalls: 1234, totalTokens: 1234567, inputTokens: 1000000, outputTokens: 200000, cacheTokens: 34567 },
      keys: [
        { name: '主要调用', totalCalls: 1000, totalTokens: 1000000, inputTokens: 800000, outputTokens: 160000, cacheTokens: 40000 },
        { name: '备用 Key', totalCalls: 234, totalTokens: 234567, inputTokens: 200000, outputTokens: 40000, cacheTokens: 0 },
      ],
      periodStart: now - 86_400_000, periodEnd: now - 120_000,
      refreshedAt: now - 60_000, error: null, stale: false,
    },
    deepseek: { configured: false, currency: 'CNY', total: '', refreshedAt: null, error: null, stale: false },
    refreshMs: 300_000,
    storagePath: 'C:/Users/x/.dsh/student-perks/state.json',
    now,
  }
  globalThis.fetch = async () => ({ ok: true, status: 200, async json() { return snapshot }, async text() { return JSON.stringify(snapshot) } })
  globalThis.window.addEventListener = () => {}
  globalThis.window.removeEventListener = () => {}
  globalThis.window.innerWidth = 1280
  globalThis.window.innerHeight = 900
  const react = statefulReact()
  const own = loads[0].factory((name) => {
    if (name === 'react') return react
    if (name === 'react-dom') return { createPortal: (node) => node }
    throw new Error(`unexpected require: ${String(name)}`)
  })
  let registered = null
  own.apply({
    effect(fn) {
      const cleanup = fn()
      t.after(() => { react.__cleanup(); if (typeof cleanup === 'function') cleanup() })
      return cleanup
    },
    get() { return undefined },
    slots: {
      inject(_name, callback) { callback() },
      register(definition, component) {
        if (definition.name === 'shell.bottom') registered = { definition, component }
        return () => {}
      },
    },
  })
  await new Promise((resolve) => { setTimeout(resolve, 30) })
  const current = react.__render(registered.component, {})
  assert.equal(byRole(current(), 'chip').length, 4) // 常驻栏仍只有原来的四枚胶囊
  assert.match(texts(byRole(current(), 'chip')[1]), /750/)
  byRole(current(), 'trigger')[0].props.onClick({ stopPropagation() {}, preventDefault() {} })
  const panel = current()
  const panelText = texts(panel)
  assert.match(panelText, /蚂蚁数科/)
  const sections = nodes(panel).filter((node) => node.props?.['data-student-perks'] === 'section'
    && ['ant', 'antmass', 'antusage'].includes(node.props?.['data-kind']))
  assert.equal(sections.length, 1)
  assert.equal(sections[0].props['data-kind'], 'ant')
  const seen = {}
  for (const kind of ['antusage', 'antmass']) {
    const cards = nodes(panel).filter((node) => node.props?.['data-card'] === kind)
    assert.equal(cards.length, 1)
    seen[kind] = cards[0]
  }
  assert.match(texts(seen.antusage), /1\.2M/)
  assert.match(texts(seen.antusage), /1,234 calls|1,234 次调用/)
  assert.match(texts(seen.antmass), /750/)
  assert.match(texts(seen.antmass), /限量包/)
  assert.match(panelText, /1,000,000/)
  assert.match(panelText, /主要调用/)
  assert.match(panelText, /备用 Key/)
  assert.match(panelText, /synt…-ak/)
  assert.doesNotMatch(panelText, /Cookie|cookie|登录|login/i)
  assert.equal(byRole(panel, 'notice').length, 0)
  assert.equal(byRole(panel, 'error').length, 0)
  assert.equal(byRole(panel, 'button').filter((button) => button.props['data-usage-action'] === 'clear').length, 1)
})

test('官方模型用量：未配置时输入 AK/SK 与可选 tokenIds，保存走专用端点并脱敏显示', async (t) => {
  const now = Date.now()
  const empty = {
    ok: true,
    aliyun: { configured: false, refreshedAt: null, stale: false, amount: 300, hasApi: false },
    antmass: { configured: false, error: null, login: { active: false, state: 'idle' } },
    antUsage: { configured: false, keyHint: '', keySource: null, tokens: [], totals: null, keys: [], refreshedAt: null, error: null, stale: true },
    deepseek: { configured: false, currency: 'CNY', total: '', refreshedAt: null, error: null, stale: false },
    refreshMs: 300_000,
    storagePath: 'C:/Users/x/.dsh/student-perks/state.json',
    now,
  }
  const saved = {
    ...empty,
    antUsage: {
      configured: true, keyHint: 'synt…-ak', keySource: 'state', tokens: [{ name: '主要调用' }],
      totals: { totalCalls: 3, totalTokens: 150, inputTokens: 100, outputTokens: 40, cacheTokens: 10 },
      keys: [{ name: '主要调用', totalCalls: 3, totalTokens: 150, inputTokens: 100, outputTokens: 40, cacheTokens: 10 }],
      refreshedAt: now, error: null, stale: false,
    },
  }
  const calls = []
  globalThis.fetch = async (url, init) => {
    const href = String(url)
    const method = String(init?.method ?? 'GET')
    calls.push({ url: href, method, body: init?.body })
    const body = method === 'POST' && href.endsWith('/antmass-usage.json') ? saved : empty
    return { ok: true, status: 200, async json() { return body }, async text() { return JSON.stringify(body) } }
  }
  globalThis.window.addEventListener = () => {}
  globalThis.window.removeEventListener = () => {}
  globalThis.window.innerWidth = 1280
  globalThis.window.innerHeight = 900
  const react = statefulReact()
  const own = loads[0].factory((name) => {
    if (name === 'react') return react
    if (name === 'react-dom') return { createPortal: (node) => node }
    throw new Error(`unexpected require: ${String(name)}`)
  })
  let registered = null
  own.apply({
    effect(fn) {
      const cleanup = fn()
      t.after(() => { react.__cleanup(); if (typeof cleanup === 'function') cleanup() })
      return cleanup
    },
    get() { return undefined },
    slots: {
      inject(_name, callback) { callback() },
      register(definition, component) {
        if (definition.name === 'shell.bottom') registered = { definition, component }
        return () => {}
      },
    },
  })
  await new Promise((resolve) => { setTimeout(resolve, 30) })
  const current = react.__render(registered.component, {})
  byRole(current(), 'trigger')[0].props.onClick({ stopPropagation() {}, preventDefault() {} })
  let panel = current()
  assert.match(texts(panel), /AK\/SK not configured|未配置 AK\/SK/)
  const usageInput = (field) => nodes(panel).find((node) => node.type === 'input' && node.props?.['data-usage-field'] === field)
  assert.ok(usageInput('id'))
  assert.equal(usageInput('secret').props.type, 'password')
  const saveButton = () => nodes(panel).find((node) => node.type === 'button' && node.props?.['data-usage-action'] === 'save')
  assert.equal(saveButton().props.disabled, true)
  usageInput('id').props.onChange({ target: { value: 'synthetic-input-ak' } })
  panel = current()
  usageInput('secret').props.onChange({ target: { value: 'synthetic-input-sk' } })
  panel = current()
  usageInput('tokenIds').props.onChange({ target: { value: 'token-a，token-b' } })
  panel = current()
  assert.equal(saveButton().props.disabled, false)
  saveButton().props.onClick()
  await new Promise((resolve) => { setTimeout(resolve, 30) })
  const posted = calls.filter((call) => call.method === 'POST')
  assert.equal(posted.length, 1)
  assert.ok(posted[0].url.endsWith('/antmass-usage.json'))
  assert.deepEqual(JSON.parse(posted[0].body), {
    accessKeyId: 'synthetic-input-ak', accessKeySecret: 'synthetic-input-sk', tokenIds: 'token-a，token-b',
  })
  panel = current()
  const rendered = texts(panel)
  assert.match(rendered, /synt…-ak/)
  assert.match(rendered, /150/)
  assert.equal(rendered.includes('synthetic-input-sk'), false)
  assert.equal(rendered.includes('synthetic-input-ak'), false)
  assert.equal(nodes(panel).filter((node) => node.props?.['data-usage-field'] === 'secret').length, 0)
})

test('只配了官方 AK/SK 时，客户端也会自动补刷用量缓存', async (t) => {
  const cleanups = []
  t.after(() => { for (const cleanup of cleanups) cleanup() })
  const stale = {
    ok: true,
    aliyun: { configured: false, refreshedAt: null, stale: false, amount: 300, hasApi: false },
    antmass: { configured: false, error: null, login: { active: false, state: 'idle' } },
    antUsage: { configured: true, refreshedAt: null, error: null, stale: true },
    deepseek: { configured: false, refreshedAt: null, error: null, stale: false },
    refreshMs: 300_000,
    storagePath: 'C:/Users/x/.dsh/student-perks/state.json',
    now: Date.now(),
  }
  const calls = []
  globalThis.fetch = async (url, init) => {
    const href = String(url)
    calls.push({ url: href, method: String(init?.method ?? 'GET') })
    return { ok: true, status: 200, async json() { return stale }, async text() { return JSON.stringify(stale) } }
  }
  globalThis.window.addEventListener = () => {}
  globalThis.window.removeEventListener = () => {}
  const own = loads[0].factory(require_)
  own.apply({
    effect(fn) {
      const cleanup = fn()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
      return cleanup
    },
    get() { return undefined },
    slots: {
      inject(_name, callback) { callback() },
      register() { return () => {} },
    },
  })
  await new Promise((resolve) => { setTimeout(resolve, 60) })
  assert.ok(calls.some((call) => call.url.endsWith('/refresh.json') && call.method === 'POST'))
})

test('设置页：三路余额与蚂蚁官方用量四个开关独立保存，数量与开关状态同步更新', async (t) => {
  const cleanups = []
  const balances = { deepseek: true, aliyun: true, antmass: true, antUsage: true }
  const writes = []
  let current = {
    ok: true,
    prefs: { aliyunMetric: 'coupon', balances: { ...balances } },
    storagePath: 'C:/Users/x/.dsh/student-perks/state.json',
    now: Date.now(),
  }
  const reply = async () => ({ ok: true, status: 200, async json() { return current }, async text() { return JSON.stringify(current) } })
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith('/prefs.json')) {
      assert.equal(init.method, 'POST')
      const patch = JSON.parse(init.body)
      writes.push(patch)
      for (const [id, value] of Object.entries(patch.balances)) balances[id] = value
      current = { ...current, prefs: { ...current.prefs, balances: { ...balances } } }
    }
    return reply()
  }
  globalThis.window.addEventListener = () => {}
  globalThis.window.removeEventListener = () => {}
  const react = statefulReact()
  const own = loads[0].factory((name) => {
    if (name === 'react') return react
    if (name === 'react-dom') return { createPortal: (node) => node }
    throw new Error(`unexpected require: ${String(name)}`)
  })
  const registered = new Map()
  own.apply({
    effect(fn) { const cleanup = fn(); if (typeof cleanup === 'function') cleanups.push(cleanup); return cleanup },
    get() { return undefined },
    slots: {
      inject(_name, callback) { callback() },
      register(definition, component) { registered.set(definition.name, { definition, component }); return () => {} },
    },
  })
  t.after(() => { react.__cleanup(); for (const cleanup of cleanups.reverse()) cleanup() })
  await new Promise((resolve) => { setTimeout(resolve, 25) })

  const settings = registered.get('settings.section')
  const icon = registered.get('settings.section.icon')
  assert.equal(settings.definition.id, 'student-perks')
  assert.match(String(settings.definition.label()), /余额查询|Balance lookup/i)
  assert.match(texts(icon.component({})), /^$/)
  const currentTree = react.__render(settings.component, {})
  let tree = currentTree()
  let text = texts(tree)
  assert.match(text, /4 of 4 shown|已开启 4 \/ 4/)
  assert.match(text, /DeepSeek|阿里云|Aliyun/i)
  assert.match(text, /蚂蚁|Ant mass/i)
  assert.match(text, /OpenAPI|Token/i)
  const switches = () => nodes(currentTree()).filter((node) => node.props?.role === 'switch')
  assert.deepEqual(switches().map((node) => [node.props['data-setting'], node.props['aria-checked']]), [
    ['deepseek', true], ['aliyun', true], ['antmass', true], ['antUsage', true],
  ])

  for (const [id, index] of [['deepseek', 0], ['aliyun', 1], ['antmass', 2], ['antUsage', 3]]) {
    switches()[index].props.onClick()
    await new Promise((resolve) => { setTimeout(resolve, 15) })
    assert.deepEqual(writes.at(-1), { balances: { [id]: false } }) // 每次只改被点的那一路
    assert.equal(switches()[index].props['aria-checked'], false)
    assert.equal(switches()[index].props.disabled, false)
  }
  tree = currentTree()
  text = texts(tree)
  assert.match(text, /0 of 4 shown|已开启 0 \/ 4/)
  assert.equal(writes.length, 4)
  assert.deepEqual(balances, { deepseek: false, aliyun: false, antmass: false, antUsage: false })
  assert.equal(nodes(tree).filter((node) => node.props?.['role'] === 'status').length, 0)

  // 再打开阿里云，不应顺带改回其他两路。
  switches()[1].props.onClick()
  await new Promise((resolve) => { setTimeout(resolve, 15) })
  assert.deepEqual(writes.at(-1), { balances: { aliyun: true } })
  assert.match(texts(currentTree()), /1 of 4 shown|已开启 1 \/ 4/)
  assert.deepEqual(switches().map((node) => node.props['aria-checked']), [false, true, false, false])
})

test('关闭的余额或官方 Token 用量不触发自动补刷，两个蚂蚁开关互不牵连', () => {
  const now = 2_000_000_000_000
  const stale = { configured: true, refreshedAt: 0, stale: false }
  const hidden = { prefs: { balances: { deepseek: false, aliyun: false, antmass: false, antUsage: false } }, deepseek: stale, aliyun: stale, antmass: stale, antUsage: stale }
  assert.deepEqual(mod.balanceVisibility(undefined), { deepseek: true, aliyun: true, antmass: true, antUsage: true })
  assert.deepEqual(mod.balanceVisibility(hidden), { deepseek: false, aliyun: false, antmass: false, antUsage: false })
  assert.equal(mod.autoRefreshNeeded(hidden, now), false)
  for (const id of ['deepseek', 'aliyun', 'antmass', 'antUsage']) {
    const only = { ...hidden, prefs: { balances: { ...hidden.prefs.balances, [id]: true } } }
    assert.equal(mod.autoRefreshNeeded(only, now), true)
  }
  // 只开蚂蚁积分时，官方用量再旧也不补刷；反过来只开官方用量也不触发积分查询。
  const creditsOnly = { ...hidden, prefs: { balances: { ...hidden.prefs.balances, antmass: true } } }
  assert.equal(mod.autoRefreshNeeded(creditsOnly, now), true)
  assert.equal(mod.autoRefreshNeeded({ ...creditsOnly, antmass: { ...stale, refreshedAt: now } }, now), false)
  const usageOnly = { ...hidden, prefs: { balances: { ...hidden.prefs.balances, antUsage: true } } }
  assert.equal(mod.autoRefreshNeeded(usageOnly, now), true)
  assert.equal(mod.autoRefreshNeeded({ ...usageOnly, antUsage: { ...stale, refreshedAt: now } }, now), false)
  assert.equal(mod.autoRefreshNeeded({ ...hidden, deepseek: { configured: false, stale: true }, antUsage: { configured: false, stale: true } }, now), false)
})

test('三路余额关闭后，状态栏与福利面板只保留开放平台 Token 用量', async (t) => {
  const cleanups = []
  t.after(() => { for (const cleanup of cleanups.reverse()) cleanup?.() })
  const now = Date.now()
  const snapshot = {
    ok: true,
    prefs: { balances: { deepseek: false, aliyun: false, antmass: false } },
    deepseek: { configured: true, mode: 'apikey', keyHint: 'sk-12…cdef', keySource: 'state', currency: 'CNY', total: '12.34', granted: '2.00', toppedUp: '10.34', available: true, refreshedAt: now, error: null, stale: false },
    aliyun: { configured: true, keyHint: 'LTAI…9x2f', keySource: 'state', amount: 300, claimed: true, expiresAt: '2027-01-20', expired: false, daysLeft: 62, refreshToke: 'x', refreshedAt: now, error: null, stale: false, cash: { available: '48.60', currency: 'CNY' } },
    antmass: { configured: true, cookieHint: '已保存 2 项', cookieSource: 'state', plan: '限量包', credits: { total: 1000, consumed: 250, remaining: 750, usedPercent: 25 }, refreshedAt: now, error: null, stale: false },
    antUsage: { configured: true, keyHint: 'synthetic…9000', keySource: 'state', tokens: [{ name: 'dsh' }], totals: { totalCalls: 12, totalTokens: 345678, inputTokens: 100000, outputTokens: 45678, cacheTokens: 200000 }, keys: [{ name: 'dsh', totalCalls: 12, totalTokens: 345678, inputTokens: 100000, outputTokens: 45678, cacheTokens: 200000 }], periodStart: now - 86_400_000, periodEnd: now, refreshedAt: now, error: 'offline', stale: false },
    refreshMs: 300_000,
    storagePath: 'C:/Users/x/.dsh/student-perks/state.json',
    now,
  }
  globalThis.fetch = async () => ({ ok: true, status: 200, async json() { return snapshot }, async text() { return JSON.stringify(snapshot) } })
  globalThis.window.addEventListener = () => {}
  globalThis.window.removeEventListener = () => {}
  globalThis.window.innerWidth = 1280
  globalThis.window.innerHeight = 900
  const react = statefulReact()
  const own = loads[0].factory((name) => {
    if (name === 'react') return react
    if (name === 'react-dom') return { createPortal: (node) => node }
    throw new Error(`unexpected require: ${String(name)}`)
  })
  let registered = null
  own.apply({
    effect(fn) { const cleanup = fn(); if (typeof cleanup === 'function') cleanups.push(cleanup); return cleanup },
    get() { return undefined },
    slots: { inject(_name, callback) { callback() }, register(definition, component) { if (definition.name === 'shell.bottom') registered = { definition, component }; return () => {} } },
  })
  await new Promise((resolve) => { setTimeout(resolve, 25) })
  const current = react.__render(registered.component, {})
  try {
    const before = current()
    const chips = nodes(before).filter((node) => node.props?.['data-student-perks'] === 'chip' && node.props?.['data-period'] === undefined)
    assert.equal(chips.length, 1) // 三路余额全部隐藏，只留始终开放的计价时段
    assert.match(texts(chips[0]), /345\.7K|345,678/)
    assert.doesNotMatch(texts(byRole(before, 'trigger')[0]), /¥12\.34|¥300|750|12\.34/)
    const trigger = byRole(before, 'trigger')[0]
    trigger.props.onClick({ stopPropagation() {}, preventDefault() {} })
    const panel = current()
    const cards = nodes(panel).filter((node) => node.props?.['data-card'] !== undefined).map((node) => node.props['data-card'])
    assert.deepEqual(cards, ['antusage'])
    assert.equal(nodes(panel).filter((node) => node.props?.['data-kind'] === 'deepseek').length, 0)
    assert.match(texts(panel), /345\.7K/)
    assert.match(texts(panel), /输入 100,000 · 输出 45,678 · 缓存 200,000|input 100,000 · output 45,678 · cache 200,000/)
    assert.match(texts(panel), /offline/)
    assert.doesNotMatch(texts(panel), /Cookie|cookie|登录|login/i)
  } finally {
    react.__cleanup()
  }
})

async function mountDock(t, snapshot) {
  globalThis.fetch = async () => ({ ok: true, status: 200, async json() { return snapshot }, async text() { return JSON.stringify(snapshot) } })
  globalThis.window.addEventListener = () => {}
  globalThis.window.removeEventListener = () => {}
  globalThis.window.innerWidth = 1280
  globalThis.window.innerHeight = 900
  const react = statefulReact()
  const cleanups = []
  const own = loads[0].factory((name) => {
    if (name === 'react') return react
    if (name === 'react-dom') return { createPortal: (node) => node }
    throw new Error(`unexpected require: ${String(name)}`)
  })
  let registered = null
  own.apply({
    effect(fn) { const cleanup = fn(); if (typeof cleanup === 'function') cleanups.push(cleanup); return cleanup },
    get() { return undefined },
    slots: { inject(_name, callback) { callback() }, register(definition, component) { if (definition.name === 'shell.bottom') registered = { definition, component }; return () => {} } },
  })
  await new Promise((resolve) => { setTimeout(resolve, 25) })
  const current = react.__render(registered.component, {})
  t.after(() => { react.__cleanup(); for (const cleanup of cleanups.reverse()) cleanup?.() })
  return {
    before: current(),
    open() {
      const trigger = byRole(current(), 'trigger')[0]
      trigger.props.onClick({ stopPropagation() {}, preventDefault() {} })
      return current()
    },
  }
}

test('蚂蚁积分与官方 Token 用量分别受开关控制：只开积分或两个都关', async (t) => {
  const now = Date.now()
  const antmass = { configured: true, cookieHint: '已保存 2 项', cookieSource: 'state', plan: '限量包', credits: { total: 1000, consumed: 250, remaining: 750, usedPercent: 25 }, refreshedAt: now, error: null, stale: false }
  const antUsage = { configured: true, keyHint: 'synthetic…9000', keySource: 'state', tokens: [{ name: 'dsh' }], totals: { totalCalls: 12, totalTokens: 345678, inputTokens: 100000, outputTokens: 45678, cacheTokens: 200000 }, keys: [{ name: 'dsh', totalCalls: 12, totalTokens: 345678, inputTokens: 100000, outputTokens: 45678, cacheTokens: 200000 }], periodStart: now - 86_400_000, periodEnd: now, refreshedAt: now, error: null, stale: false }
  const snapshot = {
    ok: true, prefs: { balances: { deepseek: false, aliyun: false, antmass: true, antUsage: false } },
    deepseek: null, aliyun: null, antmass, antUsage, refreshMs: 300_000, now,
  }
  const creditsOnly = await mountDock(t, snapshot)
  const creditChips = nodes(creditsOnly.before).filter((node) => node.props?.['data-student-perks'] === 'chip' && node.props?.['data-period'] === undefined)
  assert.equal(creditChips.length, 1)
  assert.match(texts(creditChips[0]), /积分 750/)
  const creditsPanel = creditsOnly.open()
  assert.deepEqual(nodes(creditsPanel).filter((node) => node.props?.['data-card'] !== undefined).map((node) => node.props['data-card']), ['antmass'])
  assert.equal(nodes(creditsPanel).filter((node) => node.props?.['data-usage-action'] === 'refresh').length, 1)
  assert.doesNotMatch(texts(creditsPanel), /345\.7K|345,678|输入 100,000|OpenAPI/)

  const bothHidden = await mountDock(t, { ...snapshot, prefs: { balances: { ...snapshot.prefs.balances, antmass: false } } })
  assert.equal(nodes(bothHidden.before).filter((node) => node.props?.['data-student-perks'] === 'chip' && node.props?.['data-period'] === undefined).length, 0)
  const hiddenPanel = bothHidden.open()
  assert.deepEqual(nodes(hiddenPanel).filter((node) => node.props?.['data-card'] !== undefined).map((node) => node.props['data-card']), [])
  assert.deepEqual(nodes(hiddenPanel).filter((node) => node.props?.['data-student-perks'] === 'section').map((node) => node.props['data-kind']), [])
  assert.doesNotMatch(texts(hiddenPanel), /750|345\.7K|345,678|OpenAPI|限量包/)
})

test('一键重新登录：请求失败可重试，等待时可取消，成功后自动换上新积分并收起提示', async (t) => {
  const now = Date.now()
  const credits = (remaining) => ({
    configured: true, cookieHint: '已保存 2 项', cookieSource: 'state', plan: '限量包',
    credits: { total: 1000, consumed: 1000 - remaining, remaining, usedPercent: 25, expiresAt: '2027-01-15T00:00:00.000Z' },
    balance: null, refreshedAt: now - 120_000,
  })
  const expired = {
    ...credits(750), error: '蚂蚁 mass 控制台登录已失效，请重新登录或更换 Cookie',
    errorCode: 'cookie-invalid', sessionExpired: true, stale: true,
    login: { active: false, state: 'idle' },
  }
  const base = {
    ok: true,
    prefs: { aliyunMetric: 'coupon', balances: { deepseek: true, aliyun: true, antmass: true, antUsage: true } },
    aliyun: { configured: false, refreshedAt: null, stale: false, amount: 300, hasApi: false },
    antUsage: { configured: false, refreshedAt: null, error: null, stale: false },
    deepseek: { configured: false, currency: 'CNY', total: '', refreshedAt: null, error: null, stale: false },
    refreshMs: 300_000,
    storagePath: 'C:/Users/x/.dsh/student-perks/state.json',
    now,
  }
  let snapshot = { ...base, antmass: expired }
  const calls = []
  let failNextStart = false
  globalThis.fetch = async (url, init) => {
    const href = String(url)
    const method = String(init?.method ?? 'GET')
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null
    calls.push({ url: href, method, body })
    if (href.endsWith('/antmass-login.json')) {
      if (body?.action === 'start' && failNextStart) {
        failNextStart = false
        throw new Error('synthetic sign-in endpoint unavailable')
      }
      if (body?.action === 'start') {
        snapshot = { ...snapshot, antmass: { ...expired, login: { active: true, state: 'waiting', startedAt: now } } }
      } else if (body?.action === 'cancel') {
        snapshot = { ...snapshot, antmass: { ...expired, login: { active: false, state: 'cancelled', code: 'cancelled', message: '已取消登录', finishedAt: now } } }
      }
    }
    return { ok: true, status: 200, async json() { return snapshot }, async text() { return JSON.stringify(snapshot) } }
  }
  globalThis.window.addEventListener = () => {}
  globalThis.window.removeEventListener = () => {}
  globalThis.window.innerWidth = 1280
  globalThis.window.innerHeight = 900

  const realSetInterval = globalThis.setInterval
  const realClearInterval = globalThis.clearInterval
  const intervals = []
  globalThis.setInterval = (fn, ms) => {
    const handle = { fakeInterval: true, fn, ms, active: true }
    intervals.push(handle)
    return handle
  }
  globalThis.clearInterval = (handle) => {
    if (handle?.fakeInterval === true) handle.active = false
    else realClearInterval(handle)
  }
  const react = statefulReact()
  const cleanups = []
  t.after(() => {
    react.__cleanup()
    for (const cleanup of cleanups.reverse()) cleanup?.()
    globalThis.setInterval = realSetInterval
    globalThis.clearInterval = realClearInterval
  })
  const own = loads[0].factory((name) => {
    if (name === 'react') return react
    if (name === 'react-dom') return { createPortal: (node) => node }
    throw new Error(`unexpected require: ${String(name)}`)
  })
  let registered = null
  own.apply({
    effect(fn) { const cleanup = fn(); if (typeof cleanup === 'function') cleanups.push(cleanup); return cleanup },
    get() { return undefined },
    slots: { inject(_name, callback) { callback() }, register(definition, component) { if (definition.name === 'shell.bottom') registered = { definition, component }; return () => {} } },
  })
  await new Promise((resolve) => { setTimeout(resolve, 25) })
  const current = react.__render(registered.component, {})
  byRole(current(), 'trigger')[0].props.onClick({ stopPropagation() {}, preventDefault() {} })
  const prompt = () => byRole(current(), 'login')[0]
  const loginButton = (action) => nodes(prompt()).find((node) => node.props?.['data-login-action'] === action)
  const loginPosts = () => calls.filter((call) => call.url.endsWith('/antmass-login.json')).map((call) => call.body?.action)

  assert.equal(prompt().props['data-login-state'], 'idle')
  assert.match(texts(prompt()), /蚂蚁 mass 登录已失效/)
  assert.equal(texts(loginButton('start')), '重新登录')

  // 浏览器入口暂时启动失败：保留缓存和重试按钮，只在登录提示里说明原因。
  failNextStart = true
  loginButton('start').props.onClick()
  await new Promise((resolve) => { setTimeout(resolve, 20) })
  assert.equal(prompt().props['data-login-state'], 'idle')
  const alert = nodes(prompt()).find((node) => node.props?.role === 'alert')
  assert.ok(alert)
  assert.match(texts(alert), /synthetic sign-in endpoint unavailable/)
  assert.equal(loginButton('start').props.disabled, false)
  assert.equal(nodes(current()).filter((node) => node.props?.['data-card'] === 'antmass').length, 1)

  loginButton('start').props.onClick()
  await new Promise((resolve) => { setTimeout(resolve, 20) })
  assert.equal(prompt().props['data-login-state'], 'waiting')
  assert.match(texts(prompt()), /等待登录蚂蚁 mass/)
  assert.equal(texts(loginButton('cancel')), '取消登录')
  assert.equal(loginButton('cancel').props.disabled, false)
  const waitingPoll = intervals.find((handle) => handle.active && handle.ms === 2_000)
  assert.ok(waitingPoll, '登录期间应启用两秒轮询')
  waitingPoll.fn()
  await new Promise((resolve) => { setTimeout(resolve, 20) })
  assert.ok(calls.some((call) => call.url.endsWith('/state.json') && call.method === 'GET'))

  loginButton('cancel').props.onClick()
  await new Promise((resolve) => { setTimeout(resolve, 20) })
  assert.equal(prompt().props['data-login-state'], 'cancelled')
  assert.match(texts(prompt()), /登录未完成.*已取消登录/)
  assert.equal(texts(loginButton('start')), '重新登录')
  assert.equal(waitingPoll.active, false, '取消后停止加速轮询')

  loginButton('start').props.onClick()
  await new Promise((resolve) => { setTimeout(resolve, 20) })
  const secondPoll = intervals.find((handle) => handle.active && handle.ms === 2_000)
  assert.ok(secondPoll)
  snapshot = {
    ...snapshot,
    antmass: {
      ...credits(888), error: null, errorCode: null, sessionExpired: false, stale: false, refreshedAt: now,
      login: { active: false, state: 'success', finishedAt: now },
    },
  }
  secondPoll.fn()
  await new Promise((resolve) => { setTimeout(resolve, 20) })
  assert.equal(prompt(), undefined, '登录成功并刷新后不再显示重新登录提示')
  assert.match(texts(byRole(current(), 'chip')[1]), /积分 888/)
  const freshCard = nodes(current()).find((node) => node.props?.['data-card'] === 'antmass')
  assert.ok(freshCard)
  assert.equal(freshCard.props['data-stale'], undefined)
  assert.match(texts(freshCard), /888/)
  assert.deepEqual(loginPosts(), ['start', 'start', 'cancel', 'start'])
  assert.equal(secondPoll.active, false)
})
