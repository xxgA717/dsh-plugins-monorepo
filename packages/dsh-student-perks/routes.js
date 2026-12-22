/**
 * 面板接口：八个同源端点，由浏览器里的客户端半调用。
 *
 *   GET  /dsh-student-perks/state.json     读快照（券视图 + 余额缓存）
 *   POST /dsh-student-perks/refresh.json   强制刷新余额
 *   POST /dsh-student-perks/deepseek.json  存/清 API Key、改 baseUrl（可顺带刷新）
 *   POST /dsh-student-perks/aliyun.json    改手动券状态（已领取 / 有效期 / 面额 / 链接）
 *   POST /dsh-student-perks/antmass.json   存/清蚂蚁 mass 控制台 Cookie（可顺带刷新）
 *   POST /dsh-student-perks/antmass-login.json  开始 / 取消一键登录，或读最新快照
 *   POST /dsh-student-perks/antmass-usage.json  存/清官方 OpenAPI 服务账号 AK/SK 与 API Key ID（可刷新用量）
 *   POST /dsh-student-perks/prefs.json     改余额显示开关（DeepSeek / 阿里云 / 蚂蚁 mass）
 *
 * 写栅栏同 dsh-task-mail-notifier：只有回环 Host 能写。读不设限，但快照里不含明文 Key。
 */

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
}
const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
// 控制台 Cookie 上限 32 KiB，请求体留出 JSON 包装余量。
const BODY_LIMIT = 40 * 1024

/** 判断一个主机名是否回环。 */
function isLoopback(hostname) {
  const host = String(hostname ?? '').toLowerCase().replace(/^\[|\]$/g, '')
  return host === 'localhost' || host === '::1' || host === '0:0:0:0:0:0:0:1' || host.startsWith('127.')
}

/** 写栅栏：非回环 Host 的写请求一律 403。 */
function rejectWrite(req) {
  if (!WRITE_METHODS.has(String(req?.method ?? 'GET').toUpperCase())) return false
  try {
    const url = new URL(`http://${String(req?.headers?.host ?? '')}`)
    return !isLoopback(url.hostname)
  } catch {
    return true
  }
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

/** 读请求体，超限抛错。 */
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

/**
 * 读完 body 并解析成对象；空 body 当 {}。
 * @param {any} req - 请求。
 */
async function readJson(req) {
  const text = await readBody(req)
  if (text.trim() === '') return {}
  const parsed = JSON.parse(text)
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('body 需要 JSON 对象')
  return parsed
}

/**
 * 注册八个端点。
 * @param {any} webCtx - `ctx.inject(['webServer'], …)` 的子上下文。
 * @param {ReturnType<import('./index.js').createHost>} host - 宿主对象。
 * @returns {Array<() => void>} 八个清理函数（webCtx.effect 也会自己记账）。
 */
export function registerRoutes(webCtx, host) {
  const disposers = []

  const mount = (method, path, handle) => {
    disposers.push(webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path,
      handler: async (req, res) => {
        if (rejectConnection(webCtx, req, res)) return
        if (rejectWrite(req)) { send(res, 403, { ok: false, error: 'forbidden' }); return }
        const actual = String(req.method ?? 'GET').toUpperCase()
        if (method === 'GET' ? actual !== 'GET' : actual === 'GET') {
          send(res, 405, { ok: false, error: `use ${method}` })
          return
        }
        try {
          await handle(req, res)
        } catch (error) {
          const message = String(error?.message ?? error)
          if (error instanceof SyntaxError) { send(res, 400, { ok: false, error: 'body 不是合法 JSON' }); return }
          send(res, 400, { ok: false, error: message })
        }
      },
    })))
  }

  mount('GET', '/dsh-student-perks/state.json', async (_req, res) => {
    send(res, 200, host.snapshot())
  })

  mount('POST', '/dsh-student-perks/refresh.json', async (req, res) => {
    await readJson(req)
    send(res, 200, await host.refresh({ force: true }))
  })

  mount('POST', '/dsh-student-perks/deepseek.json', async (req, res) => {
    const body = await readJson(req)
    const patch = {}
    if ('apiKey' in body) patch.apiKey = body.apiKey
    if ('baseUrl' in body) patch.baseUrl = body.baseUrl
    if (Object.keys(patch).length > 0) await host.setDeepseek(patch)
    const shouldRefresh = body.refresh !== false
    const snapshot = shouldRefresh ? await host.refresh({ force: true }) : host.snapshot()
    send(res, 200, snapshot)
  })

  mount('POST', '/dsh-student-perks/aliyun.json', async (req, res) => {
    const body = await readJson(req)
    const snapshot = await host.setAliyun(body)
    if (body.refresh === true) {
      send(res, 200, await host.refresh({ force: true }))
      return
    }
    send(res, 200, snapshot)
  })

  mount('POST', '/dsh-student-perks/antmass.json', async (req, res) => {
    const body = await readJson(req)
    const patch = {}
    if ('cookie' in body) patch.cookie = body.cookie
    if (Object.keys(patch).length > 0) await host.setAntmass(patch)
    if (body.refresh === true) {
      send(res, 200, await host.refresh({ force: true }))
      return
    }
    send(res, 200, host.snapshot())
  })

  mount('POST', '/dsh-student-perks/antmass-login.json', async (req, res) => {
    const body = await readJson(req)
    const action = typeof body.action === 'string' ? body.action : 'status'
    if (action === 'start') {
      send(res, 200, await host.startAntLogin())
      return
    }
    if (action === 'cancel') {
      send(res, 200, await host.cancelAntLogin())
      return
    }
    if (action === 'status') {
      send(res, 200, host.snapshot())
      return
    }
    throw new Error('action 需要 start、cancel 或 status')
  })

  mount('POST', '/dsh-student-perks/antmass-usage.json', async (req, res) => {
    const body = await readJson(req)
    const patch = {}
    for (const field of ['accessKeyId', 'accessKeySecret', 'tokenIds']) {
      if (field in body) patch[field] = body[field]
    }
    if (Object.keys(patch).length > 0) await host.setAntUsage(patch)
    if (body.refresh === true) {
      send(res, 200, await host.refresh({ force: true }))
      return
    }
    send(res, 200, host.snapshot())
  })

  mount('POST', '/dsh-student-perks/prefs.json', async (req, res) => {
    const body = await readJson(req)
    const patch = {}
    if ('balances' in body) patch.balances = body.balances
    send(res, 200, await host.setPrefs(patch))
  })

  return disposers
}
