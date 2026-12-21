/**
 * 阿里云费用与成本 OpenAPI（BssOpenApi 2017-12-14）客户端。
 *
 * 只做两件事，都走官方 RPC 签名（SignatureVersion 1.0 / HMAC-SHA1）：
 *   - QueryAccountBalance：账户可用余额、现金余额、信控额度；
 *   - QueryCashCoupons  ：代金券（含学生 300 元券）的面额、余额、状态、到期时间。
 *
 * 没有引入 SDK：签名就三段（规范化查询串 → StringToSign → HMAC-SHA1），
 * 用 node:crypto 手撸比裹一层依赖稳。拿不到 AccessKey 时这里只报错，
 * 由调用方决定退回手动记账。
 */

import { createHmac, randomUUID } from 'node:crypto'

/** 国内站 / 国际站的 BSS 接入点。 */
export const ENDPOINTS = {
  cn: 'https://business.aliyuncs.com',
  intl: 'https://business.ap-southeast-1.aliyuncs.com',
}

/** BssOpenApi 的版本号，两个 Action 共用。 */
export const API_VERSION = '2017-12-14'

/**
 * 阿里云要求的那套百分号编码：encodeURIComponent 再把 + * %7E 换掉。
 * @param {unknown} value - 原值。
 */
export function percentEncode(value) {
  return encodeURIComponent(String(value))
    .replace(/\+/g, '%20')
    .replace(/\*/g, '%2A')
    .replace(/%7E/g, '~')
}

/**
 * 计算签名：`base64(HMAC-SHA1(secret + "&", "GET&%2F&" + 规范化查询串))`。
 * @param {{ params: Record<string, unknown>, secret: string, method?: string }} input - 参数与密钥。
 * @returns {string} 签名。
 */
export function signParams({ params, secret, method = 'GET' }) {
  const canonical = Object.keys(params)
    .sort()
    .map((key) => `${percentEncode(key)}=${percentEncode(params[key])}`)
    .join('&')
  const stringToSign = `${method}&${percentEncode('/')}&${percentEncode(canonical)}`
  return createHmac('sha1', `${secret}&`).update(stringToSign, 'utf8').digest('base64')
}

/** ISO8601 UTC，秒级精度（阿里云只认到秒）。 */
function timestampOf(date) {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z')
}

/**
 * 组装带签名的查询串。
 * @param {{ action: string, accessKeyId: string, accessKeySecret: string, params?: Record<string, unknown>, now?: Date, nonce?: string }} input - 动作与密钥。
 * @returns {string} 可直接拼到 `?` 后面的查询串。
 */
export function signedQuery({ action, accessKeyId, accessKeySecret, params = {}, now = new Date(), nonce = randomUUID() }) {
  const all = {
    AccessKeyId: accessKeyId,
    Action: action,
    Format: 'JSON',
    SignatureMethod: 'HMAC-SHA1',
    SignatureNonce: nonce,
    SignatureVersion: '1.0',
    Timestamp: timestampOf(now),
    Version: API_VERSION,
    ...params,
  }
  const signature = signParams({ params: all, secret: accessKeySecret })
  const signed = { ...all, Signature: signature }
  return Object.keys(signed)
    .sort()
    .map((key) => `${percentEncode(key)}=${percentEncode(signed[key])}`)
    .join('&')
}

/** 把阿里云的错误体翻成人话。 */
function describeError(status, text) {
  let code = ''
  let message = ''
  try {
    const parsed = JSON.parse(text)
    code = typeof parsed.Code === 'string' ? parsed.Code : ''
    message = typeof parsed.Message === 'string' ? parsed.Message : ''
  } catch {
    // 不是 JSON 就只用截断的原文。
  }
  const detail = [code, message].filter((part) => part !== '').join(': ')
  const tail = detail !== '' ? detail : text.trim().slice(0, 160)
  if (status === 401 || status === 403) return `阿里云拒绝了这组 AccessKey（${String(status)}${tail === '' ? '' : ` ${tail}`}），请确认是主账号或已授权 AliyunBSSReadOnlyAccess 的 RAM 用户`
  return `阿里云接口返回 HTTP ${String(status)}${tail === '' ? '' : `：${tail}`}`
}

/**
 * 调一个 BssOpenApi 动作。
 * @param {{ action: string, params?: Record<string, unknown>, accessKeyId: string, accessKeySecret: string, endpoint?: 'cn' | 'intl' | string, timeoutMs?: number, fetchImpl?: typeof fetch }} input - 请求参数。
 * @returns {Promise<any>} 解析后的响应体。
 */
export async function callBss({ action, params = {}, accessKeyId, accessKeySecret, endpoint = 'cn', timeoutMs = 15_000, fetchImpl }) {
  const key = typeof accessKeyId === 'string' ? accessKeyId.trim() : ''
  const secret = typeof accessKeySecret === 'string' ? accessKeySecret.trim() : ''
  if (key === '' || secret === '') throw new Error('还没配置阿里云 AccessKey')
  const base = ENDPOINTS[endpoint] ?? (String(endpoint).startsWith('http') ? String(endpoint).replace(/\/+$/, '') : ENDPOINTS.cn)
  const query = signedQuery({ action, accessKeyId: key, accessKeySecret: secret, params })
  const doFetch = typeof fetchImpl === 'function' ? fetchImpl : globalThis.fetch
  if (typeof doFetch !== 'function') throw new Error('当前运行时没有 fetch')
  const signal = typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined
  let response
  try {
    response = await doFetch(`${base}/?${query}`, { method: 'GET', headers: { accept: 'application/json' }, signal })
  } catch (error) {
    const reason = error?.name === 'TimeoutError' ? `超时（${String(timeoutMs)}ms）` : String(error?.message ?? error)
    throw new Error(`连不上阿里云接口：${reason}`)
  }
  const text = await response.text()
  if (!response.ok) throw new Error(describeError(response.status, text))
  let json
  try {
    json = JSON.parse(text)
  } catch {
    throw new Error('阿里云接口返回的不是 JSON')
  }
  if (json !== null && typeof json === 'object' && json.Success === false) {
    throw new Error(describeError(200, text))
  }
  return json
}

/** 阿里云的时间串（2018-08-02T15:15:50Z）→ 时间戳；不合法返回 null。 */
export function parseAliyunTime(value) {
  if (typeof value !== 'string' || value.trim() === '') return null
  const stamp = Date.parse(value)
  return Number.isFinite(stamp) ? stamp : null
}

/**
 * 取字段：RPC 的原始 JSON 是 PascalCase（`AvailableAmount`），SDK 才是 camelCase。
 * 两种都认，省得以后换调用方式又要改一遍。
 */
function field(source, name) {
  if (source === null || typeof source !== 'object') return undefined
  if (name in source) return source[name]
  const pascal = name.charAt(0).toUpperCase() + name.slice(1)
  return source[pascal]
}

/** 券状态翻成面板上的三种：可用 / 过期 / 作废。 */
export function couponState(status) {
  const text = String(status ?? '').trim().toLowerCase()
  if (text === 'available') return 'available'
  if (text === 'expired') return 'expired'
  if (text === 'cancelled' || text === 'canceled') return 'cancelled'
  return text === '' ? 'unknown' : text
}

/**
 * 把 QueryCashCoupons 的响应压成面板能直接用的数组。
 * @param {unknown} json - 响应体。
 * @param {number} now - 当前时间戳。
 * @returns {Array<object>} 券列表，按「面额大、到期近」排前面。
 */
export function normalizeCoupons(json, now = Date.now()) {
  const data = field(json, 'data') ?? json
  const list = field(data, 'cashCoupon') ?? field(data, 'cashCoupons')
  if (!Array.isArray(list)) return []
  const coupons = list
    .filter((item) => item !== null && typeof item === 'object')
    .map((item) => {
      const expiresAt = parseAliyunTime(field(item, 'expiryTime'))
      const daysLeft = expiresAt === null ? null : Math.max(0, Math.ceil((expiresAt - now) / 86_400_000))
      const nominal = Number(field(item, 'nominalValue'))
      const balance = Number(field(item, 'balance'))
      const description = field(item, 'description')
      const products = field(item, 'applicableProducts')
      const id = field(item, 'cashCouponId')
      const no = field(item, 'cashCouponNo')
      return {
        id: id === undefined || id === null ? null : Number(id),
        no: typeof no === 'string' ? no : '',
        amount: Number.isFinite(nominal) && nominal > 0 ? nominal : 0,
        balance: Number.isFinite(balance) && balance > 0 ? balance : 0,
        state: couponState(field(item, 'status')),
        effectiveAt: parseAliyunTime(field(item, 'effectiveTime')),
        expiresAt,
        daysLeft,
        note: typeof description === 'string' ? description : '',
        products: typeof products === 'string' ? products : '',
      }
    })
  const rank = (coupon) => (coupon.state === 'available' ? 0 : coupon.state === 'expired' ? 1 : 2)
  return coupons.sort((a, b) => rank(a) - rank(b) || b.amount - a.amount || (a.expiresAt ?? Infinity) - (b.expiresAt ?? Infinity))
}

/**
 * 挑出面板上要显示的那张券：优先可用的大额券（学生券就是 300 那张）。
 * @param {Array<object>} coupons - normalizeCoupons 的结果。
 * @param {number} amount - 学生券面额，用来优先匹配。
 * @returns {object | null} 命中的券。
 */
export function pickCoupon(coupons, amount = 300) {
  const available = coupons.filter((coupon) => coupon.state === 'available' && coupon.balance > 0)
  if (available.length === 0) {
    const anyAvailable = coupons.filter((coupon) => coupon.state === 'available')
    return anyAvailable[0] ?? coupons[0] ?? null
  }
  const student = available.filter((coupon) => Math.abs(coupon.amount - amount) < 0.005)
  const pool = student.length > 0 ? student : available
  return [...pool].sort((a, b) => (a.expiresAt ?? Infinity) - (b.expiresAt ?? Infinity))[0]
}

/**
 * 一次拉齐「钱 + 券」：先查余额再查券，任一失败都不影响另一个。
 * @param {{ accessKeyId: string, accessKeySecret: string, endpoint?: string, timeoutMs?: number, fetchImpl?: typeof fetch, now?: number }} input - 请求参数。
 * @returns {Promise<{ cash: object | null, coupons: object[], coupon: object | null, errors: string[], at: number }>}
 */
export async function fetchAliyun({ accessKeyId, accessKeySecret, endpoint = 'cn', timeoutMs = 15_000, fetchImpl, now = Date.now() }) {
  const errors = []
  let cash = null
  let coupons = []
  try {
    const json = await callBss({ action: 'QueryAccountBalance', accessKeyId, accessKeySecret, endpoint, timeoutMs, fetchImpl })
    const data = field(json, 'data') ?? {}
    const text = (name, fallback = '') => {
      const value = field(data, name)
      return typeof value === 'string' ? value : fallback
    }
    cash = {
      available: text('availableAmount'),
      cash: text('availableCashAmount'),
      credit: text('creditAmount'),
      mybankCredit: text('mybankCreditAmount'),
      currency: text('currency').trim() === '' ? 'CNY' : text('currency').trim().toUpperCase(),
    }
  } catch (error) {
    errors.push(String(error?.message ?? error))
  }
  try {
    const json = await callBss({ action: 'QueryCashCoupons', accessKeyId, accessKeySecret, endpoint, timeoutMs, fetchImpl })
    coupons = normalizeCoupons(json, now)
  } catch (error) {
    errors.push(String(error?.message ?? error))
  }
  return { cash, coupons, coupon: pickCoupon(coupons), errors, at: now }
}