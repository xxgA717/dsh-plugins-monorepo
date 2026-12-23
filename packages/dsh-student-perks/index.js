/**
 * dsh-student-perks —— 宿主侧。
 *
 * 底部状态栏那几枚胶囊背后的全部服务端逻辑：
 *   1. 阿里云券与账户余额：BssOpenApi 的 `QueryCashCoupons` + `QueryAccountBalance`，
 *      用 AccessKey 自动查（学生 300 元券就是其中一张 Available 的 300 元券）。
 *      AK 的来源顺序是 面板里填的 → 配置 → 环境变量 → .credentials.yaml 的 refs。
 *      没有 AK 时退回**手动记账**（勾「已领取」+ 填有效期），不联网也不报错。
 *   2. 蚂蚁 mass（AntDigital Token Plan）积分：后台用已保存的控制台会话 Cookie 调
 *      `/onexapi/common/spi/userInfo` 找 tenantId，再读 `/credit/plan/overview`；
 *      授权失效时保留同账号上次成功缓存并标记，供面板继续展示；旧版兼容路由仍可保存 Cookie。
 *   3. DeepSeek API 余额：`GET /user/balance` 官方接口，需要平台 API Key。
 *      Key 的来源顺序是 面板里填的 → 配置 apiKey → 环境变量 apiKeyEnv →
 *      .credentials.yaml 的 refs[credentialsRef]。
 *   4. 蚂蚁数科官方模型用量：用服务账号 AK/SK 签 OpenAPI 请求；独立于积分 Cookie 和积分开关。
 *   5. 余额与官方用量的显示开关持久化在 prefs.balances，关闭的来源跳过查询。
 *
 * 落盘只有一个文件：$DSH_HOME/student-perks/state.json（原子写）。
 * 明文 Key / AccessKey / 控制台 Cookie 只写在这个本地文件里，HTTP 响应只回脱敏提示。
 */

import { chmod, mkdir, rename, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import { homedir } from 'node:os'

import { fetchAliyun, pickCoupon } from './aliyun.js'
import {
  ANTDIGITAL_CONSOLE_COOKIE_REF,
  ANTMASS_BASE_URL,
  DEFAULT_ANT_PLAN,
  antCookieHint,
  fetchAntCredits,
  normalizeAntCookie,
} from './antmass.js'
import {
  ANTDIGITAL_KEY_ID_ENV,
  ANTDIGITAL_KEY_SECRET_ENV,
  ANTDIGITAL_OPENAPI_GATEWAY,
  fetchAntUsage,
} from './antmass-openapi.js'
import { createAntLogin, defaultAntLoginProfileDir } from './antmass-login.js'
import { registerRoutes } from './routes.js'

const DAY_MS = 86_400_000
const MAX_KEY_CHARS = 4096
const MIN_KEY_CHARS = 8
const MAX_COOKIE_CHARS = 32_768

/** 阿里云高校计划领券页（没有公开 API，只能给个入口）。 */
export const DEFAULT_ALIYUN_LINK = 'https://www.aliyun.com/activity/ecs/student-benefits'
/** 学生券面额：300 元无门槛。 */
export const DEFAULT_ALIYUN_AMOUNT = 300
/** 学生券有效期：自领取之日起 1 年。 */
export const ALIYUN_VALID_DAYS = 365

/** $DSH_HOME，缺省为 ~/.dsh。 */
export function dshHome() {
  const home = typeof process.env.DSH_HOME === 'string' ? process.env.DSH_HOME.trim() : ''
  return home || join(homedir(), '.dsh')
}

/** 默认状态文件。 */
export function defaultStateFile() {
  return join(dshHome(), 'student-perks', 'state.json')
}

const clampNumber = (value, fallback, min, max) => {
  const number = Number(value)
  return Number.isFinite(number) && number >= min && number <= max ? number : fallback
}

const pickText = (value, fallback) => {
  if (typeof value !== 'string') return fallback
  const text = value.trim()
  return text ? text : fallback
}

/**
 * 归一化行配置：坏值一律退回默认，绝不让一个打错的数字把插件卡死。
 * @param {unknown} raw - cordis 行配置。
 */
export function normalizeConfig(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  const home = dshHome()
  const stateFile = pickText(source.stateFile, defaultStateFile())
  return {
    aliyunAmount: clampNumber(source.aliyunAmount, DEFAULT_ALIYUN_AMOUNT, 1, 1_000_000),
    aliyunLink: pickText(source.aliyunLink, DEFAULT_ALIYUN_LINK),
    apiKey: pickText(source.apiKey, ''),
    apiKeyEnv: pickText(source.apiKeyEnv, 'DEEPSEEK_API_KEY'),
    credentialsRef: pickText(source.credentialsRef, 'DEEPSEEK_API_KEY'),
    credentialsFile: pickText(source.credentialsFile, join(home, '.credentials.yaml')),
    baseUrl: pickText(source.baseUrl, 'https://api.deepseek.com').replace(/\/+$/, ''),
    // 没配开放平台 Key 时，用桌面版登录的账号会话读余额（DeepSeek 账号页的 get_user_summary）。
    accountOrigin: pickText(source.accountOrigin, 'https://platform.deepseek.com').replace(/\/+$/, ''),
    accountRecord: pickText(source.accountRecord, 'deepseek-account-platform/default'),
    useAccountBalance: source.useAccountBalance !== false,
    aliyunAccessKeyId: pickText(source.aliyunAccessKeyId, ''),
    aliyunAccessKeySecret: pickText(source.aliyunAccessKeySecret, ''),
    aliyunKeyIdEnv: pickText(source.aliyunKeyIdEnv, 'ALIBABA_CLOUD_ACCESS_KEY_ID'),
    aliyunKeySecretEnv: pickText(source.aliyunKeySecretEnv, 'ALIBABA_CLOUD_ACCESS_KEY_SECRET'),
    aliyunKeyIdRef: pickText(source.aliyunKeyIdRef, 'ALIBABA_CLOUD_ACCESS_KEY_ID'),
    aliyunKeySecretRef: pickText(source.aliyunKeySecretRef, 'ALIBABA_CLOUD_ACCESS_KEY_SECRET'),
    aliyunEndpoint: pickText(source.aliyunEndpoint, 'cn'),
    // 蚂蚁 mass 控制台会话：状态 → 配置 → 环境变量 → credentials ref。
    antCookie: pickText(source.antCookie, ''),
    antCookieEnv: pickText(source.antCookieEnv, ANTDIGITAL_CONSOLE_COOKIE_REF),
    antCookieRef: pickText(source.antCookieRef, ANTDIGITAL_CONSOLE_COOKIE_REF),
    antBaseUrl: pickText(source.antBaseUrl, ANTMASS_BASE_URL).replace(/\/+$/, ''),
    antLoginProfileDir: pickText(source.antLoginProfileDir, defaultAntLoginProfileDir()),
    // 官方开放平台用量查询（不是积分接口）：服务账号 AK/SK，独立于上面的控制台 Cookie。
    antAccessKeyId: pickText(source.antAccessKeyId, ''),
    antAccessKeySecret: pickText(source.antAccessKeySecret, ''),
    antKeyIdEnv: pickText(source.antKeyIdEnv, ANTDIGITAL_KEY_ID_ENV),
    antKeySecretEnv: pickText(source.antKeySecretEnv, ANTDIGITAL_KEY_SECRET_ENV),
    antKeyIdRef: pickText(source.antKeyIdRef, ANTDIGITAL_KEY_ID_ENV),
    antKeySecretRef: pickText(source.antKeySecretRef, ANTDIGITAL_KEY_SECRET_ENV),
    refreshMs: clampNumber(source.refreshMs, 300_000, 30_000, 86_400_000),
    timeoutMs: clampNumber(source.timeoutMs, 15_000, 1_000, 120_000),
    autoRefresh: source.autoRefresh !== false,
    controlRoute: source.controlRoute !== false,
    stateFile: isAbsolute(stateFile) ? stateFile : join(home, stateFile),
  }
}

// ── 日期 ────────────────────────────────────────────────────────────

/**
 * 解析 'YYYY-MM-DD'（本地日历日），非法或不存在（如 2026-02-31）返回 null。
 * @param {unknown} value - 待解析文本。
 * @returns {{ year: number, month: number, day: number } | null} 拆开的年月日。
 */
export function parseDay(value) {
  if (typeof value !== 'string') return null
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim())
  if (match === null) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  const probe = new Date(year, month - 1, day)
  if (probe.getFullYear() !== year || probe.getMonth() !== month - 1 || probe.getDate() !== day) return null
  return { year, month, day }
}

/** 时间戳 → 本地 'YYYY-MM-DD'。 */
export function dayString(timestamp) {
  const date = new Date(timestamp)
  const pad = (value) => String(value).padStart(2, '0')
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** 'YYYY-MM-DD' 当天 23:59:59.999 的时间戳；非法文本返回 null。 */
export function endOfDay(value) {
  const parts = parseDay(value)
  if (parts === null) return null
  return new Date(parts.year, parts.month - 1, parts.day, 23, 59, 59, 999).getTime()
}

// ── 状态 ────────────────────────────────────────────────────────────

/** @returns {{ claimed: boolean, claimedAt: number | null, expiresAt: string | null, amount: number | null, link: string | null }} 干净的手动券状态。 */
export function sanitizeAliyun(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  const expiresAt = typeof source.expiresAt === 'string' && parseDay(source.expiresAt) !== null
    ? source.expiresAt.trim()
    : null
  return {
    claimed: source.claimed === true,
    claimedAt: Number.isFinite(Number(source.claimedAt)) && Number(source.claimedAt) > 0 ? Number(source.claimedAt) : null,
    expiresAt,
    amount: Number.isFinite(Number(source.amount)) && Number(source.amount) > 0 ? Number(source.amount) : null,
    link: pickText(source.link, null),
  }
}

/** @returns {{ apiKey: string, baseUrl: string, updatedAt: number | null }} 干净的 Key 配置。 */
export function sanitizeDeepseek(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  return {
    apiKey: pickText(source.apiKey, ''),
    baseUrl: pickText(source.baseUrl, ''),
    updatedAt: Number.isFinite(Number(source.updatedAt)) && Number(source.updatedAt) > 0 ? Number(source.updatedAt) : null,
  }
}

/** @returns {object | null} 干净的余额缓存。 */
export function sanitizeCache(raw) {
  if (raw === null || typeof raw !== 'object') return null
  return {
    at: Number.isFinite(Number(raw.at)) ? Number(raw.at) : 0,
    currency: pickText(raw.currency, 'CNY'),
    total: typeof raw.total === 'string' ? raw.total : '',
    granted: typeof raw.granted === 'string' ? raw.granted : '',
    toppedUp: typeof raw.toppedUp === 'string' ? raw.toppedUp : '',
    available: typeof raw.available === 'boolean' ? raw.available : null,
    mode: raw.mode === 'account' ? 'account' : raw.mode === 'api' ? 'api' : null,
    spent: typeof raw.spent === 'string' ? raw.spent : '',
    error: pickText(raw.error, null),
  }
}

/** @returns {{ accessKeyId: string, accessKeySecret: string, endpoint: string, updatedAt: number | null }} 干净的阿里云凭据。 */
export function sanitizeAliyunCreds(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  return {
    accessKeyId: pickText(source.accessKeyId, ''),
    accessKeySecret: pickText(source.accessKeySecret, ''),
    endpoint: pickText(source.endpoint, 'cn'),
    updatedAt: Number.isFinite(Number(source.updatedAt)) && Number(source.updatedAt) > 0 ? Number(source.updatedAt) : null,
  }
}

/** @returns {{ cookie: string, updatedAt: number | null }} 干净的蚂蚁 mass 控制台会话。 */
export function sanitizeAntmass(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  return {
    cookie: normalizeAntCookie(source.cookie),
    updatedAt: Number.isFinite(Number(source.updatedAt)) && Number(source.updatedAt) > 0 ? Number(source.updatedAt) : null,
  }
}

/**
 * 服务账号 AK/SK 与已知道 API Key ID。ID 不是明文 API Key；快照只返回 AK 的脱敏提示。
 * @returns {{ accessKeyId: string, accessKeySecret: string, tokens: Array<{id: string, name: string}>, updatedAt: number | null }} 干净的官方用量配置。
 */
export function sanitizeAntUsage(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  const seen = new Set()
  const tokens = []
  for (const item of Array.isArray(source.tokens) ? source.tokens : []) {
    if (item === null || typeof item !== 'object') continue
    const id = pickText(item.id, '')
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(id) || seen.has(id)) continue
    seen.add(id)
    tokens.push({ id, name: pickText(item.name, id).slice(0, 120) })
    if (tokens.length >= 100) break
  }
  return {
    accessKeyId: pickText(source.accessKeyId, ''),
    accessKeySecret: pickText(source.accessKeySecret, ''),
    tokens,
    updatedAt: Number.isFinite(Number(source.updatedAt)) && Number(source.updatedAt) > 0 ? Number(source.updatedAt) : null,
  }
}

function sanitizeUsageTotals(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  const count = (value) => {
    const number = Number(value)
    return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0
  }
  return {
    totalCalls: count(source.totalCalls),
    totalTokens: count(source.totalTokens),
    inputTokens: count(source.inputTokens),
    outputTokens: count(source.outputTokens),
    cacheTokens: count(source.cacheTokens),
  }
}

/**
 * 官方模型用量缓存：只有 Token / 调用次数，不混入积分、金额或到期日。
 * @returns {object | null} 干净的用量缓存。
 */
export function sanitizeAntUsageCache(raw) {
  if (raw === null || typeof raw !== 'object') return null
  const timestamp = (value) => (Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : 0)
  const keys = (Array.isArray(raw.keys) ? raw.keys : [])
    .filter((item) => item !== null && typeof item === 'object')
    .slice(0, 100)
    .map((item) => ({ name: pickText(item.name, 'API Key').slice(0, 120), ...sanitizeUsageTotals(item) }))
  return {
    at: timestamp(raw.at),
    periodStart: timestamp(raw.periodStart),
    periodEnd: timestamp(raw.periodEnd),
    totals: sanitizeUsageTotals(raw.totals),
    keys,
    error: pickText(raw.error, null),
  }
}

/** @returns {{ remaining: number, total: number, consumed: number, usedPercent?: number, expiresAt?: string } | null} 干净的积分缓存。 */
function sanitizeAntCredits(raw) {
  if (raw === null || typeof raw !== 'object') return null
  const remaining = Number(raw.remaining)
  const total = Number(raw.total)
  const consumed = Number(raw.consumed)
  if (![remaining, total, consumed].every(Number.isFinite)) return null
  const credits = { remaining, total, consumed }
  if (Number.isFinite(Number(raw.usedPercent))) credits.usedPercent = Number(raw.usedPercent)
  if (typeof raw.expiresAt === 'string' && raw.expiresAt.trim() !== '') credits.expiresAt = raw.expiresAt.trim()
  return credits
}

/** @returns {{ amount: number, text: string, currency: string } | null} 干净的按量余额缓存。 */
function sanitizeAntBalance(raw) {
  if (raw === null || typeof raw !== 'object') return null
  const amount = Number(raw.amount)
  if (!Number.isFinite(amount)) return null
  return {
    amount,
    text: typeof raw.text === 'string' ? raw.text : '',
    currency: pickText(raw.currency, 'CNY'),
  }
}

/** @returns {object | null} 干净的蚂蚁 mass 积分缓存。 */
export function sanitizeAntCache(raw) {
  if (raw === null || typeof raw !== 'object') return null
  return {
    at: Number.isFinite(Number(raw.at)) ? Number(raw.at) : 0,
    plan: pickText(raw.plan, DEFAULT_ANT_PLAN),
    credits: sanitizeAntCredits(raw.credits),
    balance: sanitizeAntBalance(raw.balance),
    error: pickText(raw.error, null),
    errorCode: pickText(raw.errorCode, null),
  }
}

/** @returns {{ available: string, cash: string, credit: string, currency: string } | null} 干净的账户余额。 */
function sanitizeCash(raw) {
  if (raw === null || typeof raw !== 'object') return null
  const text = (value) => (typeof value === 'string' || typeof value === 'number' ? String(value) : '')
  return {
    available: text(raw.available),
    cash: text(raw.cash),
    credit: text(raw.credit),
    currency: pickText(raw.currency, 'CNY').toUpperCase(),
  }
}

/** @returns {Array<object>} 干净的券数组（最多留 20 张）。 */
function sanitizeCoupons(raw) {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((item) => item !== null && typeof item === 'object')
    .slice(0, 20)
    .map((item) => ({
      id: Number.isFinite(Number(item.id)) ? Number(item.id) : null,
      no: typeof item.no === 'string' ? item.no : '',
      amount: Number.isFinite(Number(item.amount)) ? Number(item.amount) : 0,
      balance: Number.isFinite(Number(item.balance)) ? Number(item.balance) : 0,
      state: pickText(item.state, 'unknown'),
      expiresAt: Number.isFinite(Number(item.expiresAt)) ? Number(item.expiresAt) : null,
      note: typeof item.note === 'string' ? item.note : '',
    }))
}

/** @returns {object | null} 干净的阿里云缓存。 */
export function sanitizeAliyunCache(raw) {
  if (raw === null || typeof raw !== 'object') return null
  return {
    at: Number.isFinite(Number(raw.at)) ? Number(raw.at) : 0,
    cash: sanitizeCash(raw.cash),
    coupons: sanitizeCoupons(raw.coupons),
    error: pickText(raw.error, null),
  }
}

/** 面板能选来当主数字的阿里云指标。 */
export const ALIYUN_METRICS = ['coupon', 'available', 'cash', 'credit']

/**
 * 面板偏好（纯展示选择，丢了也只是回到默认）。
 * @returns {{ aliyunMetric: string, balances: { deepseek: boolean, aliyun: boolean, antmass: boolean, antUsage: boolean } }} 干净的偏好。
 */
export function sanitizePrefs(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  const balances = source.balances !== null && typeof source.balances === 'object' ? source.balances : {}
  return {
    aliyunMetric: ALIYUN_METRICS.includes(source.aliyunMetric) ? source.aliyunMetric : 'coupon',
    balances: {
      deepseek: typeof balances.deepseek === 'boolean' ? balances.deepseek : true,
      aliyun: typeof balances.aliyun === 'boolean' ? balances.aliyun : true,
      antmass: typeof balances.antmass === 'boolean' ? balances.antmass : true,
      antUsage: typeof balances.antUsage === 'boolean' ? balances.antUsage : true,
    },
  }
}

/** @returns {{ version: number, aliyun: object, aliyunCreds: object, aliyunCache: object | null, antmass: object, antmassCache: object | null, deepseek: object, cache: object | null, prefs: object }} 空状态。 */
export function emptyState() {
  return {
    version: 2,
    aliyun: sanitizeAliyun(null),
    aliyunCreds: sanitizeAliyunCreds(null),
    aliyunCache: null,
    antmass: sanitizeAntmass(null),
    antmassCache: null,
    antUsage: sanitizeAntUsage(null),
    antUsageCache: null,
    deepseek: sanitizeDeepseek(null),
    cache: null,
    prefs: sanitizePrefs(null),
  }
}

/**
 * 把磁盘上的 JSON 合并进空状态；任何一截坏了都只丢那一截。
 * @param {unknown} raw - 解析后的 JSON。
 */
export function mergeState(raw) {
  const base = emptyState()
  if (raw === null || typeof raw !== 'object') return base
  return {
    version: 2,
    aliyun: sanitizeAliyun(raw.aliyun),
    aliyunCreds: sanitizeAliyunCreds(raw.aliyunCreds),
    aliyunCache: sanitizeAliyunCache(raw.aliyunCache),
    antmass: sanitizeAntmass(raw.antmass),
    antmassCache: sanitizeAntCache(raw.antmassCache),
    antUsage: sanitizeAntUsage(raw.antUsage),
    antUsageCache: sanitizeAntUsageCache(raw.antUsageCache),
    deepseek: sanitizeDeepseek(raw.deepseek),
    cache: sanitizeCache(raw.cache),
    prefs: sanitizePrefs(raw.prefs),
  }
}

/**
 * 同步读状态：apply() 不能等 IO，先拿到手再说。
 * @param {string} file - state.json 路径。
 */
export function readStateSync(file) {
  try {
    return mergeState(JSON.parse(readFileSync(file, 'utf8')))
  } catch {
    return emptyState()
  }
}

/**
 * 原子写状态（先写 .tmp 再 rename）。
 * @param {string} file - state.json 路径。
 * @param {object} state - 待落盘状态。
 */
export async function writeState(file, state) {
  await mkdir(dirname(file), { recursive: true })
  const temp = `${file}.tmp-${String(process.pid)}`
  await writeFile(temp, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
  // 状态文件里有明文密钥：先把权限收紧到 0600 再换上去（Windows 上是不完全生效，
  // 靠的是用户目录本身的 ACL；POSIX 上就是实打实的 0600）。
  await chmod(temp, 0o600).catch(() => {})
  await rename(temp, file)
}

// ── 券状态视图 ──────────────────────────────────────────────────────

/**
 * 给客户端看的券视图：剩余天数按「有效期当天 23:59:59.999」算，过期即 expired。
 * @param {object} aliyun - sanitizeAliyun 的结果。
 * @param {{ aliyunAmount: number, aliyunLink: string }} cfg - 归一化配置。
 * @param {number} now - 当前时间戳。
 */
export function aliyunView(aliyun, cfg, now = Date.now()) {
  const claimed = aliyun.claimed === true
  const expiresAt = claimed ? aliyun.expiresAt : null
  const deadline = expiresAt === null ? null : endOfDay(expiresAt)
  const expired = deadline !== null && deadline < now
  const daysLeft = deadline === null ? null : Math.max(0, Math.ceil((deadline - now) / DAY_MS))
  return {
    amount: aliyun.amount ?? cfg.aliyunAmount,
    claimed,
    claimedAt: aliyun.claimedAt,
    expiresAt,
    expired,
    daysLeft,
    link: aliyun.link ?? cfg.aliyunLink,
  }
}

/**
 * 面板/胶囊最终看到的券视图：有接口缓存就用接口的数字，没有就用手动记账。
 * @param {{ aliyun: object, cache: object | null, cfg: object, creds: object, now?: number }} input - 状态切片。
 */
export function buildAliyunView({ aliyun, cache, cfg, creds, now = Date.now() }) {
  const manual = aliyunView(aliyun, cfg, now)
  const coupons = Array.isArray(cache?.coupons) ? cache.coupons : []
  const coupon = coupons.length > 0 ? pickCoupon(coupons, cfg.aliyunAmount) : null
  const fromApi = coupon !== null || (cache?.cash !== null && cache?.cash !== undefined)
  const available = coupon !== null && coupon.state === 'available'
  return {
    ...manual,
    source: fromApi ? 'api' : 'manual',
    configured: creds.accessKeyId !== '',
    keyHint: keyHint(creds.accessKeyId),
    keySource: creds.source,
    endpoint: creds.endpoint,
    amount: coupon === null ? manual.amount : coupon.amount,
    claimed: coupon === null ? manual.claimed : coupon.state !== 'cancelled',
    expiresAt: coupon === null || coupon.expiresAt === null ? manual.expiresAt : dayString(coupon.expiresAt),
    expired: coupon === null ? manual.expired : coupon.state !== 'available',
    daysLeft: coupon === null || coupon.daysLeft === null ? manual.daysLeft : coupon.daysLeft,
    remaining: coupon === null ? null : coupon.balance,
    couponState: coupon === null ? null : coupon.state,
    cash: cache?.cash ?? null,
    coupons: coupons.slice(0, 6),
    refreshedAt: cache?.at ? cache.at : null,
    error: cache?.error ?? null,
    stale: cache?.at ? now - cache.at >= cfg.refreshMs : true,
    hasApi: fromApi,
    available,
  }
}

// ── 密钥来源 ────────────────────────────────────────────────────────

/** 只露出首尾：`sk-1234…abcd`。 */
export function keyHint(key) {
  const text = typeof key === 'string' ? key.trim() : ''
  if (text === '') return ''
  if (text.length <= 10) return `${text.slice(0, 2)}…${text.slice(-2)}`
  return `${text.slice(0, 5)}…${text.slice(-4)}`
}

/**
 * 从 .credentials.yaml 里捞一个 refs 标量。只做逐行扫描：DSH 的 refs 是扁平的
 * `名字: 值`，逐行取第一个同名键足够，也不会被注释外的结构带偏。
 * @param {string} file - .credentials.yaml 路径。
 * @param {string} name - refs 键名。
 * @returns {string | null} 找到的值。
 */
export function readCredentialRef(file, name) {
  if (typeof name !== 'string' || name.trim() === '') return null
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return null
  }
  const escaped = name.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(`^\\s*["']?${escaped}["']?\\s*:\\s*(.+?)\\s*$`, 'm')
  const match = pattern.exec(text)
  if (match === null) return null
  const value = match[1].replace(/\s+#.*$/, '').trim().replace(/^['"]|['"]$/g, '').trim()
  if (value === '' || value.startsWith('!!') || value === 'null' || value === '~') return null
  return value
}

/**
 * 四层回退：面板/状态里的 Key → 配置 apiKey → 环境变量 → credentials ref。
 * @param {{ state: object, cfg: object }} input - 当前状态与配置。
 * @returns {{ key: string, source: 'state' | 'config' | 'env' | 'credentials' | null }} 命中的 Key 与来源。
 */
export function resolveKey({ state, cfg }) {
  const stored = pickText(state?.deepseek?.apiKey, '')
  if (stored !== '') return { key: stored, source: 'state' }
  const configured = pickText(cfg.apiKey, '')
  if (configured !== '') return { key: configured, source: 'config' }
  const fromEnv = pickText(process.env[cfg.apiKeyEnv], '')
  if (fromEnv !== '') return { key: fromEnv, source: 'env' }
  const fromRefs = readCredentialRef(cfg.credentialsFile, cfg.credentialsRef)
  if (fromRefs !== null && fromRefs !== '') return { key: fromRefs, source: 'credentials' }
  return { key: '', source: null }
}

/**
 * 从 .credentials.yaml 里读桌面版账号登录留下的 grant token（`records.<record>.payload.token`）。
 * 逐行扫缩进块，不引 YAML 依赖：找到 record 那一行后，取它缩进更深的子块里的 `token:`。
 * @param {string} file - .credentials.yaml 路径。
 * @param {string} record - 记录名，默认 deepseek-account-platform/default。
 * @returns {string | null} 账号 token。
 */
export function readAccountToken(file, record) {
  if (typeof record !== 'string' || record.trim() === '') return null
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return null
  }
  const lines = text.split(/\r?\n/)
  const wanted = record.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const head = new RegExp(`^(\\s*)["']?${wanted}["']?\\s*:\\s*$`)
  let baseIndent = -1
  let inBlock = false
  for (const line of lines) {
    if (!inBlock) {
      const match = head.exec(line)
      if (match !== null) {
        baseIndent = match[1].length
        inBlock = true
      }
      continue
    }
    if (line.trim() === '') continue
    const indent = line.match(/^\s*/)?.[0].length ?? 0
    if (indent <= baseIndent) break
    const tokenMatch = /^\s*token:\s*(.+?)\s*$/.exec(line)
    if (tokenMatch !== null) {
      const value = tokenMatch[1].replace(/\s+#.*$/, '').trim().replace(/^['"]|['"]$/g, '').trim()
      if (value !== '' && value !== '!!' && value !== 'null' && value !== '~') return value
    }
  }
  return null
}

/**
 * 余额来源：优先开放平台 API Key，其次桌面版账号 token，两者都没有就是没配。
 * @param {{ state: object, cfg: object }} input - 当前状态与配置。
 * @returns {{ mode: 'api' | 'account' | null, key: string, token: string, source: string | null, origin: string }} 余额来源。
 */
export function resolveDeepseek({ state, cfg }) {
  const { key, source } = resolveKey({ state, cfg })
  if (key !== '') return { mode: 'api', key, token: '', source, origin: cfg.baseUrl }
  if (cfg.useAccountBalance === true) {
    const token = readAccountToken(cfg.credentialsFile, cfg.accountRecord)
    if (token !== null && token !== '') {
      return { mode: 'account', key: '', token, source: 'account', origin: cfg.accountOrigin }
    }
  }
  return { mode: null, key: '', token: '', source: null, origin: cfg.baseUrl }
}

/**
 * 用账号会话读余额：`GET <origin>/api/v0/users/get_user_summary`，请求头 `x-dsh-auth-token`。
 * 返回的正常钱包就是充值余额，赠送钱包是赠金。
 * @param {{ origin: string, token: string, timeoutMs: number, fetchImpl?: typeof fetch }} input - 请求参数。
 * @returns {Promise<{ available: boolean, currency: string, total: string, granted: string, toppedUp: string, spent: string }>} 余额。
 */
export async function fetchAccountBalance({ origin, token, timeoutMs, fetchImpl }) {
  const doFetch = typeof fetchImpl === 'function' ? fetchImpl : globalThis.fetch
  if (typeof doFetch !== 'function') throw new Error('当前运行时没有 fetch')
  const url = `${String(origin).replace(/\/+$/, '')}/api/v0/users/get_user_summary`
  const signal = typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined
  let response
  try {
    response = await doFetch(url, {
      method: 'GET',
      headers: { 'x-dsh-auth-token': token, accept: 'application/json' },
      signal,
    })
  } catch (error) {
    const reason = error?.name === 'TimeoutError' ? `超时（${timeoutMs}ms）` : String(error?.message ?? error)
    throw new Error(`连不上 DeepSeek 账号接口：${reason}`)
  }
  if (response.status === 401 || response.status === 403) {
    throw new Error('DeepSeek 账号登录已过期，重新登录桌面版账号，或在面板里填一个开放平台 API Key')
  }
  const text = await response.text()
  if (!response.ok) {
    throw new Error(`DeepSeek 账号接口返回 HTTP ${String(response.status)}`)
  }
  let json
  try {
    json = JSON.parse(text)
  } catch {
    throw new Error('DeepSeek 账号接口返回的不是 JSON')
  }
  const data = json?.data?.biz_data ?? json?.data ?? json
  const normal = Array.isArray(data?.normal_wallets) ? data.normal_wallets : []
  const bonus = Array.isArray(data?.bonus_wallets) ? data.bonus_wallets : []
  if (normal.length === 0 && bonus.length === 0) throw new Error('DeepSeek 账号接口没有返回钱包余额')
  const pickCurrency = (list) => list.find((item) => String(item?.currency ?? '').toUpperCase() === 'CNY') ?? list[0] ?? {}
  const main = pickCurrency(normal)
  const extra = pickCurrency(bonus)
  const currency = String(main?.currency ?? extra?.currency ?? 'CNY').toUpperCase()
  const spent = Array.isArray(data?.total_costs) ? pickCurrency(data.total_costs)?.amount : undefined
  return {
    available: true,
    currency,
    total: String(main?.balance ?? '0'),
    granted: String(extra?.balance ?? '0'),
    toppedUp: String(main?.balance ?? '0'),
    spent: spent === undefined ? '' : String(spent),
  }
}

/**
 * 阿里云 AccessKey 的四层回退，顺序同 DeepSeek：状态 → 配置 → 环境变量 → credentials。
 * ID 与 Secret 必须成对出现，只有一个就当作没配（面板会提示缺哪一半）。
 * @param {{ state: object, cfg: object }} input - 当前状态与配置。
 * @returns {{ accessKeyId: string, accessKeySecret: string, endpoint: string, source: 'state' | 'config' | 'env' | 'credentials' | null }} 命中的凭据。
 */
export function resolveAliyunCreds({ state, cfg }) {
  const stored = state?.aliyunCreds ?? {}
  const endpoint = pickText(stored.endpoint, cfg.aliyunEndpoint)
  const candidates = [
    { id: stored.accessKeyId, secret: stored.accessKeySecret, source: 'state', endpoint },
    { id: cfg.aliyunAccessKeyId, secret: cfg.aliyunAccessKeySecret, source: 'config', endpoint: cfg.aliyunEndpoint },
    { id: process.env[cfg.aliyunKeyIdEnv], secret: process.env[cfg.aliyunKeySecretEnv], source: 'env', endpoint: cfg.aliyunEndpoint },
    {
      id: readCredentialRef(cfg.credentialsFile, cfg.aliyunKeyIdRef) ?? '',
      secret: readCredentialRef(cfg.credentialsFile, cfg.aliyunKeySecretRef) ?? '',
      source: 'credentials',
      endpoint: cfg.aliyunEndpoint,
    },
  ]
  for (const candidate of candidates) {
    const accessKeyId = pickText(candidate.id, '')
    const accessKeySecret = pickText(candidate.secret, '')
    if (accessKeyId !== '' && accessKeySecret !== '') {
      return { accessKeyId, accessKeySecret, endpoint: pickText(candidate.endpoint, 'cn'), source: candidate.source }
    }
  }
  return { accessKeyId: '', accessKeySecret: '', endpoint: endpoint, source: null }
}

/**
 * 蚂蚁 mass 控制台 Cookie 的四层回退：面板保存的 → 配置 → 环境变量 → credentials ref。
 * 值可能以 Cookie 请求头 / cURL 片段的形式粘贴，统一归一化后再用。
 * @param {{ state: object, cfg: object }} input - 当前状态与配置。
 * @returns {{ cookie: string, source: 'state' | 'config' | 'env' | 'credentials' | null }} 命中的会话。
 */
export function resolveAntmass({ state, cfg }) {
  const candidates = [
    { value: state?.antmass?.cookie, source: 'state' },
    { value: cfg.antCookie, source: 'config' },
    { value: process.env[cfg.antCookieEnv], source: 'env' },
    { value: readCredentialRef(cfg.credentialsFile, cfg.antCookieRef), source: 'credentials' },
  ]
  for (const candidate of candidates) {
    const cookie = normalizeAntCookie(candidate.value)
    if (cookie !== '') return { cookie, source: candidate.source }
  }
  return { cookie: '', source: null }
}

/**
 * 蚂蚁数科官方 OpenAPI 的服务账号 AK/SK：状态 → 配置 → 环境变量 → credentials refs。
 * 只读取服务账号凭证；与控制台 Cookie、模型调用 API Key 都是不同的凭据。
 * @param {{ state: object, cfg: object }} input - 当前状态与配置。
 * @returns {{ accessKeyId: string, accessKeySecret: string, source: 'state' | 'config' | 'env' | 'credentials' | null }} 命中的凭据。
 */
export function resolveAntUsageCreds({ state, cfg }) {
  const stored = state?.antUsage ?? {}
  const candidates = [
    { id: stored.accessKeyId, secret: stored.accessKeySecret, source: 'state' },
    { id: cfg.antAccessKeyId, secret: cfg.antAccessKeySecret, source: 'config' },
    { id: process.env[cfg.antKeyIdEnv], secret: process.env[cfg.antKeySecretEnv], source: 'env' },
    {
      id: readCredentialRef(cfg.credentialsFile, cfg.antKeyIdRef) ?? '',
      secret: readCredentialRef(cfg.credentialsFile, cfg.antKeySecretRef) ?? '',
      source: 'credentials',
    },
  ]
  for (const candidate of candidates) {
    const accessKeyId = pickText(candidate.id, '')
    const accessKeySecret = pickText(candidate.secret, '')
    if (accessKeyId !== '' && accessKeySecret !== '') return { accessKeyId, accessKeySecret, source: candidate.source }
  }
  return { accessKeyId: '', accessKeySecret: '', source: null }
}

// ── DeepSeek 余额 ───────────────────────────────────────────────────

/**
 * 把 `GET /user/balance` 的响应压成一行数字：优先 CNY，没有就取第一条。
 * @param {unknown} json - 响应 JSON。
 */
export function pickBalance(json) {
  if (json === null || typeof json !== 'object') throw new Error('余额接口返回的不是对象')
  const infos = Array.isArray(json.balance_infos) ? json.balance_infos.filter((item) => item !== null && typeof item === 'object') : []
  if (infos.length === 0) throw new Error('余额接口没有返回任何币种余额（账号可能还没开通）')
  const picked = infos.find((item) => String(item.currency ?? '').toUpperCase() === 'CNY') ?? infos[0]
  return {
    available: json.is_available === true,
    currency: typeof picked.currency === 'string' && picked.currency.trim() !== '' ? picked.currency.trim().toUpperCase() : 'CNY',
    total: String(picked.total_balance ?? ''),
    granted: String(picked.granted_balance ?? ''),
    toppedUp: String(picked.topped_up_balance ?? ''),
  }
}

/**
 * 打一次官方余额接口。
 * @param {{ apiKey: string, baseUrl: string, timeoutMs: number, fetchImpl?: typeof fetch }} input - 请求参数。
 * @returns {Promise<{ available: boolean, currency: string, total: string, granted: string, toppedUp: string }>} 余额。
 */
export async function fetchBalance({ apiKey, baseUrl, timeoutMs, fetchImpl }) {
  const doFetch = typeof fetchImpl === 'function' ? fetchImpl : globalThis.fetch
  if (typeof doFetch !== 'function') throw new Error('当前运行时没有 fetch')
  const url = `${baseUrl.replace(/\/+$/, '')}/user/balance`
  const signal = typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined
  let response
  try {
    response = await doFetch(url, {
      method: 'GET',
      headers: { authorization: `Bearer ${apiKey}`, accept: 'application/json' },
      signal,
    })
  } catch (error) {
    const reason = error?.name === 'TimeoutError' ? `超时（${timeoutMs}ms）` : String(error?.message ?? error)
    throw new Error(`连不上余额接口：${reason}`)
  }
  const text = await response.text()
  if (response.status === 401 || response.status === 403) {
    // sk-ws- 开头的是阿里云百炼 / Qwen 那套的密钥，DeepSeek 的 /user/balance 不认。
    const hint = apiKey.startsWith('sk-ws-')
      ? '这串看起来是阿里云百炼 / Qwen 的密钥（sk-ws-…），DeepSeek 开放平台不认它；去 platform.deepseek.com/api_keys 复制一个 sk- 开头的'
      : '去 platform.deepseek.com/api_keys 复制一个能用的 sk- 密钥'
    throw new Error(`API Key 被拒绝（401/403）：${hint}`)
  }
  if (!response.ok) {
    const detail = text.trim().slice(0, 160)
    throw new Error(`余额接口返回 HTTP ${String(response.status)}${detail === '' ? '' : `：${detail}`}`)
  }
  let json
  try {
    json = JSON.parse(text)
  } catch {
    throw new Error('余额接口返回的不是 JSON')
  }
  return pickBalance(json)
}

// ── 手动券状态的写入 ────────────────────────────────────────────────

/**
 * 把面板的补丁打到券状态上：勾选「已领取」默认给 1 年有效期，取消勾选就清空。
 * @param {object} aliyun - 当前券状态。
 * @param {object} patch - { claimed?, expiresAt?, amount?, link? }。
 * @param {number} now - 当前时间戳。
 * @returns {object} 新的券状态。
 */
export function applyAliyunPatch(aliyun, patch, now = Date.now()) {
  const next = { ...aliyun }
  if (typeof patch.claimed === 'boolean') {
    next.claimed = patch.claimed
    if (patch.claimed) {
      if (next.claimedAt === null) next.claimedAt = now
      if (next.expiresAt === null) next.expiresAt = dayString(now + ALIYUN_VALID_DAYS * DAY_MS)
    } else {
      next.claimedAt = null
      next.expiresAt = null
    }
  }
  if ('expiresAt' in patch) {
    if (patch.expiresAt === null || patch.expiresAt === '') next.expiresAt = null
    else if (typeof patch.expiresAt === 'string' && parseDay(patch.expiresAt) !== null) next.expiresAt = patch.expiresAt.trim()
    else throw new Error('expiresAt 需要 YYYY-MM-DD 形式的日期')
  }
  if ('amount' in patch) {
    if (patch.amount === null) next.amount = null
    else if (Number.isFinite(Number(patch.amount)) && Number(patch.amount) > 0) next.amount = Number(patch.amount)
    else throw new Error('amount 需要正数')
  }
  if ('link' in patch) {
    if (patch.link === null || patch.link === '') next.link = null
    else if (typeof patch.link === 'string' && /^https?:\/\/\S+$/i.test(patch.link.trim())) next.link = patch.link.trim()
    else throw new Error('link 需要 http(s) 地址')
  }
  return sanitizeAliyun(next)
}

// ── 宿主对象 ────────────────────────────────────────────────────────

/**
 * 组装宿主对象：状态、缓存、刷新、面板动作。routes.js 只认这个对象的四个方法。
 * @param {ReturnType<typeof normalizeConfig>} cfg - 归一化配置。
 * @param {{ logger?: { info?: Function, warn?: Function, debug?: Function }, fetchImpl?: typeof fetch }} [options] - 测试注入口。
 */
export function createHost(cfg, options = {}) {
  const logger = options.logger ?? {}
  const info = typeof logger.info === 'function' ? logger.info.bind(logger) : () => {}
  const warn = typeof logger.warn === 'function' ? logger.warn.bind(logger) : () => {}

  let state = readStateSync(cfg.stateFile)
  let chain = Promise.resolve()
  let disposed = false
  let inFlight = null
  let antLogin = null
  let started = false
  let antGeneration = 0
  let antUsageGeneration = 0

  const persist = () => {
    const snapshotOfState = state
    chain = chain
      .then(() => writeState(cfg.stateFile, snapshotOfState))
      .catch((error) => { warn(`student-perks: 写状态失败：${String(error?.message ?? error)}`) })
    return chain
  }

  const currentDeepseek = () => resolveDeepseek({ state, cfg })
  const currentAliyunCreds = () => resolveAliyunCreds({ state, cfg })
  const currentAntmass = () => resolveAntmass({ state, cfg })
  const currentAntUsage = () => resolveAntUsageCreds({ state, cfg })

  const snapshot = (now = Date.now()) => {
    const balance = currentDeepseek()
    const creds = currentAliyunCreds()
    const ant = currentAntmass()
    const antUsage = currentAntUsage()
    const cache = state.cache
    const antCache = state.antmassCache
    const usageCache = state.antUsageCache
    const configured = balance.mode !== null
    const antConfigured = ant.cookie !== ''
    const errorCode = antCache?.errorCode ?? null
    const sessionExpired = errorCode === 'cookie-invalid'
    return {
      ok: true,
      aliyun: buildAliyunView({ aliyun: state.aliyun, cache: state.aliyunCache, cfg, creds, now }),
      antmass: {
        configured: antConfigured,
        cookieHint: antConfigured ? antCookieHint(ant.cookie) : '',
        cookieSource: ant.source,
        plan: antCache?.plan ?? '',
        credits: antCache?.credits ?? null,
        balance: antCache?.balance ?? null,
        refreshedAt: antCache?.at ? antCache.at : null,
        error: antCache?.error ?? null,
        errorCode,
        sessionExpired,
        stale: antCache?.at ? now - antCache.at >= cfg.refreshMs : true,
        login: antLogin?.snapshot() ?? { active: false, state: 'idle' },
      },
      antUsage: {
        configured: antUsage.source !== null,
        keyHint: keyHint(antUsage.accessKeyId),
        keySource: antUsage.source,
        tokens: state.antUsage.tokens.map((token) => ({ name: token.name })),
        totals: usageCache?.totals ?? null,
        keys: usageCache?.keys ?? [],
        periodStart: usageCache?.periodStart || null,
        periodEnd: usageCache?.periodEnd || null,
        refreshedAt: usageCache?.at ? usageCache.at : null,
        error: usageCache?.error ?? null,
        stale: usageCache?.at ? now - usageCache.at >= cfg.refreshMs : true,
      },
      deepseek: {
        configured,
        mode: balance.mode,
        keyHint: balance.mode === 'api' ? keyHint(balance.key) : (configured ? '账号会话' : ''),
        keySource: balance.source,
        available: typeof cache?.available === 'boolean' ? cache.available : null,
        currency: cache?.currency ?? 'CNY',
        total: cache?.total ?? '',
        granted: cache?.granted ?? '',
        toppedUp: cache?.toppedUp ?? '',
        spent: cache?.spent ?? '',
        refreshedAt: cache?.at ? cache.at : null,
        error: cache?.error ?? null,
        stale: cache?.at ? now - cache.at >= cfg.refreshMs : true,
      },
      refreshMs: cfg.refreshMs,
      prefs: state.prefs,
      storagePath: cfg.stateFile,
      now,
    }
  }

  /** 打一次余额接口（API Key 或账号会话），成功失败都只动 state.cache。 */
  const refreshBalance = async (balance) => {
    try {
      const result = balance.mode === 'account'
        ? await fetchAccountBalance({ origin: balance.origin, token: balance.token, timeoutMs: cfg.timeoutMs, fetchImpl: options.fetchImpl })
        : await fetchBalance({ apiKey: balance.key, baseUrl: cfg.baseUrl, timeoutMs: cfg.timeoutMs, fetchImpl: options.fetchImpl })
      state.cache = { ...result, mode: balance.mode, at: Date.now(), error: null }
      if (disposed !== true) info(`student-perks: 余额已更新 → ${result.currency} ${result.total}（来源 ${String(balance.mode)}/${String(balance.source)}）`)
    } catch (error) {
      const previous = state.cache ?? sanitizeCache(null)
      state.cache = { ...previous, error: String(error?.message ?? error) }
      if (disposed !== true) warn(`student-perks: 余额查询失败：${String(error?.message ?? error)}`)
    }
  }

  /** 打一次阿里云 BssOpenApi（余额 + 券），失败保留上一轮数字。 */
  const refreshCoupons = async (creds) => {
    const previous = state.aliyunCache ?? { at: 0, cash: null, coupons: [], error: null }
    try {
      const result = await fetchAliyun({
        accessKeyId: creds.accessKeyId,
        accessKeySecret: creds.accessKeySecret,
        endpoint: creds.endpoint,
        timeoutMs: cfg.timeoutMs,
        fetchImpl: options.fetchImpl,
      })
      // 一个接口挂了（比如没授权券接口）时，另一边的旧数字不该被空值抹掉。
      const partial = result.cash === null || result.coupons.length === 0
      state.aliyunCache = {
        at: result.at,
        cash: result.cash ?? (partial ? previous.cash : null),
        coupons: result.coupons.length > 0 ? result.coupons : (partial ? previous.coupons : []),
        error: result.errors.length > 0 ? result.errors.join('；') : null,
      }
      if (disposed !== true) {
        const cash = result.cash === null ? '' : `，可用余额 ${result.cash.currency} ${result.cash.available}`
        info(`student-perks: 阿里云券已更新 → ${String(result.coupons.length)} 张券${cash}`)
      }
    } catch (error) {
      state.aliyunCache = { ...previous, error: String(error?.message ?? error) }
      if (disposed !== true) warn(`student-perks: 阿里云查询失败：${String(error?.message ?? error)}`)
    }
  }

  /** 打一次蚂蚁 mass 控制台积分接口，失败保留上一轮数字。 */
  const refreshAntCredits = async (cookie, generation) => {
    const previous = state.antmassCache ?? { at: 0, plan: DEFAULT_ANT_PLAN, credits: null, balance: null, error: null }
    try {
      const result = await fetchAntCredits({
        cookie,
        timeoutMs: cfg.timeoutMs,
        fetchImpl: options.fetchImpl,
        baseUrl: cfg.antBaseUrl,
      })
      if (generation !== antGeneration) return
      state.antmassCache = {
        at: Date.now(),
        plan: result.plan,
        credits: result.credits,
        balance: result.balance ?? null,
        error: null,
        errorCode: null,
      }
      if (disposed !== true) info(`student-perks: 蚂蚁 mass 积分已更新 → ${String(result.credits.remaining)} / ${String(result.credits.total)}`)
    } catch (error) {
      if (generation !== antGeneration) return
      const errorCode = typeof error?.code === 'string' ? error.code : 'error'
      state.antmassCache = { ...previous, error: String(error?.message ?? error), errorCode }
      if (disposed !== true) warn(`student-perks: 蚂蚁 mass 积分查询失败：${String(error?.message ?? error)}`)
    }
  }

  /**
   * 官方 antdigital.dtmaas.apikey.usage.query：服务账号 AK/SK 签名的模型用量。
   * 与控制台积分完全隔离：Cookie 只帮助发现 token ID，失效时仍用已保存 ID 查官方接口。
   */
  const refreshAntUsage = async (creds, cookie, generation) => {
    const previous = state.antUsageCache ?? { at: 0, periodStart: 0, periodEnd: 0, totals: null, keys: [], error: null }
    try {
      const result = await fetchAntUsage({
        accessKeyId: creds.accessKeyId,
        accessKeySecret: creds.accessKeySecret,
        tokens: state.antUsage.tokens,
        cookie,
        timeoutMs: cfg.timeoutMs,
        fetchImpl: options.fetchImpl,
        baseUrl: cfg.antBaseUrl,
        gatewayUrl: options.antGatewayUrl ?? ANTDIGITAL_OPENAPI_GATEWAY,
      })
      if (generation !== antUsageGeneration) return
      if (result.tokens.length > 0) {
        state.antUsage = sanitizeAntUsage({ ...state.antUsage, tokens: result.tokens, updatedAt: Date.now() })
      }
      const partialError = result.errors.length > 0 ? `部分 API Key 查询失败：${result.errors.join('；')}` : null
      state.antUsageCache = sanitizeAntUsageCache({
        at: result.at,
        periodStart: result.periodStart,
        periodEnd: result.periodEnd,
        totals: result.totals,
        keys: result.keys,
        error: partialError,
      })
      if (disposed !== true) {
        info(`student-perks: 蚂蚁数科官方用量已更新 → ${String(result.totals.totalCalls)} 次调用 / ${String(result.totals.totalTokens)} tokens（${String(result.keys.length)} 个 API Key）`)
        if (partialError !== null) warn(`student-perks: ${partialError}`)
      }
    } catch (error) {
      if (generation !== antUsageGeneration) return
      state.antUsageCache = { ...previous, error: String(error?.message ?? error) }
      if (disposed !== true) warn(`student-perks: 蚂蚁数科官方用量查询失败：${String(error?.message ?? error)}`)
    }
  }

  /**
   * 刷新：四个数据源互不牵连，谁没配就跳过谁，谁没过期就不重打。
   * @param {{ force?: boolean }} [input] - force 时忽略缓存。
   */
  const refresh = async ({ force = false } = {}) => {
    const target = inFlight
    if (target !== null) {
      await target
      if (force !== true) return snapshot()
      // 旧任务可能拿的是旧凭证，强制刷新必须再打一轮；同批等待者共用这一轮。
      if (inFlight !== null && inFlight !== target) {
        await inFlight
        return snapshot()
      }
    }
    const now = Date.now()
    const balance = currentDeepseek()
    const creds = currentAliyunCreds()
    const ant = currentAntmass()
    const antUsage = currentAntUsage()
    const dsCache = state.cache
    const alCache = state.aliyunCache
    const antCache = state.antmassCache
    const antUsageCache = state.antUsageCache
    const dsFresh = dsCache !== null && dsCache.at > 0 && now - dsCache.at < cfg.refreshMs && dsCache.error === null
    const alFresh = alCache !== null && alCache.at > 0 && now - alCache.at < cfg.refreshMs && alCache.error === null
    const antFresh = antCache !== null && antCache.at > 0 && now - antCache.at < cfg.refreshMs && antCache.error === null
    const antUsageFresh = antUsageCache !== null && antUsageCache.at > 0 && now - antUsageCache.at < cfg.refreshMs && antUsageCache.error === null
    // 显示开关由宿主强制生效：即使绕过界面直接 POST refresh，也不会查已关闭的来源。
    const wantDeepseek = (force === true || !dsFresh) && state.prefs.balances.deepseek
    const wantAliyun = (force === true || !alFresh) && state.prefs.balances.aliyun
    const wantAnt = (force === true || !antFresh) && state.prefs.balances.antmass
    const wantAntUsage = state.prefs.balances.antUsage && antUsage.source !== null && (force === true || !antUsageFresh)
    if (wantDeepseek !== true && wantAliyun !== true && wantAnt !== true && wantAntUsage !== true) return snapshot(now)

    if (force === true && wantDeepseek === true && balance.mode === null) {
      state.cache = { ...(state.cache ?? sanitizeCache(null)), error: '没找到 DeepSeek 凭据：填一个开放平台 API Key，或登录桌面版 DeepSeek 账号' }
    }

    const generation = antGeneration
    const usageGeneration = antUsageGeneration
    const task = (async () => {
      const tasks = []
      if (wantDeepseek === true && balance.mode !== null) tasks.push(refreshBalance(balance))
      if (wantAliyun === true && creds.accessKeyId !== '' && creds.accessKeySecret !== '') tasks.push(refreshCoupons(creds))
      if (wantAnt === true && ant.cookie !== '') tasks.push(refreshAntCredits(ant.cookie, generation))
      if (wantAntUsage === true) tasks.push(refreshAntUsage(antUsage, ant.cookie, usageGeneration))
      try {
        await Promise.all(tasks)
        await persist()
        return snapshot()
      } finally {
        if (inFlight === task) inFlight = null
      }
    })()
    inFlight = task
    return task
  }

  const setDeepseek = async (patch) => {
    if ('apiKey' in patch) {
      if (patch.apiKey === null || patch.apiKey === '') {
        state.deepseek.apiKey = ''
      } else if (typeof patch.apiKey === 'string') {
        const key = patch.apiKey.trim()
        if (key.length < MIN_KEY_CHARS || key.length > MAX_KEY_CHARS) {
          throw new Error(`API Key 长度应在 ${String(MIN_KEY_CHARS)}–${String(MAX_KEY_CHARS)} 字符之间`)
        }
        state.deepseek.apiKey = key
      } else {
        throw new Error('apiKey 需要字符串或 null')
      }
      // 换了密钥就把旧余额丢掉：别让上一个账号的数字顶着新 Key 显示。
      state.cache = null
    }
    if ('baseUrl' in patch) {
      if (patch.baseUrl === null || patch.baseUrl === '') state.deepseek.baseUrl = ''
      else if (typeof patch.baseUrl === 'string' && /^https?:\/\/\S+$/i.test(patch.baseUrl.trim())) {
        state.deepseek.baseUrl = patch.baseUrl.trim().replace(/\/+$/, '')
      } else throw new Error('baseUrl 需要 http(s) 地址')
    }
    state.deepseek.updatedAt = Date.now()
    await persist()
    return snapshot()
  }

  /**
   * 面板保存阿里云凭据 / 手动券状态。凭据一改就丢缓存并立刻重查。
   * @param {object} patch - 支持 accessKeyId / accessKeySecret / endpoint / claimed / expiresAt / amount / link。
   */
  const setAliyun = async (patch) => {
    const credsChanged = 'accessKeyId' in patch || 'accessKeySecret' in patch || 'endpoint' in patch
    if (credsChanged === true) {
      const next = { ...state.aliyunCreds }
      if ('accessKeyId' in patch) {
        if (patch.accessKeyId === null) next.accessKeyId = ''
        else if (typeof patch.accessKeyId === 'string') next.accessKeyId = patch.accessKeyId.trim()
        else throw new Error('accessKeyId 需要字符串或 null')
      }
      if ('accessKeySecret' in patch) {
        if (patch.accessKeySecret === null) next.accessKeySecret = ''
        else if (typeof patch.accessKeySecret === 'string') next.accessKeySecret = patch.accessKeySecret.trim()
        else throw new Error('accessKeySecret 需要字符串或 null')
      }
      if ('endpoint' in patch) {
        const endpoint = pickText(patch.endpoint, '')
        if (endpoint === '') next.endpoint = cfg.aliyunEndpoint
        else if (endpoint === 'cn' || endpoint === 'intl' || /^https?:\/\//i.test(endpoint)) next.endpoint = endpoint
        else throw new Error('endpoint 需要 cn、intl 或 http(s) 地址')
      }
      next.updatedAt = Date.now()
      state.aliyunCreds = sanitizeAliyunCreds(next)
      state.aliyunCache = null
    }
    if (['claimed', 'expiresAt', 'amount', 'link'].some((key) => key in patch)) {
      state.aliyun = applyAliyunPatch(state.aliyun, patch, Date.now())
    }
    // 主数字选哪个指标：纯展示偏好，顺手记下来，下次打开面板还是它。
    if ('metric' in patch) {
      if (!ALIYUN_METRICS.includes(patch.metric)) {
        throw new Error('metric 需要 coupon、available、cash 或 credit')
      }
      state.prefs = sanitizePrefs({ ...state.prefs, aliyunMetric: patch.metric })
    }
    await persist()
    if (credsChanged === true) return refresh({ force: true })
    return snapshot()
  }

  /**
   * 保存或清除蚂蚁 mass 控制台会话。Cookie 一改就丢旧缓存；保存了有效内容就立刻查一次。
   * @param {{ cookie?: string | null }} patch - cookie 为空 / null 表示清除。
   */
  const setAntmass = async (patch) => {
    if (patch === null || typeof patch !== 'object') throw new Error('patch 需要对象')
    if ('cookie' in patch) {
      let next = ''
      if (patch.cookie === null || patch.cookie === '') {
        next = ''
      } else if (typeof patch.cookie === 'string') {
        const raw = patch.cookie.trim()
        if (raw.length > MAX_COOKIE_CHARS) throw new Error(`Cookie 长度不能超过 ${String(MAX_COOKIE_CHARS)} 字符`)
        next = normalizeAntCookie(raw)
        if (raw !== '' && next === '') throw new Error('Cookie 格式不对')
      } else {
        throw new Error('cookie 需要字符串或 null')
      }
      const changed = next !== state.antmass.cookie
      state.antmass = sanitizeAntmass({ cookie: next, updatedAt: Date.now() })
      if (changed) {
        state.antmassCache = null
        antGeneration += 1
      }
      await persist()
      if (next !== '') {
        return refresh({ force: true })
      }
      return snapshot()
    }
    return snapshot()
  }

  /**
   * 修改余额显示偏好。只改开关，不在这里发起网络请求；重新显示后由刷新逻辑补查。
   * @param {{ balances?: { deepseek?: boolean, aliyun?: boolean, antmass?: boolean, antUsage?: boolean } }} patch
   */
  const setPrefs = async (patch) => {
    if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('patch 需要对象')
    if ('balances' in patch) {
      if (patch.balances === null || typeof patch.balances !== 'object' || Array.isArray(patch.balances)) {
        throw new Error('balances 需要对象')
      }
      for (const name of ['deepseek', 'aliyun', 'antmass', 'antUsage']) {
        if (name in patch.balances && typeof patch.balances[name] !== 'boolean') {
          throw new Error(`balances.${name} 需要布尔值`)
        }
      }
      state.prefs = sanitizePrefs({
        ...state.prefs,
        balances: { ...state.prefs.balances, ...patch.balances },
      })
    }
    await persist()
    return snapshot()
  }

  /**
   * 保存 / 替换 / 清除官方 OpenAPI 的服务账号 AK/SK 与可选 API Key ID。
   * tokenIds 省略表示保留；空串 / [] / null 表示清空。凭据或 ID 更改后丢弃旧用量缓存。
   * @param {{ accessKeyId?: string | null, accessKeySecret?: string | null, tokenIds?: string | string[] | null }} patch
   */
  const setAntUsage = async (patch) => {
    if (patch === null || typeof patch !== 'object') throw new Error('patch 需要对象')
    const next = { ...state.antUsage, tokens: state.antUsage.tokens.map((token) => ({ ...token })) }
    let changed = false
    for (const field of ['accessKeyId', 'accessKeySecret']) {
      if (!(field in patch)) continue
      const max = field === 'accessKeyId' ? 256 : MAX_KEY_CHARS
      let value
      if (patch[field] === null || patch[field] === '') value = ''
      else if (typeof patch[field] === 'string') {
        value = patch[field].trim()
        if (value.length > max) throw new Error(`${field} 长度不能超过 ${String(max)} 字符`)
      } else throw new Error(`${field} 需要字符串或 null`)
      if (value !== next[field]) {
        next[field] = value
        changed = true
      }
    }
    if ('tokenIds' in patch) {
      const raw = patch.tokenIds
      let ids = []
      if (raw === null || raw === '') ids = []
      else if (typeof raw === 'string') ids = raw.split(/[\s,，;；]+/).map((item) => item.trim()).filter(Boolean)
      else if (Array.isArray(raw)) ids = raw.map((item) => {
        if (typeof item === 'string') return item.trim()
        if (item !== null && typeof item === 'object' && typeof item.id === 'string') {
          const id = item.id.trim()
          const name = pickText(item.name, id).slice(0, 120)
          return { id, name }
        }
        throw new Error('tokenIds 数组只能包含 ID 字符串或 { id, name }')
      })
      else throw new Error('tokenIds 需要字符串、字符串数组或 null')
      if (ids.length > 100) throw new Error('tokenIds 最多保存 100 个 API Key ID')
      const known = new Map(state.antUsage.tokens.map((token) => [token.id, token.name]))
      const tokens = []
      const seen = new Set()
      for (const item of ids) {
        const id = typeof item === 'string' ? item : item.id
        if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(id)) {
          throw new Error('API Key ID 格式不对：应填写 API Key 页面里 token-… 形式的 ID，不是明文 API Key')
        }
        if (seen.has(id)) continue
        seen.add(id)
        const name = typeof item === 'string' ? (known.get(id) ?? id) : item.name
        tokens.push({ id, name })
      }
      const beforeIds = next.tokens.map((token) => token.id).join('\n')
      const afterIds = tokens.map((token) => token.id).join('\n')
      next.tokens = tokens
      if (beforeIds !== afterIds) changed = true
    }
    if (changed === true) {
      state.antUsage = sanitizeAntUsage({ ...next, updatedAt: Date.now() })
      state.antUsageCache = null
      antUsageGeneration += 1
    }
    await persist()
    const creds = currentAntUsage()
    if (changed === true && creds.source !== null) return refresh({ force: true })
    return snapshot()
  }

  antLogin = createAntLogin({
    // 登录窗口拿到有效会话后走与手动保存完全相同的入口：落盘 + 清缓存 + 立即查询。
    onCookie: async (cookie) => { await setAntmass({ cookie }) },
    profileDir: cfg.antLoginProfileDir,
    logger,
    fetchImpl: options.fetchImpl,
    fetchTimeoutMs: cfg.timeoutMs,
    baseUrl: cfg.antBaseUrl,
  })

  const start = () => {
    if (cfg.autoRefresh !== true) return
    started = true
    void refresh()
  }

  const stop = () => {
    disposed = true
    started = false
    antLogin.stop()
  }

  const startAntLogin = async () => {
    antLogin.start()
    return snapshot()
  }

  const cancelAntLogin = async () => {
    await antLogin.cancel()
    return snapshot()
  }

  return { cfg, snapshot, refresh, setDeepseek, setAliyun, setAntmass, setAntUsage, setPrefs, startAntLogin, cancelAntLogin, start, stop }
}

/**
 * cordis 入口。
 * @param {any} ctx - 插件上下文。
 * @param {Record<string, unknown>} config - 行配置。
 */
export function apply(ctx, config) {
  const cfg = normalizeConfig(config)
  const logger = ctx.logger
  const host = createHost(cfg, { logger })

  ctx.effect(() => () => { host.stop() })

  ctx.inject(['webServer'], (webCtx) => {
    if (cfg.controlRoute !== true) return
    registerRoutes(webCtx, host)
    logger?.info?.(`student-perks: 面板接口已挂上 → ${cfg.stateFile}`)
  })

  host.start()
  logger?.info?.(`student-perks: 已启用，刷新间隔 ${String(Math.round(cfg.refreshMs / 1000))} 秒，状态文件 ${cfg.stateFile}`)
}
