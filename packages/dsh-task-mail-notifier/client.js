/**
 * dsh-task-mail-notifier — Client half.
 *
 * 侧边栏底部的「任务提醒」入口：点开是一个小面板，里面三个开关 + 一个测试按钮，
 * 外加一行「邮箱账号」——点进去是换邮箱的表单（填地址、授权码、收件人，真发一封试）。
 *   📬 邮件   —— 任务结束后到底发不发提醒（宿主落盘，重启后仍然记得）
 *   💬 IM     —— 从 dsh-im 之类渠道发起的会话，结束后不发信（回答已经在聊天窗口里了）
 *   🔔 完成音 —— 鲸鱼挂件的「任务完成语音」响不响（写鲸鱼自己的设置 + 运行时阀门）
 *   ✉️ 账号   —— 换发信邮箱：POST /dsh-task-mail-notifier/account.json（0600 落盘，
 *               宿主立刻改成用它发信；响应里只有 hasPassword，永不回授权码）
 *
 * 开关都是**即时生效**：
 *  - 邮件：POST /dsh-task-mail-notifier/state.json，宿主把 enabled 写进
 *    `$DSH_HOME/task-mail-notifier/state.json`，`turn/end` 的第一道闸门就读它。
 *  - 语音：PUT /dsh-whale/usage-settings.json（鲸鱼自己的接口，`taskEnd.on`），
 *    再拨一下 `window.__dshwVoiceMuted` —— 鲸鱼只在页面加载时读设置，所以光写文件
 *    要等下次刷新才安静；那个阀门由 whale.js 给它的播放函数打的补丁来认。
 *
 * 每 10 秒对一遍真实状态，所以你在鲸鱼面板里改、在别的标签页里改，这里都会跟上。
 */

window.__ModuleLoader__.load({
  id: '@local/dsh-task-mail-notifier',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'task-mail-notifier'

    const MAIL_URL = '/dsh-task-mail-notifier/state.json'
    const TEST_URL = '/dsh-task-mail-notifier/test.json'
    const ACCOUNT_URL = '/dsh-task-mail-notifier/account.json'
    const WHALE_URL = '/dsh-whale/usage-settings.json'
    const POLL_MS = 10_000
    const STYLE_MARK = 'data-task-mail-notifier-style'

    const DICTIONARIES = {
      en: {
        'entry.label': 'Notifications',
        'entry.title': 'Mail reminders and the task-end chime',
        'entry.titleOn': 'Mail reminders: on. Click to manage.',
        'entry.titleOff': 'Mail reminders: off. Click to manage.',
        'panel.title': 'Notifications',
        'panel.mail': 'Mail reminders',
        'panel.mailHintOn': 'Send an email when a task finishes',
        'panel.mailHintOff': 'Off — nothing will be sent',
        'panel.im': 'Skip chat-app sessions',
        'panel.imHintOn': 'Tasks started from IM send no email',
        'panel.imHintOff': 'IM sessions get an email too',
        'panel.voice': 'Task-end chime',
        'panel.voiceHintOn': 'The whale widget plays a sound',
        'panel.voiceHintOff': 'Off — the whale widget stays silent',
        'panel.test': 'Send a test email',
        'panel.testBusy': 'Sending…',
        'panel.testOk': 'Test email sent',
        'panel.testFail': 'Could not send',
        'panel.account': 'Mail account',
        'panel.accountHint': 'Signed in as {user}',
        'panel.accountHintFallback': 'Configured: {user}',
        'panel.accountHintNone': 'Not set up yet — fill it in here',
        'account.title': 'Mail account',
        'account.back': 'Back',
        'account.user': 'Mailbox',
        'account.userHint': 'The address the mail is sent from',
        'account.password': 'App password',
        'account.passwordHint': 'Leave blank to keep the current one',
        'account.passwordNew': 'A new mailbox needs its app password',
        'account.passwordPlaceholder': 'Paste the code from your mail provider',
        'account.to': 'Send to',
        'account.toHint': 'Comma-separated. Blank = the mailbox itself',
        'account.advanced': 'SMTP server',
        'account.host': 'Server',
        'account.port': 'Port',
        'account.secure': 'Implicit TLS (465)',
        'account.save': 'Save',
        'account.saving': 'Saving…',
        'account.saved': 'Saved — the next mail uses it. Use "Send test email" on the main panel to verify.',
        'account.guide': 'Where do I get the app password? ▸',
        'account.guideOpen': 'Where do I get the app password? ▾',
        'account.badPort': 'Port must be a number between 1 and 65535',
        'account.foot': 'Stored locally in account.json. Only the switch board sees it.',
        'account.needsRestart': 'The host side is still the old build — this route does not exist yet. Restart DSH, then save from here.',
        'panel.testStale': 'The host side is still the old build — restart DSH, then send the test again.',
        'guide.lead': 'An app password is the credential a mailbox issues to third-party clients — not your login password. It only exists once SMTP is enabled, is usually shown once, so copy it out first.',
        'guide.163': 'Sign in at mail.163.com → Settings → POP3/SMTP/IMAP → enable SMTP → "New authorization password" gives the string. Server smtp.163.com, port 465, TLS on; 126 / yeah.net use smtp.126.com / smtp.yeah.net, same port.',
        'guide.qq': 'mail.qq.com → Settings → Account → enable IMAP/SMTP service → follow the SMS prompt → 16-character code. Server smtp.qq.com, port 465, TLS on; Foxmail shares the same server and code.',
        'guide.gmail': 'Turn on 2-Step Verification → App passwords → create one → 16 characters (drop the spaces). Server smtp.gmail.com, port 465, TLS on.',
        'guide.outlook': 'Account security → Advanced security options → create an app password. Server smtp.office365.com, port 587, TLS off (plain then STARTTLS; the plugin upgrades automatically).',
        'guide.otherName': 'Other mailboxes',
        'guide.other': 'Search "<domain> SMTP server": port 465 = TLS on; port 587 / 25 = TLS off (the plugin forces the upgrade).',
        'panel.foot': 'Changes apply at once and survive a restart.',
        'panel.to': 'To',
        'state.on': 'on',
        'state.off': 'off',
        'state.unknown': '…',
        'error.mail': 'The mail notifier control route did not answer',
        'error.voice': 'The whale widget settings route did not answer',
      },
      zh: {
        'entry.label': '任务提醒',
        'entry.title': '任务结束后的邮件提醒与完成音',
        'entry.titleOn': '邮件提醒：开。点一下管理。',
        'entry.titleOff': '邮件提醒：关。点一下管理。',
        'panel.title': '任务提醒',
        'panel.mail': '邮件提醒',
        'panel.mailHintOn': '任务结束后发到邮箱',
        'panel.mailHintOff': '已关闭，不会发信',
        'panel.im': 'IM 会话不打扰',
        'panel.imHintOn': '从聊天软件发起的任务不发信',
        'panel.imHintOff': 'IM 会话也照发邮件',
        'panel.voice': '完成语音',
        'panel.voiceHintOn': '鲸鱼挂件会响一声',
        'panel.voiceHintOff': '已关闭，鲸鱼不再出声',
        'panel.test': '发送测试邮件',
        'panel.testBusy': '正在发送…',
        'panel.testOk': '测试邮件已发出',
        'panel.testFail': '发送失败',
        'panel.account': '邮箱账号',
        'panel.accountHint': '当前发信：{user}',
        'panel.accountHintFallback': '已配置：{user}',
        'panel.accountHintNone': '还没配过，点开填一个',
        'account.title': '邮箱账号',
        'account.back': '返回',
        'account.user': '邮箱地址',
        'account.userHint': '发信用的那个地址',
        'account.password': '授权码',
        'account.passwordHint': '留空 = 不改',
        'account.passwordNew': '换了邮箱要重新填授权码',
        'account.passwordPlaceholder': '把邮箱后台生成的授权码粘进来',
        'account.to': '收件人',
        'account.toHint': '多个用逗号隔开，留空 = 发给自己',
        'account.advanced': 'SMTP 服务器',
        'account.host': '服务器',
        'account.port': '端口',
        'account.secure': '隐式 TLS（465）',
        'account.save': '保存',
        'account.saving': '保存中…',
        'account.saved': '已保存，下一封就走新账号。想验证能不能发，回主面板点「发送测试邮件」。',
        'account.guide': '授权码去哪拿？▸',
        'account.guideOpen': '授权码去哪拿？▾',
        'account.badPort': '端口要填 1–65535 的数字',
        'account.foot': '账号存在本地 account.json，只有这个开关面板读得到。',
        'account.needsRestart': '宿主那半还是旧版本，这条接口还没注册 —— 重启 DSH 之后才能在这里保存。',
        'guide.lead': '授权码 = 邮箱发给「第三方客户端」的专用密码，不是登录密码。开 SMTP 时才会生成，通常只显示一次，先粘到记事本再填进来。',
        'guide.163': '登录 mail.163.com → 顶部「设置」→「POP3/SMTP/IMAP」→ 打开 SMTP 服务 → 点「新增授权密码」，验证后得到那串字符。服务器 smtp.163.com，端口 465，加密开；126 / yeah.net 换成 smtp.126.com / smtp.yeah.net，端口同样 465。',
        'guide.qq': 'mail.qq.com →「设置」→「账号」→ 开启「IMAP/SMTP 服务」→ 按提示发短信 → 得到 16 位授权码。服务器 smtp.qq.com，端口 465，加密开；Foxmail 用同一个服务器和授权码。',
        'guide.gmail': '先给 Google 账号开两步验证 → 进「应用专用密码」新建一个 → 得到 16 位密码（去掉空格）。服务器 smtp.gmail.com，端口 465，加密开（国内可能要能连外网）。',
        'guide.outlook': '账号安全 →「高级安全选项」→ 创建「应用密码」。服务器 smtp.office365.com，端口 587，加密关（先明文再 STARTTLS，插件会自动升级）。',
        'guide.otherName': '别的邮箱',
        'guide.other': '搜「邮箱域名 + SMTP 服务器」：端口 465 = 加密开；端口 587 / 25 = 加密关（插件会强制升级）。',
        'panel.testStale': '宿主那半还是旧版本 —— 重启 DSH 之后再发测试信。',
        'panel.foot': '改动立刻生效，重启 DSH 也记得。',
        'panel.to': '收件人',
        'state.on': '开',
        'state.off': '关',
        'state.unknown': '…',
        'error.mail': '连不上邮件提醒的控制端点',
        'error.voice': '连不上鲸鱼挂件的设置端点',
      },
    }
    // 界面语言取自浏览器；cordis 的 locale 服务在时以它为准（见 translator）。
    const FALLBACK = (typeof navigator === 'undefined' ? 'en' : navigator.language || 'en').toLowerCase().startsWith('zh')
      ? DICTIONARIES.zh
      : DICTIONARIES.en

    // ── 共享状态：面板里每个开关读同一份，轮询与点击都写这里 ────────────
    const store = {
      /** 邮件提醒开没开；null = 还不知道。 */
      mail: null,
      /** IM 会话是否免打扰（dsh-im 之类起头的会话不发信）；null = 还不知道。 */
      imSkip: null,
      /** 鲸鱼任务完成语音开没开；null = 还不知道。 */
      voice: null,
      /** 鲸鱼挂件在不在（它的路由 404 就是不在）。 */
      voiceAvailable: null,
      /** 宿主报回来的收件人，只用来在面板里显示一行「收件人」。 */
      to: null,
      /** 当前发信账号的摘要（永远不含授权码）；null = 还没读到。 */
      account: null,
      /** 宿主有没有 account.json 这条路由；false = 宿主那半还是旧版本。 */
      accountAvailable: null,
      /** 域名预设表（163/QQ/Gmail/…），宿主给，用来填服务器和端口。 */
      presets: [],
      /** 最近一次请求的错误，只用来改提示文案。 */
      error: null,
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

    /** 拨动运行时阀门：鲸鱼播放任务完成音前会看这个全局量。 */
    function setVoiceGate(open) {
      try { globalThis.__dshwVoiceMuted = open !== true } catch { /* 只读环境忽略 */ }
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

    /** 读宿主的开关状态（顺带拿到收件人）。 */
    async function loadMail() {
      try {
        const body = await requestJson(MAIL_URL)
        publish({
          mail: body.enabled === true,
          imSkip: body.skipIm !== false,
          to: Array.isArray(body.to) && body.to.length > 0 ? body.to.join(', ') : null,
          error: null,
        })
      } catch (error) {
        publish({ mail: null, imSkip: null, error: error?.message ?? String(error) })
      }
    }

    /** 读当前发信账号 + 域名预设（摘要里没有授权码）。 */
    async function loadAccount() {
      try {
        const body = await requestJson(ACCOUNT_URL)
        publish({
          account: body.account ?? null,
          accountAvailable: true,
          presets: Array.isArray(body.presets) ? body.presets : store.presets,
          error: null,
        })
      } catch (error) {
        if (error?.status === 404) {
          // 宿主半还是没带账号路由的旧版本：别把「不知道」说成「没配过」，
          // 地址从 state.json 的收件人里退回来显示。
          publish({ account: null, accountAvailable: false })
          return
        }
        publish({ account: null, error: error?.message ?? String(error) })
      }
    }

    /** 存一组新账号：宿主校验、落盘、并立刻换成它发信。 */
    async function saveAccount(payload) {
      const body = await requestJson(ACCOUNT_URL, { method: 'POST', body: JSON.stringify(payload) })
      publish({ account: body.account ?? null })
      return body
    }

    /** 读鲸鱼的任务完成语音状态，并同步运行时阀门。 */
    async function loadVoice() {
      try {
        const body = await requestJson(WHALE_URL)
        const on = body?.settings?.taskEnd?.on !== false
        setVoiceGate(on)
        publish({ voice: on, voiceAvailable: true })
      } catch (error) {
        if (error?.status === 404) {
          // 没装鲸鱼挂件：这个开关就不该出现。
          publish({ voice: null, voiceAvailable: false })
          return
        }
        publish({ voice: null, error: error?.message ?? String(error) })
      }
    }

    /** 拨邮件开关：先乐观改界面，失败再改回来。 */
    async function toggleMail() {
      if (store.mail === null) { await loadMail(); return }
      const next = !store.mail
      publish({ mail: next })
      try {
        const body = await requestJson(MAIL_URL, { method: 'POST', body: JSON.stringify({ enabled: next }) })
        publish({ mail: body.enabled === true, error: null })
      } catch (error) {
        publish({ mail: !next, error: error?.message ?? String(error) })
      }
    }

    /** 拨「IM 会话不打扰」：同样乐观改界面，失败改回来。 */
    async function toggleImSkip() {
      if (store.imSkip === null) { await loadMail(); return }
      const next = !store.imSkip
      publish({ imSkip: next })
      try {
        const body = await requestJson(MAIL_URL, { method: 'POST', body: JSON.stringify({ skipIm: next }) })
        publish({ imSkip: body.skipIm !== false, mail: body.enabled === true, error: null })
      } catch (error) {
        publish({ imSkip: !next, error: error?.message ?? String(error) })
      }
    }

    /** 拨鲸鱼语音开关：写它的设置文件，同时立刻拨运行时阀门。 */
    async function toggleVoice() {
      if (store.voice === null) { await loadVoice(); return }
      const next = !store.voice
      publish({ voice: next })
      setVoiceGate(next)
      try {
        const body = await requestJson(WHALE_URL, { method: 'PUT', body: JSON.stringify({ taskEnd: { on: next } }) })
        const confirmed = body?.settings?.taskEnd?.on !== false
        setVoiceGate(confirmed)
        publish({ voice: confirmed, voiceAvailable: true, error: null })
      } catch (error) {
        publish({ voice: !next, error: error?.message ?? String(error) })
        setVoiceGate(!next)
      }
    }

    // ── 样式：一次性把一段 CSS 塞进 document.head，卸载时拔掉 ───────────
    const CSS = `
[data-task-mail-notifier="trigger"]{display:flex;align-items:center;gap:8px;width:calc(100% + 4px);height:42px;margin:0 -2px;padding:0 10px 0 8px;border:0;border-radius:12px;background:transparent;color:var(--dsw-alias-label-primary);font-family:inherit;font-size:14px;cursor:pointer;overflow:hidden}
@media (hover:hover){[data-task-mail-notifier="trigger"]:hover{background:var(--dsw-alias-interactive-bg-hover)}}
[data-task-mail-notifier="trigger"][data-open]{background:var(--dsw-alias-interactive-bg-hover)}
[data-task-mail-notifier="trigger"][data-rail]{justify-content:center;width:36px;height:36px;margin:0;padding:0;border-radius:50%;corner-shape:round}
[data-task-mail-notifier="icon"]{flex:none;font-size:15px;line-height:1}
[data-task-mail-notifier="label"]{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
[data-task-mail-notifier="state"]{flex:none;margin-left:auto;font-size:12px;line-height:16px;color:var(--dsw-alias-label-tertiary)}
[data-task-mail-notifier="panel"]{position:fixed;z-index:30;width:276px;max-height:min(70vh,520px);overflow-y:auto;overscroll-behavior:contain;padding:6px;border:1px solid var(--dsw-alias-separator-primary);border-radius:14px;background:var(--dsw-alias-bg-overlay);box-shadow:var(--dsw-elevation-panel)}
[data-task-mail-notifier="head"]{padding:8px 10px 4px;font-size:12px;line-height:16px;color:var(--dsw-alias-label-tertiary)}
[data-task-mail-notifier="row"]{display:flex;align-items:center;gap:10px;width:100%;padding:7px 10px;border:0;border-radius:10px;background:transparent;color:inherit;font-family:inherit;text-align:left;cursor:pointer}
@media (hover:hover){[data-task-mail-notifier="row"]:hover{background:var(--dsw-alias-interactive-bg-hover)}}
[data-task-mail-notifier="texts"]{display:flex;flex:1;flex-direction:column;gap:1px;min-width:0}
[data-task-mail-notifier="rowTitle"]{font-size:13px;line-height:18px;color:var(--dsw-alias-label-primary)}
[data-task-mail-notifier="rowHint"]{font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
[data-task-mail-notifier="track"]{position:relative;flex:none;width:20px;height:10px;border-radius:5px;background:var(--dsw-alias-border-l2);transition:background-color 120ms ease}
[data-task-mail-notifier="track"][data-on]{background:var(--dsw-alias-state-business-primary)}
[data-task-mail-notifier="thumb"]{position:absolute;top:2px;left:2px;width:6px;height:6px;border-radius:50%;corner-shape:round;background:var(--dsw-alias-bg-layer-1);transition:transform 120ms ease}
[data-task-mail-notifier="track"][data-on] [data-task-mail-notifier="thumb"]{transform:translateX(10px)}
[data-task-mail-notifier="sep"]{height:1px;margin:4px 8px;background:var(--dsw-alias-separator-primary)}
[data-task-mail-notifier="status"]{padding:0 10px 5px;font-size:11px;line-height:15px}
[data-task-mail-notifier="status"][data-tone="ok"]{color:var(--dsw-alias-state-success-primary)}
[data-task-mail-notifier="status"][data-tone="error"]{color:var(--dsw-alias-state-error-primary)}
[data-task-mail-notifier="foot"]{padding:2px 10px 7px;font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary)}
[data-task-mail-notifier="headRow"]{display:flex;align-items:center;gap:6px;padding:6px 6px 4px}
[data-task-mail-notifier="back"]{display:flex;align-items:center;justify-content:center;flex:none;width:20px;height:20px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font-family:inherit;font-size:13px;line-height:1;cursor:pointer}
@media (hover:hover){[data-task-mail-notifier="back"]:hover{background:var(--dsw-alias-interactive-bg-hover)}}
[data-task-mail-notifier="headTitle"]{font-size:12px;line-height:16px;color:var(--dsw-alias-label-tertiary)}
[data-task-mail-notifier="form"]{display:flex;flex-direction:column;gap:7px;padding:2px 8px 6px}
[data-task-mail-notifier="field"]{display:flex;flex-direction:column;gap:2px;min-width:0}
[data-task-mail-notifier="fieldLabel"]{font-size:11px;line-height:14px;color:var(--dsw-alias-label-secondary)}
[data-task-mail-notifier="input"]{box-sizing:border-box;width:100%;height:26px;padding:0 7px;border:1px solid var(--dsw-alias-separator-primary);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-family:inherit;font-size:12px;outline:none}
[data-task-mail-notifier="input"]:focus{border-color:var(--dsw-alias-state-business-primary)}
[data-task-mail-notifier="hint"]{font-size:10px;line-height:13px;color:var(--dsw-alias-label-tertiary)}
[data-task-mail-notifier="actions"]{display:flex;gap:6px;padding-top:1px}
[data-task-mail-notifier="btn"]{flex:1;height:26px;padding:0 8px;border:1px solid var(--dsw-alias-separator-primary);border-radius:8px;background:transparent;color:var(--dsw-alias-label-primary);font-family:inherit;font-size:12px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
@media (hover:hover){[data-task-mail-notifier="btn"]:not(:disabled):hover{background:var(--dsw-alias-interactive-bg-hover)}}
[data-task-mail-notifier="btn"][data-primary]{border-color:transparent;background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-bg-overlay)}
[data-task-mail-notifier="btn"]:disabled{opacity:.55;cursor:default}
[data-task-mail-notifier="adv"]{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:1px 2px 0;border:0;background:transparent;color:var(--dsw-alias-label-secondary);font-family:inherit;font-size:11px;line-height:14px;cursor:pointer}
[data-task-mail-notifier="link"]{padding:1px 2px 0;color:var(--dsw-alias-state-business-primary);font-size:11px;line-height:14px;text-decoration:none}
[data-task-mail-notifier="link"]:hover{text-decoration:underline}
        button[data-task-mail-notifier="link"]{background:none;border:0;cursor:pointer;text-align:left;font-family:inherit}
        [data-task-mail-notifier="guideBox"]{display:grid;gap:6px;margin-top:4px;padding:8px 9px;border-radius:8px;background:rgba(120,132,150,.09);font-size:11px;line-height:1.6;color:var(--dsw-alias-text-secondary,#5b6472)}
        [data-task-mail-notifier="guideBox"] b{font-weight:600}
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

    /** 开关轨道：20×10 的胶囊，开时换成品牌色并把圆点推到右边。 */
    function track(on) {
      return h('span', {
        'data-task-mail-notifier': 'track',
        'data-on': on === true ? '' : undefined,
        'aria-hidden': true,
      }, h('span', { 'data-task-mail-notifier': 'thumb' }))
    }

    /** 面板里的一行开关：整行可点，右侧是轨道。 */
    function switchRow({ marker, title, hint, on, onToggle }) {
      const state = on === null ? t('state.unknown') : t(on ? 'state.on' : 'state.off')
      const label = `${title}：${state}`
      return h('button', {
        type: 'button',
        role: 'switch',
        'aria-checked': on === true,
        'aria-label': label,
        title: label,
        'data-task-mail-notifier': 'row',
        'data-switch': marker,
        onClick: onToggle,
      },
        h('span', { 'data-task-mail-notifier': 'texts' },
          h('span', { 'data-task-mail-notifier': 'rowTitle' }, title),
          h('span', { 'data-task-mail-notifier': 'rowHint' }, hint)),
        track(on))
    }

/** 一个带标签的输入框。 */
    function field({ marker, label, hint, ...input }) {
      return h('label', { key: marker, 'data-task-mail-notifier': 'field' },
        h('span', { 'data-task-mail-notifier': 'fieldLabel' }, label),
        h('input', { 'data-task-mail-notifier': 'input', 'data-field': marker, ...input }),
        hint === undefined ? null : h('span', { 'data-task-mail-notifier': 'hint' }, hint))
    }

    /** 侧边栏底部的入口 + 它的面板（主视图 / 邮箱账号子视图）。 */
    function SidebarReminder(props) {
      const wide = props?.wide !== false
      const [state, setState] = React.useState(snapshot())
      const [open, setOpen] = React.useState(false)
      const [view, setView] = React.useState('main')
      const [draft, setDraft] = React.useState(null)
      const [advanced, setAdvanced] = React.useState(false)
      const [guideOpen, setGuideOpen] = React.useState(false)
      const [busy, setBusy] = React.useState(null)
      const [note, setNote] = React.useState(null)
      const [anchor, setAnchor] = React.useState(undefined)
      const [test, setTest] = React.useState(null)
      const rootRef = React.useRef(null)

      React.useEffect(() => subscribe(setState), [])

      // 面板是 position:fixed（侧边栏会裁掉溢出内容），所以靠量到的偏移贴住入口。
      React.useEffect(() => {
        if (!open) return undefined
        const place = () => {
          const rect = rootRef.current?.getBoundingClientRect?.()
          if (rect !== undefined) setAnchor({ left: rect.left, bottom: window.innerHeight - rect.top + 8 })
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

      // 收起来时回到主视图，下次点开不会还停在表单上。
      React.useEffect(() => {
        if (open) return
        setView('main')
        setNote(null)
        setBusy(null)
      }, [open])

      const sendTest = async () => {
        setTest({ tone: 'busy', text: t('panel.testBusy') })
        try {
          await requestJson(TEST_URL, { method: 'POST', body: '{}' })
          setTest({ tone: 'ok', text: t('panel.testOk') })
        } catch (error) {
          const stale = error?.status === 404 || error?.status === 405
          setTest({ tone: 'error', text: stale ? t('panel.testStale') : `${t('panel.testFail')}：${error?.message ?? String(error)}` })
        }
      }

      /**
       * 已知的发信地址：账号摘要优先；宿主还没给账号路由时退回 state.json 的收件人。
       * （配置在 cordis.patch.yml 里的账号也是配过的，不能让界面说「没配过」。）
       */
      const knownUser = (current) => {
        const fromAccount = current.account?.user
        if (typeof fromAccount === 'string' && fromAccount !== '') return fromAccount
        const to = typeof current.to === 'string' ? current.to.split(',')[0] : ''
        return (to ?? '').trim() === '' ? null : to.trim()
      }

      /** 按域名后缀找预设（163 / QQ / Gmail …），找不到就是 undefined。 */
      const presetOf = (user) => (state.presets ?? []).find(item =>
        String(user ?? '').trim().toLowerCase().endsWith(String(item.suffix ?? '').toLowerCase()))

      /** 打开子视图：先把当前账号填进草稿（密码永远留空）。 */
      const openAccount = () => {
        const account = state.account
        const user = knownUser(state) ?? ''
        const preset = account === null ? presetOf(user) : undefined
        setDraft({
          user,
          password: '',
          to: Array.isArray(account?.to) ? account.to.join(', ') : user,
          host: account?.host ?? preset?.host ?? '',
          port: account?.port !== undefined && account?.port !== null
            ? String(account.port)
            : (preset === undefined ? '' : String(preset.port)),
          secure: account?.secure ?? preset?.secure ?? true,
          fromName: account?.fromName ?? '',
          touchedHost: false,
        })
        setAdvanced(false)
        setNote(null)
        setView('account')
        void loadAccount()
      }

      /** 改一个字段；换邮箱后缀时自动把服务器/端口补上（用户动过手就不再覆盖）。 */
      const patchDraft = (patch) => {
        setDraft((previous) => {
          if (previous === null) return previous
          const next = { ...previous, ...patch }
          if (typeof patch.user === 'string' && next.touchedHost !== true) {
            const preset = presetOf(next.user)
            if (preset !== undefined) {
              next.host = preset.host
              next.port = String(preset.port)
              next.secure = preset.secure === true
            }
          }
          return next
        })
      }

      /** 草稿 → 请求体。端口留空时交给宿主按默认值兜底。 */
      const payloadOf = (value) => ({
        user: value.user.trim(),
        password: value.password,
        to: value.to.trim(),
        host: value.host.trim(),
        port: value.port === '' ? undefined : Number(value.port),
        secure: value.secure === true,
        fromName: value.fromName.trim(),
      })

      /** 保存前的前置检查。 */
      const validate = (value) => {
        if (value.user.trim() === '') return t('account.userHint')
        const previousUser = knownUser(state) ?? ''
        if (value.password === '' && previousUser !== '' && value.user.trim().toLowerCase() !== previousUser.toLowerCase()) {
          return t('account.passwordNew')
        }
        if (value.port !== '' && !Number.isFinite(Number(value.port))) return t('account.badPort')
        return null
      }

      /**
       * 只负责保存。想验证能不能真发出去，用主面板那一个「发送测试邮件」——
       * 表单里再放一个「试发」只是重复，还多一条要重启才有的接口。
       */
      const submit = async () => {
        if (draft === null) return
        const problem = validate(draft)
        if (problem !== null) { setNote({ tone: 'error', text: problem }); return }
        setBusy('save')
        setNote(null)
        try {
          await saveAccount(payloadOf(draft))
          setNote({ tone: 'ok', text: t('account.saved') })
        } catch (error) {
          const stale = error?.status === 404 || error?.status === 405
          const text = stale
            ? t('account.needsRestart')
            : `${error?.message ?? String(error)}`
          setNote({ tone: 'error', text })
        } finally {
          setBusy(null)
        }
      }

      const mailOn = state.mail === true
      const imSkipOn = state.imSkip === true
      const voiceOn = state.voice === true
      const triggerTitle = state.mail === null
        ? t('entry.title')
        : t(mailOn ? 'entry.titleOn' : 'entry.titleOff')

      const trigger = h('button', {
        type: 'button',
        title: triggerTitle,
        'aria-label': triggerTitle,
        'aria-expanded': open,
        'aria-haspopup': 'dialog',
        'data-task-mail-notifier': 'trigger',
        'data-open': open ? '' : undefined,
        'data-rail': wide ? undefined : '',
        onClick: () => { setOpen(value => !value) },
      },
        h('span', { 'data-task-mail-notifier': 'icon', 'aria-hidden': true }, mailOn ? '📬' : '📪'),
        wide && h('span', { 'data-task-mail-notifier': 'label' }, t('entry.label')),
        wide && h('span', { 'data-task-mail-notifier': 'state' },
          state.mail === null ? t('state.unknown') : t(mailOn ? 'state.on' : 'state.off')))

      if (!open) return h('div', { ref: rootRef, style: { position: 'relative', flex: 'none' } }, trigger)

      const rows = []
      const accountUser = knownUser(state)

      if (view === 'account' && draft !== null) {
        rows.push(h('div', { key: 'head', 'data-task-mail-notifier': 'headRow' },
          h('button', {
            type: 'button',
            'data-task-mail-notifier': 'back',
            title: t('account.back'),
            'aria-label': t('account.back'),
            onClick: () => { setView('main'); setNote(null) },
          }, '←'),
          h('span', { 'data-task-mail-notifier': 'headTitle' }, t('account.title'))))

        const form = []
        form.push(field({
          marker: 'user',
          label: t('account.user'),
          type: 'email',
          inputMode: 'email',
          autoComplete: 'username',
          spellCheck: false,
          placeholder: 'you@163.com',
          value: draft.user,
          onChange: (event) => { patchDraft({ user: event.target.value }) },
        }))
        form.push(field({
          marker: 'password',
          label: t('account.password'),
          hint: t('account.passwordHint'),
          type: 'password',
          autoComplete: 'current-password',
          spellCheck: false,
          placeholder: t('account.passwordPlaceholder'),
          value: draft.password,
          onChange: (event) => { patchDraft({ password: event.target.value }) },
        }))
        form.push(field({
          marker: 'to',
          label: t('account.to'),
          hint: t('account.toHint'),
          type: 'text',
          autoComplete: 'off',
          spellCheck: false,
          value: draft.to,
          onChange: (event) => { patchDraft({ to: event.target.value }) },
        }))
        form.push(h('button', {
          key: 'adv',
          type: 'button',
          'data-task-mail-notifier': 'adv',
          'aria-expanded': advanced,
          onClick: () => { setAdvanced(value => !value) },
        }, h('span', null, t('account.advanced')), h('span', null, advanced ? '▾' : '▸')))
        if (advanced) {
          form.push(field({
            marker: 'host',
            label: t('account.host'),
            type: 'text',
            autoComplete: 'off',
            spellCheck: false,
            value: draft.host,
            onChange: (event) => { patchDraft({ host: event.target.value, touchedHost: true }) },
          }))
          form.push(field({
            marker: 'port',
            label: t('account.port'),
            type: 'text',
            inputMode: 'numeric',
            autoComplete: 'off',
            value: draft.port,
            onChange: (event) => { patchDraft({ port: event.target.value, touchedHost: true }) },
          }))
          form.push(h('label', { key: 'secure', 'data-task-mail-notifier': 'field' },
            h('span', { 'data-task-mail-notifier': 'fieldLabel' }, t('account.secure')),
            h('input', {
              'data-task-mail-notifier': 'input',
              'data-field': 'secure',
              type: 'checkbox',
              checked: draft.secure === true,
              onChange: (event) => { patchDraft({ secure: event.target.checked === true, touchedHost: true }) },
            })))
        }
        form.push(h('div', { key: 'actions', 'data-task-mail-notifier': 'actions' },
          h('button', {
            type: 'button',
            'data-task-mail-notifier': 'btn',
            'data-primary': '',
            'data-action': 'save',
            disabled: busy !== null,
            onClick: () => { void submit() },
          }, t(busy === 'save' ? 'account.saving' : 'account.save'))))
        // 「授权码怎么拿」直接在这个面板里展开：宿主那半的 /setup.html 要重启才注册，
        // 在旧进程上点开只会看到 404，所以教程放在客户端这一半，热重载就生效。
        form.push(h('button', {
          key: 'guide',
          type: 'button',
          'data-task-mail-notifier': 'link',
          'data-action': 'guide',
          'data-open': guideOpen ? '' : undefined,
          'aria-expanded': guideOpen,
          onClick: () => { setGuideOpen(value => !value) },
        }, t(guideOpen ? 'account.guideOpen' : 'account.guide')))
        if (guideOpen) {
          form.push(h('div', { key: 'guideBox', 'data-task-mail-notifier': 'guideBox' },
            h('div', null, t('guide.lead')),
            ...[
              ['163 / 126 / yeah.net', 'guide.163'],
              ['QQ / Foxmail', 'guide.qq'],
              ['Gmail', 'guide.gmail'],
              ['Outlook / Hotmail / Live', 'guide.outlook'],
              [t('guide.otherName'), 'guide.other'],
            ].map(([name, key]) => h('div', { key },
              h('b', null, `${name}：`), t(key)))))
        }
        if (note !== null) {
          form.push(h('div', {
            key: 'note',
            'data-task-mail-notifier': 'status',
            'data-tone': note.tone,
            role: 'status',
          }, note.text))
        }
        form.push(h('div', { key: 'afoot', 'data-task-mail-notifier': 'foot' }, t('account.foot')))
        rows.push(h('div', { key: 'form', 'data-task-mail-notifier': 'form' }, ...form))
      } else {
        rows.push(h('div', { key: 'head', 'data-task-mail-notifier': 'head' }, t('panel.title')))
        rows.push(switchRow({
          marker: 'mail',
          title: t('panel.mail'),
          hint: t(mailOn ? 'panel.mailHintOn' : 'panel.mailHintOff'),
          on: state.mail,
          onToggle: () => { void toggleMail() },
        }))
        rows.push(switchRow({
          marker: 'im',
          title: t('panel.im'),
          hint: t(imSkipOn ? 'panel.imHintOn' : 'panel.imHintOff'),
          on: state.imSkip,
          onToggle: () => { void toggleImSkip() },
        }))
        if (state.voiceAvailable !== false) {
          rows.push(switchRow({
            marker: 'voice',
            title: t('panel.voice'),
            hint: t(voiceOn ? 'panel.voiceHintOn' : 'panel.voiceHintOff'),
            on: state.voice,
            onToggle: () => { void toggleVoice() },
          }))
        }
        rows.push(h('div', { key: 'sep', 'data-task-mail-notifier': 'sep', 'aria-hidden': true }))
        rows.push(h('button', {
          key: 'account',
          type: 'button',
          'data-task-mail-notifier': 'row',
          'data-action': 'account',
          onClick: openAccount,
        }, h('span', { 'data-task-mail-notifier': 'texts' },
          h('span', { 'data-task-mail-notifier': 'rowTitle' }, t('panel.account')),
          h('span', { 'data-task-mail-notifier': 'rowHint' },
            accountUser === null
              ? t('panel.accountHintNone')
              : t(state.account === null ? 'panel.accountHintFallback' : 'panel.accountHint', { user: accountUser }))),
        h('span', { 'data-task-mail-notifier': 'state', 'aria-hidden': true }, '›')))
        rows.push(h('button', {
          key: 'test',
          type: 'button',
          'data-task-mail-notifier': 'row',
          'data-action': 'test',
          disabled: test?.tone === 'busy',
          onClick: () => { void sendTest() },
        }, h('span', { 'data-task-mail-notifier': 'texts' },
          h('span', { 'data-task-mail-notifier': 'rowTitle' }, t('panel.test')))))
        if (test !== null) {
          rows.push(h('div', {
            key: 'status',
            'data-task-mail-notifier': 'status',
            'data-tone': test.tone === 'busy' ? 'info' : test.tone,
            role: 'status',
          }, test.text))
        }
        const foot = state.to === null
          ? t('panel.foot')
          : `${t('panel.to')}：${state.to} · ${t('panel.foot')}`
        rows.push(h('div', { key: 'foot', 'data-task-mail-notifier': 'foot' }, foot))
      }

      return h('div', { ref: rootRef, style: { position: 'relative', flex: 'none' } },
        trigger,
        h('section', {
          'data-task-mail-notifier': 'panel',
          role: 'dialog',
          'aria-label': t('panel.title'),
          style: anchor === undefined ? { visibility: 'hidden' } : { left: `${String(anchor.left)}px`, bottom: `${String(anchor.bottom)}px` },
        }, ...rows))
    }

    // ── 激活 ────────────────────────────────────────────────────────────
    /**
     * 界面文案优先用 client locale 服务，没有就退回浏览器语言的内置表。
     * @param ctx - 插件上下文。
     * @returns 翻译函数。
     */
    function translator(ctx) {
      let service
      try { service = ctx?.locale ?? (typeof ctx?.get === 'function' ? ctx.get('locale') : undefined) } catch { service = undefined }
      if (service !== undefined && typeof service.register === 'function' && typeof service.bind === 'function') {
        try {
          ctx.effect(() => service.register(NS, DICTIONARIES), 'task-mail-notifier: dictionaries')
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
      apply(ctx) {
        t = translator(ctx)
        ctx.effect(() => mountStyle(globalThis.document), 'task-mail-notifier: style')
        ctx.effect(() => {
          void loadMail()
          void loadAccount()
          void loadVoice()
          const timer = setInterval(() => { void loadMail(); void loadAccount(); void loadVoice() }, POLL_MS)
          return () => { clearInterval(timer) }
        }, 'task-mail-notifier: poll')
        ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
          name: 'sidebar.footer.action',
          id: 'task-mail-notifier',
          order: 60,
          locale: NS,
        }, SidebarReminder))
      },
    }
  },
})