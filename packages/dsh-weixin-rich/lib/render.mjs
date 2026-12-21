/**
 * render.mjs — 把「带 LaTeX / 表格 / 代码块」的一条回答渲染成一张 PNG。
 *
 * 管线（全部同步可控，页面里不跑任何 JS）：
 *   ① 抽取数学片段 → 占位符（避免 markdown 与 TeX 互相踩）
 *   ② marked → HTML
 *   ③ 占位符替换成 temml 生成的 MathML（Chromium 109+ 原生渲染，不需要字体文件）
 *   ④ 拼整页 HTML → headless Edge/Chrome `--screenshot`
 *   ⑤ sharp 裁掉四周空白并补内边距
 *
 * 依赖（marked / temml / sharp）从 DSH profile 的 node_modules 里按需解析，
 * 插件自身不打包这些体积大的包。
 */

import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, promises as fsp } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { flattenMath } from './plain.mjs'

const PROFILE_PKG = path.join(
  os.homedir(),
  '.dsh',
  'profiles',
  'desktop',
  'package.json',
)

function profileRequire() {
  try {
    return createRequire(PROFILE_PKG)
  } catch {
    return null
  }
}

/** 依次尝试：插件自身 → DSH profile 的 node_modules。 */
function candidates(name) {
  return [
    () => createRequire(import.meta.url)(name),
    () => {
      const req = profileRequire()
      return req ? req(name) : null
    },
  ]
}

async function loadDep(name) {
  let lastError = null
  for (const attempt of candidates(name)) {
    try {
      const value = attempt()
      if (value) return value
    } catch (error) {
      lastError = error
    }
  }
  // 再试一次动态 import（ESM-only 包）
  for (const base of [import.meta.url, pathToFileURL(PROFILE_PKG).href]) {
    try {
      const req = createRequire(base)
      const resolved = req.resolve(name)
      const ns = await import(pathToFileURL(resolved).href)
      return ns.default ?? ns
    } catch (error) {
      lastError = error
    }
  }
  throw new Error(`dsh-weixin-rich: 缺少依赖 ${name}: ${lastError?.message ?? 'not found'}`)
}

let depsPromise = null
function deps() {
  depsPromise ??= (async () => {
    const markedMod = await loadDep('marked')
    const marked = markedMod?.marked ?? markedMod?.Marked ?? markedMod
    const parse = typeof marked?.parse === 'function'
      ? (src) => marked.parse(src, { gfm: true, breaks: false })
      : (typeof marked === 'function' ? (src) => marked(src) : null)
    if (!parse) throw new Error('dsh-weixin-rich: marked 不可用')
    const temml = await loadDep('temml')
    if (typeof temml?.renderToString !== 'function') {
      throw new Error('dsh-weixin-rich: temml 不可用')
    }
    let sharp = null
    try {
      const mod = await loadDep('sharp')
      sharp = mod?.default ?? mod
    } catch {
      sharp = null
    }
    return { parse, temml, sharp }
  })()
  return depsPromise
}

// ---------------------------------------------------------------------------
// 浏览器发现
// ---------------------------------------------------------------------------

const WIN_BROWSERS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  path.join(os.homedir(), 'AppData', 'Local', 'Google', 'Chrome', 'Application', 'chrome.exe'),
]

function findBrowser(configured) {
  const explicit = [configured, process.env.DSH_WEIXIN_RICH_BROWSER]
    .filter((value) => typeof value === 'string' && value.trim())
  for (const value of explicit) {
    const cleaned = value.trim().replace(/^"|"$/g, '')
    if (existsSync(cleaned)) return cleaned
  }
  for (const candidate of WIN_BROWSERS) {
    if (existsSync(candidate)) return candidate
  }
  for (const name of ['msedge', 'chrome', 'chromium', 'chromium-browser', 'google-chrome']) {
    const found = whichSync(name)
    if (found) return found
  }
  return null
}

function whichSync(name) {
  const pathValue = process.env.PATH ?? process.env.Path ?? ''
  const exts = process.platform === 'win32'
    ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';')
    : ['']
  for (const dir of pathValue.split(path.delimiter)) {
    if (!dir) continue
    for (const ext of exts) {
      const file = path.join(dir, name + (process.platform === 'win32' ? ext.toLowerCase() : ''))
      try {
        if (existsSync(file)) return file
      } catch {
        // 忽略无权限目录
      }
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// Markdown + TeX → HTML
// ---------------------------------------------------------------------------

const MATH_TOKEN = (index) => `\u2063MATH${index}\u2063`
const MATH_PATTERN = /\u2063MATH(\d+)\u2063/g

/** 行内 $...$ 是否真像公式（避免把 “$5 和 $6” 当成数学）。 */
function looksLikeInlineMath(inner) {
  if (!inner || inner.length > 120) return false
  if (/[\u4e00-\u9fff]/.test(inner)) return false
  if (/\s/.test(inner) && !/[\\^_{}=]/.test(inner)) return false
  return /[\\^_{}=+\-*/<>[\]()]/.test(inner) || /^[A-Za-z0-9.,']+$/.test(inner)
}

/**
 * 从 markdown 文本里抽出数学片段，返回 { text, maths }。
 * 跳过围栏代码块；行内代码里若包着公式（模型常把 `$x$` 塞进反引号）则展开成数学。
 */
function liftMath(source, maths = []) {
  let out = ''
  let i = 0
  const push = (tex, display) => {
    maths.push({ tex, display })
    out += MATH_TOKEN(maths.length - 1)
  }
  while (i < source.length) {
    const fence = source.startsWith('```', i) || source.startsWith('~~~', i)
    if (fence) {
      const marker = source.slice(i, i + 3)
      const end = source.indexOf(marker, i + 3)
      const stop = end === -1 ? source.length : end + 3
      out += source.slice(i, stop)
      i = stop
      continue
    }
    if (source[i] === '`') {
      const end = source.indexOf('`', i + 1)
      const stop = end === -1 ? source.length : end + 1
      const inner = end === -1 ? '' : source.slice(i + 1, end)
      if (end !== -1 && /[$]|\\[a-zA-Z(\[]/.test(inner)) {
        out += liftMath(inner, maths).text
      } else {
        out += source.slice(i, stop)
      }
      i = stop
      continue
    }
    if (source.startsWith('$$', i)) {
      const end = source.indexOf('$$', i + 2)
      if (end !== -1) {
        push(source.slice(i + 2, end), true)
        i = end + 2
        continue
      }
    }
    if (source.startsWith('\\[', i)) {
      const end = source.indexOf('\\]', i + 2)
      if (end !== -1) {
        push(source.slice(i + 2, end), true)
        i = end + 2
        continue
      }
    }
    if (source.startsWith('\\(', i)) {
      const end = source.indexOf('\\)', i + 2)
      if (end !== -1) {
        push(source.slice(i + 2, end), false)
        i = end + 2
        continue
      }
    }
    if (source[i] === '$') {
      // 行内 $...$：要求后面紧跟非空白，且闭合 $ 前不是空白，避免吃到金额 "$5 和 $6"
      let end = -1
      let next = i + 1
      if (next < source.length && !/\s/.test(source[next]) && source[next] !== '$') {
        const close = source.indexOf('$', next)
        if (close !== -1 && !/\s/.test(source[close - 1]) && close > next) {
          const inner = source.slice(next, close)
          if (looksLikeInlineMath(inner)) end = close
        }
      }
      if (end !== -1) {
        push(source.slice(i + 1, end), false)
        i = end + 1
        continue
      }
    }
    out += source[i]
    i += 1
  }
  return { text: out, maths }
}

function renderMath(temml, { tex, display }) {
  try {
    const mathml = temml.renderToString(tex.trim(), {
      displayMode: display,
      throwOnError: false,
      strict: false,
      wrap: 'none',
      trust: false,
    })
    return `<span class="math-${display ? 'block' : 'inline'}">${mathml}</span>`
  } catch (error) {
    const readable = escapeHtml(flattenMath(`$${tex}$`) || tex)
    return `<code class="math-error" title="${escapeHtml(error?.message ?? 'tex error')}">${readable}</code>`
  }
}

/** 模型输出不可信：剥脚本/外链/事件属性，只留排版元素。 */
function sanitizeHtml(html) {
  return String(html ?? '')
    .replace(/<(script|style|iframe|object|embed|link|meta|base|form)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|style|iframe|object|embed|link|meta|base|form|input|button|svg|video|audio)\b[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s(href|src)\s*=\s*("javascript:[^"]*"|'javascript:[^']*'|javascript:[^\s>]+)/gi, '')
    .replace(/<img\b[^>]*alt="([^"]*)"[^>]*>/gi, '$1')
    .replace(/<img\b[^>]*>/gi, '')
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

// ---------------------------------------------------------------------------
// HTML 模板
// ---------------------------------------------------------------------------

const THEMES = {
  light: {
    bg: '#ffffff', fg: '#1b1f24', muted: '#5b6470', line: '#e6e9ee',
    codeBg: '#f5f7fa', codeFg: '#24292f', accent: '#2b6cb0', quote: '#f7f9fc',
  },
  dark: {
    bg: '#15181d', fg: '#e8ecf1', muted: '#a2adbb', line: '#2b323c',
    codeBg: '#1f242c', codeFg: '#e6edf3', accent: '#6cb6ff', quote: '#1b2027',
  },
}

function documentHtml(body, { theme, width, footer, fontFamily }) {
  const c = THEMES[theme] ?? THEMES.light
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:">
<style>
  :root{color-scheme:${theme === 'dark' ? 'dark' : 'light'}}
  *{box-sizing:border-box}
  html,body{margin:0;padding:0;background:${c.bg};}
  body{
    width:${width}px;padding:26px 28px 24px;color:${c.fg};background:${c.bg};
    font:16px/1.72 ${fontFamily};
    -webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility;
    overflow-wrap:break-word;
  }
  h1,h2,h3,h4,h5,h6{margin:1.15em 0 .5em;line-height:1.35;font-weight:650;letter-spacing:.01em}
  h1{font-size:23px}h2{font-size:20px}h3{font-size:18px}h4{font-size:16.5px}
  h1:first-child,h2:first-child,h3:first-child,p:first-child{margin-top:0}
  p{margin:.62em 0}
  ul,ol{margin:.6em 0 .6em 0;padding-left:1.5em}
  li{margin:.22em 0}
  li>p{margin:.2em 0}
  strong{font-weight:680}
  em{font-style:italic}
  a{color:${c.accent};text-decoration:none}
  hr{border:0;border-top:1px solid ${c.line};margin:1.1em 0}
  blockquote{margin:.8em 0;padding:.45em .9em;border-left:3px solid ${c.accent};
    background:${c.quote};color:${c.muted};border-radius:0 6px 6px 0}
  blockquote p{margin:.2em 0}
  code{font-family:"Cascadia Mono","Consolas","SFMono-Regular",monospace;
    font-size:13.5px;background:${c.codeBg};color:${c.codeFg};
    padding:.12em .34em;border-radius:5px}
  pre{margin:.7em 0;padding:12px 14px;background:${c.codeBg};border:1px solid ${c.line};
    border-radius:9px;overflow:hidden;white-space:pre-wrap;word-break:break-word}
  pre code{background:none;padding:0;font-size:13px;line-height:1.58;white-space:pre-wrap}
  table{border-collapse:collapse;margin:.8em 0;font-size:14.5px;width:auto;max-width:100%}
  th,td{border:1px solid ${c.line};padding:7px 11px;text-align:left;vertical-align:top}
  th{background:${c.codeBg};font-weight:650;white-space:nowrap}
  .math-inline{display:inline-block;vertical-align:-.15em;margin:0 .12em}
  .math-block{display:block;margin:12px 0;text-align:center;overflow-x:auto;overflow-y:hidden}
  math{font-size:1.08em}
  math[display="block"]{display:block;margin:0 auto}
  .math-error{color:#c0392b;border-bottom:1px dashed #c0392b}
  .foot{margin-top:18px;padding-top:10px;border-top:1px solid ${c.line};
    color:${c.muted};font-size:12px;letter-spacing:.02em}
</style></head>
<body>
${body}
${footer ? `<div class="foot">${escapeHtml(footer)}</div>` : ''}
</body></html>`
}

// ---------------------------------------------------------------------------
// 主入口
// ---------------------------------------------------------------------------

function tempRoot(debugDir) {
  return debugDir || path.join(os.tmpdir(), 'dsh-weixin-rich')
}

async function runBrowser(browser, args, timeoutMs) {
  return await new Promise((resolve, reject) => {
    const child = spawn(browser, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stderr = ''
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL')
      } catch {
        // 忽略
      }
      reject(new Error(`dsh-weixin-rich: 浏览器渲染超时 ${timeoutMs}ms`))
    }, timeoutMs)
    child.stderr?.on('data', (chunk) => {
      stderr += String(chunk)
      if (stderr.length > 8000) stderr = stderr.slice(-4000)
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, stderr })
    })
  })
}

/**
 * @param {string} markdown 原始回答
 * @param {object} options
 * @returns {Promise<{buffer: Buffer, width: number, height: number, htmlPath: string}>}
 */
export async function renderAnswerPng(markdown, options = {}) {
  const {
    theme = 'light',
    width = 1000,
    scale = 2,
    footer = '',
    fontFamily = '-apple-system,"Segoe UI","Microsoft YaHei",system-ui,sans-serif',
    browserPath = '',
    timeoutMs = 45000,
    debug = false,
    debugDir = '',
    maxViewportHeight = 9000,
  } = options

  const { parse, temml, sharp } = await deps()
  const browser = findBrowser(browserPath)
  if (!browser) throw new Error('dsh-weixin-rich: 没找到 Edge/Chrome，无法渲染图片')

  const { text, maths } = liftMath(String(markdown ?? ''))
  let html = sanitizeHtml(parse(text))
  html = html.replace(MATH_PATTERN, (_match, index) => renderMath(temml, maths[Number(index)]))

  const body = html.trim() ? html : '<p></p>'
  const page = documentHtml(body, { theme, width, footer, fontFamily })

  const digest = createHash('sha256').update(page).digest('hex').slice(0, 16)
  const dir = tempRoot(debug ? debugDir || path.join(os.homedir(), '.dsh', 'weixin-rich', 'renders') : '')
  await fsp.mkdir(dir, { recursive: true })
  const htmlPath = path.join(dir, `${digest}.html`)
  const pngPath = path.join(dir, `${digest}.png`)
  await fsp.writeFile(htmlPath, page, 'utf8')

  const viewportHeight = Math.min(maxViewportHeight, Math.max(900, estimateHeight(page)))

  const args = [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-sync',
    '--allow-file-access-from-files',
    `--force-device-scale-factor=${scale}`,
    `--window-size=${width},${viewportHeight}`,
    '--virtual-time-budget=4000',
    `--screenshot=${pngPath}`,
    pathToFileURL(htmlPath).href,
  ]

  const run = await runBrowser(browser, args, timeoutMs)
  if (!existsSync(pngPath)) {
    throw new Error(
      `dsh-weixin-rich: 截图失败 code=${run.code} ${run.stderr.split('\n').filter(Boolean).slice(-3).join(' | ')}`,
    )
  }

  let buffer = await fsp.readFile(pngPath)
  let size = { width: 0, height: 0 }
  if (sharp) {
    try {
      const trimmed = await sharp(buffer).trim({ threshold: 12 }).toBuffer({ resolveWithObject: true })
      const padded = await sharp(trimmed.data)
        .extend({ top: 22, bottom: 22, left: 26, right: 26, background: THEMES[theme]?.bg ?? '#ffffff' })
        .png({ compressionLevel: 9 })
        .toBuffer({ resolveWithObject: true })
      buffer = padded.data
      size = { width: padded.info.width, height: padded.info.height }
    } catch {
      // 裁剪失败就用原图
    }
  }
  if (!size.width) {
    const meta = sharp ? await sharp(buffer).metadata().catch(() => null) : null
    size = { width: meta?.width ?? 0, height: meta?.height ?? 0 }
  }

  if (!debug) {
    await fsp.rm(htmlPath, { force: true }).catch(() => {})
    await fsp.rm(pngPath, { force: true }).catch(() => {})
  }
  return { buffer, ...size, htmlPath }
}

function estimateHeight(html) {
  const text = html.replace(/<[^>]+>/g, '')
  const lines = Math.ceil(text.length / 46)
  return Math.min(9000, 240 + lines * 30 + (html.match(/<(pre|table|math[^>]*display)/g)?.length ?? 0) * 60)
}

/** 是否值得走图片：真正有数学/表格/代码块。 */
export function needsRichRender(markdown, { tables = true, code = false } = {}) {
  const source = String(markdown ?? '')
  if (!source.trim()) return false
  if (hasMath(source)) return true
  const stripped = source.replace(/```[\s\S]*?```/g, '')
  if (code && /```|~~~/.test(source)) return true
  if (tables && /\n\s*\|[^\n]*\|\s*\n\s*\|[\s:|-]+\|\s*\n/.test(stripped)) return true
  return false
}

const MATH_HINTS = [
  /(^|[^\\$])\$\$[\s\S]+?\$\$/,
  /(^|[^\\$])\$[^\n$]+?\$/,
  /\\\[[\s\S]+?\\\]/,
  /\\\([^)]+?\\\)/,
  /\\(frac|dfrac|tfrac|sqrt|sum|int|lim|alpha|beta|gamma|theta|lambda|mu|sigma|omega|pi|times|cdot|leq|geq|neq|approx|infty|partial|nabla|vec|begin\{)/,
]

function hasMath(source) {
  const stripped = source.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '')
  return MATH_HINTS.some((pattern) => pattern.test(stripped))
}