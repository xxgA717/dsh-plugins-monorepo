/**
 * Turn one finished-turn snapshot into the subject, plain text, and HTML body
 * of a notification mail. Pure functions: no I/O, so the harness can assert on
 * them without a network.
 */

/** How each turn-end reason presents in a subject line and a badge. */
export const REASONS = {
  completed: { emoji: '✅', badge: '任务完成', tone: '#0a7d33', soft: '#e7f6ec' },
  blocked: { emoji: '⏸️', badge: '等待你处理', tone: '#8a5a00', soft: '#fdf3dd' },
  error: { emoji: '❌', badge: '任务失败', tone: '#a3242b', soft: '#fdeaea' },
  'max-tokens': { emoji: '⚠️', badge: '输出超限', tone: '#8a5a00', soft: '#fdf3dd' },
  aborted: { emoji: '⏹️', badge: '已中止', tone: '#4b5563', soft: '#eef0f3' },
  interrupted: { emoji: '🔌', badge: '已中断', tone: '#4b5563', soft: '#eef0f3' },
  forked: { emoji: '🔀', badge: '已分叉', tone: '#4b5563', soft: '#eef0f3' },
}

/** The presentation of an unknown extension reason. */
const FALLBACK_REASON = { emoji: '🔔', badge: '回合结束', tone: '#1f4e79', soft: '#eaf2f9' }

/** @param {string} kind - turn-end reason kind. */
export function reasonStyle(kind) {
  return REASONS[kind] ?? FALLBACK_REASON
}

/** Human phrase for a cancellation cause, e.g. "你手动停止". */
function cancelPhrase(reason) {
  const kind = reason?.reason?.kind ?? reason?.kind
  switch (kind) {
    case 'user': return '你手动停止了回合'
    case 'parent': return '父会话停止了回合'
    case 'hook': return `插件停止：${reason?.reason?.reason ?? 'hook'}`
    case 'disposed': return '会话被释放'
    default: return '回合被取消'
  }
}

/** One line explaining the reason in the body. */
export function reasonDetail(snapshot) {
  const reason = snapshot.reason ?? { kind: 'completed' }
  if (reason.kind === 'error') {
    const failure = reason.error ?? {}
    const status = failure.status === undefined ? '' : ` · HTTP ${failure.status}`
    const code = failure.code === undefined ? '' : ` · ${failure.code}`
    return `模型调用失败：${failure.message ?? '未知错误'}${code}${status}`
  }
  if (reason.kind === 'aborted') return cancelPhrase(reason)
  if (reason.kind === 'max-tokens') return '回合在输出 token 上限处结束，回答可能被截断'
  if (reason.kind === 'blocked') return '回合因等待外部条件而暂停，需要你看一眼'
  if (reason.kind === 'interrupted') return '这一回合在上次崩溃后由恢复流程补记结束'
  if (reason.kind === 'forked') return '分叉建立时，源会话中的回合被补记结束'
  return '模型已经结束这一回合，可以查看结果了'
}

/** Escape text for HTML text nodes and attribute values. */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** Collapse whitespace and clip to a character budget, keeping the tail when asked. */
export function excerpt(text, limit, { tail = false } = {}) {
  const flat = String(text ?? '').replace(/\r\n/g, '\n').trim()
  if (flat.length <= limit) return flat
  return tail ? `…${flat.slice(flat.length - limit)}` : `${flat.slice(0, limit)}…`
}

/** Render a duration as "12 分 3 秒" / "48 秒". */
export function humanDuration(ms) {
  const total = Math.max(0, Math.round(Number(ms) || 0) / 1000)
  if (total < 60) return `${total.toFixed(total < 10 ? 1 : 0)} 秒`
  const minutes = Math.floor(total / 60)
  const seconds = Math.round(total % 60)
  if (minutes < 60) return `${minutes} 分 ${seconds} 秒`
  const hours = Math.floor(minutes / 60)
  return `${hours} 小时 ${minutes % 60} 分`
}

/** Format an epoch in local time as "2026-11-19 00:12:03". */
export function localStamp(time) {
  const date = new Date(time)
  const pad = value => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
    + `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/** Short stable session label for the subject line. */
function sessionLabel(snapshot) {
  const title = String(snapshot.title ?? '').trim()
  if (title !== '') return excerpt(title, 48)
  const prompt = String(snapshot.prompt ?? '').trim().split('\n').find(line => line.trim() !== '')
  if (prompt !== undefined) return excerpt(prompt, 48)
  return String(snapshot.sessionId ?? '会话').slice(0, 12)
}

/**
 * Build the mail for one finished turn.
 * @param {object} snapshot - folded turn facts.
 * @param {object} [options] - formatting options.
 * @returns {{ subject: string, text: string, html: string }} composed message.
 */
export function composeMail(snapshot, options = {}) {
  const style = reasonStyle(snapshot.reason?.kind)
  const label = sessionLabel(snapshot)
  const excerptChars = Number.isFinite(options.excerptChars) ? options.excerptChars : 600
  const finishedAt = snapshot.finishedAt ?? Date.now()

  const rows = []
  rows.push(['会话', snapshot.title ? String(snapshot.title) : label])
  rows.push(['说明', options.detail ?? reasonDetail(snapshot)])
  if (snapshot.model) rows.push(['模型', String(snapshot.model)])
  if (Number.isFinite(snapshot.durationMs)) rows.push(['耗时', humanDuration(snapshot.durationMs)])
  if (Number.isFinite(snapshot.toolCalls) && snapshot.toolCalls > 0) rows.push(['工具调用', `${snapshot.toolCalls} 次`])
  rows.push(['结束时间', localStamp(finishedAt)])
  if (snapshot.cwd) rows.push(['工作目录', String(snapshot.cwd)])
  if (snapshot.sessionId != null) rows.push(['会话 ID', String(snapshot.sessionId)])

  const prompt = options.includePrompt === false ? '' : excerpt(snapshot.prompt ?? '', excerptChars)
  const reply = excerpt(snapshot.reply ?? '', excerptChars, { tail: true })

  const subject = options.subject ?? `【DSH】${style.emoji} ${style.badge} · ${label}`
  const badge = options.badge ?? `${style.emoji} ${style.badge}`

  const textParts = [badge, '']
  for (const [key, value] of rows) textParts.push(`${key}：${value}`)
  if (prompt !== '') textParts.push('', '—— 你的请求 ——', prompt)
  if (reply !== '') textParts.push('', '—— 最后回答（结尾） ——', reply)
  textParts.push('', `由 dsh-task-mail-notifier 于 ${localStamp(Date.now())} 发送`)

  const tableRows = rows.map(([key, value]) => `
      <tr>
        <td style="padding:6px 10px 6px 0;color:#6b7280;white-space:nowrap;vertical-align:top;font-size:13px">${escapeHtml(key)}</td>
        <td style="padding:6px 0;color:#111827;vertical-align:top;font-size:13px;word-break:break-word">${escapeHtml(value)}</td>
      </tr>`).join('')

  const block = (heading, body) => body === '' ? '' : `
    <div style="margin:18px 0 0">
      <div style="font-size:12px;letter-spacing:.04em;text-transform:uppercase;color:#6b7280;margin-bottom:6px">${escapeHtml(heading)}</div>
      <div style="white-space:pre-wrap;word-break:break-word;background:#f8fafc;border:1px solid #e5e7eb;border-radius:8px;padding:10px 12px;color:#111827;font-size:13px;line-height:1.55">${escapeHtml(body)}</div>
    </div>`

  const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:16px;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:14px;padding:18px 20px 22px;box-shadow:0 1px 3px rgba(15,23,42,.08)">
    <div style="display:inline-block;padding:4px 10px;border-radius:999px;background:${style.soft};color:${style.tone};font-size:13px;font-weight:600">${escapeHtml(badge)}</div>
    <div style="margin:12px 0 0;font-size:17px;font-weight:650;color:#111827;line-height:1.35;word-break:break-word">${escapeHtml(label)}</div>
    <table role="presentation" style="width:100%;border-collapse:collapse;margin-top:10px">${tableRows}
    </table>
    ${block('你的请求', prompt)}
    ${block('最后回答（结尾）', reply)}
    <div style="margin-top:20px;padding-top:12px;border-top:1px solid #eef0f3;color:#9ca3af;font-size:11px;line-height:1.5">
      dsh-task-mail-notifier · ${escapeHtml(localStamp(Date.now()))}
    </div>
  </div>
</body></html>`

  return { subject, text: textParts.join('\n'), html }
}