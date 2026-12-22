/**
 * 蚂蚁 mass（AntDigital Token Plan）积分余额。
 *
 * 这里只负责「拿控制台会话 Cookie 换积分」这一件事，不读写状态文件：
 *   1. GET /onexapi/common/spi/userInfo                 -> tenantId
 *   2. GET /api/v1/tenants/{tenantId}/credit/plan/overview -> 剩余 / 已用 / 总额
 *   3. GET .../credit/plan/packages、/balance            -> 最早到期与按量余额（有就带上）
 *
 * 控制台没有给 OpenAPI Key 用的积分接口；浏览器登录态（Cookie）是唯一凭据。
 * 参考实现：dsh-antdigital-credits（MIT）的接口与口径，合并进学生权益插件。
 */

export const ANTMASS_BASE_URL = 'https://maas.antdigital.com'
export const ANTDIGITAL_CONSOLE_LOGIN_URL = `${ANTMASS_BASE_URL}/console`
export const ANTDIGITAL_CONSOLE_COOKIE_REF = 'ANTDIGITAL_CONSOLE_COOKIE'
export const DEFAULT_ANT_PLAN = 'Token Plan for Agent'

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

/**
 * 把各种粘贴形式归一成 Cookie 请求头的值：
 * 原始 `a=1; b=2`、DevTools 复制出来的 `cookie: ...`、cURL 的 `-H 'cookie: ...'` / `-b '...'`、
 * 以及 JSON 里的 `"cookie": "..."`。空值返回 ''。
 * @param {unknown} value - 用户粘贴的内容。
 * @returns {string} 可放进 cookie 请求头的值。
 */
export function normalizeAntCookie(value) {
  if (typeof value !== 'string') return ''
  let raw = value.replace(/\r\n?/g, '\n').trim()
  if (raw === '') return ''
  if (/^cookie\s*:/i.test(raw)) {
    raw = raw.replace(/^cookie\s*:\s*/i, '').replace(/\n\s*cookie\s*:\s*/gi, ' ')
  }
  let match = /(?:^|\s)(?:-H|--header)\s+(['"])cookie\s*:\s*([\s\S]*?)\1/i.exec(raw)
  if (match !== null) {
    raw = match[2]
  } else {
    match = /(?:^|\s)(?:-b|--cookie)\s+(['"])([\s\S]*?)\1/i.exec(raw)
    if (match !== null) {
      raw = match[2]
    } else {
        match = /["']cookie["']\s*[:=]\s*["']([\s\S]*?)["']/i.exec(raw)
      if (match !== null) {
        raw = match[1]
      } else {
        match = /(?:^|\n)\s*cookie\s*:\s*([^\n]+)/i.exec(raw)
        if (match !== null) raw = match[1]
      }
    }
  }
  raw = raw.trim()
  if (/^cookie\s*:/i.test(raw)) raw = raw.replace(/\n\s*(?:cookie\s*:\s*)?/gi, ' ')
  raw = raw.replace(/^cookie\s*:\s*/i, '')
  return raw.replace(/\s+/g, ' ').trim()
}

/**
 * 给界面看的提示：只说存了几项，不把任何 Cookie 值回传给浏览器。
 * @param {unknown} value - Cookie 值。
 * @returns {string} 提示文本，未配置为空串。
 */
export function antCookieHint(value) {
  const cookie = normalizeAntCookie(value)
  if (cookie === '') return ''
  const count = cookie.split(';').map((item) => item.trim()).filter((item) => item !== '').length
  return count > 0 ? `已保存 ${String(count)} 项` : ''
}

/** 接口里的数值可能是 number 或纯数字字符串；其它一律当没有。 */
export function numberOrNull(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value.trim())) {
    const parsed = Number(value.trim())
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

/** 在账号信息里递归找 tenantId（不同租户字段层级不一样）。 */
export function findTenantId(json) {
  const seen = new Set()
  const walk = (value, depth) => {
    if (depth > 8 || value === null || typeof value !== 'object') return ''
    if (seen.has(value)) return ''
    seen.add(value)
    if (Array.isArray(value)) {
      for (const item of value) {
        const found = walk(item, depth + 1)
        if (found !== '') return found
      }
      return ''
    }
    for (const [key, entry] of Object.entries(value)) {
      if (/^tenantid$/i.test(key) && (typeof entry === 'string' || typeof entry === 'number')) {
        const id = String(entry).trim()
        if (id !== '' && id !== '0') return id
      }
    }
    for (const entry of Object.values(value)) {
      const found = walk(entry, depth + 1)
      if (found !== '') return found
    }
    return ''
  }
  return walk(json, 0)
}

/** 控制台登录态失效的几种返回。 */
export function sessionInvalid(result) {
  if (result.status === 401 || result.status === 403) return true
  const body = result.body
  if (body !== null && typeof body === 'object' && body.success === false) {
    if (Number(body.errorCode) === 10002) return true
    if (typeof body.errorMsg === 'string' && /^forbidden$/i.test(body.errorMsg.trim())) return true
    if (typeof body.errorDetail === 'string' && /verifyUserSession failed/i.test(body.errorDetail)) return true
  }
  return false
}

/** GET 一个控制台接口；非 2xx 也返回 status，不在这里抛业务错误。 */
export async function consoleGet(path, cookie, { fetchImpl, timeoutMs = 15_000, baseUrl = ANTMASS_BASE_URL } = {}) {
  const doFetch = typeof fetchImpl === 'function' ? fetchImpl : globalThis.fetch
  if (typeof doFetch !== 'function') throw new Error('当前运行时没有 fetch')
  const base = String(baseUrl || ANTMASS_BASE_URL).replace(/\/+$/, '')
  const signal = typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined
  const response = await doFetch(`${base}${path}`, {
    method: 'GET',
    headers: {
      accept: 'application/json',
      cookie,
      referer: `${base}/`,
      'user-agent': USER_AGENT,
    },
    signal,
  })
  let body = null
  try {
    const text = await response.text()
    if (text.trim() !== '') body = JSON.parse(text)
  } catch {
    body = null
  }
  return { status: response.status, ok: response.ok, body }
}

/**
 * 验一下 Cookie 是不是有效控制台会话；有效时顺手带回 tenantId。
 * @param {string} cookie - Cookie 值。
 * @returns {Promise<{ ok: boolean, tenantId?: string, code?: string, status?: number }>}
 */
export async function probeAntCookie(cookie, options = {}) {
  const normalized = normalizeAntCookie(cookie)
  if (normalized === '') return { ok: false, code: 'empty' }
  let user
  try {
    user = await consoleGet('/onexapi/common/spi/userInfo', normalized, options)
  } catch {
    return { ok: false, code: 'network' }
  }
  if (sessionInvalid(user)) return { ok: false, code: 'cookie-invalid' }
  if (!user.ok) return { ok: false, code: 'console-error', status: user.status }
  const tenantId = findTenantId(user.body)
  if (tenantId === '') return { ok: false, code: 'no-tenant' }
  return { ok: true, tenantId }
}

function packagesArray(body) {
  const data = body !== null && typeof body === 'object' ? body.data : undefined
  if (Array.isArray(data)) return data
  if (data !== null && typeof data === 'object') {
    for (const key of ['list', 'records', 'packages']) {
      if (Array.isArray(data[key])) return data[key]
    }
  }
  if (Array.isArray(body)) return body
  return []
}

/** 时间字段可能是秒 / 毫秒时间戳或 ISO 字符串。 */
export function parseAntTime(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return null
    return value < 1e11 ? value * 1000 : value
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const ms = Date.parse(value.trim())
    return Number.isFinite(ms) ? ms : null
  }
  return null
}

/** Token 包里最早到期的那个时间（只算还有剩余的包）。 */
export function earliestAntExpiry(packages, data, now = Date.now()) {
  let best = null
  const consider = (ms) => {
    if (ms !== null && (best === null || ms < best)) best = ms
  }
  for (const entry of packagesArray(packages)) {
    if (entry === null || typeof entry !== 'object') continue
    const remaining = numberOrNull(entry.remainingCredit)
    const at = parseAntTime(entry.expireTime)
    if (remaining !== null && remaining > 0 && at !== null) consider(at)
  }
  if (best !== null) return new Date(best).toISOString()
  const active = data !== null && typeof data === 'object' && Array.isArray(data.activePackages) ? data.activePackages : []
  for (const entry of active) {
    if (entry === null || typeof entry !== 'object') continue
    const remaining = numberOrNull(entry.remainingCredit)
    const days = numberOrNull(entry.expireDays)
    if (remaining !== null && remaining > 0 && days !== null && days > 0) consider(now + days * 86_400_000)
  }
  if (best !== null) return new Date(best).toISOString()
  const days = data !== null && typeof data === 'object' ? numberOrNull(data.nearestExpireDays) : null
  if (days !== null && days > 0) return new Date(now + days * 86_400_000).toISOString()
  return undefined
}

/** `/balance` 的按量余额：156 / 空 = CNY，840 = USD，其余原样带币种。 */
export function formatAntBalance(balanceBody) {
  const data = balanceBody !== null && typeof balanceBody === 'object' ? balanceBody.data : undefined
  if (data === null || typeof data !== 'object') return undefined
  const amount = numberOrNull(data.balance)
  if (amount === null) return undefined
  const code = data.currencyValue === undefined || data.currencyValue === null ? '' : String(data.currencyValue).trim()
  if (code === '' || code === '156') return { amount, text: `¥${amount.toFixed(2)}`, currency: 'CNY' }
  if (code === '840') return { amount, text: `$${amount.toFixed(2)}`, currency: 'USD' }
  return { amount, text: `${amount.toFixed(2)} ${code}`, currency: code }
}

/**
 * 把 overview / packages / balance 三份响应压成界面用的结构。
 * overview 至少要有三项额度里的两项，缺的一项按 总额 = 已用 + 剩余 补齐。
 * @param {{ overview: any, packages?: any, balance?: any, now?: number }} input
 */
export function summarizeAntCredits({ overview, packages = null, balance = null, now = Date.now() }) {
  const data = overview !== null && typeof overview === 'object' ? overview.data : undefined
  if (data === null || typeof data !== 'object') throw new Error('蚂蚁 mass 额度接口返回格式异常')
  let remaining = numberOrNull(data.totalRemainingCredit)
  let consumed = numberOrNull(data.totalConsumedCredit)
  let total = numberOrNull(data.totalCredit)
  if (consumed === null && total !== null && remaining !== null) consumed = total - remaining
  if (total === null && consumed !== null && remaining !== null) total = consumed + remaining
  if (remaining === null && total !== null && consumed !== null) remaining = total - consumed
  if (remaining === null || total === null || consumed === null) {
    throw new Error('蚂蚁 mass 额度接口缺少额度数值')
  }
  const credits = { remaining, total, consumed }
  if (total > 0) credits.usedPercent = Math.max(0, Math.round((consumed / total) * 1000) / 10)
  const expiresAt = earliestAntExpiry(packages, data, now)
  if (expiresAt !== undefined) credits.expiresAt = expiresAt
  let plan = DEFAULT_ANT_PLAN
  if (Array.isArray(data.activePackages) && data.activePackages.length > 0) {
    const first = data.activePackages[0]
    if (first !== null && typeof first === 'object' && typeof first.packageDisplayName === 'string' && first.packageDisplayName.trim() !== '') {
      plan = first.packageDisplayName.trim()
    }
  }
  const result = { plan, credits }
  const balanceInfo = formatAntBalance(balance)
  if (balanceInfo !== undefined) result.balance = balanceInfo
  return result
}

/**
 * 查一次蚂蚁 mass 积分。网络错误、登录失效、格式异常都抛 Error（文案给面板直接展示）。
 * @param {{ cookie: string, timeoutMs?: number, fetchImpl?: typeof fetch, baseUrl?: string }} input
 * @returns {Promise<{ plan: string, credits: { remaining: number, total: number, consumed: number, usedPercent?: number, expiresAt?: string }, balance?: { amount: number, text: string, currency: string } }>}
 */
export async function fetchAntCredits({ cookie, timeoutMs = 15_000, fetchImpl, baseUrl = ANTMASS_BASE_URL }) {
  const antError = (message, code) => Object.assign(new Error(message), { code })
  const normalized = normalizeAntCookie(cookie)
  if (normalized === '') throw antError('还没配置蚂蚁 mass 控制台 Cookie', 'empty')
  const options = { fetchImpl, timeoutMs, baseUrl }
  let user
  try {
    user = await consoleGet('/onexapi/common/spi/userInfo', normalized, options)
  } catch (error) {
    const reason = error?.name === 'TimeoutError' ? `超时（${timeoutMs}ms）` : String(error?.message ?? error)
    throw antError(`连不上蚂蚁 mass 控制台：${reason}`, error?.name === 'TimeoutError' ? 'timeout' : 'network')
  }
  if (sessionInvalid(user)) throw antError('蚂蚁 mass 控制台登录已失效，请重新登录或更换 Cookie', 'cookie-invalid')
  if (!user.ok) throw antError(`蚂蚁 mass 控制台返回 HTTP ${String(user.status)}`, 'http')
  const tenantId = findTenantId(user.body)
  if (tenantId === '') throw antError('蚂蚁 mass 控制台账号信息里没有 tenantId', 'no-tenant')

  const base = `/api/v1/tenants/${encodeURIComponent(tenantId)}`
  let overview
  try {
    overview = await consoleGet(`${base}/credit/plan/overview`, normalized, options)
  } catch (error) {
    const reason = error?.name === 'TimeoutError' ? `超时（${timeoutMs}ms）` : String(error?.message ?? error)
    throw antError(`连不上蚂蚁 mass 积分接口：${reason}`, error?.name === 'TimeoutError' ? 'timeout' : 'network')
  }
  if (sessionInvalid(overview)) throw antError('蚂蚁 mass 控制台登录已失效，请重新登录或更换 Cookie', 'cookie-invalid')
  if (!overview.ok) throw antError(`蚂蚁 mass 积分接口返回 HTTP ${String(overview.status)}`, 'http')

  // 到期时间、按量余额是附加信息：拿不到不影响主积分显示。
  const extras = await Promise.allSettled([
    consoleGet(`${base}/credit/plan/packages`, normalized, options),
    consoleGet(`${base}/balance`, normalized, options),
  ])
  const packages = extras[0].status === 'fulfilled' && extras[0].value.ok ? extras[0].value.body : null
  const balance = extras[1].status === 'fulfilled' && extras[1].value.ok ? extras[1].value.body : null
  try {
    return summarizeAntCredits({ overview: overview.body, packages, balance, now: Date.now() })
  } catch (error) {
    throw antError(String(error?.message ?? error), 'format')
  }
}
