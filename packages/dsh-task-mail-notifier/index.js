/**
 * dsh-task-mail-notifier — Host half.
 *
 * Folds the durable session event stream into a per-session snapshot of the
 * current turn, and when a turn ends it mails that snapshot through SMTP so the
 * phone gets the notification even when the app is in the background.
 *
 * Design constraints this file keeps:
 *  - No dependencies: `node:*` only, so nothing has to be installed alongside
 *    the bundle and no version can drift.
 *  - No deprecated reads: state comes from observed events, never from
 *    `session.ownEvents()` / `snapshotEvents()`.
 *  - Every registration and timer is disposed through `ctx.effect`, so
 *    disabling the plugin leaves no listener, timer, or socket behind.
 *  - A failing send never breaks the session: it is logged, queued for the next
 *    activation, and swallowed.
 */

import { appendFile, mkdir, readFile, rename, writeFile, stat } from 'node:fs/promises'
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { homedir } from 'node:os'
import { composeMail, localStamp, reasonStyle } from './compose.js'
import { sendMail } from './smtp.js'
import { registerControl, writeState } from './control.js'
import { apply as applyWhalePatch } from './whale.js'
import { AccountError, PRESETS, composeAccount, describeAccount, readAccountSync, writeAccount } from './account.js'

/** Turn-end kinds the plugin understands. */
const KNOWN_REASONS = ['completed', 'blocked', 'error', 'max-tokens', 'aborted', 'interrupted', 'forked']

/** Defaults for every supported config key. */
const DEFAULTS = {
  host: 'smtp.163.com',
  port: 465,
  secure: true,
  fromName: 'DSH 任务提醒',
  notifyOn: ['completed', 'blocked', 'error', 'max-tokens'],
  /**
   * Quiet window: a new turn inside it cancels the pending mail (the task is not done yet).
   * 3 秒足够躲开「刚结束就被追问一句」，又不至于让人等一封已经写好的信；
   * 想更快/更稳都可以在 state.json 里改 `settleMs`，运行时立刻生效。
   */
  settleMs: 3_000,
  /** Turns shorter than this are small talk, not a task. */
  minTurnMs: 4_000,
  /** Never mail the same session twice inside this window. */
  cooldownMs: 60_000,
  /** Global flood guard across all sessions. */
  maxPerHour: 12,
  timeoutMs: 20_000,
  retries: 2,
  includePrompt: true,
  excerptChars: 600,
  includeSubagents: false,
  notifyOnStart: false,
  dryRun: false,
  /** 暴露 /dsh-task-mail-notifier/* 控制端点（界面上的开关靠它）。 */
  controlRoute: true,
  /** 启动时给 dsh-whale-widget 打「任务完成语音即时静音」补丁（幂等）。 */
  patchWhaleVoice: true,
  /** IM 会话（dsh-im 之类）结束后不发信：回答已经推回聊天窗口，再发一封是重复。 */
  skipIm: true,
  /** 认「这是 IM 会话」的 cwd 正则（大小写不敏感）：默认认 $DSH_HOME/im/* 与 ~/.dsh-im/*。 */
  imSessionPattern: '[/\\\\](\\.dsh[/\\\\]im|\\.dsh-im)([/\\\\]|$)',
  /** 面板里换过的账号落这里，启动时覆盖上面的 user/password/host/…。 */
  accountFile: '',
}

/** Coerce a scalar, array, or delimited string into a trimmed string list. */
function toList(value) {
  if (value === undefined || value === null) return []
  const raw = Array.isArray(value) ? value : String(value).split(/[,;\s]+/)
  return raw.map(item => String(item).trim()).filter(item => item !== '')
}

/** Resolve a secret from the literal config, an environment variable, or a file. */
function resolveSecret(input, key) {
  const literal = input[key]
  if (literal !== undefined && literal !== null && String(literal) !== '') return String(literal)
  const envName = input[`${key}Env`]
  if (typeof envName === 'string' && envName !== '' && process.env[envName] !== undefined) {
    return String(process.env[envName])
  }
  const fileName = input[`${key}File`]
  if (typeof fileName === 'string' && fileName !== '') {
    try { return readFileSync(fileName, 'utf8').trim() } catch { /* fall through to the empty value */ }
  }
  return ''
}

/**
 * Validate and clamp the loader-supplied config.
 * @param {Record<string, unknown> | undefined} raw - row config from the bundle patch.
 * @returns {Record<string, any>} complete configuration.
 */
export function normalizeConfig(raw) {
  const input = raw ?? {}
  const text = (key, fallback = '') => {
    const value = input[key]
    return value === undefined || value === null || String(value) === '' ? fallback : String(value)
  }
  const number = (key, minimum, maximum) => {
    const fallback = DEFAULTS[key]
    const value = Number(input[key] === undefined || input[key] === null ? fallback : input[key])
    if (!Number.isFinite(value)) return fallback
    return Math.min(maximum, Math.max(minimum, value))
  }
  const flag = (key) => {
    const value = input[key]
    if (value === undefined || value === null) return DEFAULTS[key]
    if (typeof value === 'boolean') return value
    return !['false', '0', 'no', 'off', ''].includes(String(value).trim().toLowerCase())
  }

  // 账号、授权码、收件人都可以晚点给 —— 面板里填一次就落到
  // `~/.dsh/task-mail-notifier/account.json`（仓库外面、0600）。缺着启动不算错误，
  // 只是暂时不发信；这样仓库里就不必塞一份明文凭据才能跑起来。
  const user = resolveSecret(input, 'user').trim()
  const password = resolveSecret(input, 'password')
  const recipients = toList(input.to ?? input.recipients)

  const requested = toList(input.notifyOn ?? DEFAULTS.notifyOn)
  const notifyOn = requested.filter(kind => KNOWN_REASONS.includes(kind))
  const home = process.env.DSH_HOME !== undefined && process.env.DSH_HOME !== ''
    ? process.env.DSH_HOME
    : join(homedir(), '.dsh')

  return {
    host: text('host', DEFAULTS.host),
    port: number('port', 1, 65_535),
    secure: flag('secure'),
    user,
    password,
    from: text('from', user),
    fromName: text('fromName', DEFAULTS.fromName),
    to: recipients,
    notifyOn: notifyOn.length > 0 ? notifyOn : [...DEFAULTS.notifyOn],
    settleMs: number('settleMs', 0, 600_000),
    minTurnMs: number('minTurnMs', 0, 3_600_000),
    cooldownMs: number('cooldownMs', 0, 86_400_000),
    maxPerHour: number('maxPerHour', 1, 1_000),
    timeoutMs: number('timeoutMs', 2_000, 120_000),
    retries: number('retries', 0, 5),
    includePrompt: flag('includePrompt'),
    excerptChars: number('excerptChars', 80, 20_000),
    includeSubagents: flag('includeSubagents'),
    notifyOnStart: flag('notifyOnStart'),
    dryRun: flag('dryRun'),
    controlRoute: flag('controlRoute'),
    patchWhaleVoice: flag('patchWhaleVoice'),
    skipIm: flag('skipIm'),
    imSessionPattern: text('imSessionPattern', DEFAULTS.imSessionPattern),
    logFile: text('logFile', join(home, 'logs', 'task-mail-notifier.jsonl')),
    queueFile: text('queueFile', join(home, 'task-mail-notifier', 'pending.jsonl')),
    stateFile: text('stateFile', join(home, 'task-mail-notifier', 'state.json')),
    accountFile: text('accountFile', join(home, 'task-mail-notifier', 'account.json')),
  }
}

/** Concatenate the text blocks of a model-visible message. */
function textOf(content) {
  if (!Array.isArray(content)) return ''
  return content
    .filter(block => block !== null && typeof block === 'object' && block.type === 'text')
    .map(block => String(block.text ?? ''))
    .join('\n')
}

/** Sleep for a bounded delay. */
const sleep = ms => new Promise(resolve => { const timer = setTimeout(resolve, ms); timer.unref?.() })

/**
 * Register the notifier.
 * @param {object} ctx - plugin context.
 * @param {Record<string, unknown>} config - row config.
 */
export function apply(ctx, config) {
  const cfg = normalizeConfig(config)
  const logger = ctx.logger

  /** Session id → folded turn state. */
  const states = new Map()
  /** Live timers, disposer-owned. */
  const timers = new Set()
  /** Delivery timestamps for the hourly flood guard. */
  const sentStamps = []
  /** Serializes writes to the log and the queue file. */
  let fileChain = Promise.resolve()
  let disposed = false

  // 界面上那个开关的落点：state.json 说关就关。没写过文件 = 开着（插件配置本身
  // 就是「我要提醒」的意思），所以升级不会把已有的邮件静默掉。
  let notifyEnabled = true
  // 第二个开关：IM 会话不发信。默认跟配置走（出厂为开）。
  let skipImEnabled = cfg.skipIm
  // 静默窗口也能运行时调（state.json 的 settleMs）：写盘即生效，不用重启。
  let settleMs = cfg.settleMs
  let toggledAt = null
  try {
    const persisted = JSON.parse(readFileSync(cfg.stateFile, 'utf8'))
    if (persisted !== null && typeof persisted === 'object') {
      if (typeof persisted.enabled === 'boolean') notifyEnabled = persisted.enabled
      if (typeof persisted.skipIm === 'boolean') skipImEnabled = persisted.skipIm
      if (Number.isFinite(persisted.settleMs)) settleMs = Math.max(0, Math.min(600_000, persisted.settleMs))
      toggledAt = Number(persisted.updatedAt) || null
    }
  } catch { /* 没写过 → 保持出厂值 */ }

  // 生效中的邮箱账号：配置里的那份，被 account.json（面板里存的）覆盖。
  // 之后所有发信都读 `transport`，所以换账号不需要重启。
  let transport = {
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    user: cfg.user,
    password: cfg.password,
    from: cfg.from,
    fromName: cfg.fromName,
    to: cfg.to,
  }
  let accountFromPanel = false
  {
    const stored = readAccountSync(cfg.accountFile)
    if (stored !== null) {
      try {
        transport = composeAccount(stored, null, cfg.fromName)
        accountFromPanel = true
      } catch (error) {
        logger.warn(`task-mail-notifier: account.json 不完整（${String(error?.message ?? error)}），继续用配置里的账号`)
      }
    }
  }

  /**
   * 账号齐了没（账号 + 授权码 + 至少一个收件人）。仓库里不带凭据，所以这里可能是
   * false —— 那时只是不发信，面板照样能打开、能填、能存。
   */
  const accountReady = () => transport.user !== '' && transport.password !== '' && transport.to.length > 0
  const missingAccountField = () => {
    if (transport.user === '') return 'SMTP 账号'
    if (transport.password === '') return '授权码'
    if (transport.to.length === 0) return '收件人'
    return null
  }
  if (!accountReady()) {
    logger.warn(`task-mail-notifier: 还没配邮箱账号（缺 ${String(missingAccountField())}）；在侧边栏「✉️ 账号」里填一次就会自动启用，期间不发信`)
  }

  const setTimer = (fn, ms) => {
    const timer = setTimeout(() => { timers.delete(timer); if (!disposed) void fn() }, ms)
    timer.unref?.()
    timers.add(timer)
    return timer
  }
  const clearTimer = (timer) => {
    if (timer === undefined || timer === null) return
    clearTimeout(timer)
    timers.delete(timer)
  }

  /** Append one JSON line, rotating the file once it grows past 4 MiB. */
  const logLine = (record) => {
    const line = `${JSON.stringify({ time: Date.now(), stamp: localStamp(Date.now()), ...record })}\n`
    fileChain = fileChain.then(async () => {
      try {
        await mkdir(dirname(cfg.logFile), { recursive: true })
        try {
          const info = await stat(cfg.logFile)
          if (info.size > 4 * 1024 * 1024) await rename(cfg.logFile, `${cfg.logFile}.1`)
        } catch { /* first write */ }
        await appendFile(cfg.logFile, line, 'utf8')
      } catch { /* logging must never break a turn */ }
    })
    return fileChain
  }

  /** Persist a mail whose delivery failed, so the next activation can retry it. */
  const enqueue = async (entry) => {
    try {
      await mkdir(dirname(cfg.queueFile), { recursive: true })
      await appendFile(cfg.queueFile, `${JSON.stringify(entry)}\n`, 'utf8')
    } catch (error) {
      logger.warn(`task-mail-notifier: 无法写入待发队列 ${cfg.queueFile}: ${String(error)}`)
    }
  }

  /** Read, retry, and rewrite the pending queue. */
  const flushQueue = async () => {
    let lines
    try { lines = (await readFile(cfg.queueFile, 'utf8')).split('\n').filter(line => line.trim() !== '') } catch { return }
    if (lines.length === 0) return
    const remaining = []
    let delivered = 0
    for (const line of lines) {
      let entry
      try { entry = JSON.parse(line) } catch { continue }
      if (delivered >= 5) { remaining.push(line); continue }
      try {
        await sendMail({
          host: transport.host, port: transport.port, secure: transport.secure,
          user: transport.user, password: transport.password,
          from: transport.from, fromName: transport.fromName, to: transport.to,
          subject: entry.subject, text: entry.text, html: entry.html,
          timeoutMs: cfg.timeoutMs,
        })
        delivered += 1
        await logLine({ event: 'queue/delivered', subject: entry.subject })
      } catch (error) {
        remaining.push(line)
      }
    }
    try {
      if (remaining.length === 0) await writeFile(cfg.queueFile, '', 'utf8')
      else await writeFile(cfg.queueFile, `${remaining.join('\n')}\n`, 'utf8')
    } catch { /* the queue stays as it was */ }
    if (delivered > 0) logger.info(`task-mail-notifier: 补发了 ${delivered} 封积压提醒`)
  }

  /** True when a session is a real user task, not a delegated child run. */
  const eligible = (session) => {
    if (cfg.includeSubagents) return true
    const header = session?.header ?? {}
    if (header.origin === 'subagent') return false
    return Number(header.delegationDepth ?? 0) === 0
  }

  /**
   * IM 会话的判定：看工作目录。
   *
   * 宿主的 `user/message.source` 对「浏览器」和「IM 插件」都是 `{kind:'user', rpcId}`，
   * rpcId 分不出来；但 dsh-im 给每个渠道单独开工作目录（实测
   * `C:\Users\<用户>\.dsh\im\dsh-im-weixin`），会话 header 里带着它，所以按 cwd 认。
   * 认不出来（自定义了 IM 工作目录）时用 imSessionPattern 补，或干脆关掉这个闸门。
   */
  let imMatcher = null
  if (cfg.imSessionPattern !== '') {
    try {
      imMatcher = new RegExp(cfg.imSessionPattern, 'i')
    } catch (error) {
      logger.warn(`task-mail-notifier: imSessionPattern 不是合法正则（${String(error?.message ?? error)}），IM 会话识别已停用`)
    }
  }
  const isImSession = (session) => {
    if (imMatcher === null) return false
    const cwd = String(session?.header?.cwd ?? '')
    return cwd !== '' && imMatcher.test(cwd)
  }

  /** Folded state for one session, created on first sight. */
  const stateOf = (session) => {
    let state = states.get(session.id)
    if (state === undefined) {
      if (states.size > 400) states.delete(states.keys().next().value)
      state = {
        sessionId: session.id,
        cwd: session.header?.cwd,
        viaIm: isImSession(session),
        title: '',
        turn: 0,
        turnStartedAt: 0,
        toolCalls: 0,
        prompt: '',
        reply: '',
        model: '',
        timer: null,
        lastSentAt: 0,
      }
      states.set(session.id, state)
    }
    return state
  }

  /** Observe one durable session event. */
  const onSessionEvent = (session, event) => {
    if (disposed || !eligible(session)) return
    const state = stateOf(session)
    switch (event.type) {
      case 'turn/start':
        // A new turn means the previous one was not the end of the task.
        clearTimer(state.timer)
        state.timer = null
        state.turn = event.data.turn
        state.turnStartedAt = event.time
        state.toolCalls = 0
        state.prompt = ''
        state.reply = ''
        return
      case 'user/message':
        if (event.data.source?.kind !== 'user') return
        state.prompt = textOf(event.data.content).trim()
        return
      case 'assistant/message': {
        const text = textOf(event.data.message?.content).trim()
        if (text !== '') state.reply = text
        return
      }
      case 'tool/call':
        state.toolCalls += 1
        return
      case 'request/context': {
        const provider = event.data.provider ?? ''
        const model = event.data.model ?? ''
        if (provider !== '' || model !== '') state.model = provider === '' ? model : `${provider}/${model}`
        return
      }
      case 'session/title':
        if (typeof event.data.title === 'string' && event.data.title.trim() !== '') state.title = event.data.title.trim()
        return
      case 'turn/end':
        onTurnEnd(session, state, event)
        return
      default:
    }
  }

  /** Decide whether this turn end deserves a mail, then schedule it. */
  const onTurnEnd = (session, state, event) => {
    // 第一道闸门：界面上关掉了就完全不发（连冷却/额度都不耗）。
    if (!notifyEnabled) {
      void logLine({ event: 'skip/disabled', sessionId: session.id })
      return
    }
    // 第二道闸门：IM 会话（dsh-im 之类）—— 回答已经推回聊天窗口了，再来封邮件是重复。
    if (skipImEnabled && state.viaIm === true) {
      void logLine({ event: 'skip/im', sessionId: session.id, cwd: state.cwd ?? '' })
      return
    }
    const reason = event.data.reason ?? { kind: 'completed' }
    const finishedAt = event.time
    const durationMs = state.turnStartedAt > 0 ? Math.max(0, finishedAt - state.turnStartedAt) : 0
    const snapshot = {
      sessionId: session.id,
      cwd: state.cwd ?? session.header?.cwd,
      title: state.title,
      turn: event.data.turn,
      reason,
      durationMs,
      toolCalls: state.toolCalls,
      prompt: state.prompt,
      reply: state.reply,
      model: state.model,
      finishedAt,
    }
    state.turnStartedAt = 0
    if (!cfg.notifyOn.includes(reason.kind)) {
      void logLine({ event: 'skip/reason', sessionId: session.id, reason: reason.kind })
      return
    }
    if (durationMs < cfg.minTurnMs) {
      void logLine({ event: 'skip/short', sessionId: session.id, durationMs, minTurnMs: cfg.minTurnMs })
      return
    }
    clearTimer(state.timer)
    state.timer = setTimer(() => dispatch(state, snapshot), Math.max(0, settleMs))
  }

  /** Mail one turn, with retries, queueing, and every guard applied. */
  const dispatch = async (state, snapshot) => {
    state.timer = null
    if (!accountReady()) {
      void logLine({ event: 'skip/no-account', sessionId: state.sessionId, missing: missingAccountField() })
      return
    }
    const now = Date.now()
    // 从「回合结束」到「开始投递」等了多久：静默窗口 + 调度抖动，日志里能直接看到。
    const waitedMs = Number.isFinite(snapshot.finishedAt) && snapshot.finishedAt > 0 ? now - snapshot.finishedAt : null
    if (state.lastSentAt > 0 && now - state.lastSentAt < cfg.cooldownMs) {
      void logLine({ event: 'skip/cooldown', sessionId: state.sessionId, sinceLast: now - state.lastSentAt })
      return
    }
    while (sentStamps.length > 0 && now - sentStamps[0] > 3_600_000) sentStamps.shift()
    if (sentStamps.length >= cfg.maxPerHour) {
      void logLine({ event: 'skip/quota', sessionId: state.sessionId, maxPerHour: cfg.maxPerHour })
      return
    }
    // The title is generated after the turn ends; pick up whatever arrived during the quiet window.
    const finalSnapshot = { ...snapshot, title: state.title !== '' ? state.title : snapshot.title }
    const mail = composeMail(finalSnapshot, { excerptChars: cfg.excerptChars, includePrompt: cfg.includePrompt })
    if (cfg.dryRun) {
      void logLine({ event: 'dry-run', sessionId: state.sessionId, subject: mail.subject, waitedMs })
      logger.info(`task-mail-notifier: [dry-run] ${mail.subject}`)
      return
    }
    let lastError
    for (let attempt = 0; attempt <= cfg.retries; attempt += 1) {
      if (disposed) return
      try {
        const result = await sendMail({
          host: transport.host, port: transport.port, secure: transport.secure,
          user: transport.user, password: transport.password,
          from: transport.from, fromName: transport.fromName, to: transport.to,
          subject: mail.subject, text: mail.text, html: mail.html,
          timeoutMs: cfg.timeoutMs,
        })
        const sentAt = Date.now()
        state.lastSentAt = sentAt
        sentStamps.push(sentAt)
        void logLine({
          event: 'sent', sessionId: state.sessionId, subject: mail.subject,
          accepted: result.accepted, attempt: attempt + 1,
          waitedMs,
          latencyMs: Number.isFinite(snapshot.finishedAt) && snapshot.finishedAt > 0 ? sentAt - snapshot.finishedAt : null,
          smtpMs: Date.now() - sentAt,
        })
        return
      } catch (error) {
        lastError = error
        void logLine({
          event: 'send/failed', sessionId: state.sessionId, subject: mail.subject,
          attempt: attempt + 1, error: error?.message ?? String(error),
        })
        if (attempt < cfg.retries) await sleep(1_500 * (attempt + 1) ** 2)
      }
    }
    const message = lastError?.message ?? String(lastError)
    logger.warn(`task-mail-notifier: 发送提醒失败（${mail.subject}）：${message}；已转入待发队列`)
    await enqueue({ queuedAt: Date.now(), subject: mail.subject, text: mail.text, html: mail.html, error: message })
  }

  /** Mail a one-off "the notifier is alive" message. */
  const aliveMail = (kind, account = transport) => {
    const isTest = kind === 'test'
    return composeMail({
      sessionId: null,
      title: isTest ? '测试邮件' : '任务邮件提醒已启用',
      reason: { kind: 'completed' },
      durationMs: null,
      prompt: isTest
        ? '这是一封测试信：能收到它，说明 SMTP 账号、授权码和收件人都配对了。'
        : '这是一封启用确认信：DSH 里任何一个回合结束时，你都会收到一封类似的提醒。',
      reply: `收件人：${account.to.join(', ')}\n发信服务器：${account.host}:${account.port}\n`
        + `静默窗口：${String(Math.round(settleMs / 1000))} 秒 · 会话冷却：${String(Math.round(cfg.cooldownMs / 1000))} 秒\n`
        + `当前提醒状态：${notifyEnabled ? '开' : '关'}`,
      finishedAt: Date.now(),
    }, {
      excerptChars: cfg.excerptChars,
      subject: isTest ? '【DSH】🧪 测试邮件' : '【DSH】📬 任务邮件提醒已启用',
      badge: isTest ? '🧪 测试' : '📬 已就绪',
      detail: isTest ? '手动触发的一封测试信' : '插件已经跑起来了，等你下一次任务结束',
    })
  }

  /** 单发一封证明信；失败只记日志，绝不打扰会话。 */
  const announce = async (kind) => {
    const mail = aliveMail(kind)
    if (!accountReady()) {
      void logLine({ event: `${kind}/skipped`, reason: 'no-account', missing: missingAccountField() })
      return false
    }
    if (cfg.dryRun) {
      logger.info(`task-mail-notifier: [dry-run] ${mail.subject}`)
      return true
    }
    try {
      await sendMail({
        host: transport.host, port: transport.port, secure: transport.secure,
        user: transport.user, password: transport.password,
        from: transport.from, fromName: transport.fromName, to: transport.to,
        subject: mail.subject,
        text: mail.text, html: mail.html, timeoutMs: cfg.timeoutMs,
      })
      void logLine({ event: `${kind}/sent`, subject: mail.subject })
      return true
    } catch (error) {
      const message = error?.message ?? String(error)
      logger.warn(`task-mail-notifier: ${kind === 'test' ? '测试信' : '启用确认信'}发送失败：${message}`)
      void logLine({ event: `${kind}/failed`, error: message })
      return false
    }
  }

  /** 界面上的「发一封测试信」按钮：失败要回话，所以抛错。 */
  const sendTestMail = async () => {
    if (!accountReady()) throw new AccountError('还没配邮箱账号：在「✉️ 账号」里填一次再发', 'user')
    const mail = aliveMail('test')
    if (cfg.dryRun) {
      void logLine({ event: 'test/dry-run', subject: mail.subject })
      return { subject: mail.subject }
    }
    await sendMail({
      host: transport.host, port: transport.port, secure: transport.secure,
      user: transport.user, password: transport.password,
      from: transport.from, fromName: transport.fromName, to: transport.to,
      subject: mail.subject,
      text: mail.text, html: mail.html, timeoutMs: cfg.timeoutMs,
    })
    void logLine({ event: 'test/sent', subject: mail.subject })
    return { subject: mail.subject }
  }

  // ── 面板里的「换一个邮箱」 ──────────────────────────────────────────
  /** 当前账号摘要（不含授权码）+ 域名预设 + 教程地址。 */
  const getAccount = () => ({
    account: describeAccount(transport, accountFromPanel),
    presets: PRESETS,
    setupUrl: '/dsh-task-mail-notifier/setup.html',
  })

  /** 换账号：校验 → 落盘（0600）→ 立刻换内存里的 transport，下一封信就走新账号。 */
  const saveAccount = async (payload) => {
    const next = composeAccount(payload, transport, cfg.fromName)
    await writeAccount(cfg.accountFile, next)
    transport = next
    accountFromPanel = true
    void logLine({ event: 'account/saved', user: next.user, host: next.host, port: next.port, to: next.to })
    logger.info(`task-mail-notifier: 换发信账号 → ${next.user} 经 ${next.host}:${next.port}，收件人 ${next.to.join(', ')}`)
    return { account: describeAccount(next, true) }
  }

  /** 用「还没保存的那组参数」真发一封：填错了当场就知道，不用先存。 */
  const testAccount = async (payload) => {
    const candidate = composeAccount(payload, transport, cfg.fromName)
    const mail = aliveMail('test', candidate)
    const shown = describeAccount(candidate, false)
    if (cfg.dryRun) {
      void logLine({ event: 'account/test-dry-run', user: candidate.user, host: candidate.host })
      return { subject: mail.subject, ms: 0, dryRun: true, account: shown }
    }
    const startedAt = Date.now()
    const result = await sendMail({
      host: candidate.host, port: candidate.port, secure: candidate.secure,
      user: candidate.user, password: candidate.password,
      from: candidate.from, fromName: candidate.fromName, to: candidate.to,
      subject: mail.subject, text: mail.text, html: mail.html, timeoutMs: cfg.timeoutMs,
    })
    const ms = Date.now() - startedAt
    void logLine({ event: 'account/test-sent', user: candidate.user, host: candidate.host, port: candidate.port, ms })
    return { subject: mail.subject, ms, accepted: result?.accepted ?? '', account: shown }
  }

  ctx.on('session/event', onSessionEvent)
  ctx.on('session/disposed', (session) => {
    const state = states.get(session.id)
    if (state === undefined) return
    clearTimer(state.timer)
    states.delete(session.id)
  })

  ctx.effect(() => () => {
    disposed = true
    for (const timer of timers) clearTimeout(timer)
    timers.clear()
    states.clear()
  })

  // ── 界面开关的控制面 ────────────────────────────────────────────────
  /** 客户端半读的开关快照（不含授权码）。 */
  const snapshot = () => ({
    enabled: notifyEnabled,
    skipIm: skipImEnabled,
    updatedAt: toggledAt,
    host: transport.host,
    port: transport.port,
    to: transport.to,
    notifyOn: cfg.notifyOn,
    settleMs,
    dryRun: cfg.dryRun,
    imPattern: cfg.imSessionPattern,
    account: describeAccount(transport, accountFromPanel),
  })

  /** 拨动开关（一个或两个）：落盘 + 关掉提醒时取消已经排队的待发信。 */
  const setFlags = async (patch) => {
    const wantEnabled = typeof patch?.enabled === 'boolean' ? patch.enabled : notifyEnabled
    const wantSkipIm = typeof patch?.skipIm === 'boolean' ? patch.skipIm : skipImEnabled
    const wantSettle = Number.isFinite(patch?.settleMs)
      ? Math.max(0, Math.min(600_000, Math.round(patch.settleMs)))
      : settleMs
    if (wantEnabled === notifyEnabled && wantSkipIm === skipImEnabled && wantSettle === settleMs) return
    const turnedOff = notifyEnabled && !wantEnabled
    notifyEnabled = wantEnabled
    skipImEnabled = wantSkipIm
    settleMs = wantSettle
    toggledAt = Date.now()
    await writeState(cfg.stateFile, { enabled: notifyEnabled, skipIm: skipImEnabled, settleMs })
    if (turnedOff) {
      for (const state of states.values()) { clearTimer(state.timer); state.timer = null }
    }
    void logLine({ event: 'toggle', enabled: notifyEnabled, skipIm: skipImEnabled, settleMs })
    logger.info(`task-mail-notifier: 邮件提醒已${notifyEnabled ? '打开' : '关闭'}，IM 会话免打扰已${skipImEnabled ? '打开' : '关闭'}，静默窗口 ${settleMs}ms（${cfg.stateFile}）`)
  }

  /** 客户端半第一次轮询时记一笔：日志里出现它，就证明侧边栏那行确实挂上了。 */
  let clientSeen = false
  const onClientSeen = (userAgent) => {
    if (clientSeen) return
    clientSeen = true
    void logLine({ event: 'client/online', userAgent: String(userAgent ?? '').slice(0, 120) })
    logger.info('task-mail-notifier: 界面里的开关已经连上控制面')
  }

  ctx.inject(['webServer'], (webCtx) => {
    if (!cfg.controlRoute) return
    registerControl(webCtx, {
      stateFile: cfg.stateFile,
      controller: { setFlags, snapshot, sendTest: sendTestMail, getAccount, saveAccount, testAccount, onClientSeen },
    })
    void logLine({
      event: 'control/ready',
      routes: [
        '/dsh-task-mail-notifier/state.json',
        '/dsh-task-mail-notifier/test.json',
        '/dsh-task-mail-notifier/account.json',
        '/dsh-task-mail-notifier/account/test.json',
        '/dsh-task-mail-notifier/setup.html',
      ],
      account: accountFromPanel ? 'panel' : 'config',
    })
  })

  // ── 鲸鱼挂件的任务完成语音：让快捷开关一拨即静音 ───────────────────
  if (cfg.patchWhaleVoice) {
    try {
      const result = applyWhalePatch()
      if (result.changed) logger.info(`task-mail-notifier: 已给鲸鱼挂件打上语音静音补丁（${String(result.path)}）`)
      else if (!result.ok) logger.warn(`task-mail-notifier: 鲸鱼挂件语音补丁未打上（${result.reason}）`)
    } catch (error) {
      logger.warn(`task-mail-notifier: 鲸鱼挂件语音补丁出错：${String(error?.message ?? error)}`)
    }
  }

  logger.info(
    `task-mail-notifier: 已启用 → ${transport.user} 经 ${transport.host}:${transport.port}，收件人 ${transport.to.join(', ')}`
    + `，触发 ${cfg.notifyOn.join('/')}，静默 ${settleMs}ms，冷却 ${cfg.cooldownMs}ms`
    + (cfg.dryRun ? '（dry-run）' : ''),
  )
  void logLine({ event: 'activate', user: transport.user, host: transport.host, port: transport.port, to: transport.to, notifyOn: cfg.notifyOn, enabled: notifyEnabled, skipIm: skipImEnabled, account: accountFromPanel ? 'panel' : 'config' })
  setTimer(flushQueue, 8_000)
  // 启动确认信：整台机器只发一次（成功后才落 marker），而且默认就是关的 ——
  // 每次重启或重开界面都来一封等于刷屏。想验证能不能发信，用侧边栏的
  // 「发送测试邮件」（POST /dsh-task-mail-notifier/test.json），它不受这里限制。
  const startupMarker = join(dirname(cfg.stateFile), 'startup-announced.json')
  if (cfg.notifyOnStart && notifyEnabled) {
    if (existsSync(startupMarker)) {
      void logLine({ event: 'startup/skip', reason: 'already-announced' })
    } else {
      setTimer(() => {
        void announce('startup').then((sent) => {
          if (sent !== true) return
          try {
            mkdirSync(dirname(startupMarker), { recursive: true })
            writeFileSync(startupMarker, `${JSON.stringify({ at: Date.now() })}\n`, 'utf8')
          } catch { /* 记账失败不影响这封信已经发出的事实 */ }
        })
      }, 4_000)
    }
  }
}