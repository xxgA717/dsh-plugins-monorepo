// 宿主半冒烟：伪造 cordis ctx（schedule + webServer + connection），把 index.js 真跑一遍，
// 然后拿注册进来的路由当函数调 —— 验「跑完自动删」这条链路真的通。
// 不碰任何写操作：只调 state.json / auto.json，windows 那几个 op 路由一次都不进。
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// 必须赶在 import index.js 之前：常量是模块顶层算的
const HOME = mkdtempSync(join(tmpdir(), 'task-board-smoke-'))
process.env.DSH_HOME = HOME

const mod = await import('../index.js')
if (typeof mod.apply !== 'function') {
  console.log('FAIL: index.js 没有导出 apply')
  process.exit(1)
}

const routes = new Map()
const scheduleEdits = []
let catalog = [
  { id: 't1', title: '一次性那台', status: 'active' },
  { id: 't2', title: '活得好好的', status: 'active' },
]
const schedule = {
  async list() { return { items: catalog.map((row) => ({ ...row })), total: catalog.length } },
  async edit(arg) { scheduleEdits.push(arg); return { id: arg.id } },
  async run(arg) { return { id: arg.id } },
  async create(arg) { return { id: 'new', ...arg } },
}

const logger = {
  info(...args) { console.log('[info]', ...args) },
  warn(...args) { console.log('[warn]', ...args) },
  error(...args) { console.log('[error]', ...args) },
}

const ctx = {
  logger,
  get() { return undefined },
  effect(fn) { return fn() },
  inject(deps, cb) {
    if (deps.includes('schedule')) {
      return cb({ schedule, effect(fn) { return fn() } })
    }
    if (deps.includes('webServer')) {
      return cb({
        webServer: {
          register(route) {
            routes.set(route.path, route.handler)
            return () => routes.delete(route.path)
          },
        },
        effect(fn) { return fn() },
      })
    }
    return () => { }
  },
}

mod.apply(ctx, {})
console.log('routes:', [...routes.keys()].join(', '))
for (const need of ['/dsh-task-board/state.json', '/dsh-task-board/auto.json']) {
  if (!routes.has(need)) { console.log(`FAIL: 少注册了 ${need}`); process.exit(1) }
}

/** 造一个假请求：GET 直接给空体，POST 给 JSON 体，走一遍 data/end 事件。 */
function makeReq(method, body) {
  const req = new EventEmitter()
  req.method = method
  req.headers = { host: '127.0.0.1:14024' }
  if (body !== undefined) {
    setTimeout(() => {
      req.emit('data', Buffer.from(JSON.stringify(body)))
      req.emit('end')
    }, 0)
  } else {
    setTimeout(() => req.emit('end'), 0)
  }
  return req
}

function makeRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: '',
    writeHead(status, headers) { res.statusCode = status; Object.assign(res.headers, headers || {}) },
    setHeader(name, value) { res.headers[name] = value },
    end(chunk) { if (chunk) res.body += String(chunk) },
  }
  return res
}

async function call(path, method, body) {
  const handler = routes.get(path)
  const res = makeRes()
  await handler(makeReq(method, body), res)
  let payload = null
  try { payload = JSON.parse(res.body) } catch { payload = res.body }
  return { status: res.statusCode, payload }
}

// 1. 初始状态：autoDelete 空
const first = await call('/dsh-task-board/state.json', 'GET')
if (first.status !== 200 || first.payload?.ok !== true) {
  console.log('FAIL: state.json 没返回 ok', first.status, JSON.stringify(first.payload).slice(0, 300))
  process.exit(1)
}
console.log('state ok; windows =', first.payload.windows.length, '| autoDelete =', JSON.stringify(first.payload.autoDelete))

// 2. 勾上「跑完自动删」
const on = await call('/dsh-task-board/auto.json', 'POST', { id: 't1', autoDelete: true })
if (on.status !== 200 || !on.payload.autoDelete?.includes('t1')) {
  console.log('FAIL: 勾标记没落盘', JSON.stringify(on.payload))
  process.exit(1)
}
console.log('flag on ->', JSON.stringify(on.payload.autoDelete))

// 3. 没跑到 ended 之前不许删
await call('/dsh-task-board/state.json', 'GET')
if (scheduleEdits.some((row) => row.id === 't1')) {
  console.log('FAIL: 任务还 active 就被删了', JSON.stringify(scheduleEdits))
  process.exit(1)
}

// 4. 跑到 ended：下一次 state 就该把它摘掉
catalog = [
  { id: 't1', title: '一次性那台', status: 'ended' },
  { id: 't2', title: '活得好好的', status: 'active' },
]
const after = await call('/dsh-task-board/state.json', 'GET')
const deleted = scheduleEdits.filter((row) => row.id === 't1' && row.action === 'delete')
if (deleted.length !== 1) {
  console.log('FAIL: ended 的任务没被自动删掉', JSON.stringify(scheduleEdits))
  process.exit(1)
}
if (after.payload.autoDelete.includes('t1')) {
  console.log('FAIL: 删完标记没清掉', JSON.stringify(after.payload.autoDelete))
  process.exit(1)
}
if (scheduleEdits.some((row) => row.id === 't2')) {
  console.log('FAIL: 没勾的任务被误删了')
  process.exit(1)
}
console.log('auto delete ok; edits =', JSON.stringify(scheduleEdits))

// 5. 取消标记这条路
await call('/dsh-task-board/auto.json', 'POST', { id: 't2', autoDelete: true })
const off = await call('/dsh-task-board/auto.json', 'POST', { id: 't2', autoDelete: false })
if (off.payload.autoDelete.includes('t2')) {
  console.log('FAIL: 取消标记没生效', JSON.stringify(off.payload))
  process.exit(1)
}
console.log('flag off ->', JSON.stringify(off.payload.autoDelete))

// 6. 「跑完即删」的脚本能被认出来（Windows 侧那个徽章靠它）
const template = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
if (!/Unregister-ScheduledTask/.test(template)) {
  console.log('FAIL: index.js 里没有 Unregister-ScheduledTask 尾巴')
  process.exit(1)
}
const autoFile = join(HOME, 'task-board', 'auto-delete.json')
const saved = readFileSync(autoFile, 'utf8')
if (!saved.includes('native')) {
  console.log('FAIL: 标记文件结构不对', saved.slice(0, 120))
  process.exit(1)
}
writeFileSync(autoFile, saved)
console.log('flag file =', autoFile)
console.log('HOST SMOKE OK')