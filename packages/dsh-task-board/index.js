/**
 * dsh-task-board — Host half.
 *
 * 一个页面看两边的定时任务：
 *   1. Windows 计划任务里「看起来是 DSH 建的」那些（旧会话用 Register-ScheduledTask 注册的，
 *      比如 11-20 那三个 dsh-restart-*，它们弹出可见窗口把游戏顶崩了 —— 官方页面从不显示它们）；
 *   2. DSH 自己的 schedule 任务（ctx.schedule，官方「自动化任务」页读的是同一份数据）。
 *
 * 两边都能：立即运行 / 停用 / 启用 / 删除；也都能新建。
 * Windows 侧新建时默认就是隐藏窗口（-WindowStyle Hidden + Settings.Hidden），
 * 因为缺这一个参数，就是上次游戏闪退的根因。
 *
 * 「跑完自动删」两种落法：
 *   - Windows：脚本尾巴追加 Unregister-ScheduledTask，跑完自己摘掉；
 *   - DSH 内部：DSH 的 schedule 任务跑到 ended（规则没有下一次了）时由这边扫掉。
 *     schedule 服务没有自定义字段可存，所以标记落在 $DSH_HOME/task-board/auto-delete.json。
 *
 * 路由（全部同源、只允许回环写入）：
 *   GET  /dsh-task-board/state.json
 *   POST /dsh-task-board/windows.json        { op, path, name }
 *   POST /dsh-task-board/windows-create.json { name, kind, at|time|everyMinutes, script, description, deleteAfterRun }
 *   POST /dsh-task-board/native.json         { op, id }
 *   POST /dsh-task-board/native-create.json  { title, prompt, kind, time|everySeconds|expression }
 *   POST /dsh-task-board/auto.json           { id, autoDelete }  ← 「跑完自动删」标记（只针对 DSH 内部任务）
 */
import { spawn } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'

const HERE = dirname(fileURLToPath(import.meta.url))
const PS_SCRIPT = join(HERE, 'ps', 'board.ps1')
const WINDOWS = process.env.SystemRoot || 'C:\\Windows'
const POWERSHELL = join(WINDOWS, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const DSH_HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
const SCRIPT_DIR = join(DSH_HOME, 'task-board', 'scripts')
const REPORT_LOG = join(DSH_HOME, 'logs', 'task-board.jsonl')
/** 「跑完自动删」的标记：schedule 服务没有地方存自定义字段，只能自己记一份 id 清单。 */
const AUTO_FILE = join(DSH_HOME, 'task-board', 'auto-delete.json')
/** 多久扫一次 ended 任务（只读列表，不碰计划任务，开销可以忽略）。 */
const AUTO_SWEEP_MS = 20_000
const TIMEZONE = process.env.DSH_TASK_BOARD_TZ || 'Asia/Shanghai'

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
}
const BODY_LIMIT = 64 * 1024
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1'])

function send(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, JSON_HEADERS)
  res.end(body)
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > BODY_LIMIT) {
        reject(new Error('请求体太大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim()
      if (!raw) return resolve({})
      try {
        resolve(JSON.parse(raw))
      } catch {
        reject(new Error('请求体不是合法 JSON'))
      }
    })
    req.on('error', reject)
  })
}

/** 写操作只接受本机页面发来的请求，别的机器拿着端口也改不了这台电脑的计划任务。 */
function rejectWrite(req) {
  const host = String(req.headers.host || '')
  const name = host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.split(':')[0]
  return !LOOPBACK_HOSTS.has(name.toLowerCase())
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

/** 跑 ps/board.ps1：op 走命令行参数，请求体走 stdin，stdout 只有一行 JSON。 */
function runBoard(op, request) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      POWERSHELL,
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', PS_SCRIPT, op],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] },
    )
    let out = ''
    let err = ''
    const timer = setTimeout(() => {
      try { child.kill() } catch { /* 已经退出了 */ }
    }, 90_000)

    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => { out += chunk })
    child.stderr.on('data', (chunk) => { err += chunk })
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      const text = out.trim()
      if (!text) {
        const detail = err.trim().slice(0, 400)
        reject(new Error(`计划任务脚本没有输出（退出码 ${code}）${detail ? `：${detail}` : ''}`))
        return
      }
      try {
        resolve(JSON.parse(text))
      } catch {
        reject(new Error(`计划任务脚本的输出不是 JSON：${text.slice(0, 200)}`))
      }
    })
    child.stdin.end(request === undefined ? '' : JSON.stringify(request))
  })
}

/** schedule 是 cordis 服务，这个 build 上没有 ctx.get()，只能靠 inject 拿；拿到后缓存住。 */
let scheduleRef = null

function scheduleService(ctx) {
  if (scheduleRef && typeof scheduleRef.list === 'function') return scheduleRef
  try {
    const service = ctx?.schedule
    return service && typeof service.list === 'function' ? service : null
  } catch {
    return null
  }
}

async function listWindows() {
  const result = await runBoard('list')
  if (!Array.isArray(result)) {
    throw new Error(result?.error ? String(result.error) : '计划任务列表格式不对')
  }
  return result
}

async function listNative(ctx) {
  const service = scheduleService(ctx)
  if (!service) return { ok: false, error: 'schedule 服务没有挂上（DSH 内部定时任务读不到）', items: [], total: 0 }
  try {
    const page = await service.list({ limit: 200 })
    return { ok: true, items: Array.isArray(page?.items) ? page.items : [], total: Number(page?.total ?? 0) }
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error), items: [], total: 0 }
  }
}

/** 读「跑完自动删」清单；文件不在、坏了都当空清单，绝不因为一个标记文件把面板拖挂。 */
function readAutoFlags(logger) {
  try {
    const parsed = JSON.parse(readFileSync(AUTO_FILE, 'utf8'))
    const list = Array.isArray(parsed?.native) ? parsed.native : []
    return new Set(list.map((id) => String(id)).filter(Boolean))
  } catch {
    return new Set()
  }
}

function writeAutoFlags(flags, logger) {
  try {
    mkdirSync(dirname(AUTO_FILE), { recursive: true })
    const payload = { native: [...flags], at: new Date().toISOString() }
    writeFileSync(AUTO_FILE, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  } catch (error) {
    if (logger) logger.warn(`task-board: 写自动删清单失败 ${String(error?.message ?? error)}`)
  }
}

/** 单个任务的「跑完自动删」开关；返回最新清单。 */
function setAutoFlag(id, on, logger) {
  const key = String(id || '').trim()
  const flags = readAutoFlags(logger)
  if (!key) return flags
  if (on) flags.add(key)
  else flags.delete(key)
  writeAutoFlags(flags, logger)
  return flags
}

/** 脚本尾巴里有没有 Unregister-ScheduledTask —— 有就说明这条 Windows 任务是「跑完自删」的。 */
const SELF_DELETE = /Unregister-ScheduledTask/i
const scriptCache = new Map()

function scriptSelfDeletes(action) {
  const match = /-File\s+("([^"]+)"|'([^']+)'|(\S+))/i.exec(String(action || ''))
  const file = match?.[2] || match?.[3] || match?.[4]
  if (!file || !/\.ps1$/i.test(file)) return false
  let signature
  try {
    const stat = statSync(file)
    signature = `${stat.mtimeMs}:${stat.size}`
  } catch {
    return false
  }
  const cached = scriptCache.get(file)
  if (cached && cached.signature === signature) return cached.value
  let value = false
  try { value = SELF_DELETE.test(readFileSync(file, 'utf8')) } catch { value = false }
  scriptCache.set(file, { signature, value })
  return value
}

/**
 * 扫一遍 DSH 内部任务：勾了「跑完自动删」、并且已经跑到 ended（规则没有下一次）的，直接摘掉。
 * 顺手把清单里已经不存在的 id 清掉，免得删了任务后标记一直留在文件里。
 */
async function sweepAutoDelete(ctx, logger) {
  const service = scheduleService(ctx)
  if (!service) return { ok: false, removed: [] }
  const flags = readAutoFlags(logger)
  if (flags.size === 0) return { ok: true, removed: [] }
  let items
  try {
    const page = await service.list({ limit: 500 })
    items = Array.isArray(page?.items) ? page.items : []
  } catch {
    return { ok: false, removed: [] }
  }
  const alive = new Set(items.map((item) => String(item?.id ?? '')).filter(Boolean))
  const removed = []
  for (const id of [...flags]) {
    if (!alive.has(id)) { flags.delete(id); continue }
    const item = items.find((row) => String(row?.id) === id)
    if (String(item?.status) !== 'ended') continue
    try {
      await service.edit({ id, action: 'delete' })
      flags.delete(id)
      removed.push(id)
    } catch (error) {
      if (logger) logger.warn(`task-board: 自动删 ${id} 失败 ${String(error?.message ?? error)}`)
    }
  }
  writeAutoFlags(flags, logger)
  if (removed.length && logger) logger.info(`task-board: 跑完自动删掉 ${removed.length} 个 DSH 定时任务`)
  return { ok: true, removed }
}

function safeFileStem(name) {
  const stem = String(name).replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^-+|-+$/g, '')
  return (stem || 'task').slice(0, 60)
}

function defaultScript(name) {
  return [
    '# 由 DSH 定时任务面板创建。要改内容，直接改这个文件就行。',
    `# 建立时间：${new Date().toLocaleString('zh-CN', { timeZone: TIMEZONE })}`,
    '$ErrorActionPreference = "Stop"',
    `$log = Join-Path $env:TEMP "${safeFileStem(name)}.log"`,
    'function Note($text) {',
    '  $line = "{0} {1}" -f (Get-Date).ToString("yyyy-MM-dd HH:mm:ss"), $text',
    '  Add-Content -LiteralPath $log -Value $line -Encoding utf8',
    '}',
    '',
    'Note "=== start"',
    '# ↓↓↓ 在这里写你要定时做的事 ↓↓↓',
    '# 例：Note "hello"',
    'Note "=== end"',
    '',
  ].join('\r\n')
}

function normalizeNativeTiming(body) {
  const kind = String(body.kind || 'daily')
  if (kind === 'daily') {
    const time = String(body.time || '').trim()
    if (!/^\d{1,2}:\d{2}(:\d{2})?$/.test(time)) throw new Error('时间要写成 HH:mm 或 HH:mm:ss')
    const [hour, minute, second = '00'] = time.split(':')
    const clock = `${hour.padStart(2, '0')}:${minute}:${second.padStart(2, '0')}`
    return { kind: 'daily', daily: { time: clock, time_zone: TIMEZONE } }
  }
  if (kind === 'every') {
    const seconds = Number(body.everySeconds)
    if (!Number.isFinite(seconds) || seconds < 60) throw new Error('间隔至少 60 秒')
    return { kind: 'every', every_seconds: Math.round(seconds) }
  }
  if (kind === 'cron') {
    const expression = String(body.expression || '').trim()
    const fields = expression.split(/\s+/).filter(Boolean)
    if (fields.length !== 5) throw new Error('cron 表达式要五个字段：分 时 日 月 周')
    return { kind: 'cron', cron: { expression, time_zone: TIMEZONE } }
  }
  throw new Error(`不支持的定时类型：${kind}`)
}

export function apply(ctx, config) {
  const logger = ctx.logger
  void config

  // 内部定时任务（ctx.schedule）由 dsh-schedule 提供。cordis 里跨插件的服务
  // 必须声明 inject 才能取到，直接读 ctx.schedule 会拿到 undefined。
  ctx.inject(['schedule'], (scheduleCtx) => {
    try {
      scheduleRef = scheduleCtx.schedule
      scheduleCtx.effect(() => () => { scheduleRef = null })
      logger.info('task-board: schedule 服务已就绪')

      // 跑完自动删：任务到 ended（规则没有下一次了）就摘掉。面板关着也照跑，
      // 否则「勾了自动删」只在打开面板时才生效，等于没生效。
      void sweepAutoDelete(scheduleCtx, logger)
      const timer = setInterval(() => { void sweepAutoDelete(scheduleCtx, logger) }, AUTO_SWEEP_MS)
      if (typeof timer.unref === 'function') timer.unref()
      scheduleCtx.effect(() => () => clearInterval(timer))
    } catch (error) {
      logger.warn(`task-board: schedule 注入失败 ${String(error?.message ?? error)}`)
    }
  })

  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path: '/dsh-task-board/state.json',
      handler: async (req, res) => {
        if (rejectConnection(ctx, req, res)) return
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          send(res, 405, { ok: false, error: '只支持 GET' })
          return
        }
        try {
          // 先把「已经跑完、勾了自动删」的清掉，面板看到的就是清完的结果。
          try { await sweepAutoDelete(ctx, logger) } catch { /* 扫不动就照常返回列表 */ }
          const windows = await listWindows()
          const native = await listNative(ctx)
          send(res, 200, {
            ok: true,
            at: new Date().toISOString(),
            timeZone: TIMEZONE,
            windows: windows.map((row) => ({ ...row, autoDelete: scriptSelfDeletes(row.action) })),
            native,
            autoDelete: [...readAutoFlags(logger)],
          })
        } catch (error) {
          send(res, 500, { ok: false, error: String(error?.message ?? error) })
        }
      },
    }), 'task-board: state route')

    // 客户端半的自诊断通道：浏览器半加载/注册成功与否都往这里报一行，落进 REPORT_LOG。
    webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path: '/dsh-task-board/report.json',
      handler: async (req, res) => {
        if (rejectConnection(ctx, req, res)) return
        if (req.method !== 'POST') {
          send(res, 405, { ok: false, error: '只支持 POST' })
          return
        }
        try {
          const body = await readBody(req)
          const line = JSON.stringify({ ...body, receivedAt: new Date().toISOString() })
          mkdirSync(dirname(REPORT_LOG), { recursive: true })
          appendFileSync(REPORT_LOG, `${line}\n`, 'utf8')
          logger.info(`task-board: client report ${String(body?.event ?? 'unknown')}`)
          send(res, 200, { ok: true })
        } catch (error) {
          send(res, 500, { ok: false, error: String(error?.message ?? error) })
        }
      },
    }), 'task-board: report route')

    webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path: '/dsh-task-board/windows.json',
      handler: async (req, res) => {
        if (rejectConnection(ctx, req, res)) return
        if (req.method !== 'POST') {
          send(res, 405, { ok: false, error: '只支持 POST' })
          return
        }
        if (rejectWrite(req)) {
          send(res, 403, { ok: false, error: '只允许本机页面操作' })
          return
        }
        try {
          const body = await readBody(req)
          const op = String(body.op || '')
          if (!['run', 'enable', 'disable', 'delete', 'harden'].includes(op)) throw new Error(`不支持的操作：${op}`)
          const result = await runBoard('windows-op', { op, name: body.name, path: body.path })
          if (logger) logger.info(`task-board: Windows 计划任务 ${body.path}${body.name} → ${op}`)
          send(res, result?.ok === false ? 400 : 200, result ?? { ok: false, error: '空结果' })
        } catch (error) {
          send(res, 400, { ok: false, error: String(error?.message ?? error) })
        }
      },
    }), 'task-board: windows op route')

    webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path: '/dsh-task-board/windows-create.json',
      handler: async (req, res) => {
        if (rejectConnection(ctx, req, res)) return
        if (req.method !== 'POST') {
          send(res, 405, { ok: false, error: '只支持 POST' })
          return
        }
        if (rejectWrite(req)) {
          send(res, 403, { ok: false, error: '只允许本机页面操作' })
          return
        }
        try {
          const body = await readBody(req)
          const name = String(body.name || '').trim()
          if (!name) throw new Error('任务名不能为空')
          const kind = String(body.kind || 'once')
          /* 「跑完就删」对所有触发方式都成立：一次性任务跑完本来就没下一次；
             每天 / 每隔几分钟的任务勾上它就只有第一次会跑，跑完立刻消失。 */
          const deleteAfterRun = body.deleteAfterRun === true
          const taskPath = String(body.taskPath || '').trim() || '\\dsh-board\\'
          let script = String(body.script || '').trim() || defaultScript(name)
          if (deleteAfterRun) {
            /* 脚本尾巴追加自删：面板里不留废任务（面板新建时勾「任务完成后自动删除」）。 */
            const quotedName = name.replace(/'/g, "''")
            const quotedPath = taskPath.replace(/'/g, "''")
            script += [
              '',
              '# ↓ 勾了「任务完成后自动删除」：执行到这里就把本任务从计划任务里移除',
              '#   （每天 / 每隔几分钟的任务勾上它，等于只跑第一次）',
              'try {',
              `  Unregister-ScheduledTask -TaskName '${quotedName}' -TaskPath '${quotedPath}' -Confirm:$false -ErrorAction Stop`,
              '} catch { }',
            ].join('\r\n')
          }

          mkdirSync(SCRIPT_DIR, { recursive: true })
          const stem = safeFileStem(name)
          const scriptPath = join(SCRIPT_DIR, `${stem}.ps1`)
          /* 必须带 BOM：Windows PowerShell 5.1 见不到 BOM 就按 GBK 读，中文注释会把脚本读成乱码。 */
          const text = script.endsWith('\n') ? script : `${script}\r\n`
          writeFileSync(scriptPath, `\uFEFF${text}`, 'utf8')

          const request = {
            name,
            kind,
            scriptPath,
            description: String(body.description || '由 DSH 定时任务面板创建'),
            hidden: body.hidden !== false,
          }
          if (kind === 'once') request.at = String(body.at || '')
          if (kind === 'daily') request.time = String(body.time || '')
          if (kind === 'every') request.everyMinutes = Number(body.everyMinutes || 0)

          const result = await runBoard('windows-create', request)
          if (logger) logger.info(`task-board: 新建 Windows 计划任务 ${name}（${kind}，hidden=${request.hidden}，脚本 ${scriptPath}）`)
          send(res, result?.ok === false ? 400 : 200, { ...(result ?? {}), scriptPath })
        } catch (error) {
          send(res, 400, { ok: false, error: String(error?.message ?? error) })
        }
      },
    }), 'task-board: windows create route')

    webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path: '/dsh-task-board/native.json',
      handler: async (req, res) => {
        if (rejectConnection(ctx, req, res)) return
        if (req.method !== 'POST') {
          send(res, 405, { ok: false, error: '只支持 POST' })
          return
        }
        if (rejectWrite(req)) {
          send(res, 403, { ok: false, error: '只允许本机页面操作' })
          return
        }
        const service = scheduleService(ctx)
        if (!service) {
          send(res, 400, { ok: false, error: 'schedule 服务没有挂上' })
          return
        }
        try {
          const body = await readBody(req)
          const id = String(body.id || '')
          if (!id) throw new Error('缺少任务 id')
          const op = String(body.op || '')
          let result
          if (op === 'run') result = await service.run({ id })
          else if (op === 'pause') result = await service.edit({ id, action: 'update', patch: { active: false } })
          else if (op === 'resume') result = await service.edit({ id, action: 'update', patch: { active: true } })
          else if (op === 'delete') result = await service.edit({ id, action: 'delete' })
          else throw new Error(`不支持的操作：${op}`)
          send(res, 200, { ok: true, result })
        } catch (error) {
          send(res, 400, { ok: false, error: String(error?.message ?? error) })
        }
      },
    }), 'task-board: native op route')

    webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path: '/dsh-task-board/native-create.json',
      handler: async (req, res) => {
        if (rejectConnection(ctx, req, res)) return
        if (req.method !== 'POST') {
          send(res, 405, { ok: false, error: '只支持 POST' })
          return
        }
        if (rejectWrite(req)) {
          send(res, 403, { ok: false, error: '只允许本机页面操作' })
          return
        }
        const service = scheduleService(ctx)
        if (!service) {
          send(res, 400, { ok: false, error: 'schedule 服务没有挂上' })
          return
        }
        try {
          const body = await readBody(req)
          const title = String(body.title || '').trim()
          const prompt = String(body.prompt || '').trim()
          if (!title) throw new Error('标题不能为空')
          if (!prompt) throw new Error('提示词不能为空')
          const timing = normalizeNativeTiming(body)
          const created = await service.create({ title, prompt, timing })
          send(res, 200, { ok: true, result: created })
        } catch (error) {
          send(res, 400, { ok: false, error: String(error?.message ?? error) })
        }
      },
    }), 'task-board: native create route')

    // 「任务完成后自动删除」的标记（DSH 内部任务）。schedule 服务不接受自定义字段，
    // 所以勾没勾记在自己这份清单里，由 sweepAutoDelete 在任务到 ended 时摘掉它。
    webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path: '/dsh-task-board/auto.json',
      handler: async (req, res) => {
        if (rejectConnection(ctx, req, res)) return
        if (req.method !== 'POST') {
          send(res, 405, { ok: false, error: '只支持 POST' })
          return
        }
        if (rejectWrite(req)) {
          send(res, 403, { ok: false, error: '只允许本机页面操作' })
          return
        }
        try {
          const body = await readBody(req)
          const id = String(body.id || '').trim()
          if (!id) throw new Error('缺少任务 id')
          const on = body.autoDelete !== false
          const flags = setAutoFlag(id, on, logger)
          if (logger) logger.info(`task-board: 任务 ${id} 跑完自动删 = ${on}`)
          send(res, 200, { ok: true, autoDelete: [...flags] })
        } catch (error) {
          send(res, 400, { ok: false, error: String(error?.message ?? error) })
        }
      },
    }), 'task-board: auto delete flag route')

    // 诊断用：把「宿主眼里的客户端模块图」摊开，确认本插件的 bundle 到底进没进图、URL 长什么样。
    webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path: '/dsh-task-board/graph.json',
      handler: async (req, res) => {
        if (rejectConnection(ctx, req, res)) return
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          send(res, 405, { ok: false, error: '只支持 GET' })
          return
        }
        const service = (typeof ctx.get === 'function' ? ctx.get('clientModules') : undefined) ?? ctx.clientModules
        if (!service) {
          send(res, 503, { ok: false, error: 'clientModules 服务没有挂上' })
          return
        }
        try {
          const graph = typeof service.graph === 'function' ? service.graph() : undefined
          const table = service.table instanceof Map ? service.table : new Map()
          const records = [...table.entries()].map(([id, record]) => ({
            id,
            rev: record?.entry?.rev ?? null,
            clientPath: record?.meta?.clientPath ?? (typeof service.clientPath === 'function' ? service.clientPath(id) : null),
          }))
          send(res, 200, {
            ok: true,
            self: records.find((row) => row.id === '@local/dsh-task-board') ?? null,
            records,
            batches: Array.isArray(graph?.batches) ? graph.batches.map((b) => ({ phase: b.phase, url: b.url })) : null,
            release: service.release ?? null,
          })
        } catch (error) {
          send(res, 500, { ok: false, error: String(error?.message ?? error) })
        }
      },
    }), 'task-board: graph route')

    if (logger) logger.info('task-board: 已挂上 /dsh-task-board/*（Windows 计划任务 + DSH 定时任务）')
  })
}