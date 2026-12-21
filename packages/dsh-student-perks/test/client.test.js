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

  let registered = null
  const ctx = {
    effect(fn) {
      const cleanup = fn()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
      return cleanup
    },
    get() { return undefined },
    slots: {
      inject(name, callback) {
        assert.equal(name, 'shell.bottom')
        callback()
      },
      register(definition, component) {
        registered = { definition, component }
        return () => {}
      },
    },
  }
  mod.apply(ctx)

  assert.ok(registered)
  assert.equal(registered.definition.name, 'shell.bottom')
  assert.equal(registered.definition.id, 'student-perks')
  assert.equal(typeof registered.definition.order, 'number')
  assert.equal(typeof registered.definition.locale, 'string')
  assert.equal(typeof registered.component, 'function')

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
      inject(name, callback) { assert.equal(name, 'shell.bottom'); callback() },
      register(definition, component) { registered = { definition, component }; return () => {} },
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
      inject(name, callback) { assert.equal(name, 'shell.bottom'); callback() },
      register(definition, component) { registered = { definition, component }; return () => {} },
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
  assert.match(panelText, /蚂蚁 mass 积分/)
  assert.match(panelText, /750/) // 蚂蚁积分剩余
  assert.match(panelText, /限量包/) // 当前积分方案
  assert.match(panelText, /12\.50/) // 可选的按量余额
  assert.match(panelText, /已保存 2 项/) // cookie 只显示项数，不回传明文
  assert.match(panelText, /总额 1000 · 已用 250/)
  assert.match(panelText, /2027-01-15/) // 最早到期日
  assert.equal(nodes(panel).filter((node) => node.props?.['data-card'] === 'antmass').length, 1)
  assert.match(panelText, /会打开一个专用浏览器窗口/)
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
