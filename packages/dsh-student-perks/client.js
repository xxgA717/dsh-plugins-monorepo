/**
 * dsh-student-perks — Client half。
 *
 * 常驻在窗口最底部状态栏（`shell.bottom`，root 作用域，布局让出的一行）的小胶囊：
 *   🎓 剩 ¥169.48    🐜 积分 5683.22    💳 ¥0.00    🌙 谷期 剩 13h04m
 * 不挂在会话里 —— 新建对话、空会话、插件页里都还在。
 * 第三枚是 DeepSeek 的计价时段：高峰价（红）与空闲价（绿），带当前时段的倒计时；
 * 时段按北京时间本地算，不额外打任何接口。
 * 点一下就弹出一个面板：阿里云券/账户余额（BssOpenApi 自动查，没配 AccessKey
 * 时退回手动记账）、蚂蚁 mass Token Plan 积分（控制台 Cookie 或一键登录）以及
 * DeepSeek 官方余额（总额 / 赠金 / 充值）。数字由宿主侧
 * 的端点提供：每 15 秒轮询一次快照，发现缓存过期就自动让宿主重查一次，
 * 面板里的「刷新」只是立刻重查、不用等这一轮。
 *
 * 面板是 position:fixed + portal 到 body —— overlay 层只给摆位，不参与裁剪。
 */

window.__ModuleLoader__.load({
  id: '@local/dsh-student-perks',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'student-perks'

    // 面板一律走 portal 挂到 body 上：这样 position:fixed 的坐标才是视口坐标，
// 不会被任何祖先的容器查询 / transform / overflow 拽去别的地方。
    const createPortal = (() => {
      try {
        const reactDom = require('react-dom')
        return typeof reactDom?.createPortal === 'function' ? reactDom.createPortal : null
      } catch { return null }
    })()

    const STATE_URL = '/dsh-student-perks/state.json'
    const REFRESH_URL = '/dsh-student-perks/refresh.json'
    const DEEPSEEK_URL = '/dsh-student-perks/deepseek.json'
    const ALIYUN_URL = '/dsh-student-perks/aliyun.json'
    const ANTMASS_URL = '/dsh-student-perks/antmass.json'
    const ANT_LOGIN_URL = '/dsh-student-perks/antmass-login.json'
    const POLL_MS = 15_000
    // 缓存过期时自动补刷的最小间隔：轮询比这快也不会连环打宿主。
    const AUTO_REFRESH_MIN_MS = 20_000
    // 宿主快照多久没更新就自己补刷一次（不依赖宿主侧 refreshMs 配成多少）。
    const SNAPSHOT_MAX_AGE_MS = 60_000
    // 补刷失败后的退避上限，避免接口挂着时每轮都去撞。
    const AUTO_REFRESH_MAX_BACKOFF_MS = 300_000
    const PANEL_WIDTH = 420
    const STYLE_MARK = 'data-student-perks-style'

    const DICTIONARIES = {
      en: {
        'entry.title': 'Aliyun student coupon, Ant mass credits and DeepSeek balance — click for details',
        'entry.coupon': '¥{amount} · {state}',
        'entry.remaining': '¥{amount} left',
        'value.unknown': '…',
        'value.unclaimed': 'unclaimed',
        'value.claimed': 'claimed',
        'value.expired': 'expired',
        'value.dueToday': 'ends today',
        'value.days': '{days}d left',
        'value.noKey': 'no key',
        'panel.title': 'Student perks and balance',
        'aliyun.title': 'Aliyun coupon',
        'aliyun.amount': '¥{amount} · one per year',
        'aliyun.claimedOn': 'Claimed',
        'aliyun.claimedOff': 'Not claimed yet',
        'aliyun.claimedHintOn': 'Valid for one year from the claim',
        'aliyun.claimedHintOff': 'Click to mark it as claimed',
        'aliyun.expires': 'Expires',
        'aliyun.daysLeft': '{days} days left',
        'aliyun.dueToday': 'Last day today',
        'aliyun.expired': 'Expired — claim again on the activity page',
        'aliyun.open': 'Open the student benefits page',
        'aliyun.hint': 'Read from Aliyun BssOpenApi with your AccessKey (read-only is enough).',
        'aliyun.manualHint': 'No AccessKey yet — this status is kept by hand.',
        'aliyun.auto': 'auto',
        'aliyun.manual': 'manual',
        'aliyun.cash': 'Account balance',
        'aliyun.accountHint': 'Aliyun account balance',
        'aliyun.couponLeft': 'Student coupon left',
        'aliyun.cashAvailable': 'Available',
        'aliyun.cashCash': 'Cash',
        'aliyun.cashCredit': 'Credit',
        'aliyun.metric.coupon': 'Coupon balance',
        'aliyun.metric.available': 'Account available',
        'aliyun.metric.cash': 'Cash balance',
        'aliyun.metric.credit': 'Credit line',
        'aliyun.metricShort.coupon': 'Coupon',
        'aliyun.metricShort.available': 'Account',
        'aliyun.metricShort.cash': 'Cash',
        'aliyun.metricShort.credit': 'Credit',
        'aliyun.metricPick': 'Big number shows',
        'aliyun.coupons': 'Coupons',
        'aliyun.remaining': '¥{amount} left',
        'aliyun.expiresOn': 'until {date}',
        'aliyun.noAk': 'No Aliyun AccessKey yet',
        'aliyun.akHint': 'A RAM user with AliyunBSSReadOnlyAccess is enough; the secret is stored locally.',
        'aliyun.akId': 'AccessKey ID',
        'aliyun.akSecret': 'AccessKey Secret',
        'aliyun.saveAk': 'Save and query',
        'aliyun.replaceAk': 'Change',
        'aliyun.clearAk': 'Clear',
        'aliyun.refresh': 'Refresh',
        'aliyun.refreshing': 'Querying…',
        'aliyun.never': 'Not queried yet',
        'aliyun.updated': 'Updated {time}',
        'aliyun.empty': 'No coupon in this account',
        'antmass.title': 'Ant mass credits',
        'antmass.unit': 'credits',
        'antmass.chip': 'Credits {value}',
        'antmass.chipPending': 'Credits …',
        'antmass.unavailable': 'Credits unavailable',
        'antmass.remaining': 'Remaining credits',
        'antmass.total': 'Total',
        'antmass.consumed': 'Used',
        'antmass.used': 'Used {percent}%',
        'antmass.expires': 'Earliest expiry {date}',
        'antmass.balance': 'Pay-as-you-go {amount}',
        'antmass.notConnected': 'not connected',
        'antmass.noCookie': 'Connect the Ant mass console to read Token Plan credits',
        'antmass.login': 'Log in to Ant mass',
        'antmass.relogin': 'Log in again',
        'antmass.cancelLogin': 'Cancel login',
        'antmass.loginStarting': 'Opening the login window…',
        'antmass.loginWaiting': 'Complete login in the browser window…',
        'antmass.loginSuccess': 'Logged in',
        'antmass.loginCancelled': 'Login cancelled',
        'antmass.loginFailed': 'Login incomplete',
        'antmass.loginHint': 'Opens a dedicated browser window. Credits refresh as soon as login succeeds.',
        'antmass.cookieLabel': 'Console Cookie',
        'antmass.cookiePlaceholder': 'Paste Cookie or a cURL cookie header',
        'antmass.saveCookie': 'Save and query',
        'antmass.replaceCookie': 'Change',
        'antmass.clearCookie': 'Clear',
        'antmass.cookieSaved': 'Stored locally only; the saved value is never sent back to this page.',
        'antmass.refresh': 'Refresh',
        'antmass.refreshing': 'Querying…',
        'antmass.updated': 'Updated {time}',
        'antmass.never': 'Not queried yet',
        'deepseek.title': 'DeepSeek balance',
        'deepseek.total': 'Balance',
        'deepseek.granted': 'Granted',
        'deepseek.toppedUp': 'Topped up',
        'deepseek.availableOn': 'usable',
        'deepseek.availableOff': 'insufficient',
        'deepseek.noKey': 'No API key yet',
        'deepseek.noKeyHint': 'Create a key starting with sk- on platform.deepseek.com',
        'deepseek.save': 'Save',
        'deepseek.replace': 'Change',
        'deepseek.clear': 'Clear',
        'deepseek.refresh': 'Refresh',
        'deepseek.refreshing': 'Refreshing…',
        'deepseek.updated': 'Updated {time}',
        'deepseek.never': 'Not queried yet',
        'deepseek.keyFrom.state': 'saved here',
        'deepseek.keyFrom.config': 'config file',
        'deepseek.keyFrom.env': 'environment',
        'deepseek.keyFrom.credentials': 'credentials store',
        'deepseek.mode.account': 'Desktop account session',
        'deepseek.mode.accountTitle': 'DeepSeek account balance',
        'deepseek.spent': 'Spent so far {amount}',
        'period.off': 'Off-peak',
        'period.peak': 'Peak',
        'period.left': '{time} left',
        'period.title': 'DeepSeek pricing window',
        'period.hint': 'Beijing time: Mon–Fri 09:00–12:00 and 14:00–18:00 are peak; everything else (weekends, holidays) is half price.',
        'error.route': 'The panel endpoint did not answer — the Host half may not be loaded',
        'foot.storage': 'Stored locally in {path}',
        'common.cancel': 'Cancel',
      },
      zh: {
        'entry.title': '阿里云学生券、蚂蚁 mass 积分与 DeepSeek 余额：点一下看详情',
        'entry.coupon': '¥{amount} · {state}',
        'entry.remaining': '剩 ¥{amount}',
        'value.unknown': '…',
        'value.unclaimed': '未领',
        'value.claimed': '已领',
        'value.expired': '已过期',
        'value.dueToday': '今天到期',
        'value.days': '剩{days}天',
        'value.noKey': '未配置',
        'panel.title': '学生权益与余额',
        'aliyun.title': '阿里云券',
        'aliyun.amount': '面额 ¥{amount} · 每年一张',
        'aliyun.claimedOn': '已领取',
        'aliyun.claimedOff': '还没领',
        'aliyun.claimedHintOn': '领券起 1 年内有效',
        'aliyun.claimedHintOff': '点一下标记已领取',
        'aliyun.expires': '有效期至',
        'aliyun.daysLeft': '还剩 {days} 天',
        'aliyun.dueToday': '今天最后一天',
        'aliyun.expired': '已过期，去活动页重新领',
        'aliyun.open': '打开高校计划领券页',
        'aliyun.hint': '用 AccessKey 从阿里云费用中心自动查（只读权限就够）。',
        'aliyun.manualHint': '还没配 AccessKey，这一栏是手动记账。',
        'aliyun.auto': '自动',
        'aliyun.manual': '手动',
        'aliyun.cash': '账户余额',
        'aliyun.accountHint': '阿里云账户余额',
        'aliyun.couponLeft': '学生券余额',
        'aliyun.cashAvailable': '可用',
        'aliyun.cashCash': '现金',
        'aliyun.cashCredit': '信控',
        'aliyun.metric.coupon': '学生券余额',
        'aliyun.metric.available': '账户可用余额',
        'aliyun.metric.cash': '现金余额',
        'aliyun.metric.credit': '信控额度',
        'aliyun.metricShort.coupon': '券',
        'aliyun.metricShort.available': '账户',
        'aliyun.metricShort.cash': '现金',
        'aliyun.metricShort.credit': '信控',
        'aliyun.metricPick': '主数字显示',
        'aliyun.coupons': '代金券',
        'aliyun.remaining': '剩 ¥{amount}',
        'aliyun.expiresOn': '至 {date}',
        'aliyun.noAk': '还没配置阿里云 AccessKey',
        'aliyun.akHint': 'RAM 用户授予 AliyunBSSReadOnlyAccess 即可，Secret 只存本机。',
        'aliyun.akId': 'AccessKey ID',
        'aliyun.akSecret': 'AccessKey Secret',
        'aliyun.saveAk': '保存并查询',
        'aliyun.replaceAk': '更换',
        'aliyun.clearAk': '清除',
        'aliyun.refresh': '刷新',
        'aliyun.refreshing': '查询中…',
        'aliyun.never': '还没查过',
        'aliyun.updated': '更新于 {time}',
        'aliyun.empty': '这个账号里没有券',
        'antmass.title': '蚂蚁 mass 积分',
        'antmass.unit': '积分',
        'antmass.chip': '积分 {value}',
        'antmass.chipPending': '积分 …',
        'antmass.unavailable': '积分 读取失败',
        'antmass.remaining': '剩余积分',
        'antmass.total': '总额',
        'antmass.consumed': '已用',
        'antmass.used': '已用 {percent}%',
        'antmass.expires': '最早到期 {date}',
        'antmass.balance': '按量余额 {amount}',
        'antmass.notConnected': '未连接',
        'antmass.noCookie': '连接蚂蚁 mass 控制台后读取 Token Plan 积分',
        'antmass.login': '登录蚂蚁 mass',
        'antmass.relogin': '重新登录',
        'antmass.cancelLogin': '取消登录',
        'antmass.loginStarting': '正在打开登录窗口…',
        'antmass.loginWaiting': '请在弹出的浏览器窗口里完成登录…',
        'antmass.loginSuccess': '登录成功',
        'antmass.loginCancelled': '已取消登录',
        'antmass.loginFailed': '登录未完成',
        'antmass.loginHint': '会打开一个专用浏览器窗口；登录成功后自动读取积分。',
        'antmass.cookieLabel': '控制台 Cookie',
        'antmass.cookiePlaceholder': '粘贴 Cookie 或 cURL 里的 Cookie 请求头',
        'antmass.saveCookie': '保存并查询',
        'antmass.replaceCookie': '更换',
        'antmass.clearCookie': '清除',
        'antmass.cookieSaved': '只存本机，页面不会回显已保存的 Cookie。',
        'antmass.refresh': '刷新',
        'antmass.refreshing': '查询中…',
        'antmass.updated': '更新于 {time}',
        'antmass.never': '还没查过',
        'deepseek.title': 'DeepSeek 余额',
        'deepseek.total': '可用余额',
        'deepseek.granted': '赠金',
        'deepseek.toppedUp': '充值',
        'deepseek.availableOn': '可用',
        'deepseek.availableOff': '余额不足',
        'deepseek.noKey': '还没配置 API Key',
        'deepseek.noKeyHint': '在 platform.deepseek.com 生成 sk- 开头的 Key',
        'deepseek.save': '保存',
        'deepseek.replace': '更换',
        'deepseek.clear': '清空',
        'deepseek.refresh': '刷新',
        'deepseek.refreshing': '刷新中…',
        'deepseek.updated': '更新于 {time}',
        'deepseek.never': '还没查过余额',
        'deepseek.keyFrom.state': '面板保存的',
        'deepseek.keyFrom.config': '配置文件',
        'deepseek.keyFrom.env': '环境变量',
        'deepseek.keyFrom.credentials': '凭据库',
        'deepseek.mode.account': '本机账号会话',
        'deepseek.mode.accountTitle': 'DeepSeek 账号余额',
        'deepseek.spent': '累计消耗 {amount}',
        'period.off': '谷期',
        'period.peak': '峰期',
        'period.left': '剩 {time}',
        'period.title': 'DeepSeek 计价时段',
        'period.hint': '北京时间周一至周五 9:00–12:00、14:00–18:00 是高峰；其余时段（含周末、法定节假日）空闲价一半。',
        'error.route': '连不上面板端点，宿主侧可能还没加载这个插件',
        'foot.storage': '数据只存本机：{path}',
        'common.cancel': '取消',
      },
    }

    const FALLBACK = (typeof navigator === 'undefined' ? 'en' : navigator.language || 'en').toLowerCase().startsWith('zh')
      ? DICTIONARIES.zh
      : DICTIONARIES.en

    // ── 共享状态：入口那两枚胶囊和面板读同一份快照 ──────────────────────
    const store = {
      /** GET /state.json 的完整快照；null = 还没拿到。 */
      data: null,
      /** 最近一次请求的错误文案。 */
      error: null,
      /** 正在跑的动作：'refresh' | 'key' | 'coupon' | null。 */
      busy: null,
    }
    const listeners = new Set()

    const snapshot = () => ({ ...store })
    const publish = (patch) => {
      Object.assign(store, patch)
      for (const listener of listeners) listener(snapshot())
    }
    const subscribe = (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }

    /** 一次同源 JSON 请求；非 2xx 抛错，404 用 status 标出来。 */
    async function requestJson(url, init) {
      const response = await fetch(url, {
        cache: 'no-store',
        credentials: 'same-origin',
        ...init,
        headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
      })
      let body = null
      try { body = await response.json() } catch { body = null }
      if (!response.ok) {
        const error = new Error(body?.error ?? `HTTP ${String(response.status)}`)
        error.status = response.status
        throw error
      }
      return body ?? {}
    }

    /**
     * 这一侧的余额是不是该重查了：没配凭据的永远不该重查。
       * @param {any} view - 快照里的一侧（deepseek / aliyun / antmass）。
     * @param {number} now - 当前时间。
     */
    function viewIsStale(view, now) {
      if (view?.configured !== true) return false
      if (view.stale === true) return true
      const at = typeof view.refreshedAt === 'number' ? view.refreshedAt : 0
      return now - at >= SNAPSHOT_MAX_AGE_MS
    }

    /**
     * 缓存过期就顺手让宿主去上游重查一次，省得一直等用户点面板里的「刷新」。
     * 只认「有凭据但数据旧 / 没数据」这两种：没配 Key 的不会去打接口。
     * 失败按 20s 起翻倍退避，避免上游挂着时每 15s 撞一次。
     * @param {any} data - 刚拿到的快照。
     */
    let autoRefreshing = false
    let lastAutoRefreshAt = 0
    let autoRefreshBackoffMs = 0
    async function autoRefreshIfStale(data) {
      if (autoRefreshing === true) return
      const now = Date.now()
      if (viewIsStale(data?.deepseek, now) !== true && viewIsStale(data?.aliyun, now) !== true && viewIsStale(data?.antmass, now) !== true) return
      if (now - lastAutoRefreshAt < AUTO_REFRESH_MIN_MS + autoRefreshBackoffMs) return
      lastAutoRefreshAt = now
      autoRefreshing = true
      try {
        const next = await requestJson(REFRESH_URL, { method: 'POST', body: '{}' })
        const failed = Boolean(next?.deepseek?.error) || Boolean(next?.aliyun?.error) || Boolean(next?.antmass?.error)
        autoRefreshBackoffMs = failed
          ? Math.min(autoRefreshBackoffMs === 0 ? AUTO_REFRESH_MIN_MS : autoRefreshBackoffMs * 2, AUTO_REFRESH_MAX_BACKOFF_MS)
          : 0
        publish({ data: next, error: null })
      } catch (error) {
        autoRefreshBackoffMs = Math.min(autoRefreshBackoffMs === 0 ? AUTO_REFRESH_MIN_MS : autoRefreshBackoffMs * 2, AUTO_REFRESH_MAX_BACKOFF_MS)
        publish({ error: error?.message ?? String(error) })
      } finally {
        autoRefreshing = false
      }
    }

    /** 读快照；快照里的缓存过期就自动补刷一次。 */
    async function loadState() {
      try {
        const data = await requestJson(STATE_URL)
        publish({ data, error: null })
        void autoRefreshIfStale(data)
      } catch (error) {
        publish({ error: error?.message ?? String(error) })
      }
    }

    /** 跑一个会改状态的请求：成功就把返回的快照换上去。 */
    async function runAction(kind, run) {
      publish({ busy: kind })
      try {
        const body = await run()
        publish({ data: body, error: null, busy: null })
        return true
      } catch (error) {
        publish({ error: error?.message ?? String(error), busy: null })
        return false
      }
    }

    const refreshBalance = () => runAction('refresh', () => requestJson(REFRESH_URL, { method: 'POST', body: '{}' }))
    const saveKey = (apiKey) => runAction('key', () => requestJson(DEEPSEEK_URL, { method: 'POST', body: JSON.stringify({ apiKey }) }))
    const patchCoupon = (patch) => runAction('coupon', () => requestJson(ALIYUN_URL, { method: 'POST', body: JSON.stringify(patch) }))
    const patchAntmass = (patch) => runAction('ant', () => requestJson(ANTMASS_URL, { method: 'POST', body: JSON.stringify(patch) }))
    const antLoginAction = (action) => runAction('antlogin', () => requestJson(ANT_LOGIN_URL, { method: 'POST', body: JSON.stringify({ action }) }))

    // ── 格式化 ──────────────────────────────────────────────────────────
    const SYMBOLS = { CNY: '¥', USD: '$' }
    const pad2 = (value) => String(value).padStart(2, '0')

    /** 金额文本 → `¥12.34`；拿不到数字就原样带币种。 */
    function money(value, currency) {
      const text = typeof value === 'string' ? value.trim() : ''
      if (text === '') return null
      const symbol = SYMBOLS[String(currency ?? 'CNY').toUpperCase()] ?? ''
      const number = Number(text)
      if (!Number.isFinite(number)) return `${text} ${String(currency ?? '')}`.trim()
      // 余额可能是 -0.0083 这种：四舍五入后是 0 就按 0 显示，别让人看见 -¥0.00。
      const rounded = Math.round(number * 100) / 100
      if (rounded === 0) return `${symbol}0.00`
      return rounded < 0 ? `-${symbol}${Math.abs(rounded).toFixed(2)}` : `${symbol}${rounded.toFixed(2)}`
    }

    /** 积分 → 有限数字；空值 / 布尔 / 非数字给 null。 */
    function creditNumber(value) {
      if (value === null || value === undefined || typeof value === 'boolean') return null
      if (typeof value === 'string' && value.trim() === '') return null
      const number = Number(value)
      return Number.isFinite(number) ? number : null
    }

    /** 积分文本：最多两位小数，不加货币符号（1 积分不是 1 元）。 */
    function creditText(value) {
      const number = creditNumber(value)
      if (number === null) return null
      const rounded = Math.round(number * 100) / 100
      return rounded === 0 ? '0' : String(rounded)
    }

    /** 时间戳 → `11/19 10:31`。 */
    function stampText(timestamp) {
      const date = new Date(timestamp)
      return `${String(date.getMonth() + 1)}/${String(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
    }

    /** 时间戳 → `2027-11-19`。 */
    function dayText(timestamp) {
      const date = new Date(timestamp)
      return `${String(date.getFullYear())}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
    }

    // ── 阿里云：主数字用哪个指标 ────────────────────────────────────────
    // 四个钱包不是一回事：券是券（独立记账，面额 300 剩 132.48）、账户可用、
    // 现金、信控额度。面板让用户自己挑一个当大字，选过的记在 state.prefs 里。
    const ALIYUN_METRICS = ['coupon', 'available', 'cash', 'credit']
    const METRIC_KEY = 'dsh-student-perks/metric'

    /** 快照 → 当前选的指标（宿主没记住就退回本机记的，再坏就退回券）。 */
    function aliyunMetric(data) {
      const value = data?.prefs?.aliyunMetric
      if (ALIYUN_METRICS.includes(value)) return value
      try {
        const local = globalThis.localStorage?.getItem(METRIC_KEY)
        if (ALIYUN_METRICS.includes(local)) return local
      } catch {
        // 隐私模式 / 无 localStorage：只影响「记住上次选择」，不影响显示
      }
      return 'coupon'
    }

    /** 本机先记住，宿主那一份等它重启后再写（旧宿主会忽略 metric 字段）。 */
    function rememberMetric(metric) {
      try {
        globalThis.localStorage?.setItem(METRIC_KEY, metric)
      } catch {
        // 同上，记不住就算了
      }
    }

    /** 指标 → 数字；拿不到给 null。 */
    function aliyunMetricValue(aliyun, metric) {
      if (metric === 'coupon') {
        return typeof aliyun?.remaining === 'number' && Number.isFinite(aliyun.remaining) ? aliyun.remaining : null
      }
      const raw = aliyun?.cash?.[metric]
      if (raw === null || raw === undefined || String(raw).trim() === '') return null
      const value = Number(raw)
      return Number.isFinite(value) ? value : null
    }

    // ── DeepSeek 计价时段 ────────────────────────────────────────────────
    // 官方价目表：北京时间周一至周五 9:00–12:00、14:00–18:00 是高峰价，
    // 其余时段（含周末与法定节假日）是空闲价，价格只有高峰的一半。
    // 中国没有夏令时，直接 +8 小时算北京时间，不看本机时区。
    const PEAK_WINDOWS = [[9 * 60, 12 * 60], [14 * 60, 18 * 60]]
    const MINUTE_MS = 60_000
    const DAY_MINUTES = 24 * 60

    /**
     * 当前处于 DeepSeek 的哪个计价时段，以及这一时段还剩多久。
     * @param nowMs - 当前时间戳（毫秒）。
     * @returns `{ peak, remainMs }`；`peak=true` 是高峰价。
     */
    function pricingPhase(nowMs) {
      const bj = new Date(Number(nowMs) + 8 * 3_600_000)
      const day = bj.getUTCDay()
      const minutes = bj.getUTCHours() * 60 + bj.getUTCMinutes() + bj.getUTCSeconds() / 60
      const weekday = day >= 1 && day <= 5
      if (weekday) {
        for (const [start, end] of PEAK_WINDOWS) {
          if (minutes >= start && minutes < end) {
            return { peak: true, remainMs: (end - minutes) * MINUTE_MS }
          }
        }
      }
      // 空闲时段：找下一个高峰起点（周一到周五的 9:00 / 14:00）。
      let best = null
      for (let offset = 0; offset <= 8; offset += 1) {
        const candidateDay = (day + offset) % 7
        if (candidateDay === 0 || candidateDay === 6) continue
        for (const [start] of PEAK_WINDOWS) {
          const delta = (offset * DAY_MINUTES + start - minutes) * MINUTE_MS
          if (delta > 0 && (best === null || delta < best)) best = delta
        }
      }
      return { peak: false, remainMs: best ?? 0 }
    }

    /** 毫秒 → `5h12m` / `48m`（至少 1m，免得倒计时停在 `0m`）。 */
    function periodText(remainMs) {
      const total = Math.max(1, Math.round(Number(remainMs) / MINUTE_MS))
      const hours = Math.floor(total / 60)
      const minutes = total % 60
      return hours > 0 ? `${String(hours)}h${pad2(minutes)}m` : `${String(minutes)}m`
    }

    // ── 样式 ────────────────────────────────────────────────────────────
    const CSS = `
[data-student-perks="trigger"]{display:flex;align-items:center;gap:6px;width:calc(100% + 4px);height:42px;margin:0 -2px;padding:0 4px;border:0;border-radius:12px;background:transparent;color:var(--dsw-alias-label-primary);font-family:inherit;cursor:pointer;overflow:hidden;-webkit-app-region:no-drag}
@media (hover:hover){[data-student-perks="trigger"]:hover{background:var(--dsw-alias-interactive-bg-hover)}}
[data-student-perks="trigger"][data-open]{background:var(--dsw-alias-interactive-bg-hover)}
/* 常驻状态栏：占 shell.bottom 那一行（窗口最底部、整宽、由布局让出空间），
   不和聊天区、发送按钮、侧边栏 footer 抢位置。 */
[data-student-perks="dock"]{display:flex;align-items:center;justify-content:flex-start;gap:6px;width:100%;box-sizing:border-box;padding:3px 12px 4px;border-top:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-tertiary)}
[data-student-perks="trigger"][data-surface="dock"]{width:auto;height:24px;margin:0;padding:0 6px;gap:8px;border-radius:8px;overflow:visible}
[data-student-perks="trigger"][data-surface="dock"] [data-student-perks="chip"]{flex:0 1 auto;max-width:200px;height:20px;padding:0 6px;border:0;border-radius:6px;font-size:11px;gap:4px}
[data-student-perks="chip"]{display:flex;align-items:center;gap:5px;flex:1 1 0;min-width:0;height:26px;padding:0 9px;border:1px solid var(--dsw-alias-border-l2);border-radius:999px;font-size:11px;line-height:1;color:var(--dsw-alias-label-secondary);overflow:hidden}
[data-student-perks="chip"][data-tone="warn"]{color:var(--dsw-alias-state-warn-label);border-color:var(--dsw-alias-state-warn-tertiary)}
[data-student-perks="chip"][data-tone="error"]{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-secondary)}
[data-student-perks="chip"][data-period="off"]{color:var(--dsw-alias-state-success-primary);border-color:var(--dsw-alias-state-success-secondary);background:color-mix(in srgb, var(--dsw-alias-state-success-primary) 12%, transparent)}
[data-student-perks="chip"][data-period="peak"]{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-secondary);background:color-mix(in srgb, var(--dsw-alias-state-error-primary) 12%, transparent)}
[data-student-perks="icon"]{flex:none;font-size:13px;line-height:1}
[data-student-perks="chipText"]{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-variant-numeric:tabular-nums}
[data-student-perks="panel"]{position:fixed;z-index:1000;pointer-events:auto;-webkit-app-region:no-drag;box-sizing:border-box;width:${String(PANEL_WIDTH)}px;max-width:calc(100vw - 16px);max-height:min(72vh,540px);overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain;padding:8px 10px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:14px;background:var(--dsw-alias-bg-overlay);box-shadow:var(--dsw-elevation-panel);color:var(--dsw-alias-label-primary);font-size:12px;font-family:inherit}
[data-student-perks="panel"][data-portal="off"]{position:absolute;left:0;right:auto;top:auto;bottom:calc(100% + 8px);z-index:60}
/* 面板内一切元素都不许把宽度顶出容器（否则会出现左右滑动条）。 */
[data-student-perks="panel"] *{box-sizing:border-box;min-width:0;max-width:100%}
[data-student-perks="head"]{padding:2px 4px 6px;font-size:11.5px;line-height:16px;color:var(--dsw-alias-label-tertiary)}
[data-student-perks="section"]{display:flex;align-items:center;gap:6px;margin:8px 0 2px;padding:5px 8px;border-radius:9px;background:var(--dsw-alias-bg-layer-2);font-size:11.5px;font-weight:600;line-height:16px;color:var(--dsw-alias-label-primary)}
[data-student-perks="section"][data-kind="aliyun"]{border-left:3px solid var(--dsw-alias-state-warn-secondary)}
[data-student-perks="section"][data-kind="antmass"]{border-left:3px solid var(--dsw-alias-state-success-secondary)}
[data-student-perks="section"][data-kind="deepseek"]{border-left:3px solid var(--dsw-alias-state-business-primary)}
[data-student-perks="sectionIcon"]{flex:none;font-size:12px;line-height:1}
[data-student-perks="sectionText"]{flex:none;white-space:nowrap}
[data-student-perks="sectionNote"]{margin-left:auto;padding-left:6px;font-size:10.5px;font-weight:400;line-height:15px;color:var(--dsw-alias-label-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
[data-student-perks="row"]{display:flex;align-items:center;gap:6px;width:100%;padding:6px 8px;border:0;border-radius:10px;background:transparent;color:inherit;font-family:inherit;font-size:12.5px;text-align:left;cursor:pointer}
@media (hover:hover){[data-student-perks="row"]:hover{background:var(--dsw-alias-interactive-bg-hover)}}
[data-student-perks="row"][data-static]{cursor:default}
[data-student-perks="row"][data-card]{align-items:flex-start;margin:2px 0 4px;padding:7px 9px;border-radius:11px;background:var(--dsw-alias-bg-layer-1)}
[data-student-perks="row"][data-card="aliyun"]{box-shadow:inset 2px 0 0 var(--dsw-alias-state-warn-primary)}
[data-student-perks="row"][data-card="antmass"]{box-shadow:inset 2px 0 0 var(--dsw-alias-state-success-primary)}
[data-student-perks="row"][data-card="deepseek"]{box-shadow:inset 2px 0 0 var(--dsw-alias-state-business-primary)}
[data-student-perks="texts"]{display:flex;flex:1;flex-direction:column;gap:1px;min-width:0}
[data-student-perks="rowTitle"]{font-size:12.5px;line-height:17px;color:var(--dsw-alias-label-primary)}
[data-student-perks="rowHint"]{font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
[data-student-perks="rowHint"][data-wrap]{white-space:normal;overflow:visible;text-overflow:clip;word-break:break-word}
[data-student-perks="money"]{font-size:22px;line-height:26px;font-weight:600;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-primary)}
[data-student-perks="metrics"]{display:flex;gap:2px;width:100%;margin:2px 0 3px;padding:2px;border-radius:8px;background:var(--dsw-alias-bg-layer-2)}
[data-student-perks="metric"]{flex:1 1 0;min-width:0;height:21px;margin:0;padding:0 4px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-tertiary);font-family:inherit;font-size:10.5px;line-height:21px;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer;transition:background-color 120ms ease,color 120ms ease}
[data-student-perks="metric"]:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}
[data-student-perks="metric"][data-metric-active]{background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);font-weight:500;box-shadow:0 1px 2px rgba(0,0,0,0.12)}
[data-student-perks="metric"][data-metric-active]:hover{background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary)}
[data-student-perks="metric"]:disabled{cursor:default;opacity:0.6}
[data-student-perks="unit"]{margin-left:5px;font-size:11px;font-weight:400;color:var(--dsw-alias-label-tertiary)}
[data-student-perks="pill"]{flex:none;padding:0 7px;border:1px solid var(--dsw-alias-border-l2);border-radius:999px;font-size:10.5px;line-height:16px;color:var(--dsw-alias-label-tertiary);white-space:nowrap}
[data-student-perks="pill"][data-tone="ok"]{color:var(--dsw-alias-state-success-primary)}
[data-student-perks="pill"][data-tone="warn"]{color:var(--dsw-alias-state-warn-label)}
[data-student-perks="pill"][data-tone="error"]{color:var(--dsw-alias-state-error-primary)}
[data-student-perks="track"]{position:relative;flex:none;width:20px;height:10px;border-radius:5px;background:var(--dsw-alias-border-l2);transition:background-color 120ms ease}
[data-student-perks="track"][data-on]{background:var(--dsw-alias-state-business-primary)}
[data-student-perks="thumb"]{position:absolute;top:2px;left:2px;width:6px;height:6px;border-radius:50%;corner-shape:round;background:var(--dsw-alias-bg-layer-1);transition:transform 120ms ease}
[data-student-perks="track"][data-on] [data-student-perks="thumb"]{transform:translateX(10px)}
[data-student-perks="input"]{flex:1;min-width:0;height:27px;padding:0 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-family:inherit;font-size:12px;outline:none}
[data-student-perks="input"]:focus{border-color:var(--dsw-alias-border-selected)}
[data-student-perks="input"][data-date]{flex:0 0 130px;font-size:11.5px}
[data-student-perks="button"]{flex:none;max-width:124px;height:26px;padding:0 9px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:transparent;color:var(--dsw-alias-label-primary);font-family:inherit;font-size:11.5px;line-height:1;cursor:pointer}
@media (hover:hover){[data-student-perks="button"]:hover{background:var(--dsw-alias-interactive-bg-hover)}}
[data-student-perks="button"][data-primary]{border-color:transparent;background:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-label-on-color)}
[data-student-perks="button"][disabled]{opacity:.5;cursor:default}
[data-student-perks="link"]{display:inline-flex;align-items:center;gap:4px;color:var(--dsw-alias-label-primary-bluish);font-size:11.5px;line-height:16px;text-decoration:none}
@media (hover:hover){[data-student-perks="link"]:hover{text-decoration:underline}}
[data-student-perks="sep"]{height:1px;margin:10px 2px 4px;background:var(--dsw-alias-border-l2)}
[data-student-perks="couponLine"]{display:flex;flex-direction:column;gap:2px;padding:5px 8px;font-size:11.5px;line-height:16px;color:var(--dsw-alias-label-secondary)}
[data-student-perks="couponLine"] [data-student-perks="name"]{min-width:0;white-space:normal;overflow:visible;text-overflow:clip;word-break:break-word;color:var(--dsw-alias-label-primary)}
[data-student-perks="couponTags"]{display:flex;align-items:center;gap:6px}
[data-student-perks="couponLine"] [data-student-perks="meta"]{flex:none;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-tertiary)}
[data-student-perks="akForm"]{display:flex;flex-direction:column;gap:5px;padding:4px 9px 6px}
[data-student-perks="akRow"]{display:flex;align-items:center;gap:6px}
[data-student-perks="akRow"] [data-student-perks="input"]{flex:1}
[data-student-perks="error"]{padding:2px 9px 6px;font-size:11px;line-height:15px;color:var(--dsw-alias-state-error-primary);word-break:break-word}
[data-student-perks="foot"]{padding:3px 9px 7px;font-size:10.5px;line-height:15px;color:var(--dsw-alias-label-tertiary);word-break:break-all}
`.trim()

    /** 把样式挂上（幂等）；返回拔掉它的清理函数。 */
    function mountStyle(doc) {
      if (doc === undefined || typeof doc.createElement !== 'function') return () => {}
      const existing = doc.querySelector?.(`style[${STYLE_MARK}]`)
      if (existing !== null && existing !== undefined) return () => {}
      const style = doc.createElement('style')
      style.setAttribute(STYLE_MARK, '')
      style.textContent = CSS
      doc.head?.append?.(style)
      return () => { style.remove?.() }
    }

    // ── 视图 ────────────────────────────────────────────────────────────
    let t = (key) => key

    /** 券的短状态：胶囊上和面板里共用一套文案。 */
    function couponBadge(aliyun) {
      if (aliyun === null || aliyun === undefined) return { text: t('value.unknown'), tone: null }
      if (aliyun.claimed !== true) return { text: t('value.unclaimed'), tone: 'warn' }
      if (aliyun.expired === true) return { text: t('value.expired'), tone: 'error' }
      if (aliyun.daysLeft === null || aliyun.daysLeft === undefined) return { text: t('value.claimed'), tone: null }
      if (aliyun.daysLeft <= 0) return { text: t('value.dueToday'), tone: 'warn' }
      return { text: t('value.days', { days: aliyun.daysLeft }), tone: aliyun.daysLeft <= 30 ? 'warn' : null }
    }

    /** 开关轨道：20×10 的胶囊。 */
    function track(on) {
      return h('span', {
        'data-student-perks': 'track',
        'data-on': on === true ? '' : undefined,
        'aria-hidden': true,
      }, h('span', { 'data-student-perks': 'thumb' }))
    }

    /**
     * 常驻状态栏：三枚胶囊 + 面板。
     *
     * 注册在 `shell.bottom`（root 作用域、布局里独立的一行、永远挂载），
     * 所以新建对话、空会话、插件页里都看得见，也不会叠在聊天区或发送键上。
     */
    function PerksDock() {
      const [state, setState] = React.useState(snapshot())
      const [open, setOpen] = React.useState(false)
      const [anchor, setAnchor] = React.useState(undefined)
      const [draft, setDraft] = React.useState('')
      const [editing, setEditing] = React.useState(false)
      const [ak, setAk] = React.useState({ id: '', secret: '' })
      const [editingAk, setEditingAk] = React.useState(false)
      const [antDraft, setAntDraft] = React.useState('')
      const [editingAnt, setEditingAnt] = React.useState(false)
      const rootRef = React.useRef(null)
      const panelRef = React.useRef(null)

      React.useEffect(() => subscribe(setState), [])

      // 扫码/浏览器登录进行中：状态和 Cookie 落库都在宿主侧，用短轮询接住结果。
      const antLoginActive = state.data?.antmass?.login?.active === true
      React.useEffect(() => {
        if (!antLoginActive) return undefined
        const timer = setInterval(() => { void loadState() }, 1_000)
        return () => { clearInterval(timer) }
      }, [antLoginActive])

      // 面板是 position:fixed（overlay 层裁不到它），靠量入口位置贴在胶囊上方。
      React.useEffect(() => {
        if (!open) return undefined
        const place = () => {
          const rect = rootRef.current?.getBoundingClientRect?.()
          if (rect === undefined) return
          const viewport = typeof window === 'undefined' ? 1280 : window.innerWidth
          const height = typeof window === 'undefined' ? 900 : window.innerHeight
          // 胶囊贴在左下角，面板往上弹、左边缘对齐状态栏的左内边距。
          const left = Math.max(8, Math.min(rect.left, viewport - PANEL_WIDTH - 8))
          const bottom = Math.max(8, Math.min(height - rect.top + 8, height - 160))
          setAnchor((prev) => (prev !== undefined && prev.left === left && prev.bottom === bottom ? prev : { left, bottom }))
        }
        place()
        window.addEventListener('resize', place)
        return () => { window.removeEventListener('resize', place) }
      }, [open])

      // 点外面 / 按 Esc 收起。
      React.useEffect(() => {
        if (!open) return undefined
        const onPointerDown = (event) => {
          if (rootRef.current?.contains?.(event.target) === true) return
          if (panelRef.current?.contains?.(event.target) === true) return
          setOpen(false)
        }
        const onKeyDown = (event) => { if (event.key === 'Escape') setOpen(false) }
        document.addEventListener('pointerdown', onPointerDown, true)
        document.addEventListener('keydown', onKeyDown, true)
        return () => {
          document.removeEventListener('pointerdown', onPointerDown, true)
          document.removeEventListener('keydown', onKeyDown, true)
        }
      }, [open])

      const data = state.data
      const aliyun = data?.aliyun ?? null
      const antmass = data?.antmass ?? null
      const deepseek = data?.deepseek ?? null
      const coupon = couponBadge(aliyun)
      // 胶囊跟着面板里选的那个指标走：券显示「券 剩 ¥132.48」，其它显示「账户 ¥0.00」。
      const metric = aliyunMetric(data)
      const metricNumber = aliyunMetricValue(aliyun, metric)
      const currency = aliyun?.cash?.currency ?? 'CNY'
      const metricMoney = metricNumber === null ? null : money(String(metricNumber), currency)
      const couponText = data === null
        ? t('value.unknown')
        : metricMoney === null
          ? t('entry.coupon', { amount: aliyun?.amount ?? 300, state: coupon.text })
          : `${t(`aliyun.metricShort.${metric}`)} ${metric === 'coupon'
            ? t('entry.remaining', { amount: metricMoney.replace(/^[¥$]/, '') })
            : metricMoney}`
      const balanceText = deepseek?.configured === true
        ? (money(deepseek.total, deepseek.currency) ?? '—')
        : t('value.noKey')
      const antValue = creditText(antmass?.credits?.remaining)
      const antText = data === null
        ? t('value.unknown')
        : antmass?.configured !== true
          ? t('value.noKey')
          : antValue !== null
            ? t('antmass.chip', { value: antValue })
            : (typeof antmass?.error === 'string' && antmass.error !== '' ? t('antmass.unavailable') : t('antmass.chipPending'))
      // 计价时段是纯本地时间算出来的：谷期绿、峰期红，胶囊上带当前时段的倒计时。
      const phase = pricingPhase(Date.now())
      const phaseText = `${t(phase.peak ? 'period.peak' : 'period.off')} ${t('period.left', { time: periodText(phase.remainMs) })}`

      const toggleOpen = () => {
        const next = !open
        setOpen(next)
        if (next) void loadState()
      }

      const triggerTitle = data === null
        ? t('entry.title')
        : `${t('aliyun.title')}：${couponText} · ${t('antmass.title')}：${antText} · ${t('deepseek.title')}：${balanceText} · ${phaseText}`

      const trigger = h('button', {
        type: 'button',
        title: triggerTitle,
        'aria-label': triggerTitle,
        'aria-expanded': open,
        'aria-haspopup': 'dialog',
        'data-student-perks': 'trigger',
        'data-open': open ? '' : undefined,
        'data-surface': 'dock',
        onClick: toggleOpen,
      },
        h('span', {
          key: 'coupon',
          'data-student-perks': 'chip',
          'data-tone': coupon.tone ?? undefined,
        },
          h('span', { 'data-student-perks': 'icon', 'aria-hidden': true }, '🎓'),
          h('span', { 'data-student-perks': 'chipText' }, couponText)),
        h('span', {
          key: 'antmass',
          'data-student-perks': 'chip',
          'data-tone': antmass?.error ? 'error' : undefined,
        },
          h('span', { 'data-student-perks': 'icon', 'aria-hidden': true }, '🐜'),
          h('span', { 'data-student-perks': 'chipText' }, antText)),
        h('span', {
          key: 'balance',
          'data-student-perks': 'chip',
          'data-tone': deepseek?.error ? 'error' : undefined,
        },
          h('span', { 'data-student-perks': 'icon', 'aria-hidden': true }, '💳'),
          h('span', { 'data-student-perks': 'chipText' }, balanceText)),
        h('span', {
          key: 'period',
          'data-student-perks': 'chip',
          // 谷期绿 / 峰期红；倒计时跟着每分钟一次的轮询一起重算。
          'data-period': phase.peak ? 'peak' : 'off',
          title: `${phaseText} · ${t('period.hint')}`,
        },
          h('span', { 'data-student-perks': 'icon', 'aria-hidden': true }, phase.peak ? '☀️' : '🌙'),
          h('span', { 'data-student-perks': 'chipText' }, phaseText)))

      const dock = (children) => h('div', { ref: rootRef, 'data-student-perks': 'dock' }, children)

      if (!open) return dock(trigger)

      const busy = state.busy
      const sourceKey = typeof aliyun?.keySource === 'string' ? `deepseek.keyFrom.${aliyun.keySource}` : null
      const akSourceText = sourceKey === null ? '' : t(sourceKey)

      const saveAk = () => {
        const id = ak.id.trim()
        const secret = ak.secret.trim()
        if (id === '' || secret === '') return
        void patchCoupon({ accessKeyId: id, accessKeySecret: secret }).then((ok) => {
          if (ok) { setAk({ id: '', secret: '' }); setEditingAk(false) }
        })
      }

      const akForm = h('div', { key: 'ali-akform', 'data-student-perks': 'akForm' },
        h('div', { 'data-student-perks': 'akRow' },
          h('input', {
            type: 'text',
            'data-student-perks': 'input',
            placeholder: t('aliyun.akId'),
            'aria-label': t('aliyun.akId'),
            autoComplete: 'off',
            spellCheck: false,
            value: ak.id,
            onChange: (event) => { setAk({ ...ak, id: String(event.target.value ?? '') }) },
          })),
        h('div', { 'data-student-perks': 'akRow' },
          h('input', {
            type: 'password',
            'data-student-perks': 'input',
            placeholder: t('aliyun.akSecret'),
            'aria-label': t('aliyun.akSecret'),
            autoComplete: 'off',
            spellCheck: false,
            value: ak.secret,
            onChange: (event) => { setAk({ ...ak, secret: String(event.target.value ?? '') }) },
          }),
          h('button', {
            type: 'button',
            'data-student-perks': 'button',
            'data-primary': '',
            disabled: busy === 'coupon' || ak.id.trim() === '' || ak.secret.trim() === '',
            onClick: saveAk,
          }, t('aliyun.saveAk'))),
        h('div', { 'data-student-perks': 'foot' },
          t('aliyun.akHint'), ' ',
          h('a', {
            'data-student-perks': 'link',
            href: 'https://ram.console.aliyun.com/manage/ak',
            target: '_blank',
            rel: 'noreferrer noopener',
          }, 'RAM → AccessKey ↗')))

      const akRow = h('div', { key: 'ali-ak', 'data-student-perks': 'row', 'data-static': '' },
        h('span', { key: 'texts', 'data-student-perks': 'texts' },
          h('span', { 'data-student-perks': 'rowTitle' }, `${t('aliyun.akId')} · ${aliyun?.keyHint || '…'}`),
          h('span', { 'data-student-perks': 'rowHint' }, akSourceText)),
        h('button', {
          key: 'replace',
          type: 'button',
          'data-student-perks': 'button',
          onClick: () => { setEditingAk(true); setAk({ id: '', secret: '' }) },
        }, t('aliyun.replaceAk')),
        aliyun?.keySource === 'state' && h('button', {
          key: 'clear',
          type: 'button',
          'data-student-perks': 'button',
          disabled: busy === 'coupon',
          onClick: () => { void patchCoupon({ accessKeyId: null, accessKeySecret: null }) },
        }, t('aliyun.clearAk')))

      const rows = []
      rows.push(h('div', { key: 'head', 'data-student-perks': 'head' }, t('panel.title')))

      // ── 阿里云：券 + 账户余额（配了 AccessKey 就自动查） ──
      const aliyunConfigured = aliyun?.configured === true
      const cash = aliyun?.cash ?? null
      const coupons = Array.isArray(aliyun?.coupons) ? aliyun.coupons : []
      rows.push(h('div', { key: 'ali-title', 'data-student-perks': 'section', 'data-kind': 'aliyun' },
        h('span', { key: 'icon', 'data-student-perks': 'sectionIcon', 'aria-hidden': true }, '🎓'),
        h('span', { key: 'text', 'data-student-perks': 'sectionText' }, t('aliyun.title')),
        h('span', { key: 'note', 'data-student-perks': 'sectionNote' }, aliyunConfigured ? t('aliyun.auto') : t('aliyun.manual'))))

      if (aliyunConfigured) {
        // 大字用「当前选中的那个钱包」：券余额 / 账户可用 / 现金 / 信控，面板上随时切；
        // 另外三个缩成一行小字，省得来回切着看。
        const cashCurrency = cash?.currency ?? currency
        const headline = metricNumber === null ? '—' : (money(String(metricNumber), cashCurrency) ?? '—')
        const headlineHint = t(`aliyun.metric.${metric}`)
        const otherHint = ALIYUN_METRICS
          .filter((item) => item !== metric)
          .map((item) => {
            const value = aliyunMetricValue(aliyun, item)
            const text = value === null ? '—' : (money(String(value), cashCurrency) ?? '—')
            return `${t(`aliyun.metricShort.${item}`)} ${text}`
          })
          .join(' · ')
        const picker = h('div', {
          key: 'ali-metrics',
          'data-student-perks': 'metrics',
          role: 'group',
          'aria-label': t('aliyun.metricPick'),
        }, ...ALIYUN_METRICS.map((item) => h('button', {
          key: item,
          type: 'button',
          'data-student-perks': 'metric',
          'data-metric-active': item === metric ? '' : undefined,
          'aria-pressed': item === metric,
          title: t(`aliyun.metric.${item}`),
          disabled: busy === 'coupon',
          onClick: () => {
            if (item === metric) return
            rememberMetric(item)
            void patchCoupon({ metric: item })
          },
        }, t(`aliyun.metricShort.${item}`))))
        rows.push(h('div', { key: 'ali-money', 'data-student-perks': 'row', 'data-static': '', 'data-card': 'aliyun' },
          h('span', { key: 'texts', 'data-student-perks': 'texts' },
            h('span', { 'data-student-perks': 'rowHint' }, `${t('aliyun.metricPick')} · ${headlineHint}`),
            picker,
            h('span', { 'data-student-perks': 'money' }, headline,
              h('span', { key: 'unit', 'data-student-perks': 'unit' }, cashCurrency)),
            h('span', { 'data-student-perks': 'rowHint' }, otherHint))))

        const shown = coupons.slice(0, 3)
        if (shown.length === 0) {
          rows.push(h('div', { key: 'ali-empty', 'data-student-perks': 'foot' }, t('aliyun.empty')))
        }
        for (const [index, item] of shown.entries()) {
          // 券面额和「还剩多少」是两回事：面额 300、余额 169.48 —— 两个都写出来。
          const face = item.amount === null || item.amount === undefined ? null : String(item.amount)
          const left = item.balance === null || item.balance === undefined ? null : String(item.balance)
          const amountText = face !== null && left !== null && left !== face
            ? `¥${left} / ¥${face}`
            : (face !== null ? `¥${face}` : '¥—')
          const label = item.note === '' ? amountText : `${amountText} · ${item.note}`
          const status = item.state === 'available'
            ? (typeof item.daysLeft === 'number' ? t('value.days', { days: item.daysLeft }) : t('value.claimed'))
            : (item.state === 'expired' ? t('value.expired') : String(item.state))
          const tone = item.state !== 'available'
            ? (item.state === 'expired' ? 'error' : undefined)
            : (typeof item.daysLeft === 'number' && item.daysLeft <= 30 ? 'warn' : 'ok')
          rows.push(h('div', { key: `ali-coupon-${String(index)}`, 'data-student-perks': 'couponLine' },
            h('span', { 'data-student-perks': 'name', title: label }, label),
            h('span', { 'data-student-perks': 'couponTags' },
              h('span', {
                'data-student-perks': 'pill',
                'data-tone': tone,
                title: status,
              }, status),
              item.expiresAt === null
                ? null
                : h('span', { 'data-student-perks': 'meta' },
                  t('aliyun.expiresOn', { date: dayText(item.expiresAt) })))))
        }
        if (coupons.length > shown.length) {
          rows.push(h('div', { key: 'ali-more', 'data-student-perks': 'foot' },
            `+${String(coupons.length - shown.length)} ${t('aliyun.coupons')}`))
        }

        rows.push(editingAk === true ? akForm : akRow)

        if (typeof aliyun?.error === 'string' && aliyun.error !== '') {
          rows.push(h('div', { key: 'ali-error', 'data-student-perks': 'error', role: 'status' }, aliyun.error))
        }
        rows.push(h('div', { key: 'ali-foot', 'data-student-perks': 'row', 'data-static': '' },
          h('span', { key: 'texts', 'data-student-perks': 'texts' },
            h('span', { 'data-student-perks': 'rowHint' },
              aliyun?.refreshedAt ? t('aliyun.updated', { time: stampText(aliyun.refreshedAt) }) : t('aliyun.never'))),
          h('button', {
            type: 'button',
            'data-student-perks': 'button',
            disabled: busy === 'coupon',
            onClick: () => { void patchCoupon({ refresh: true }) },
          }, busy === 'coupon' ? t('aliyun.refreshing') : t('aliyun.refresh'))))
      } else {
        rows.push(h('button', {
          key: 'ali-claim',
          type: 'button',
          role: 'switch',
          'aria-checked': aliyun?.claimed === true,
          disabled: busy === 'coupon',
          'data-student-perks': 'row',
          onClick: () => { void patchCoupon({ claimed: aliyun?.claimed !== true }) },
        },
          h('span', { 'data-student-perks': 'texts' },
            h('span', { 'data-student-perks': 'rowTitle' }, aliyun?.claimed === true ? t('aliyun.claimedOn') : t('aliyun.claimedOff')),
            h('span', { 'data-student-perks': 'rowHint' }, aliyun?.claimed === true ? t('aliyun.claimedHintOn') : t('aliyun.claimedHintOff'))),
          track(aliyun?.claimed === true)))

        if (aliyun?.claimed === true) {
          rows.push(h('div', {
            key: 'ali-expiry',
            'data-student-perks': 'row',
            'data-static': '',
          },
            h('span', { key: 'label', 'data-student-perks': 'rowTitle', style: { flex: 'none' } }, t('aliyun.expires')),
            h('input', {
              key: 'input',
              type: 'date',
              'data-student-perks': 'input',
              'data-date': '',
              'aria-label': t('aliyun.expires'),
              value: aliyun.expiresAt ?? '',
              onChange: (event) => {
                const value = String(event.target.value ?? '')
                if (value === '') return
                void patchCoupon({ expiresAt: value })
              },
            }),
            h('span', {
              key: 'status',
              'data-student-perks': 'pill',
              'data-tone': aliyun.expired === true ? 'error' : (aliyun.daysLeft !== null && aliyun.daysLeft <= 30 ? 'warn' : undefined),
            }, aliyun.expired === true
              ? t('value.expired')
              : (aliyun.daysLeft !== null && aliyun.daysLeft <= 0 ? t('aliyun.dueToday') : t('aliyun.daysLeft', { days: aliyun.daysLeft ?? '—' })))))
        }

        rows.push(h('div', { key: 'ali-hint', 'data-student-perks': 'foot' }, t('aliyun.manualHint')))
        rows.push(akForm)
      }

      if (aliyun?.link) {
        rows.push(h('div', { key: 'ali-link', 'data-student-perks': 'row', 'data-static': '' },
          h('a', {
            'data-student-perks': 'link',
            href: aliyun.link,
            target: '_blank',
            rel: 'noreferrer noopener',
          }, `${t('aliyun.open')} ↗`)))
      }
      rows.push(h('div', { key: 'ali-note', 'data-student-perks': 'foot' }, t('aliyun.hint')))
      rows.push(h('div', { key: 'sep-1', 'data-student-perks': 'sep', 'aria-hidden': true }))

      // ── 蚂蚁 mass：Token Plan 积分（一键登录 / 控制台 Cookie，只读） ──
      const antConfigured = antmass?.configured === true
      const antLogin = antmass?.login !== null && typeof antmass?.login === 'object' ? antmass.login : null
      const antLoginState = typeof antLogin?.state === 'string' ? antLogin.state : 'idle'
      const loginRunning = antLogin?.active === true
      const antBusy = busy === 'ant'
      const antLoginBusy = busy === 'antlogin'
      const saveAnt = () => {
        const cookie = antDraft.trim()
        if (cookie === '' || loginRunning) return
        void patchAntmass({ cookie }).then((ok) => {
          if (ok) { setAntDraft(''); setEditingAnt(false) }
        })
      }
      const startLogin = () => {
        setEditingAnt(false)
        setAntDraft('')
        void antLoginAction('start')
      }
      const clearAnt = () => {
        void patchAntmass({ cookie: null }).then((ok) => {
          if (ok) { setEditingAnt(false); setAntDraft('') }
        })
      }
      const antForm = h('div', { key: 'ant-form', 'data-student-perks': 'akForm' },
        h('div', { 'data-student-perks': 'akRow' },
          h('input', {
            type: 'password',
            'data-student-perks': 'input',
            placeholder: t('antmass.cookiePlaceholder'),
            'aria-label': t('antmass.cookieLabel'),
            autoComplete: 'off',
            spellCheck: false,
            disabled: loginRunning,
            value: antDraft,
            onChange: (event) => { setAntDraft(String(event.target.value ?? '')) },
            onKeyDown: (event) => { if (event.key === 'Enter') saveAnt() },
          }),
          h('button', {
            type: 'button',
            'data-student-perks': 'button',
            'data-primary': '',
            disabled: antBusy || loginRunning || antDraft.trim() === '',
            onClick: saveAnt,
          }, antBusy ? t('antmass.refreshing') : t('antmass.saveCookie')),
          antConfigured && h('button', {
            key: 'cancel',
            type: 'button',
            'data-student-perks': 'button',
            disabled: antBusy,
            onClick: () => { setEditingAnt(false); setAntDraft('') },
          }, t('common.cancel'))),
        h('div', { 'data-student-perks': 'foot' }, t('antmass.cookieSaved')))

      rows.push(h('div', { key: 'ant-title', 'data-student-perks': 'section', 'data-kind': 'antmass' },
        h('span', { key: 'icon', 'data-student-perks': 'sectionIcon', 'aria-hidden': true }, '🐜'),
        h('span', { key: 'text', 'data-student-perks': 'sectionText' }, t('antmass.title')),
        h('span', { key: 'note', 'data-student-perks': 'sectionNote' },
          antConfigured
            ? (typeof antmass?.plan === 'string' && antmass.plan !== '' ? antmass.plan : 'Token Plan')
            : t('antmass.notConnected'))))

      if (antConfigured) {
        const antRemaining = creditNumber(antmass?.credits?.remaining)
        const antTotal = creditNumber(antmass?.credits?.total)
        const antConsumed = creditNumber(antmass?.credits?.consumed)
        const antUsed = creditNumber(antmass?.credits?.usedPercent)
        const remainingText = creditText(antRemaining)
        const details = []
        if (antTotal !== null) details.push(`${t('antmass.total')} ${creditText(antTotal)}`)
        if (antConsumed !== null) details.push(`${t('antmass.consumed')} ${creditText(antConsumed)}`)
        const rawExpiry = antmass?.credits?.expiresAt
        const expiryText = typeof rawExpiry === 'string' && rawExpiry !== ''
          ? rawExpiry.slice(0, 10)
          : (typeof rawExpiry === 'number' && Number.isFinite(rawExpiry) ? dayText(rawExpiry) : null)
        if (expiryText !== null) details.push(t('antmass.expires', { date: expiryText }))
        const balanceText = typeof antmass?.balance?.text === 'string' && antmass.balance.text.trim() !== ''
          ? antmass.balance.text.trim()
          : creditText(antmass?.balance?.amount)
        rows.push(h('div', { key: 'ant-money', 'data-student-perks': 'row', 'data-static': '', 'data-card': 'antmass' },
          h('span', { key: 'texts', 'data-student-perks': 'texts' },
            h('span', { 'data-student-perks': 'rowHint' },
              typeof antmass?.plan === 'string' && antmass.plan !== ''
                ? `${t('antmass.remaining')} · ${antmass.plan}`
                : t('antmass.remaining')),
            h('span', { 'data-student-perks': 'money' }, remainingText ?? '—',
              h('span', { key: 'unit', 'data-student-perks': 'unit' }, t('antmass.unit'))),
            details.length > 0 && h('span', { 'data-student-perks': 'rowHint' }, details.join(' · ')),
            balanceText !== null && h('span', { 'data-student-perks': 'rowHint' },
              t('antmass.balance', { amount: balanceText }))),
          antUsed !== null && h('span', {
            key: 'used',
            'data-student-perks': 'pill',
            'data-tone': antUsed >= 90 ? 'warn' : 'ok',
          }, t('antmass.used', { percent: String(Math.round(antUsed * 10) / 10) }))))

        if (editingAnt) {
          rows.push(antForm)
        } else {
          const antSourceKey = typeof antmass?.cookieSource === 'string' ? `deepseek.keyFrom.${antmass.cookieSource}` : null
          const antSourceText = antSourceKey === null ? '' : t(antSourceKey)
          rows.push(h('div', { key: 'ant-cookie', 'data-student-perks': 'row', 'data-static': '' },
            h('span', { key: 'texts', 'data-student-perks': 'texts' },
              h('span', { 'data-student-perks': 'rowTitle' },
                `${t('antmass.cookieLabel')} · ${antmass?.cookieHint || '…'}`),
              h('span', { 'data-student-perks': 'rowHint' }, antSourceText)),
            h('button', {
              key: 'replace',
              type: 'button',
              'data-student-perks': 'button',
              disabled: antBusy || loginRunning,
              onClick: () => { setEditingAnt(true); setAntDraft('') },
            }, t('antmass.replaceCookie')),
            antmass?.cookieSource === 'state' && h('button', {
              key: 'clear',
              type: 'button',
              'data-student-perks': 'button',
              disabled: antBusy || loginRunning,
              onClick: clearAnt,
            }, t('antmass.clearCookie'))))
        }
      } else {
        rows.push(h('div', { key: 'ant-empty', 'data-student-perks': 'row', 'data-static': '' },
          h('span', { key: 'texts', 'data-student-perks': 'texts' },
            h('span', { 'data-student-perks': 'rowTitle' }, t('antmass.noCookie')))))
      }

      const antLoginText = {
        starting: t('antmass.loginStarting'),
        waiting: t('antmass.loginWaiting'),
        success: t('antmass.loginSuccess'),
        cancelled: t('antmass.loginCancelled'),
      }[antLoginState] ?? ''
      const antLoginTitle = loginRunning
        ? antLoginText
        : (antConfigured ? t('antmass.relogin') : t('antmass.login'))
      const antLoginHint = loginRunning
        ? t('antmass.loginHint')
        : (antLoginState === 'failed' && typeof antLogin?.message === 'string' && antLogin.message !== ''
          ? `${t('antmass.loginFailed')}：${antLogin.message}`
          : t('antmass.loginHint'))
      rows.push(h('div', { key: 'ant-login', 'data-student-perks': 'row', 'data-static': '' },
        h('span', { key: 'texts', 'data-student-perks': 'texts' },
          h('span', { 'data-student-perks': 'rowTitle' }, antLoginTitle),
          h('span', { 'data-student-perks': 'rowHint', 'data-wrap': '' }, antLoginHint)),
        loginRunning
          ? h('button', {
            key: 'cancel',
            type: 'button',
            'data-student-perks': 'button',
            disabled: antLoginBusy,
            onClick: () => { void antLoginAction('cancel') },
          }, t('antmass.cancelLogin'))
          : h('button', {
            key: 'login',
            type: 'button',
            'data-student-perks': 'button',
            'data-primary': antConfigured ? undefined : '',
            disabled: antBusy || antLoginBusy,
            onClick: startLogin,
          }, t(antConfigured ? 'antmass.relogin' : 'antmass.login'))))

      if (!antConfigured) rows.push(antForm)
      if (typeof antmass?.error === 'string' && antmass.error !== '') {
        rows.push(h('div', { key: 'ant-error', 'data-student-perks': 'error', role: 'status' }, antmass.error))
      }
      if (antConfigured) {
        rows.push(h('div', { key: 'ant-foot', 'data-student-perks': 'row', 'data-static': '' },
          h('span', { key: 'texts', 'data-student-perks': 'texts' },
            h('span', { 'data-student-perks': 'rowHint' },
              antmass?.refreshedAt ? t('antmass.updated', { time: stampText(antmass.refreshedAt) }) : t('antmass.never'))),
          h('button', {
            type: 'button',
            'data-student-perks': 'button',
            disabled: antBusy || loginRunning,
            onClick: () => { void patchAntmass({ refresh: true }) },
          }, antBusy ? t('antmass.refreshing') : t('antmass.refresh'))))
      }
      rows.push(h('div', { key: 'sep-2', 'data-student-perks': 'sep', 'aria-hidden': true }))

      // ── DeepSeek 余额 ──
      rows.push(h('div', { key: 'ds-title', 'data-student-perks': 'section', 'data-kind': 'deepseek' },
        h('span', { key: 'icon', 'data-student-perks': 'sectionIcon', 'aria-hidden': true }, '💳'),
        h('span', { key: 'text', 'data-student-perks': 'sectionText' }, t('deepseek.title')),
        h('span', { key: 'note', 'data-student-perks': 'sectionNote' },
          deepseek?.configured === true
            ? (deepseek.mode === 'account' ? t('deepseek.mode.account') : 'API Key')
            : '')))
      rows.push(h('div', { key: 'ds-period', 'data-student-perks': 'row', 'data-static': '' },
        h('span', { key: 'texts', 'data-student-perks': 'texts' },
          h('span', { 'data-student-perks': 'rowTitle' },
            `${t(phase.peak ? 'period.peak' : 'period.off')} · ${t('period.left', { time: periodText(phase.remainMs) })}`),
          h('span', { 'data-student-perks': 'rowHint', 'data-wrap': '' }, t('period.hint'))),
        h('span', {
          key: 'pill',
          'data-student-perks': 'pill',
          'data-tone': phase.peak ? 'error' : 'ok',
        }, t(phase.peak ? 'period.peak' : 'period.off'))))
      const showKeyForm = deepseek?.configured !== true || editing === true
      if (showKeyForm) {
        rows.push(h('div', { key: 'ds-keyform', 'data-student-perks': 'row', 'data-static': '' },
          h('input', {
            key: 'input',
            type: 'password',
            'data-student-perks': 'input',
            placeholder: 'sk-…',
            'aria-label': t('deepseek.noKey'),
            autoComplete: 'off',
            spellCheck: false,
            value: draft,
            onChange: (event) => { setDraft(String(event.target.value ?? '')) },
            onKeyDown: (event) => {
              if (event.key !== 'Enter' || draft.trim() === '') return
              void saveKey(draft.trim()).then((ok) => { if (ok) { setDraft(''); setEditing(false) } })
            },
          }),
          h('button', {
            key: 'save',
            type: 'button',
            'data-student-perks': 'button',
            'data-primary': '',
            disabled: busy === 'key' || draft.trim() === '',
            onClick: () => {
              void saveKey(draft.trim()).then((ok) => { if (ok) { setDraft(''); setEditing(false) } })
            },
          }, t('deepseek.save')),
          deepseek?.configured === true && h('button', {
            key: 'cancel',
            type: 'button',
            'data-student-perks': 'button',
            onClick: () => { setEditing(false); setDraft('') },
          }, t('common.cancel'))))
        rows.push(h('div', { key: 'ds-keyhint', 'data-student-perks': 'foot' },
          deepseek?.configured === true ? t('deepseek.noKeyHint') : `${t('deepseek.noKey')} · ${t('deepseek.noKeyHint')}`))
      } else {
        const sourceKey = typeof deepseek.keySource === 'string' ? `deepseek.keyFrom.${deepseek.keySource}` : null
        const sourceText = deepseek.mode === 'account'
          ? t('deepseek.mode.account')
          : (sourceKey !== null ? t(sourceKey) : '')
        const realSpent = deepseek.mode === 'account' && typeof deepseek.spent === 'string' && deepseek.spent !== ''
          ? (money(deepseek.spent, deepseek.currency) ?? deepseek.spent)
          : null
        rows.push(h('div', { key: 'ds-keyrow', 'data-student-perks': 'row', 'data-static': '' },
          h('span', { key: 'texts', 'data-student-perks': 'texts' },
            h('span', { 'data-student-perks': 'rowTitle' },
              deepseek.mode === 'account' ? t('deepseek.mode.accountTitle') : `sk-… · ${deepseek.keyHint || '…'}`),
            h('span', { 'data-student-perks': 'rowHint' }, sourceText)),
          h('button', {
            key: 'replace',
            type: 'button',
            'data-student-perks': 'button',
            onClick: () => { setEditing(true); setDraft('') },
          }, t('deepseek.replace')),
          deepseek.keySource === 'state' && h('button', {
            key: 'clear',
            type: 'button',
            'data-student-perks': 'button',
            disabled: busy === 'key',
            onClick: () => { void saveKey(null).then((ok) => { if (ok) setEditing(false) }) },
          }, t('deepseek.clear'))))

        rows.push(h('div', { key: 'ds-money', 'data-student-perks': 'row', 'data-static': '', 'data-card': 'deepseek' },
          h('span', { key: 'texts', 'data-student-perks': 'texts' },
            h('span', { 'data-student-perks': 'money' },
              deepseek.total === '' ? '—' : (money(deepseek.total, deepseek.currency) ?? deepseek.total),
              h('span', { key: 'unit', 'data-student-perks': 'unit' }, deepseek.currency ?? 'CNY')),
            h('span', { 'data-student-perks': 'rowHint' },
              `${t('deepseek.granted')} ${money(deepseek.granted, deepseek.currency) ?? '—'} · ${t('deepseek.toppedUp')} ${money(deepseek.toppedUp, deepseek.currency) ?? '—'}`),
            realSpent !== null && h('span', { 'data-student-perks': 'rowHint' },
              t('deepseek.spent', { amount: realSpent }))),
          typeof deepseek.available === 'boolean' && h('span', {
            'data-student-perks': 'pill',
            'data-tone': deepseek.available ? 'ok' : 'error',
          }, deepseek.available ? t('deepseek.availableOn') : t('deepseek.availableOff'))))
      }

      if (typeof deepseek?.error === 'string' && deepseek.error !== '') {
        rows.push(h('div', { key: 'ds-error', 'data-student-perks': 'error', role: 'status' }, deepseek.error))
      }
      if (typeof state.error === 'string' && state.error !== '') {
        rows.push(h('div', { key: 'route-error', 'data-student-perks': 'error', role: 'status' },
          `${t('error.route')}：${state.error}`))
      }

      rows.push(h('div', { key: 'ds-foot', 'data-student-perks': 'row', 'data-static': '' },
        h('span', { key: 'texts', 'data-student-perks': 'texts' },
          h('span', { 'data-student-perks': 'rowHint' },
            deepseek?.refreshedAt ? t('deepseek.updated', { time: stampText(deepseek.refreshedAt) }) : t('deepseek.never'))),
        h('button', {
          type: 'button',
          'data-student-perks': 'button',
          disabled: busy === 'refresh' || deepseek?.configured !== true,
          onClick: () => { void refreshBalance() },
        }, busy === 'refresh' ? t('deepseek.refreshing') : t('deepseek.refresh'))))

      rows.push(h('div', { key: 'foot', 'data-student-perks': 'foot', title: data?.storagePath ?? '' },
        t('foot.storage', { path: data?.storagePath ?? '$DSH_HOME/student-perks/state.json' })))

      const host = globalThis.document?.body ?? null
      const portaled = createPortal !== null && host !== null
      const panel = h('section', {
        ref: panelRef,
        'data-student-perks': 'panel',
        'data-portal': portaled ? 'on' : 'off',
        role: 'dialog',
        'aria-label': t('panel.title'),
        style: portaled
          ? (anchor === undefined ? { visibility: 'hidden' } : { left: `${String(anchor.left)}px`, bottom: `${String(anchor.bottom)}px` })
          : undefined,
      }, ...rows)

      return h('div', { ref: rootRef, 'data-student-perks': 'dock' },
        trigger,
        portaled ? createPortal(panel, host) : panel)
    }

    // ── 激活 ────────────────────────────────────────────────────────────
    /**
     * 界面文案优先用 client locale 服务，没有就退回浏览器语言的内置表。
     * @param ctx - 插件上下文。
     * @returns 翻译函数。
     */
    function translator(ctx) {
      let service
      try { service = typeof ctx.get === 'function' ? ctx.get('locale') : undefined } catch { service = undefined }
      if (service !== undefined && typeof service.register === 'function' && typeof service.bind === 'function') {
        try {
          ctx.effect(() => service.register(NS, DICTIONARIES), 'student-perks: dictionaries')
          return service.bind(NS)
        } catch { /* 退回内置表 */ }
      }
      return (key, params) => {
        const pattern = FALLBACK[key] ?? key
        if (params === undefined) return pattern
        return pattern.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match))
      }
    }

    return {
      inject: ['slots'],
      // 给测试用的纯函数（组件本身不依赖它们之外的东西）。
      pricingPhase,
      periodText,
      apply(ctx) {
        t = translator(ctx)
        ctx.effect(() => mountStyle(globalThis.document), 'student-perks: style')
        ctx.effect(() => {
          void loadState()
          const timer = setInterval(() => { void loadState() }, POLL_MS)
          return () => { clearInterval(timer) }
        }, 'student-perks: poll')
        ctx.slots.inject('shell.bottom', () => ctx.slots.register({
          name: 'shell.bottom',
          id: 'student-perks',
          order: 55,
          locale: NS,
        }, PerksDock))
      },
    }
  },
})
