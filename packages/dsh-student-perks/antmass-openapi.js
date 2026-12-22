/**
 * 蚂蚁数科开放平台：用服务账号 AK/SK 查询 API Key 的模型用量。
 *
 * 官方接口：antdigital.dtmaas.apikey.usage.query（OpenAPI 1.0，HmacSHA1）。
 * 这里只查用量，不碰 Cookie 积分接口。返回的 Token / 调用次数不是 Credits，
 * 金额、套餐余额和到期日仍以控制台为准。
 */

import { createHmac, randomBytes } from 'node:crypto'
import { ANTMASS_BASE_URL, consoleGet, probeAntCookie } from './antmass.js'

export const ANTDIGITAL_OPENAPI_GATEWAY = 'https://openapi.antdigital.com/gateway.do'
export const ANTDIGITAL_USAGE_METHOD = 'antdigital.dtmaas.apikey.usage.query'
export const ANTDIGITAL_KEY_ID_ENV = 'ANTDIGITAL_ACCESS_KEY_ID'
export const ANTDIGITAL_KEY_SECRET_ENV = 'ANTDIGITAL_ACCESS_KEY_SECRET'

const ALIGN_MS = 5 * 60_000
const DEFAULT_SPAN_MS = 24 * 60 * 60_000
const MAX_PAGE_SIZE = 10
const MAX_PAGES = 50

const pad2 = (value) => String(value).padStart(2, '0')

/** Java URLEncoder 风格编码，补上 encodeURIComponent 漏掉的 !'()*。 */
export function percentEncode(value) {
  return encodeURIComponent(String(value))
    .replace(/[!'()]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/\*/g, '%2A')
}

/** 阿里网关要求的 UTC 秒级时间：2026-12-22T14:00:00Z。 */
export function gatewayTime(timestamp) {
  const date = new Date(timestamp)
  return `${String(date.getUTCFullYear())}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`
    + `T${pad2(date.getUTCHours())}:${pad2(date.getUTCMinutes())}:${pad2(date.getUTCSeconds())}Z`
}

/** 用量接口接受带时区的 ISO 时间，这里统一用 UTC +00:00。 */
function usageTime(timestamp) {
  return new Date(timestamp).toISOString().replace(/\.\d{3}Z$/, '+00:00')
}

/**
 * 最近 24 小时，只取已经完整结束的 5 分钟区间。
 * @param {number} now - 当前毫秒时间戳。
 */
export function antUsageWindow(now = Date.now(), spanMs = DEFAULT_SPAN_MS) {
  const endMs = Math.floor((now - 1) / ALIGN_MS) * ALIGN_MS
  const startMs = endMs - spanMs
  return {
    startMs,
    endMs,
    periodStart: usageTime(startMs),
    periodEnd: usageTime(endMs),
  }
}

/** 对 query + body 的全部字段按名字排序后做 HmacSHA1。sign_type 必须一起签。 */
export function signAntRequest(params, accessKeySecret, hmac = createHmac) {
  const canonical = Object.fromEntries(
    Object.entries(params)
      .filter(([, value]) => value !== undefined && value !== null)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, value]) => [percentEncode(key), percentEncode(value)]),
  )
  const text = Object.entries(canonical).map(([key, value]) => `${key}=${value}`).join('&')
  return hmac('sha1', Buffer.from(String(accessKeySecret), 'utf8')).update(text, 'utf8').digest('base64')
}

function openApiError(message, code) {
  return Object.assign(new Error(message), { code })
}

function integerOrZero(value) {
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? Math.floor(number) : 0
}

function gatewayError(response, httpStatus) {
  const code = typeof response?.result_code === 'string' ? response.result_code : `HTTP_${String(httpStatus)}`
  const raw = typeof response?.result_msg === 'string' ? response.result_msg.trim() : ''
  if (/INVALID_SIGNATURE|INVALID_ACCESS_KEY|ACCESS_KEY.*(NOT|INVALID)/i.test(`${code} ${raw}`)) {
    return openApiError('蚂蚁数科 AK/SK 校验失败：请确认 AccessKey ID 与 Secret 成对、账号已启用且具备 DTMaaS 权限', 'invalid-credentials')
  }
  if (/API Key does not exist|API Key.*deleted/i.test(raw)) {
    return openApiError(`API Key 不存在或已删除：${raw}`, 'token-not-found')
  }
  const detail = raw === '' ? '' : `：${raw}`
  return openApiError(`蚂蚁数科开放平台调用失败（${code}）${detail}`, 'gateway')
}

function shapeUsage(raw) {
  return {
    modelId: typeof raw?.model_id === 'string' ? raw.model_id : '',
    callCount: integerOrZero(raw?.call_count),
    totalTokens: integerOrZero(raw?.total_tokens),
    inputTokens: integerOrZero(raw?.input_tokens),
    outputTokens: integerOrZero(raw?.output_tokens),
    cacheTokens: integerOrZero(raw?.cache_tokens),
  }
}

/**
 * 调一页官方用量接口。成功返回原始 response 里的用量行，失败抛带 code 的可读错误。
 * @param {object} input - AK/SK、tokenId、时间范围等；允许注入 fetch / 时间 / 随机数用于测试。
 */
export async function queryApiKeyUsage({
  accessKeyId,
  accessKeySecret,
  tokenId,
  startTime,
  endTime,
  pageNum = 1,
  pageSize = MAX_PAGE_SIZE,
  sortBy = 'callCount',
  sortOrder = 'desc',
  gatewayUrl = ANTDIGITAL_OPENAPI_GATEWAY,
  timeoutMs = 15_000,
  fetchImpl,
  now = Date.now(),
  requestId = randomBytes(16).toString('hex'),
}) {
  if (typeof accessKeyId !== 'string' || accessKeyId.trim() === '' || typeof accessKeySecret !== 'string' || accessKeySecret.trim() === '') {
    throw openApiError('缺少蚂蚁数科服务账号 AK/SK', 'missing-credentials')
  }
  if (typeof tokenId !== 'string' || tokenId.trim() === '') throw openApiError('缺少 API Key ID（token-…）', 'missing-token')
  const doFetch = typeof fetchImpl === 'function' ? fetchImpl : globalThis.fetch
  if (typeof doFetch !== 'function') throw openApiError('当前运行时没有 fetch', 'network')

  const query = {
    method: ANTDIGITAL_USAGE_METHOD,
    version: '1.0',
    sign_type: 'HmacSHA1',
    req_time: gatewayTime(now),
    req_msg_id: requestId,
    access_key: accessKeyId.trim(),
    base_sdk_version: 'TeaSDK-2.0',
    sdk_version: '1.0.0',
    _prod_code: 'DTMAAS',
    _prod_channel: 'default',
  }
  const body = {
    product_instance_id: 'dtmaas-prod',
    token_id: tokenId.trim(),
    start_time: startTime,
    end_time: endTime,
    sort_by: sortBy,
    sort_order: sortOrder,
    page_num: String(pageNum),
    page_size: String(Math.max(1, Math.min(MAX_PAGE_SIZE, pageSize))),
  }
  const signature = signAntRequest({ ...query, ...body }, accessKeySecret.trim())
  const url = `${gatewayUrl}?${Object.entries({ ...query, sign: signature }).map(([key, value]) => `${percentEncode(key)}=${percentEncode(value)}`).join('&')}`
  const form = Object.entries(body).map(([key, value]) => `${percentEncode(key)}=${percentEncode(value)}`).join('&')
  const signal = typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined
  let response
  try {
    response = await doFetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
        'user-agent': 'dsh-student-perks/0.5.0',
      },
      body: form,
      signal,
    })
  } catch (error) {
    const reason = error?.name === 'TimeoutError' ? `超时（${String(timeoutMs)}ms）` : String(error?.message ?? error)
    throw openApiError(`连不上蚂蚁数科开放平台：${reason}`, error?.name === 'TimeoutError' ? 'timeout' : 'network')
  }
  const text = await response.text()
  let json
  try {
    json = JSON.parse(text)
  } catch {
    throw openApiError(`蚂蚁数科开放平台返回的不是 JSON（HTTP ${String(response.status)}）`, 'format')
  }
  const payload = json?.response
  if (payload === null || typeof payload !== 'object') {
    throw openApiError(`蚂蚁数科开放平台响应缺少 response（HTTP ${String(response.status)}）`, 'format')
  }
  if (!response.ok || payload.result_code !== 'OK') throw gatewayError(payload, response.status)
  const rows = Array.isArray(payload.usages) ? payload.usages.map(shapeUsage) : []
  return { rows, totalRows: integerOrZero(payload.total), requestId: typeof payload.req_msg_id === 'string' ? payload.req_msg_id : '' }
}

/**
 * 控制台会话仍有效时，用下拉接口列出该租户的 API Key ID（不含明文 Key）。
 * 这是控制台内部只读接口，仅用于省去手工复制 token-…；失效时不影响已保存的 ID 调官方接口。
 */
export async function discoverAntTokenIds({ cookie, fetchImpl, timeoutMs = 15_000, baseUrl = ANTMASS_BASE_URL }) {
  const probe = await probeAntCookie(cookie, { fetchImpl, timeoutMs, baseUrl })
  if (!probe.ok) {
    const message = probe.code === 'cookie-invalid'
      ? '控制台登录已失效，暂时不能自动读取 API Key ID'
      : `暂时不能自动读取 API Key ID：${String(probe.message ?? probe.code)}`
    throw openApiError(message, probe.code ?? 'cookie-invalid')
  }
  let result
  try {
    result = await consoleGet('/api/v1/user-tokens/dropdown-options', cookie, { fetchImpl, timeoutMs, baseUrl })
  } catch (error) {
    throw openApiError(`暂时不能自动读取 API Key ID：${String(error?.message ?? error)}`, 'network')
  }
  if (!result.ok || result.body?.success === false) {
    throw openApiError('控制台没有返回 API Key 清单，请重新登录或手填 API Key ID', 'cookie-invalid')
  }
  const rows = Array.isArray(result.body?.data) ? result.body.data : []
  const seen = new Set()
  const tokens = []
  for (const row of rows) {
    if (row === null || typeof row !== 'object' || row.deleted === true) continue
    const id = typeof row.uniqueId === 'string' ? row.uniqueId.trim() : ''
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(id) || seen.has(id)) continue
    seen.add(id)
    const name = typeof row.tokenName === 'string' && row.tokenName.trim() !== '' ? row.tokenName.trim().slice(0, 120) : id
    tokens.push({ id, name })
  }
  return tokens
}

function aggregateUsage(totals, rows) {
  for (const row of rows) {
    totals.totalCalls += row.callCount
    totals.totalTokens += row.totalTokens
    totals.inputTokens += row.inputTokens
    totals.outputTokens += row.outputTokens
    totals.cacheTokens += row.cacheTokens
  }
}

/**
 * 查询一组 API Key 的官方用量。控制台 Cookie 只用于发现 token ID；
 * 没有 Cookie / Cookie 已过期时，仍可用已保存的 ID + AK/SK 正常查询。
 */
export async function fetchAntUsage({
  accessKeyId,
  accessKeySecret,
  tokens: savedTokens = [],
  cookie = '',
  fetchImpl,
  timeoutMs = 15_000,
  baseUrl = ANTMASS_BASE_URL,
  gatewayUrl = ANTDIGITAL_OPENAPI_GATEWAY,
  now = Date.now(),
}) {
  let tokens = Array.isArray(savedTokens) ? savedTokens.filter((item) => typeof item?.id === 'string' && item.id !== '') : []
  let discoveryError = null
  if (typeof cookie === 'string' && cookie.trim() !== '') {
    try {
      const discovered = await discoverAntTokenIds({ cookie, fetchImpl, timeoutMs, baseUrl })
      if (discovered.length > 0) tokens = discovered
    } catch (error) {
      discoveryError = error
    }
  }
  if (tokens.length === 0) {
    if (discoveryError !== null) throw discoveryError
    throw openApiError('还没有 API Key ID：保留有效的控制台 Cookie 后刷新，或在面板填写 token-… ID', 'missing-token')
  }
  const period = antUsageWindow(now)
  const totals = { totalCalls: 0, totalTokens: 0, inputTokens: 0, outputTokens: 0, cacheTokens: 0 }
  const settled = await Promise.allSettled(tokens.slice(0, 100).map(async (token) => {
    const rows = []
    let totalRows = null
    for (let pageNum = 1; pageNum <= MAX_PAGES; pageNum += 1) {
      const page = await queryApiKeyUsage({
        accessKeyId,
        accessKeySecret,
        tokenId: token.id,
        startTime: period.periodStart,
        endTime: period.periodEnd,
        pageNum,
        pageSize: MAX_PAGE_SIZE,
        gatewayUrl,
        timeoutMs,
        fetchImpl,
        now,
      })
      rows.push(...page.rows)
      totalRows = page.totalRows
      if (rows.length >= totalRows || page.rows.length < MAX_PAGE_SIZE) break
    }
    const keyTotals = { totalCalls: 0, totalTokens: 0, inputTokens: 0, outputTokens: 0, cacheTokens: 0 }
    aggregateUsage(keyTotals, rows)
    return { id: token.id, name: token.name || token.id, ...keyTotals, models: rows }
  }))
  const keys = []
  const errors = []
  for (let index = 0; index < settled.length; index += 1) {
    const item = settled[index]
    if (item.status === 'fulfilled') {
      keys.push(item.value)
      aggregateUsage(totals, [{ callCount: item.value.totalCalls, totalTokens: item.value.totalTokens, inputTokens: item.value.inputTokens, outputTokens: item.value.outputTokens, cacheTokens: item.value.cacheTokens }])
    } else {
      errors.push(`${tokens[index].name || tokens[index].id}：${String(item.reason?.message ?? item.reason)}`)
    }
  }
  if (keys.length === 0) throw settled.find((item) => item.status === 'rejected')?.reason ?? openApiError('官方用量接口没有返回结果', 'empty')
  return {
    at: now,
    periodStart: period.startMs,
    periodEnd: period.endMs,
    totals,
    keys,
    tokens,
    errors,
  }
}
