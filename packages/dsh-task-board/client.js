/**
 * dsh-task-board — Client half.
 *
 * 窗口最底下那一行（余额胶囊旁边）多一枚「定时任务」胶囊，点开是整块面板：
 *   上：Windows 计划任务里 DSH 建的条目（官方「自动化任务」页从来看不见的那些）
 *   下：DSH 自己 schedule 服务里的定时任务
 * 两边都能运行 / 停用 / 启用 / 删除，也都能新建（Windows 侧默认隐藏窗口）。
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-task-board',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useRef, useState } = React
    /**
     * 把浮层挂到 body 上要用 createRoot。React 19 把它挪到了 `react-dom/client`，
     * 老的 `react-dom` 入口已经不再导出它；模块分块又是懒到达的，所以等到真正挂载时再取。
     */
    function reactDomClient() {
      for (const id of ['react-dom/client', 'react-dom']) {
        try {
          const dom = require(id)
          if (typeof dom?.createRoot === 'function') return dom
        } catch { /* 换下一个入口再试 */ }
      }
      return null
    }
    /** 让 textarea 长到刚好装下内容（最多 60vh，再多就内部滚动），避免内容被框切掉。 */
    function growTextarea(el) {
      if (!el || el.tagName !== 'TEXTAREA') return
      try {
        el.style.height = 'auto'
        const wanted = el.scrollHeight
        const cap = Math.round((globalThis.innerHeight || 900) * 0.72)
        const floor = Math.min(150, cap)
        const height = Math.min(Math.max(wanted, floor), Math.max(120, cap))
        el.style.height = `${height}px`
        el.style.overflowY = wanted > height + 1 ? 'auto' : 'hidden'
      } catch { /* 量不到就保持原样 */ }
    }
    const STATE_URL = '/dsh-task-board/state.json'
    const WINDOWS_URL = '/dsh-task-board/windows.json'
    const WINDOWS_CREATE_URL = '/dsh-task-board/windows-create.json'
    const NATIVE_URL = '/dsh-task-board/native.json'
    const NATIVE_CREATE_URL = '/dsh-task-board/native-create.json'
    const AUTO_URL = '/dsh-task-board/auto.json'
    const STYLE_MARK = 'data-dsh-task-board-style'
    const POLL_MS = 15_000
    const REPORT_URL = '/dsh-task-board/report.json'

    /** apply() 里存下来的 ctx，供图标点击切面板用。 */
    let ctxRef = null
    /** 浏览器直连 schedule 服务（ctx.remote.schedule.*）——宿主那条 ctx.inject 生效与否都能用。 */
    let remoteRef = null
    const TZ = 'Asia/Shanghai'

    function scheduleRemote() {
      try {
        const remote = remoteRef ?? ctxRef?.remote
        return remote?.schedule ?? null
      } catch {
        return null
      }
    }

    function remoteMessage(result) {
      const error = result && typeof result === 'object'
        ? (result.error ?? result.value?.error ?? result.message)
        : result
      if (!error) return ''
      if (typeof error === 'string') return error
      try { return error.message || JSON.stringify(error) } catch { return String(error) }
    }

    /** 调一次远程方法，把 { ok, value } 摊平成 value；ok:false 就抛。 */
    async function callRemote(pick, label) {
      const schedule = scheduleRemote()
      if (!schedule) throw new Error('schedule 远程接口还没就绪')
      const result = await pick(schedule)
      if (result && typeof result === 'object' && result.ok === false) {
        throw new Error(remoteMessage(result) || `${label}失败`)
      }
      return result && typeof result === 'object' && 'value' in result ? result.value : result
    }

    async function readNativeTasks() {
      const value = await callRemote((schedule) => schedule.catalog(), '读取')
      const list = Array.isArray(value?.items) ? value.items : Array.isArray(value) ? value : []
      return list.map((item) => ({
        id: String(item?.id ?? ''),
        title: item?.title ?? '(无标题)',
        status: item?.status ?? (item?.active === false ? 'paused' : 'active'),
        scheduledAt: item?.scheduledAt ?? item?.nextRun ?? null,
        prompt: item?.prompt ?? '',
      }))
    }

    const NATIVE_OP_LABEL = { run: '已触发执行', delete: '已删除', pause: '已暂停', resume: '已恢复' }
    /** 批量操作完成后的说法 */
    const BATCH_LABEL = { run: '已触发执行', delete: '已删除', pause: '已暂停', resume: '已恢复', disable: '已停用', enable: '已启用' }

    async function nativeOpRemote(body) {
      const id = String(body?.id || '')
      if (!id) throw new Error('缺少任务 id')
      if (body.op === 'run') return callRemote((schedule) => schedule.run({ id }), '执行')
      if (body.op === 'delete') return callRemote((schedule) => schedule.edit({ id, action: 'delete' }), '删除')
      if (body.op === 'pause') return callRemote((schedule) => schedule.edit({ id, action: 'update', patch: { active: false } }), '暂停')
      if (body.op === 'resume') return callRemote((schedule) => schedule.edit({ id, action: 'update', patch: { active: true } }), '恢复')
      throw new Error(`未知操作 ${body.op}`)
    }

    function clockOf(value) {
      const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(value || '').trim())
      if (!match) throw new Error('时间要写成 HH:mm')
      return `${match[1].padStart(2, '0')}:${match[2]}:${match[3] || '00'}`
    }

    function nativeTimingOf(body) {
      if (body.kind === 'daily') return { kind: 'daily', daily: { time: clockOf(body.time), time_zone: TZ } }
      if (body.kind === 'every') {
        const seconds = Math.round(Number(body.everySeconds) || 0)
        if (seconds < 60) throw new Error('间隔至少 60 秒')
        return { kind: 'every', every_seconds: seconds }
      }
      if (body.kind === 'cron') {
        const expression = String(body.expression || '').trim()
        if (expression.split(/\s+/).filter(Boolean).length !== 5) throw new Error('cron 要写五段：分 时 日 月 周')
        return { kind: 'cron', cron: { expression, time_zone: TZ } }
      }
      throw new Error(`未知触发方式 ${body.kind}`)
    }

    /** 把「客户端半到底加载了没有 / 哪一步炸了」送回宿主，落进 .dsh\logs\task-board.jsonl */
    function report(event, detail) {
      try {
        void fetch(REPORT_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ event, detail: detail ?? null, href: location.href, at: new Date().toISOString() }),
        }).catch(() => { })
      } catch { /* 连上报都失败就算了 */ }
    }
    report('bundle-loaded')

    const CSS = `
    .tb-root > * { flex: 0 0 auto; }
    .tb-overlay-body .tb-root { height:auto; overflow:visible; }
    .tb-root { display:flex; flex-direction:column; gap:16px; height:100%; overflow-y:auto; padding:22px 26px 48px; color: var(--dsw-alias-label-primary, #1f2328); font-size:13px; line-height:1.6; }
    .tb-head { display:flex; align-items:flex-start; gap:12px; flex-wrap:wrap; }
    .tb-title { margin:0; font-size:16px; font-weight:600; letter-spacing:.01em; }
    .tb-sub { margin:4px 0 0; color: var(--dsw-alias-label-tertiary, #6b7280); font-size:12px; max-width:760px; }
    .tb-grow { flex:1 1 auto; }
    .tb-actions { display:flex; gap:8px; flex-wrap:wrap; }
    .tb-btn { appearance:none; border:1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.14)); background:transparent; color:inherit; border-radius:7px; padding:4px 11px; font-size:12px; line-height:1.5; cursor:pointer; white-space:nowrap; }
    .tb-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover, rgba(0,0,0,.06)); }
    .tb-btn:disabled { opacity:.45; cursor:default; }
    .tb-btn[data-tone="primary"] { background: var(--dsw-alias-state-business-primary, #2f6feb); border-color:transparent; color:#fff; }
    .tb-btn[data-tone="danger"] { color: var(--dsw-alias-state-error-primary, #d1242f); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d1242f) 40%, transparent); }
    .tb-btn[data-tone="danger"][data-armed="true"] { background: var(--dsw-alias-state-error-primary, #d1242f); color:#fff; border-color:transparent; }
    .tb-card { border:1px solid var(--dsw-alias-separator-primary, rgba(0,0,0,.1)); border-radius:11px; background: transparent; overflow:hidden; }
    .tb-card-head { display:flex; align-items:center; gap:10px; padding:12px 20px; border-bottom:1px solid var(--dsw-alias-separator-primary, rgba(0,0,0,.1)); }
    .tb-card-title { font-weight:600; font-size:13px; }
    .tb-count { color: var(--dsw-alias-label-tertiary, #6b7280); font-size:12px; }
    .tb-hint { padding:10px 20px; color: var(--dsw-alias-label-tertiary, #6b7280); font-size:12px; border-bottom:1px solid var(--dsw-alias-separator-primary, rgba(0,0,0,.06)); }
    .tb-row { display:flex; gap:14px; padding:13px 20px; align-items:flex-start; }
    /* 每行最左边那枚多选框：批量暂停 / 删除靠它选中 */
    .tb-pick { flex:0 0 auto; margin:5px 0 0; cursor:pointer; accent-color: var(--dsw-alias-state-business-primary, #2f6feb); }
    .tb-head-pick { display:flex; align-items:center; gap:6px; font-size:12px; color: var(--dsw-alias-label-tertiary, #6b7280); cursor:pointer; user-select:none; }
    .tb-head-pick input { margin:0; cursor:pointer; accent-color: var(--dsw-alias-state-business-primary, #2f6feb); }
    .tb-toggle[data-on="true"] { color: var(--dsw-alias-state-business-primary, #2f6feb); border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary, #2f6feb) 45%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #2f6feb) 10%, transparent); }
    .tb-batch { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
    .tb-batch-live { font-size:12px; color: var(--dsw-alias-label-tertiary, #6b7280); }
    .tb-row + .tb-row { border-top:1px solid var(--dsw-alias-separator-primary, rgba(0,0,0,.06)); }
    .tb-row-main { flex:1 1 auto; min-width:0; }
    .tb-name { font-weight:600; word-break:break-all; }
    .tb-name small { font-weight:400; color: var(--dsw-alias-label-tertiary, #6b7280); font-size:11px; margin-left:6px; }
    .tb-meta { color: var(--dsw-alias-label-tertiary, #6b7280); font-size:12px; margin-top:2px; word-break:break-word; }
    .tb-code { font-family: ui-monospace, SFMono-Regular, "Cascadia Mono", Menlo, monospace; font-size:11px; opacity:.9; word-break:break-all; }
    .tb-badge { display:inline-block; padding:1px 7px; border-radius:999px; font-size:11px; line-height:1.7; border:1px solid transparent; margin-right:6px; }
    .tb-badge[data-tone="ok"] { color: var(--dsw-alias-state-success-primary, #1a7f37); background: color-mix(in srgb, var(--dsw-alias-state-success-primary, #1a7f37) 12%, transparent); }
    .tb-badge[data-tone="warn"] { color: var(--dsw-alias-state-error-primary, #d1242f); background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d1242f) 12%, transparent); }
    .tb-badge[data-tone="mute"] { color: var(--dsw-alias-label-tertiary, #6b7280); background: color-mix(in srgb, var(--dsw-alias-label-tertiary, #6b7280) 12%, transparent); }
    .tb-row-side { display:flex; gap:6px; flex:0 0 auto; flex-wrap:wrap; justify-content:flex-end; max-width:280px; }
    .tb-empty { padding:18px 15px; color: var(--dsw-alias-label-tertiary, #6b7280); font-size:12px; }
    .tb-error { padding:10px 15px; color: var(--dsw-alias-state-error-primary, #d1242f); font-size:12px; }
    .tb-form { display:flex; flex-direction:column; gap:16px; padding:20px 26px 26px; }
    .tb-field { display:flex; flex-direction:column; gap:8px; }
    .tb-field > label { font-size:12px; line-height:16px; color: var(--dsw-alias-label-tertiary, #6b7280); }
    .tb-input, .tb-select, .tb-textarea { width:100%; box-sizing:border-box; border:1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.14)); background: var(--dsw-alias-bg-overlay, rgba(255,255,255,.7)); color:inherit; border-radius:7px; padding:6px 9px; font:inherit; font-size:12px; }
    .tb-input:hover, .tb-select:hover, .tb-textarea:hover { border-color: var(--dsw-alias-border-l1, rgba(0,0,0,.24)); }
    .tb-input:focus, .tb-select:focus, .tb-textarea:focus { outline:none; border-color: var(--dsw-alias-state-business-primary, #2f6feb); box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-business-primary, #2f6feb) 16%, transparent); }
    .tb-textarea { margin-bottom:2px; min-height:150px; max-height:none; overflow:hidden; font-family: ui-monospace, SFMono-Regular, "Cascadia Mono", Menlo, monospace; line-height:1.55; resize:vertical; }
    .tb-grid { display:grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap:12px; }
    .tb-tabs { display:flex; gap:6px; }
    .tb-tab { appearance:none; border:1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.14)); background:transparent; color:inherit; border-radius:999px; padding:3px 12px; font-size:12px; cursor:pointer; }
    .tb-tab[data-active="true"] { background: var(--dsw-alias-state-business-primary, #2f6feb); border-color:transparent; color:#fff; }
    .tb-check { display:flex; align-items:center; gap:7px; font-size:12px; color: var(--dsw-alias-label-tertiary, #6b7280); }
    .tb-note { font-size:12px; padding:8px 12px; border-radius:8px; }
    .tb-note[data-tone="ok"] { color: var(--dsw-alias-state-success-primary, #1a7f37); background: color-mix(in srgb, var(--dsw-alias-state-success-primary, #1a7f37) 10%, transparent); }
    .tb-note[data-tone="bad"] { color: var(--dsw-alias-state-error-primary, #d1242f); background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d1242f) 10%, transparent); }
    .tb-icon { display:flex; align-items:center; justify-content:center; cursor:pointer; color:inherit; }
    /* 底部状态栏里的入口：跟余额那三枚胶囊同高同字号，靠一条 1px 竖线隔开 */
    /* 与「余额」并列的一格：同高、自带左分隔线、自己弹自己的面板 */
    .tb-slot {
      display:flex; align-items:center; justify-content:center; flex:0 0 auto; gap:6px;
      height:42px; padding:0 8px 0 10px; margin:0;
      border-left:1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.16));
      cursor:pointer; -webkit-app-region:no-drag; box-sizing:border-box;
    }
    .tb-slot:hover .tb-chip { color: var(--dsw-alias-label-primary, #1f2328); border-color: var(--dsw-alias-border-l1, rgba(0,0,0,.28)); }
    [data-student-perks="dock"][data-tb-peer] > [data-student-perks="trigger"] { flex:0 0 auto; width:auto; min-width:0; }
    .tb-chip {
      display:inline-flex; align-items:center; gap:4px;
      height:16px; padding:0 7px;
      border:1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.16)); border-radius:999px;
      font-size:11px; line-height:14px; color:var(--dsw-alias-label-tertiary, #6b7280);
      white-space:nowrap; cursor:pointer; font-family:inherit;
    }
    .tb-chip:hover { color:var(--dsw-alias-label-primary, #16181d); border-color:var(--dsw-alias-border-l3, rgba(0,0,0,.26)); }
    .tb-chip svg { flex:none; }
    /* 点开后是浮层，不占图标位、不改布局 */
    .tb-overlay {
      position:fixed; inset:0; z-index:2147483000;
      background:rgba(15,17,21,.42);
      display:flex; align-items:center; justify-content:center; padding:28px;
    }
    .tb-overlay-card {
      width:min(1120px, 94vw); height:min(90vh, 980px);
      background:var(--dsw-alias-bg-primary, #fff); color:var(--dsw-alias-label-primary, #16181d);
      border-radius:14px; border:1px solid color-mix(in srgb, currentColor 12%, transparent);
      box-shadow:0 24px 64px rgba(0,0,0,.28);
      display:flex; flex-direction:column; overflow:hidden;
    }
    .tb-overlay-bar { display:flex; justify-content:flex-end; padding:8px 10px 0; }
    .tb-overlay-close {
      border:none; background:transparent; color:inherit; cursor:pointer;
      font-size:13px; padding:4px 9px; border-radius:6px; font-family:inherit;
    }
    .tb-overlay-close:hover { background:color-mix(in srgb, currentColor 12%, transparent); }
    .tb-overlay-body {
      flex:1; min-height:0; overflow:auto; padding:14px 24px 26px;
      mask-image:linear-gradient(to bottom, #000 calc(100% - 26px), transparent 100%);
    }
    .tb-overlay-body::-webkit-scrollbar { width:10px; }
    .tb-overlay-body::-webkit-scrollbar-thumb { background:var(--dsw-alias-border-l2, rgba(0,0,0,.16)); border-radius:5px; }
    `

    function mountStyle(document) {
      const existing = document.head.querySelector(`style[${STYLE_MARK}]`)
      // 热重载时旧 <style> 还留在 DOM 里，必须把内容换掉，否则改动永远不生效
      if (existing) { existing.textContent = CSS; return () => { } }
      const style = document.createElement('style')
      style.setAttribute(STYLE_MARK, '')
      style.textContent = CSS
      document.head.appendChild(style)
      return () => { style.remove() }
    }

    async function request(url, body) {
      const init = body === undefined
        ? { method: 'GET' }
        : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
      const response = await fetch(url, init)
      const payload = await response.json().catch(() => ({ ok: false, error: '响应不是 JSON' }))
      if (!response.ok || payload.ok === false) throw new Error(payload.error || `HTTP ${response.status}`)
      return payload
    }

    function shortTime(value) {
      if (!value) return ''
      const text = String(value)
      return text.length > 16 ? text.slice(5, 16) : text
    }

    const STATE_TONE = { Ready: 'ok', Running: 'ok', Disabled: 'mute', Queued: 'mute' }
    const NATIVE_TONE = { active: 'ok', paused: 'mute', ended: 'mute' }
    const NATIVE_LABEL = { active: '进行中', paused: '已暂停', ended: '已结束' }

    function WindowsRow({ task, onOp, busy, pending, setPending, selected, onPick }) {
      const armed = pending === `w:${task.fullName}:delete`
      // 真正会不会闪窗：任务本身标了 Hidden，或者命令行里带了 -WindowStyle Hidden，二者有其一就安静。
      const quiet = Boolean(task.hidden) || /-WindowStyle\s+Hidden/i.test(String(task.action || ''))
      return h('div', { className: 'tb-row' },
        h('input', {
          className: 'tb-pick',
          type: 'checkbox',
          checked: Boolean(selected),
          onChange: () => onPick?.(task.fullName),
          title: '选中后可以批量停用 / 启用 / 删除',
        }),
        h('div', { className: 'tb-row-main' },
          h('div', { className: 'tb-name' },
            task.name,
            quiet
              ? h('span', { className: 'tb-badge', 'data-tone': 'ok', style: { marginLeft: 8 } }, '隐藏窗口')
              : h('span', { className: 'tb-badge', 'data-tone': 'warn', style: { marginLeft: 8 } }, '会弹窗'),
            task.autoDelete
              ? h('span', {
                className: 'tb-badge',
                'data-tone': 'mute',
                style: { marginLeft: 6 },
                title: '脚本尾巴里有 Unregister-ScheduledTask：跑完会把自己从计划任务里删掉',
              }, '跑完即删')
              : null,
            h('small', null, task.path),
          ),
          h('div', { className: 'tb-meta' },
            h('span', { className: 'tb-badge', 'data-tone': STATE_TONE[task.state] || 'mute' }, task.state || '未知'),
            task.trigger,
            task.nextRun ? ` · 下次 ${shortTime(task.nextRun)}` : '',
            task.lastRun ? ` · 上次 ${shortTime(task.lastRun)}` : '',
            task.lastResult && task.lastResult !== '0' ? ` · 结果 ${task.lastResult}` : '',
          ),
          h('div', { className: 'tb-meta tb-code', title: task.action }, task.action),
        ),
        h('div', { className: 'tb-row-side' },
          quiet ? null : h('button', {
            className: 'tb-btn',
            disabled: busy,
            title: '给这条任务补上 -WindowStyle Hidden 并把任务标记为隐藏，之后触发就不会弹窗抢焦点',
            onClick: () => onOp({ op: 'harden', path: task.path, name: task.name }),
          }, '改成静默'),
          h('button', {
            className: 'tb-btn',
            disabled: busy,
            onClick: () => onOp({ op: 'run', path: task.path, name: task.name }),
          }, '运行'),
          h('button', {
            className: 'tb-btn',
            disabled: busy,
            onClick: () => onOp({ op: task.state === 'Disabled' ? 'enable' : 'disable', path: task.path, name: task.name }),
          }, task.state === 'Disabled' ? '启用' : '停用'),
          h('button', {
            className: 'tb-btn',
            'data-tone': 'danger',
            'data-armed': armed ? 'true' : 'false',
            disabled: busy,
            onClick: () => {
              if (armed) { setPending(null); onOp({ op: 'delete', path: task.path, name: task.name }) }
              else setPending(`w:${task.fullName}:delete`)
            },
          }, armed ? '确认删除？' : '删除'),
        ),
      )
    }

    function NativeRow({ task, onOp, busy, pending, setPending, selected, onPick, autoDelete, onAuto }) {
      const armed = pending === `n:${task.id}:delete`
      return h('div', { className: 'tb-row' },
        h('input', {
          className: 'tb-pick',
          type: 'checkbox',
          checked: Boolean(selected),
          onChange: () => onPick?.(task.id),
          title: '选中后可以批量暂停 / 恢复 / 删除',
        }),
        h('div', { className: 'tb-row-main' },
          h('div', { className: 'tb-name' },
            task.title || '(无标题)',
            autoDelete
              ? h('span', {
                className: 'tb-badge',
                'data-tone': 'mute',
                style: { marginLeft: 8 },
                title: '任务跑到「已结束」（规则没有下一次）时，自动从这里删掉',
              }, '跑完自动删')
              : null,
          ),
          h('div', { className: 'tb-meta' },
            h('span', { className: 'tb-badge', 'data-tone': NATIVE_TONE[task.status] || 'mute' }, NATIVE_LABEL[task.status] || task.status || '未知'),
            task.scheduledAt ? `下次 ${shortTime(task.scheduledAt)}` : '',
          ),
          task.prompt ? h('div', { className: 'tb-meta' }, String(task.prompt).slice(0, 160) + (String(task.prompt).length > 160 ? '…' : '')) : null,
        ),
        h('div', { className: 'tb-row-side' },
          h('button', {
            className: 'tb-btn tb-toggle',
            'data-on': autoDelete ? 'true' : 'false',
            disabled: busy,
            title: autoDelete
              ? '已经勾上：这个任务跑到「已结束」时会自动删掉。点一下取消'
              : '勾上之后，这个任务跑到「已结束」（没有下一次了）就自动删掉，不在列表里留死任务',
            onClick: () => onAuto?.(task.id, !autoDelete),
          }, autoDelete ? '自动删：开' : '自动删：关'),
          h('button', { className: 'tb-btn', disabled: busy, onClick: () => onOp({ op: 'run', id: task.id }) }, '立即执行'),
          h('button', {
            className: 'tb-btn',
            disabled: busy,
            onClick: () => onOp({ op: task.status === 'paused' ? 'resume' : 'pause', id: task.id }),
          }, task.status === 'paused' ? '恢复' : '暂停'),
          h('button', {
            className: 'tb-btn',
            'data-tone': 'danger',
            'data-armed': armed ? 'true' : 'false',
            disabled: busy,
            onClick: () => {
              if (armed) { setPending(null); onOp({ op: 'delete', id: task.id }) }
              else setPending(`n:${task.id}:delete`)
            },
          }, armed ? '确认删除？' : '删除'),
        ),
      )
    }

    function CreateForm({ onClose, onDone }) {
      const [target, setTarget] = useState('windows')
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const [name, setName] = useState('dsh-task')
      const [kind, setKind] = useState('once')
      const [at, setAt] = useState(() => {
        const when = new Date(Date.now() + 5 * 60_000)
        const pad = (n) => String(n).padStart(2, '0')
        return `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}T${pad(when.getHours())}:${pad(when.getMinutes())}`
      })
      const [time, setTime] = useState('23:30')
      const [everyMinutes, setEveryMinutes] = useState(30)
      const [hidden, setHidden] = useState(true)
      /** 任务跑完要不要把自己删掉（默认删，别在列表里留死任务）。两边的开关都叫这个名字。 */
      const [deleteAfterRun, setDeleteAfterRun] = useState(true)
      /** DSH 内部任务：跑到「已结束」时自动删（标记记在宿主那边，面板关着也生效）。 */
      const [nativeAutoDelete, setNativeAutoDelete] = useState(true)
      const [script, setScript] = useState('')
      const [title, setTitle] = useState('')
      const [prompt, setPrompt] = useState('')
      const [nativeKind, setNativeKind] = useState('daily')
      const [nativeTime, setNativeTime] = useState('09:00')
      const [nativeEvery, setNativeEvery] = useState(3600)
      const [expression, setExpression] = useState('0 9 * * 1-5')

      const submit = async () => {
        setBusy(true)
        setError('')
        try {
          if (target === 'windows') {
            const body = { name, kind, hidden, script, deleteAfterRun }
            if (kind === 'once') body.at = String(at).replace('T', ' ')
            if (kind === 'daily') body.time = time
            if (kind === 'every') body.everyMinutes = Number(everyMinutes)
            const result = await request(WINDOWS_CREATE_URL, body)
            onDone(result.message ? `${result.message}：${result.scriptPath}` : '已创建')
          } else {
            const body = { title, prompt, kind: nativeKind }
            if (nativeKind === 'daily') body.time = nativeTime
            if (nativeKind === 'every') body.everySeconds = Number(nativeEvery)
            if (nativeKind === 'cron') body.expression = expression
            if (scheduleRemote()) {
              const createRequest = { title: String(title).trim(), prompt: String(prompt).trim(), timing: nativeTimingOf(body) }
              if (!createRequest.title) throw new Error('标题不能为空')
              if (!createRequest.prompt) throw new Error('提示词不能为空')
              const created = await callRemote((schedule) => schedule.create(createRequest), '创建')
              if (nativeAutoDelete) {
                // schedule 服务没有自定义字段，勾没勾得记到宿主那份清单里，它才能在面板关着时清理。
                const id = created?.id ?? created?.value?.id ?? created?.task?.id
                if (id) {
                  try { await request(AUTO_URL, { id: String(id), autoDelete: true }) } catch { /* 标记没写上不影响任务本身 */ }
                }
              }
            } else {
              const created = await request(NATIVE_CREATE_URL, body)
              if (nativeAutoDelete) {
                const id = created?.result?.id ?? created?.result?.value?.id ?? created?.id
                if (id) {
                  try { await request(AUTO_URL, { id: String(id), autoDelete: true }) } catch { /* 同上，标记失败不挡创建 */ }
                }
              }
            }
            onDone('已创建 DSH 定时任务')
          }
          onClose()
        } catch (err) {
          setError(String(err?.message ?? err))
        } finally {
          setBusy(false)
        }
      }

      return h('div', { className: 'tb-card' },
        h('div', { className: 'tb-card-head' },
          h('div', { className: 'tb-tabs' },
            h('button', { className: 'tb-tab', 'data-active': target === 'windows' ? 'true' : 'false', onClick: () => setTarget('windows') }, 'Windows 计划任务'),
            h('button', { className: 'tb-tab', 'data-active': target === 'native' ? 'true' : 'false', onClick: () => setTarget('native') }, 'DSH 内部任务'),
          ),
          h('div', { className: 'tb-grow' }),
          h('button', { className: 'tb-btn', onClick: onClose, disabled: busy }, '收起'),
        ),
        h('div', { className: 'tb-form' },
          target === 'windows' ? [
            h('div', { className: 'tb-grid', key: 'g1' },
              h('div', { className: 'tb-field', key: 'name' },
                h('label', null, '任务名'),
                h('input', { className: 'tb-input', value: name, onChange: (e) => setName(e.target.value) }),
              ),
              h('div', { className: 'tb-field', key: 'kind' },
                h('label', null, '触发方式'),
                h('select', { className: 'tb-select', value: kind, onChange: (e) => setKind(e.target.value) },
                  h('option', { value: 'once' }, '一次性'),
                  h('option', { value: 'daily' }, '每天'),
                  h('option', { value: 'every' }, '每隔几分钟'),
                ),
              ),
              kind === 'once'
                ? h('div', { className: 'tb-field', key: 'at' },
                  h('label', null, '触发时间'),
                  h('input', { className: 'tb-input', type: 'datetime-local', value: at, onChange: (e) => setAt(e.target.value) }),
                )
                : kind === 'daily'
                  ? h('div', { className: 'tb-field', key: 'time' },
                    h('label', null, '每天几点'),
                    h('input', { className: 'tb-input', type: 'time', value: time, onChange: (e) => setTime(e.target.value) }),
                  )
                  : h('div', { className: 'tb-field', key: 'every' },
                    h('label', null, '间隔（分钟）'),
                    h('input', { className: 'tb-input', type: 'number', min: 1, value: everyMinutes, onChange: (e) => setEveryMinutes(e.target.value) }),
                  ),
            ),
            h('label', { className: 'tb-check', key: 'hidden' },
              h('input', { type: 'checkbox', checked: hidden, onChange: (e) => setHidden(e.target.checked) }),
              '隐藏窗口（推荐：不勾选就会在你打游戏时弹出 PowerShell 窗口抢焦点）',
            ),
            h('label', { className: 'tb-check', key: 'deleteAfter' },
              h('input', { type: 'checkbox', checked: deleteAfterRun, onChange: (e) => setDeleteAfterRun(e.target.checked) }),
              kind === 'once'
                ? '任务完成后自动删除（脚本跑到最后就把自己从计划任务里摘掉，不留在列表里吃灰）'
                : '任务完成后自动删除（勾上之后它只有第一次会跑：跑完就 unregister 自己，每天 / 每隔几分钟的循环也就没了）',
            ),
            h('div', { className: 'tb-field', key: 'script' },
              h('label', null, '脚本内容（留空则用模板：只往 %TEMP% 写日志）'),
              h('textarea', {
                className: 'tb-textarea',
                ref: growTextarea,
                value: script,
                placeholder: '$ErrorActionPreference = "Stop"\n# 写你要定时做的事',
                onChange: (e) => setScript(e.target.value),
              }),
            ),
          ] : [
            h('div', { className: 'tb-field', key: 'title' },
              h('label', null, '标题'),
              h('input', { className: 'tb-input', value: title, placeholder: '例如：每天整理待办', onChange: (e) => setTitle(e.target.value) }),
            ),
            h('div', { className: 'tb-field', key: 'prompt' },
              h('label', null, '提示词（到点后交给 DSH 的话）'),
              h('textarea', { className: 'tb-textarea', ref: growTextarea, value: prompt, onChange: (e) => setPrompt(e.target.value) }),
            ),
            h('div', { className: 'tb-grid', key: 'g2' },
              h('div', { className: 'tb-field', key: 'kind' },
                h('label', null, '触发方式'),
                h('select', { className: 'tb-select', value: nativeKind, onChange: (e) => setNativeKind(e.target.value) },
                  h('option', { value: 'daily' }, '每天'),
                  h('option', { value: 'every' }, '每隔一段时间'),
                  h('option', { value: 'cron' }, 'cron 表达式'),
                ),
              ),
              nativeKind === 'daily'
                ? h('div', { className: 'tb-field', key: 't' },
                  h('label', null, '每天几点'),
                  h('input', { className: 'tb-input', type: 'time', value: nativeTime, onChange: (e) => setNativeTime(e.target.value) }),
                )
                : nativeKind === 'every'
                  ? h('div', { className: 'tb-field', key: 'e' },
                    h('label', null, '间隔（秒，至少 60）'),
                    h('input', { className: 'tb-input', type: 'number', min: 60, value: nativeEvery, onChange: (e) => setNativeEvery(e.target.value) }),
                  )
                  : h('div', { className: 'tb-field', key: 'c' },
                    h('label', null, 'cron（分 时 日 月 周）'),
                    h('input', { className: 'tb-input', value: expression, onChange: (e) => setExpression(e.target.value) }),
                  ),
            ),
            h('label', { className: 'tb-check', key: 'nativeAutoDelete' },
              h('input', { type: 'checkbox', checked: nativeAutoDelete, onChange: (e) => setNativeAutoDelete(e.target.checked) }),
              '任务完成后自动删除（任务跑到「已结束」、没有下一次时自动从这个列表里删掉；标记存在宿主那边，面板关着也会清理）',
            ),
          ],
          error ? h('div', { className: 'tb-note', 'data-tone': 'bad' }, error) : null,
          h('div', { className: 'tb-actions' },
            h('button', { className: 'tb-btn', 'data-tone': 'primary', disabled: busy, onClick: submit }, busy ? '提交中…' : '创建'),
            h('button', { className: 'tb-btn', disabled: busy, onClick: onClose }, '取消'),
          ),
        ),
      )
    }

    function TaskBoardPage() {
      const [data, setData] = useState(null)
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const [busy, setBusy] = useState(false)
      const [pending, setPending] = useState(null)
      const [creating, setCreating] = useState(false)
      /** 多选：两块各存一组 key（Windows 用 fullName，DSH 内部用 id）。 */
      const [picked, setPicked] = useState({ windows: [], native: [] })
      /** 宿主报上来的「跑完自动删」id 清单（DSH 内部任务才有） */
      const [autoIds, setAutoIds] = useState([])
      const alive = useRef(true)

      const refresh = useCallback(async () => {
        try {
          const payload = await request(STATE_URL)
          if (!alive.current) return
          // 浏览器直连 schedule 服务优先：宿主那条 ctx.inject(['schedule']) 没生效也不影响这半边。
          if (scheduleRemote()) {
            try {
              const items = await readNativeTasks()
              payload.native = { ok: true, items, total: items.length }
            } catch (remoteFailure) {
              if (payload?.native?.ok !== true) {
                payload.native = { ok: false, items: [], total: 0, error: `本地服务：${String(remoteFailure?.message ?? remoteFailure)}` }
              }
            }
          }
          setData(payload)
          setAutoIds(Array.isArray(payload?.autoDelete) ? payload.autoDelete.map(String) : [])
          setError('')
        } catch (err) {
          if (!alive.current) return
          setError(String(err?.message ?? err))
        }
      }, [])

      useEffect(() => {
        alive.current = true
        void refresh()
        const timer = setInterval(() => { void refresh() }, POLL_MS)
        return () => { alive.current = false; clearInterval(timer) }
      }, [refresh])

      const runOp = useCallback(async (body, url) => {
        setBusy(true)
        setNotice('')
        try {
          let result
          if (url === NATIVE_URL && scheduleRemote()) {
            try {
              await nativeOpRemote(body)
              result = { message: NATIVE_OP_LABEL[body.op] || '完成' }
            } catch (remoteFailure) {
              // 远程这条路不通（没连上 / 没权限）就退回宿主路由，两边都失败才把错误抛出去。
              try {
                result = await request(NATIVE_URL, body)
              } catch {
                throw remoteFailure
              }
            }
          } else {
            result = await request(url || WINDOWS_URL, body)
          }
          setNotice(result.message || '完成')
          await refresh()
        } catch (err) {
          setNotice(`失败：${String(err?.message ?? err)}`)
        } finally {
          setBusy(false)
        }
      }, [refresh])

      /** 单条勾选 / 取消勾选。 */
      const togglePick = useCallback((group, key) => {
        setPicked((prev) => {
          const list = Array.isArray(prev?.[group]) ? prev[group] : []
          const next = list.includes(key) ? list.filter((row) => row !== key) : [...list, key]
          return { ...prev, [group]: next }
        })
      }, [])

      /** 全选 / 取消全选（列表刷新后自动丢掉已经不存在的 key，见下面的 filter）。 */
      const toggleAll = useCallback((group, keys) => {
        setPicked((prev) => {
          const list = Array.isArray(prev?.[group]) ? prev[group] : []
          const all = keys.length > 0 && keys.every((key) => list.includes(key))
          return { ...prev, [group]: all ? [] : [...keys] }
        })
      }, [])

      /**
       * 批量操作：一条一条走原来的单条接口（Windows 没有批处理入口，DSH 那边也没有），
       * 成功几个报几个，个别失败照样把其余的执行完。
       */
      const runBatch = useCallback(async (group, op, rows) => {
        if (!Array.isArray(rows) || rows.length === 0) return
        setBusy(true)
        setNotice('')
        setPending(null)
        let done = 0
        const failures = []
        for (const row of rows) {
          try {
            if (group === 'windows') {
              await request(WINDOWS_URL, { op, path: row.path, name: row.name })
            } else if (scheduleRemote()) {
              try { await nativeOpRemote({ op, id: row.id }) } catch { await request(NATIVE_URL, { op, id: row.id }) }
            } else {
              await request(NATIVE_URL, { op, id: row.id })
            }
            done += 1
          } catch (error) {
            failures.push(`${row.title || row.name || row.id}（${String(error?.message ?? error)}）`)
          }
        }
        if (failures.length) {
          setNotice(`失败：${done} 个成功，${failures.length} 个没成 —— ${failures.slice(0, 3).join('；')}`)
        } else {
          setNotice(`${BATCH_LABEL[op] || '完成'} ${done} 个`)
        }
        setPicked((prev) => ({ ...prev, [group]: [] }))
        await refresh()
        setBusy(false)
      }, [refresh])

      /** 单条「跑完自动删」开关：标记写进宿主那份清单，之后由宿主定时清理。 */
      const toggleAuto = useCallback(async (id, on) => {
        setBusy(true)
        setNotice('')
        try {
          const result = await request(AUTO_URL, { id, autoDelete: on })
          setAutoIds(Array.isArray(result?.autoDelete) ? result.autoDelete.map(String) : [])
          setNotice(on ? '已勾上「跑完自动删」：任务到「已结束」就自动清掉' : '已取消「跑完自动删」')
        } catch (error) {
          setNotice(`失败：${String(error?.message ?? error)}`)
        } finally {
          setBusy(false)
        }
      }, [])

      useEffect(() => {
        if (!pending) return undefined
        const timer = setTimeout(() => setPending(null), 6000)
        return () => clearTimeout(timer)
      }, [pending])

      const windows = Array.isArray(data?.windows) ? data.windows : []
      const native = data?.native || { ok: true, items: [], total: 0 }
      const nativeItems = Array.isArray(native.items) ? native.items : []
      const autoSet = new Set(autoIds)
      // 只认当前列表里还存在的 key：任务被删掉 / 刷新后 id 变了，残留的勾选不该再算数。
      const windowsKeys = windows.map((row) => row.fullName)
      const nativeKeys = nativeItems.map((row) => row.id)
      const windowsPicked = windows.filter((row) => (picked.windows || []).includes(row.fullName))
      const nativePicked = nativeItems.filter((row) => (picked.native || []).includes(row.id))
      const allWindows = windowsKeys.length > 0 && windowsPicked.length === windowsKeys.length
      const allNative = nativeKeys.length > 0 && nativePicked.length === nativeKeys.length

      return h('div', { className: 'tb-root' },
        h('div', { className: 'tb-head' },
          h('div', null,
            h('h2', { className: 'tb-title' }, '定时任务'),
            h('p', { className: 'tb-sub' },
              '这台机器上会自己跑起来的两类任务。上面是 Windows 计划任务里 DSH 建的（官方「自动化任务」页看不到它们 —— 11 月 20 日那次游戏闪退就是其中一个弹出的 PowerShell 窗口干的），下面是 DSH 内部的定时任务。',
            ),
          ),
          h('div', { className: 'tb-grow' }),
          h('div', { className: 'tb-actions' },
            h('button', { className: 'tb-btn', disabled: busy, onClick: () => { void refresh() } }, '刷新'),
            h('button', { className: 'tb-btn', 'data-tone': 'primary', onClick: () => setCreating((v) => !v) }, creating ? '关闭新建' : '＋ 新建'),
          ),
        ),

        creating ? h(CreateForm, {
          onClose: () => setCreating(false),
          onDone: (message) => { setNotice(message); void refresh() },
        }) : null,

        notice ? h('div', { className: 'tb-note', 'data-tone': notice.startsWith('失败') ? 'bad' : 'ok' }, notice) : null,
        error ? h('div', { className: 'tb-note', 'data-tone': 'bad' }, `读取失败：${error}`) : null,

        h('div', { className: 'tb-card' },
          h('div', { className: 'tb-card-head' },
            h('label', { className: 'tb-head-pick', title: '全选 / 取消全选' },
              h('input', {
                type: 'checkbox',
                checked: allWindows,
                disabled: windowsKeys.length === 0,
                onChange: () => toggleAll('windows', windowsKeys),
              }),
              '全选',
            ),
            h('div', { className: 'tb-card-title' }, 'Windows 计划任务'),
            h('div', { className: 'tb-count' }, `${windows.length} 个 DSH 相关`),
            h('div', { className: 'tb-grow' }),
            windowsPicked.length > 0
              ? h('div', { className: 'tb-batch' },
                h('span', { className: 'tb-batch-live' }, `已选 ${windowsPicked.length} 个`),
                h('button', { className: 'tb-btn', disabled: busy, onClick: () => { void runBatch('windows', 'enable', windowsPicked) } }, '批量启用'),
                h('button', { className: 'tb-btn', disabled: busy, onClick: () => { void runBatch('windows', 'disable', windowsPicked) } }, '批量停用'),
                h('button', {
                  className: 'tb-btn',
                  'data-tone': 'danger',
                  'data-armed': pending === 'batch:windows:delete' ? 'true' : 'false',
                  disabled: busy,
                  onClick: () => {
                    if (pending === 'batch:windows:delete') { void runBatch('windows', 'delete', windowsPicked) }
                    else setPending('batch:windows:delete')
                  },
                }, pending === 'batch:windows:delete' ? `确认删除 ${windowsPicked.length} 个？` : '批量删除'),
              )
              : null,
          ),
          h('div', { className: 'tb-hint' },
            '只列出名字、路径或动作里带 dsh / deepseek / harness 的任务，别的任务不会出现在这里。带「会弹窗」标记的缺 -WindowStyle Hidden —— 打游戏时触发就会抢焦点把独占全屏顶崩。勾选左边多选框可以一次停用 / 启用 / 删除多条。',
          ),
          windows.length === 0
            ? h('div', { className: 'tb-empty' }, data ? '没有找到 DSH 相关的计划任务。' : '读取中…')
            : windows.map((task) => h(WindowsRow, {
              key: task.fullName,
              task,
              busy,
              pending,
              setPending,
              selected: (picked.windows || []).includes(task.fullName),
              onPick: (key) => togglePick('windows', key),
              onOp: (body) => { void runOp(body) },
            })),
        ),

        h('div', { className: 'tb-card' },
          h('div', { className: 'tb-card-head' },
            h('label', { className: 'tb-head-pick', title: '全选 / 取消全选' },
              h('input', {
                type: 'checkbox',
                checked: allNative,
                disabled: nativeKeys.length === 0,
                onChange: () => toggleAll('native', nativeKeys),
              }),
              '全选',
            ),
            h('div', { className: 'tb-card-title' }, 'DSH 内部定时任务'),
            h('div', { className: 'tb-count' }, `${nativeItems.length} 个`),
            h('div', { className: 'tb-grow' }),
            nativePicked.length > 0
              ? h('div', { className: 'tb-batch' },
                h('span', { className: 'tb-batch-live' }, `已选 ${nativePicked.length} 个`),
                h('button', { className: 'tb-btn', disabled: busy, onClick: () => { void runBatch('native', 'pause', nativePicked) } }, '批量暂停'),
                h('button', { className: 'tb-btn', disabled: busy, onClick: () => { void runBatch('native', 'resume', nativePicked) } }, '批量恢复'),
                h('button', {
                  className: 'tb-btn',
                  'data-tone': 'danger',
                  'data-armed': pending === 'batch:native:delete' ? 'true' : 'false',
                  disabled: busy,
                  onClick: () => {
                    if (pending === 'batch:native:delete') { void runBatch('native', 'delete', nativePicked) }
                    else setPending('batch:native:delete')
                  },
                }, pending === 'batch:native:delete' ? `确认删除 ${nativePicked.length} 个？` : '批量删除'),
              )
              : null,
          ),
          native.ok === false
            ? h('div', { className: 'tb-error' }, native.error)
            : nativeItems.length === 0
              ? h('div', { className: 'tb-empty' }, data ? '还没有 DSH 内部定时任务。' : '读取中…')
              : nativeItems.map((task) => h(NativeRow, {
                key: task.id,
                task,
                busy,
                pending,
                setPending,
                selected: (picked.native || []).includes(task.id),
                onPick: (key) => togglePick('native', key),
                autoDelete: autoSet.has(task.id),
                onAuto: (id, on) => { void toggleAuto(id, on) },
                onOp: (body) => { void runOp(body, NATIVE_URL) },
              })),
        ),
      )
    }


/** 点开后是整块面板的浮层。底部胶囊和兜底入口共用同一个。 */
    function BoardOverlay({ open, onClose }) {
      useEffect(() => {
        if (!open) return undefined
        const onKey = (event) => { if (event.key === 'Escape') onClose() }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [open, onClose])
      if (!open) return null
      return h('div', {
        className: 'tb-overlay',
        onMouseDown: (event) => { if (event.target === event.currentTarget) onClose() },
      }, h('div', { className: 'tb-overlay-card', role: 'dialog', 'aria-label': '定时任务' },
        h('div', { className: 'tb-overlay-bar' },
          h('button', { type: 'button', className: 'tb-overlay-close', onClick: onClose, 'aria-label': '关闭' }, '关闭 ✕')),
        h('div', { className: 'tb-overlay-body' }, h(TaskBoardPage)),
      ))
    }

    /**
     * 落到窗口最底下那一行（`[data-shell-bottom]`，余额三枚胶囊就住在那里）。
     *
     * 那一行是 layout 的 single 槽位，已经被 student-perks 占着，注册第二个条目会被
     * `entriesOfSlot(...)[0]` 挡掉，所以这里不抢槽位：直接把按钮节点插进那一行，
     * 再用 MutationObserver 保活（React 重渲染会把外部节点清掉）。
     */
    function mountBottomPill() {
      const ReactDOM = reactDomClient()
      if (!ReactDOM || typeof ReactDOM.createRoot !== 'function') {
        report('pill-no-react-dom')
        return () => { }
      }

      const overlayHost = document.createElement('div')
      overlayHost.setAttribute('data-task-board-overlay', '')
      document.body.appendChild(overlayHost)
      const root = ReactDOM.createRoot(overlayHost)
      let open = false
      const paint = () => {
        try {
          root.render(h(BoardOverlay, { open, onClose: () => { open = false; paint() } }))
        } catch (error) {
          report('overlay-render-error', { message: String(error?.message ?? error) })
        }
      }
      paint()
      // 余额那三枚胶囊不是三个独立按钮：是 `[data-student-perks="trigger"]`（一个整行按钮）
      // 里的三个 chip。想跟它们同一行、同一高度又不挤压它们，就把自己的 chip 追加进那个按钮，
      // 前面加一条 1px 竖线做分隔（点自己不触发他们的面板）。
      // 「余额」那三枚胶囊住在 `[data-student-perks="trigger"]` 这个整行按钮里。
      // 定时任务是并列的另一块，所以做成 [data-student-perks="dock"] 的兄弟节点，
      // 各占一半语义、各弹各的面板，谁也不嵌在谁里面。
      const slot = document.createElement('div')
      slot.className = 'tb-slot'
      slot.setAttribute('role', 'button')
      slot.setAttribute('tabindex', '0')
      slot.title = '定时任务：Windows 计划任务 + DSH 定时任务'
      const chip = document.createElement('span')
      chip.className = 'tb-chip'
      chip.setAttribute('role', 'button')
      chip.setAttribute('tabindex', '0')
      chip.title = '定时任务：Windows 计划任务 + DSH 定时任务'

      const svgNS = 'http://www.w3.org/2000/svg'
      const icon = document.createElementNS(svgNS, 'svg')
      icon.setAttribute('width', '12')
      icon.setAttribute('height', '12')
      icon.setAttribute('viewBox', '0 0 24 24')
      icon.setAttribute('fill', 'none')
      icon.setAttribute('stroke', 'currentColor')
      icon.setAttribute('stroke-width', '2')
      icon.setAttribute('stroke-linecap', 'round')
      const dial = document.createElementNS(svgNS, 'circle')
      dial.setAttribute('cx', '12')
      dial.setAttribute('cy', '12')
      dial.setAttribute('r', '8.5')
      const hand = document.createElementNS(svgNS, 'path')
      hand.setAttribute('d', 'M12 7.5V12l3 2')
      icon.append(dial, hand)
      const label = document.createElement('span')
      label.textContent = '定时任务'
      chip.append(icon, label)
      slot.append(chip)

      const fire = (event) => {
        event.preventDefault()
        event.stopPropagation()
        open = !open
        paint()
        report(open ? 'board-opened' : 'board-closed')
      }
      for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
        slot.addEventListener(type, (event) => { event.stopPropagation() })
      }
      slot.addEventListener('click', fire)
      slot.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') fire(event)
      })

      const attach = () => {
        // 首选：做「余额」那一行的兄弟，两个入口平级各占一格
        const dock = document.querySelector('[data-student-perks="dock"]')
        if (dock) {
          if (!dock.getAttribute('data-tb-peer')) dock.setAttribute('data-tb-peer', '')
          if (!dock.contains(slot)) dock.appendChild(slot)
          // trigger 写死了 width:calc(100% + 4px)，不放开的话会把我们挤到第二行
          const trigger = dock.querySelector('[data-student-perks="trigger"]')
          if (trigger && trigger.style) {
            trigger.style.flex = '0 0 auto'
            trigger.style.width = 'auto'
            trigger.style.minWidth = '0'
          }
          return true
        }
        // 退路：他们插件不在时，直接挂状态栏那一行
        const row = document.querySelector('[data-shell-bottom]')
        if (!row) return false
        if (!row.contains(slot)) row.appendChild(slot)
        return true
      }

      const measure = () => {
        try {
          const hostNode = document.querySelector('[data-student-perks="trigger"]')
          const hostBox = hostNode ? hostNode.getBoundingClientRect() : null
          const groupBox = slot.getBoundingClientRect()
          const box = chip.getBoundingClientRect()
          const peer = document.querySelector('[data-student-perks="chip"]')
          const peerBox = peer?.getBoundingClientRect?.()
          report('chip-rect', {
            height: Math.round(box.height * 10) / 10,
            width: Math.round(box.width * 10) / 10,
            top: Math.round(box.top),
            peerHeight: peerBox ? Math.round(peerBox.height * 10) / 10 : null,
            peerTop: peerBox ? Math.round(peerBox.top) : null,
            groupWidth: Math.round(groupBox.width),
            groupRight: Math.round(groupBox.right),
            hostWidth: hostBox ? Math.round(hostBox.width) : null,
            hostRight: hostBox ? Math.round(hostBox.right) : null,
          })
        } catch { /* 量不到就算了 */ }
      }

      let attached = attach()
      if (attached) {
        report('pill-mounted')
        measure()
      }
      let asked = attached
      const observer = new MutationObserver(() => {
        attached = attach()
        if (attached && !asked) asked = true
      })
      observer.observe(document.body, { childList: true, subtree: true })
      /* 唯一入口就是这枚胶囊：2.5 秒还没挂上多半是状态栏那行还没渲染出来，
         observer 会继续等；这里只记一笔，不再往侧栏塞第二个入口。 */
      const deadline = setTimeout(() => {
        if (!attached && !asked) {
          asked = true
          report('pill-missing-row')
        }
      }, 2500)

      return () => {
        clearTimeout(deadline)
        observer.disconnect()
        slot.remove()
        try { root.unmount() } catch { /* 已经卸载过就算了 */ }
        overlayHost.remove()
      }
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctxRef = ctx
        try {
          // 客户端也能拿到 remote：用它直接问 schedule 服务，不依赖宿主半有没有取到引用。
          ctx.inject(['remote'], (remoteCtx) => {
            remoteRef = remoteCtx.remote
            report('remote-ready')
            remoteCtx.effect(() => () => { remoteRef = null })
          })
        } catch (error) {
          report('remote-error', { message: String(error?.message ?? error) })
        }
        try {
          ctx.effect(() => mountStyle(document), 'task-board: style')
        } catch (error) {
          report('style-error', { message: String(error?.message ?? error) })
        }

        let stop = null
        try {
          stop = mountBottomPill()
        } catch (error) {
          report('pill-error', { message: String(error?.message ?? error), stack: String(error?.stack ?? '').slice(0, 1200) })
        }
        if (stop) ctx.effect(() => stop, 'task-board: bottom pill')
        report('apply-done')
      },
      /** 只给离线冒烟用，运行时没人读它。 */
      __internal: { readNativeTasks, nativeOpRemote, nativeTimingOf, clockOf, scheduleRemote, WindowsRow, NativeRow, CreateForm, TaskBoardPage },
    }
  },
})
