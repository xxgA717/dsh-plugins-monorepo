/**
 * dsh-whale-widget 的「任务完成语音」即时静音补丁。
 *
 * 背景：鲸鱼挂件把用户设置缓存在模块级变量 `usageSet` 里，只在页面加载时
 * GET /dsh-whale/usage-settings.json 读一次（assets/whale-widget.js:2233-2245），
 * 之后再改那个 JSON 它也不会重新读。所以「把 taskEnd.on 写成 false」只会在
 * **下一次刷新**才生效 —— 对「点一下开关就该安静」的预期来说太迟。
 *
 * 补丁只有一行：在 `playTaskEndSound()` 的静音判断后面加一个运行时阀门
 *
 *     if (!o.preview && window.__dshwVoiceMuted === true) return
 *
 * 本插件的开关把 `window.__dshwVoiceMuted` 一拨即静音；试听（o.preview）不受影响。
 * 补丁幂等，首次写入前留 `<file>.orig`，可用 revert() 还原。
 */

import { existsSync, readFileSync, writeFileSync, copyFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'

/** 补丁标记：文件里出现它就说明已打过。 */
export const MARK = 'window.__dshwVoiceMuted === true'
const ANCHOR = 'if (soundOn === false) return'
const FN = 'function playTaskEndSound(opts)'
const REL = join('node_modules', 'dsh-whale-widget', 'assets', 'whale-widget.js')

/** 候选 profile 目录，按优先级排列。 */
function candidateProfiles() {
  const out = []
  if (process.env.DSH_PROFILE_DIR) out.push(resolve(process.env.DSH_PROFILE_DIR))
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  const profile = process.env.DSH_PROFILE || 'desktop'
  out.push(join(home, 'profiles', profile))
  out.push(join(home, 'profiles', 'desktop'))
  out.push(join(homedir(), '.dsh', 'profiles', 'desktop'))
  return [...new Set(out)]
}

/**
 * 找到 whale-widget.js 的绝对路径。
 * @returns {string | null} 绝对路径，找不到为 null。
 */
export function locate() {
  for (const dir of candidateProfiles()) {
    const file = join(dir, REL)
    if (existsSync(file)) return file
  }
  return null
}

/**
 * 只读检查补丁状态。
 * @returns {{ found: boolean, patched: boolean, path: string | null }}
 */
export function check() {
  const path = locate()
  if (path === null) return { found: false, patched: false, path: null }
  const text = readFileSync(path, 'utf8')
  return { found: true, patched: text.includes(MARK), path }
}

/**
 * 打补丁（幂等）。
 * @returns {{ ok: boolean, changed: boolean, reason: string, path: string | null, backup?: string }}
 */
export function apply() {
  const path = locate()
  if (path === null) return { ok: false, changed: false, reason: 'whale-missing', path: null }
  const text = readFileSync(path, 'utf8')
  if (text.includes(MARK)) return { ok: true, changed: false, reason: 'already-patched', path }

  const fnAt = text.indexOf(FN)
  const at = text.indexOf(ANCHOR)
  if (fnAt < 0 || at < 0 || at < fnAt) return { ok: false, changed: false, reason: 'anchor-missing', path }
  // 锚点必须还在 playTaskEndSound 里面：两者之间不能出现新的函数定义。
  const between = text.slice(fnAt, at)
  if (between.includes('\nfunction ') || between.includes('\nasync function ')) {
    return { ok: false, changed: false, reason: 'anchor-ambiguous', path }
  }

  const lineStart = text.lastIndexOf('\n', at) + 1
  const indent = text.slice(lineStart, at).replace(/[^\s]/g, '') || '    '
  const lineEnd = text.indexOf('\n', at)
  if (lineEnd < 0) return { ok: false, changed: false, reason: 'unterminated', path }

  const injected = `\n${indent}if (!o.preview && ${MARK}) return // dsh-task-mail-notifier: 快捷开关即时静音`
  const backup = `${path}.orig`
  if (!existsSync(backup)) copyFileSync(path, backup)
  writeFileSync(path, text.slice(0, lineEnd) + injected + text.slice(lineEnd), 'utf8')
  return { ok: true, changed: true, reason: 'patched', path, backup }
}

/**
 * 从 `<file>.orig` 还原。
 * @returns {{ ok: boolean, changed: boolean, reason: string, path: string | null }}
 */
export function revert() {
  const path = locate()
  if (path === null) return { ok: false, changed: false, reason: 'whale-missing', path: null }
  const backup = `${path}.orig`
  if (!existsSync(backup)) return { ok: false, changed: false, reason: 'no-backup', path }
  const text = readFileSync(path, 'utf8')
  if (!text.includes(MARK)) return { ok: true, changed: false, reason: 'not-patched', path }
  copyFileSync(backup, path)
  return { ok: true, changed: true, reason: 'reverted', path }
}

/**
 * 补丁文件大小，仅用于日志/诊断。
 * @param {string | null} path - 文件路径。
 * @returns {number} 字节数；文件不存在为 0。
 */
export function sizeOf(path) {
  return path !== null && existsSync(path) ? statSync(path).size : 0
}