// 离线冒烟：在 Node 里伪造 __ModuleLoader__ / document / React / react-dom / fetch / ctx，
// 把 client.js 的 factory 和 apply 真跑一遍，看它到底在哪一步抛。
import { readFileSync } from 'node:fs'
import { createContext, runInContext } from 'node:vm'

const SRC = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

const reports = []
let registration = null

const makeNode = (tag) => {
  const node = {
    tagName: String(tag || 'div').toUpperCase(),
    children: [],
    attrs: {},
    style: {},
    textContent: '',
    className: '',
    type: '',
    title: '',
    appendChild(child) { node.children.push(child); child.parent = node; return child },
    append(...kids) { for (const kid of kids) node.appendChild(kid) },
    remove() { if (node.parent) node.parent.children = node.parent.children.filter((c) => c !== node) },
    contains(child) {
      if (child === node) return true
      return node.children.some((c) => (c === child ? true : c && typeof c.contains === 'function' ? c.contains(child) : false))
    },
    setAttribute(name, value) { node.attrs[name] = String(value) },
    getAttribute(name) { return node.attrs[name] ?? null },
    listeners: {},
    addEventListener(name, fn) { (node.listeners[name] ||= []).push(fn) },
    click() { for (const fn of node.listeners.click || []) fn({ target: node, preventDefault() { }, stopPropagation() { } }) },
    removeEventListener() { },
    querySelector(selector) {
      const want = selector.startsWith('[data-') ? selector.slice(1, -1).split('=') : null
      for (const kid of node.children) {
        if (!want) continue
        const [name, rawValue] = want
        const value = (rawValue || '').replace(/^"|"$/g, '')
        if (kid.attrs && kid.attrs[name] === value) return kid
      }
      return null
    },
    querySelectorAll() { return [] },
    insertBefore(child, ref) { return ref ?? null },
  }
  return node
}

// 底部状态栏那一行：余额胶囊住的地方
const bottomRow = makeNode('div')
bottomRow.attrs['data-shell-bottom'] = ''

// 余额那一坨：dock 里放一个整行按钮 trigger，我们的入口要挂成 trigger 的兄弟
const trigger = makeNode('div')
trigger.attrs['data-student-perks'] = 'trigger'
trigger.style = {}
const dock = makeNode('div')
dock.attrs['data-student-perks'] = 'dock'
dock.appendChild(trigger)
bottomRow.appendChild(dock)

const body = makeNode('body')
body.appendChild(bottomRow)

const styleEls = []
const document = {
  head: { appendChild: (el) => styleEls.push(el), querySelector: () => styleEls[0] ?? null },
  body,
  createElement: (tag) => makeNode(tag),
  createElementNS: (_ns, tag) => makeNode(tag),
  querySelector: (selector) => {
    if (selector === '[data-shell-bottom]') return bottomRow
    if (selector === '[data-student-perks="dock"]') return dock
    if (selector === '[data-student-perks="trigger"]') return trigger
    if (selector === '[data-student-perks="chip"]') return null
    return null
  },
  querySelectorAll: () => [],
  documentElement: { setAttribute() { }, hasAttribute: () => false },
  addEventListener() { },
  removeEventListener() { },
}

class MutationObserver {
  constructor(cb) { this.cb = cb }
  observe() { }
  disconnect() { }
}

const component = (name) => {
  const fn = () => null
  Object.defineProperty(fn, 'name', { value: name })
  return fn
}
let firstUseState = true
const React = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  useState: (init) => {
    // 第一次 useState 当作「浮层已打开」，好把整棵面板树构造出来
    if (firstUseState) { firstUseState = false; return [true, () => { }] }
    return [typeof init === 'function' ? init() : init, () => { }]
  },
  useEffect: () => { },
  useRef: (init) => ({ current: init }),
  useMemo: (fn) => fn(),
  useCallback: (fn) => fn,
  Fragment: 'Fragment',
}

// react-dom：记录每次 render 的树，供下面递归渲染
const rendered = []
const ReactDOM = {
  createRoot(host) {
    return {
      render(node) { rendered.push({ host, node }) },
      unmount() { },
    }
  },
}

const sandbox = {
  window: {
    __ModuleLoader__: {
      load(reg) { registration = reg },
    },
    listeners: {},
    addEventListener(name, fn) { (node.listeners[name] ||= []).push(fn) },
    click() { for (const fn of node.listeners.click || []) fn({ target: node, preventDefault() { }, stopPropagation() { } }) },
    removeEventListener() { },
    setTimeout,
  },
  document,
  MutationObserver,
  location: { href: 'http://127.0.0.1:1/' },
  console,
  setTimeout,
  clearTimeout,
  fetch: async (url, init) => {
    reports.push({ url, body: init?.body })
    return { ok: true, json: async () => ({ ok: true }) }
  },
}
sandbox.globalThis = sandbox
sandbox.window.document = document
sandbox.window.MutationObserver = MutationObserver

runInContext(SRC, createContext(sandbox), { filename: 'client.js' })

if (!registration) {
  console.log('FAIL: __ModuleLoader__.load 没有被调用')
  process.exit(1)
}
console.log('load() id =', registration.id)

let mod
try {
  mod = registration.factory((spec) => {
    if (spec === 'react') return React
    if (spec === 'react-dom') return ReactDOM
    throw new Error(`unexpected require(${spec})`)
  })
  console.log('factory() ok; keys =', Object.keys(mod).join(','))
} catch (error) {
  console.log('FACTORY THREW:', error.message)
  console.log(error.stack)
  process.exit(1)
}

const slots = {
  injected: [],
  register(options, Component) {
    if (!options || typeof options.name !== 'string') throw new Error('register: options.name 缺失')
    if (typeof Component !== 'function') throw new Error(`register: ${options.name} 的组件不是函数`)
    slots.registered.push({ name: options.name, id: options.id, key: options.key, order: options.order, Component })
    return () => { }
  },
  registered: [],
  inject(name, cb) {
    slots.injected.push(name)
    return cb()
  },
  entriesOfSlot(name) {
    return slots.registered.filter((row) => row.name === name)
  },
  subscribe() { return () => { } },
}

const remoteCalls = []
const fakeSchedule = {
  catalog: async () => ({
    ok: true,
    value: {
      items: [
        { id: 't1', title: '每天整理待办', status: 'active', scheduledAt: '2026-11-22 09:00', prompt: '整理一下今天的待办' },
        { id: 't2', title: '被暂停的那个', active: false },
      ],
    },
  }),
  run: async (arg) => { remoteCalls.push(['run', arg]); return { ok: true, value: { id: arg.id } } },
  edit: async (arg) => { remoteCalls.push(['edit', arg]); return { ok: true, value: { id: arg.id } } },
  create: async (arg) => { remoteCalls.push(['create', arg]); return { ok: true, value: { id: 'created' } } },
}

const ctx = {
  slots,
  effect(fn) { return fn() },
  layout: { selectPanel() { } },
  logger: console,
  get() { return undefined },
  inject(deps, cb) {
    if (Array.isArray(deps) && deps.includes('remote')) {
      return cb({ remote: { schedule: fakeSchedule }, effect(fn) { return fn() } })
    }
    return () => { }
  },
}

try {
  mod.apply(ctx)
} catch (error) {
  console.log('APPLY THREW:', error.message)
  console.log(error.stack)
  process.exit(1)
}

console.log('injected slots:', slots.injected.join(', ') || '(none)')
console.log('registered:')
for (const row of slots.registered) console.log('  ', JSON.stringify({ name: row.name, id: row.id, key: row.key, order: row.order }))

// —— 落点检查：胶囊必须真的插进 [data-shell-bottom] ——
const pill = dock.children.find((child) => child && child.className === 'tb-slot')
if (pill) {
  console.log('peer slot mounted next to the balance trigger ok; chip label =', JSON.stringify((pill.children.find((c) => c.className === 'tb-chip')?.children ?? []).map((c) => c.textContent).filter(Boolean).join(' ')))
  console.log('  dock children =', dock.children.map((c) => c.attrs['data-student-perks'] || c.className || c.tagName).join(','))
  if (trigger.children.some((c) => c.className === 'tb-slot')) { console.log('FAIL: 入口被塞进了 trigger 内部'); process.exit(1) }
} else {
  console.log('FAIL: 胶囊没有挂进 dock；dock children =', dock.children.length)
  process.exit(1)
}
if (slots.registered.some((row) => row.name === 'sidebar.footer.action')) {
  console.log('FAIL: 胶囊已挂上却又注册了兜底入口（会重复出现）')
  process.exit(1)
}

// —— 真渲染一遍浮层 → 面板本体 ——
const seen = new Set()
function walk(node, depth = 0) {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) { for (const child of node) walk(child, depth); return }
  if (typeof node.type === 'function') {
    const name = node.type.name || '(anonymous)'
    if (!seen.has(name)) {
      seen.add(name)
      try {
        const out = node.type(node.props || {})
        console.log(`  render ${name} ok`)
        walk(out, depth + 1)
      } catch (error) {
        console.log(`  RENDER ${name} THREW:`, error.message)
        console.log(error.stack)
        process.exit(1)
      }
    }
  }
  walk(node.children, depth + 1)
}

const closed = rendered.at(-1)
if (!closed) {
  console.log('FAIL: react-dom 没有收到任何 render')
  process.exit(1)
}
console.log('overlay host rendered closed:', closed.node === null || closed.node === undefined)
walk(closed.node)

// —— 点一下胶囊：浮层要真的渲染出面板本体 ——
const chipNode = pill.children.find((c) => c && c.className === 'tb-chip')
if (!chipNode) { console.log('FAIL: 组里没有 tb-chip'); process.exit(1) }
pill.click()
const opened = rendered.at(-1)
console.log('after click, overlay open tree =', opened?.node ? 'rendered' : 'null')
seen.clear()
walk(opened?.node)
console.log('rendered components:', [...seen].join(', ') || '(none)')
if (!seen.has('TaskBoardPage')) {
  console.log('FAIL: 点开之后没有渲染 TaskBoardPage')
  process.exit(1)
}

// 打开态再走一遍：手搓 open=true
walk({ type: () => null, props: {}, children: [] })
const openTree = (() => {
  const view = rendered.at(-1)
  return view?.node
})()
void openTree

console.log('reports:')
for (const r of reports) console.log('  ', r.body)

// —— 浏览器直连 schedule 服务这条路 ——
const internals = mod.__internal
if (!internals) { console.log('FAIL: 没有 __internal'); process.exit(1) }
if (!reports.some((r) => String(r.body).includes('remote-ready'))) {
  console.log('FAIL: apply 里没有拿到 remote 服务（ctx.inject(["remote"]) 没跑起来）')
  process.exit(1)
}
const nativeRows = await internals.readNativeTasks()
console.log('readNativeTasks ->', JSON.stringify(nativeRows))
if (nativeRows.length !== 2) { console.log('FAIL: 行数不对'); process.exit(1) }
if (nativeRows[1].status !== 'paused') { console.log('FAIL: active:false 没有映射成 paused'); process.exit(1) }
if (nativeRows[0].scheduledAt !== '2026-11-22 09:00') { console.log('FAIL: scheduledAt 没取到'); process.exit(1) }

await internals.nativeOpRemote({ op: 'run', id: 't1' })
await internals.nativeOpRemote({ op: 'pause', id: 't1' })
await internals.nativeOpRemote({ op: 'resume', id: 't1' })
await internals.nativeOpRemote({ op: 'delete', id: 't1' })
console.log('remote op calls:')
for (const row of remoteCalls) console.log('  ', JSON.stringify(row))
const editPause = remoteCalls.find((row) => row[0] === 'edit' && row[1].patch?.active === false)
const editResume = remoteCalls.find((row) => row[0] === 'edit' && row[1].patch?.active === true)
const editDelete = remoteCalls.find((row) => row[0] === 'edit' && row[1].action === 'delete')
if (!editPause || !editResume || !editDelete) { console.log('FAIL: 暂停/恢复/删除的 edit 请求不对'); process.exit(1) }
if (!remoteCalls.some((row) => row[0] === 'run' && row[1].id === 't1')) { console.log('FAIL: run 没带上 id'); process.exit(1) }

console.log('nativeTimingOf daily  ->', JSON.stringify(internals.nativeTimingOf({ kind: 'daily', time: '9:05' })))
console.log('nativeTimingOf every  ->', JSON.stringify(internals.nativeTimingOf({ kind: 'every', everySeconds: 3600 })))
console.log('nativeTimingOf cron   ->', JSON.stringify(internals.nativeTimingOf({ kind: 'cron', expression: '0 9 * * 1-5' })))
try {
  internals.nativeTimingOf({ kind: 'every', everySeconds: 30 })
  console.log('FAIL: 30 秒的间隔应当被拒')
  process.exit(1)
} catch { console.log('every 30s rejected ok') }
try {
  internals.nativeTimingOf({ kind: 'cron', expression: '0 9 *' })
  console.log('FAIL: 三段 cron 应当被拒')
  process.exit(1)
} catch { console.log('3-field cron rejected ok') }

// —— 行组件：多选框 + 「跑完自动删」开关必须真的渲染出来 ——
const collect = (node, out = []) => {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) { for (const child of node) collect(child, out); return out }
  out.push(node)
  if (node.children) collect(node.children, out)
  return out
}
const pickOf = (tree) => collect(tree).find((node) => node.props?.className === 'tb-pick')
const toggleOf = (tree) => collect(tree).find((node) => String(node.props?.className || '').includes('tb-toggle'))

const winRow = internals.WindowsRow({
  task: { fullName: '\\dsh-board\\demo', name: 'demo', path: '\\dsh-board\\', state: 'Ready', hidden: true, action: 'powershell.exe -File C:\\x.ps1', trigger: '每天', autoDelete: true },
  busy: false,
  pending: null,
  setPending() { },
  selected: true,
  onPick() { },
})
const winPick = pickOf(winRow)
if (!winPick || winPick.props.checked !== true) { console.log('FAIL: Windows 行没有勾选态多选框'); process.exit(1) }
if (!JSON.stringify(winRow).includes('跑完即删')) { console.log('FAIL: Windows 行没显示「跑完即删」徽章'); process.exit(1) }

const calls = []
const natRow = internals.NativeRow({
  task: { id: 't9', title: '演示', status: 'active', scheduledAt: null, prompt: '' },
  busy: false,
  pending: null,
  setPending() { },
  selected: false,
  onPick(key) { calls.push(['pick', key]) },
  autoDelete: true,
  onAuto(id, on) { calls.push(['auto', id, on]) },
  onOp(body) { calls.push(['op', body]) },
})
const natPick = pickOf(natRow)
if (!natPick || natPick.props.checked !== false) { console.log('FAIL: DSH 行没有多选框'); process.exit(1) }
natPick.props.onChange()
const toggle = toggleOf(natRow)
if (!toggle) { console.log('FAIL: DSH 行没有「自动删」开关'); process.exit(1) }
if (toggle.props['data-on'] !== 'true') { console.log('FAIL: 自动删开关没显示成开'); process.exit(1) }
toggle.props.onClick()
if (!calls.some((row) => row[0] === 'pick' && row[1] === 't9')) { console.log('FAIL: 勾选没回传 id'); process.exit(1) }
if (!calls.some((row) => row[0] === 'auto' && row[1] === 't9' && row[2] === false)) { console.log('FAIL: 自动删开关没回传取反值'); process.exit(1) }
console.log('row pick/toggle ok:', JSON.stringify(calls))