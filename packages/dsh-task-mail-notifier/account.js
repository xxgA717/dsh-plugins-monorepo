/**
 * 邮箱账号：面板里那套「换一个邮箱」表单的宿主侧。
 *
 * 为什么要单独一个文件而不是继续塞进 cordis 配置：cordis 的配置行改起来要
 * 重启（`cordis.patch.yml` 是启动时读的），而换邮箱这种事应该是点两下就完事。
 * 所以账号落一份 `account.json`（0600），启动时覆盖配置里的默认值，运行中
 * 改了就立刻换掉内存里的 transport —— 下一封信就走新账号。
 *
 * 安全边界：`account.json` 里是明文授权码（和 cordis.patch.yml 里那份一样，都是
 * 本机用户自己的文件）。对外接口只回 `hasPassword`，**从不**回密码本身。
 */

import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { dirname } from 'node:path'

/**
 * 常见邮箱的服务器预设。前端拿它做「输入 @qq.com 就自动填好服务器」，
 * 后端拿它做校验提示，两边共用一份，避免教程与代码对不上。
 */
export const PRESETS = [
  { suffix: '163.com', host: 'smtp.163.com', port: 465, secure: true, code: '163 邮箱 → 设置 → POP3/SMTP/IMAP → 新增授权密码' },
  { suffix: '126.com', host: 'smtp.126.com', port: 465, secure: true, code: '126 邮箱 → 设置 → POP3/SMTP/IMAP → 新增授权密码' },
  { suffix: 'yeah.net', host: 'smtp.yeah.net', port: 465, secure: true, code: 'yeah.net 与 163 同后台，授权密码在同一页' },
  { suffix: 'qq.com', host: 'smtp.qq.com', port: 465, secure: true, code: 'QQ 邮箱 → 设置 → 账号 → POP3/IMAP/SMTP → 生成授权码' },
  { suffix: 'foxmail.com', host: 'smtp.qq.com', port: 465, secure: true, code: 'Foxmail 邮箱与 QQ 邮箱同一个后台，授权码通用' },
  { suffix: 'gmail.com', host: 'smtp.gmail.com', port: 465, secure: true, code: 'Google 账号 → 安全性 → 两步验证 → 应用专用密码（16 位）' },
  { suffix: 'outlook.com', host: 'smtp.office365.com', port: 587, secure: false, code: '微软账号 → 安全 → 高级安全选项 → 应用密码' },
  { suffix: 'hotmail.com', host: 'smtp.office365.com', port: 587, secure: false, code: '微软账号 → 安全 → 高级安全选项 → 应用密码' },
  { suffix: 'live.com', host: 'smtp.office365.com', port: 587, secure: false, code: '微软账号 → 安全 → 高级安全选项 → 应用密码' },
  { suffix: 'sina.com', host: 'smtp.sina.com', port: 465, secure: true, code: '新浪邮箱 → 设置 → 客户端 POP/SMTP → 开启并生成授权码' },
  { suffix: '139.com', host: 'smtp.139.com', port: 465, secure: true, code: '139 邮箱 → 设置 → 账户与安全 → 授权码' },
  { suffix: 'aliyun.com', host: 'smtp.aliyun.com', port: 465, secure: true, code: '阿里邮箱 → 设置 → 客户端设置 → 开启 SMTP 并生成密码' },
]

const ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const HOSTNAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i

/** 表单填错时要让用户看到具体哪一格错了，所以错误里带 field。 */
export class AccountError extends Error {
  constructor(message, field) {
    super(message)
    this.name = 'AccountError'
    this.field = field
  }
}

/** 按域名找预设；找不到返回 null（用户得自己填服务器）。 */
export function presetFor(address) {
  const at = String(address ?? '').lastIndexOf('@')
  if (at < 0) return null
  const domain = String(address).slice(at + 1).trim().toLowerCase()
  return PRESETS.find(entry => entry.suffix === domain) ?? null
}

/** 收件人允许写成一串（逗号/分号/空白分隔），统一成数组。 */
export function splitRecipients(value) {
  if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean)
  return String(value ?? '').split(/[,;\s]+/).map(item => item.trim()).filter(Boolean)
}

/**
 * 把「表单 + 已有账号」合成一个完整账号，逐格校验。
 *
 * `previous` 只用来补 `password`：界面上密码框留空表示「不改」，
 * 这样用户改个收件人不必重新去复制一遍授权码。
 *
 * @param {object} input - 表单提交的内容。
 * @param {object|null} previous - 当前生效的账号（含 password）。
 * @param {string} [defaultFromName] - 配置里的发件人显示名。
 * @returns {{ user: string, password: string, host: string, port: number, secure: boolean, from: string, fromName: string, to: string[] }}
 */
export function composeAccount(input, previous, defaultFromName = 'DSH 任务提醒') {
  const user = String(input?.user ?? previous?.user ?? '').trim()
  if (user === '') throw new AccountError('请填邮箱地址', 'user')
  if (!ADDRESS.test(user)) throw new AccountError('邮箱地址看起来不对（要形如 name@example.com）', 'user')

  const typedPassword = typeof input?.password === 'string' ? input.password.trim() : ''
  // 换了个邮箱却把密码框留空：沿用上一个账号的授权码只会 535，说清楚比猜好。
  if (typedPassword === '' && previous?.user !== undefined && previous.user !== ''
    && String(previous.user).toLowerCase() !== user.toLowerCase()) {
    throw new AccountError('换了邮箱地址，需要重新填新邮箱的授权码', 'password')
  }
  const password = typedPassword !== '' ? typedPassword : String(previous?.password ?? '')
  if (password === '') throw new AccountError('请填授权码（不是登录密码）', 'password')

  // 换了个邮箱地址：服务器/端口/发件地址都不该再继承上一个账号的（smtp.163.com 配
  // qq 的授权码只会 535）。所以「地址变了」时一律按新域名的预设重来，用户显式填的
  // 字段仍然优先。
  const addressChanged = previous?.user !== undefined && String(previous.user).trim() !== ''
    && String(previous.user).trim().toLowerCase() !== user.toLowerCase()
  const inherited = (key) => (addressChanged ? undefined : previous?.[key])

  const preset = presetFor(user)
  const typedHost = typeof input?.host === 'string' ? input.host.trim().toLowerCase() : ''
  const host = typedHost !== '' ? typedHost : (inherited('host') ?? preset?.host ?? '')
  if (host === '') throw new AccountError('请填 SMTP 服务器，例如 smtp.163.com', 'host')
  if (!HOSTNAME.test(host)) throw new AccountError('SMTP 服务器只能填主机名，不要带协议或路径', 'host')

  const rawPort = input?.port ?? inherited('port') ?? preset?.port ?? 465
  const port = Number(rawPort)
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new AccountError('端口必须是 1–65535 的整数', 'port')

  const secure = typeof input?.secure === 'boolean'
    ? input.secure
    : (inherited('secure') ?? preset?.secure ?? true)

  const to = splitRecipients(input?.to ?? previous?.to ?? [user])
  if (to.length === 0) throw new AccountError('请填至少一个收件人', 'to')
  for (const address of to) {
    if (!ADDRESS.test(address)) throw new AccountError(`收件人「${address}」不是邮箱地址`, 'to')
  }

  // 发件地址默认等于登录账号（163/QQ 强制这条）；换号时跟着换。
  const typedFrom = typeof input?.from === 'string' ? input.from.trim() : ''
  const inheritedFrom = inherited('from')
  const from = typedFrom !== ''
    ? typedFrom
    : (inheritedFrom !== undefined && inheritedFrom !== previous?.user ? inheritedFrom : user)
  if (!ADDRESS.test(from)) throw new AccountError('发件地址不是邮箱地址', 'from')

  const fromName = String(input?.fromName ?? previous?.fromName ?? defaultFromName).trim().slice(0, 60) || defaultFromName

  return { user, password, host, port, secure, from, fromName, to }
}

/**
 * 读 `account.json`。文件不存在或坏掉都返回 null（= 用配置里的账号）。
 * @param {string} file - account.json 路径。
 * @returns {Promise<object|null>} 落盘的账号。
 */
export async function readAccount(file) {
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8'))
    return validateStored(parsed)
  } catch {
    return null
  }
}

/** 启动时是同步上下文（apply 不能 await），所以另给一个同步读。 */
export function readAccountSync(file) {
  try {
    return validateStored(JSON.parse(readFileSync(file, 'utf8')))
  } catch {
    return null
  }
}

/** 只认「至少填了 user 和 password」的记录，别的一律当没配过。 */
function validateStored(parsed) {
  if (parsed === null || typeof parsed !== 'object') return null
  if (typeof parsed.user !== 'string' || typeof parsed.password !== 'string') return null
  return parsed
}

/**
 * 原子写 `account.json`，顺手把权限收到 0600（Windows 上这条基本是空操作，
 * 但换到 POSIX 上就是真保护）。
 * @param {string} file - account.json 路径。
 * @param {object} account - composeAccount 的产物。
 * @returns {Promise<object>} 落盘后的记录（带 updatedAt）。
 */
export async function writeAccount(file, account) {
  const record = { ...account, updatedAt: Date.now() }
  await mkdir(dirname(file), { recursive: true })
  const temp = `${file}.tmp-${String(process.pid)}`
  await writeFile(temp, `${JSON.stringify(record, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  await chmod(temp, 0o600).catch(() => {})
  await rename(temp, file)
  return record
}

/**
 * 给界面看的样子：密码永远不出现，只告诉你「设过没有」。
 * @param {object} account - 当前生效的账号。
 * @param {boolean} fromPanel - 这份账号是不是面板里存下来的。
 * @returns {object} 可安全返回给浏览器的摘要。
 */
export function describeAccount(account, fromPanel) {
  return {
    user: account.user,
    host: account.host,
    port: account.port,
    secure: account.secure !== false,
    from: account.from,
    fromName: account.fromName,
    to: [...account.to],
    hasPassword: String(account.password ?? '') !== '',
    source: fromPanel ? 'panel' : 'config',
    preset: presetFor(account.user),
  }
}