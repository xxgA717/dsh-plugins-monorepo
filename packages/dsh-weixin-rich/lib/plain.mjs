/**
 * plain.mjs — 把 markdown + LaTeX 摊平成「手机微信直接能读」的纯文本。
 *
 * 两条降级路线同时存在：
 *   · 有浏览器 → 发排版好的图片（render.mjs）
 *   · 没浏览器 / 渲染失败 / 用户关掉图片 → 走这里，输出 Unicode 数学文本
 *
 * 目标不是精确还原排版，而是让 `$\lim_{x\to+\infty}x(\sqrt{x^2+1}-x)=\frac12$`
 * 变成 `lim(x→+∞) x(√(x²+1) − x) = 1/2` 这种一眼能读的东西。
 */

const SUPERSCRIPT = {
  0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹',
  '+': '⁺', '-': '⁻', '=': '⁼', '(': '⁽', ')': '⁾',
  n: 'ⁿ', i: 'ⁱ', x: 'ˣ', y: 'ʸ', a: 'ᵃ', b: 'ᵇ', c: 'ᶜ', d: 'ᵈ', e: 'ᵉ', k: 'ᵏ',
  m: 'ᵐ', p: 'ᵖ', t: 'ᵗ', r: 'ʳ', s: 'ˢ', u: 'ᵘ', v: 'ᵛ', w: 'ʷ', z: 'ᶻ',
}

const SUBSCRIPT = {
  0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉',
  '+': '₊', '-': '₋', '=': '₌', '(': '₍', ')': '₎',
  n: 'ₙ', i: 'ᵢ', x: 'ₓ', a: 'ₐ', e: 'ₑ', o: 'ₒ', u: 'ᵤ', v: 'ᵥ', k: 'ₖ', m: 'ₘ',
  p: 'ₚ', s: 'ₛ', t: 'ₜ', j: 'ⱼ', r: 'ᵣ',
}

const SYMBOLS = [
  [/\\left\s*/g, ''], [/\\right\s*/g, ''],
  [/\\displaystyle\s*/g, ''], [/\\limits\s*/g, ''],
  [/\\quad\b/g, '  '], [/\\qquad\b/g, '    '],
  [/\\[,;:]|\\!/g, ' '], [/\\\\/g, '\n'],
  [/\\parallel\b/g, '∥'], [/\\perp\b/g, '⊥'], [/\\angle\b/g, '∠'], [/\\triangle\b/g, '△'],
  [/\\cdot\b/g, '·'], [/\\times\b/g, '×'], [/\\div\b/g, '÷'],
  [/\\pm\b/g, '±'], [/\\mp\b/g, '∓'],
  [/\\leq?\b/g, '≤'], [/\\geq?\b/g, '≥'], [/\\neq?\b/g, '≠'],
  [/\\approx\b/g, '≈'], [/\\equiv\b/g, '≡'], [/\\sim\b/g, '~'],
  [/\\propto\b/g, '∝'], [/\\ll\b/g, '≪'], [/\\gg\b/g, '≫'],
  [/\\infty\b/g, '∞'],
  [/\\to\b/g, '→'], [/\\rightarrow\b/g, '→'], [/\\leftarrow\b/g, '←'],
  [/\\Rightarrow\b/g, '⇒'], [/\\Leftarrow\b/g, '⇐'],
  [/\\leftrightarrow\b/g, '↔'], [/\\mapsto\b/g, '↦'],
  [/\\implies\b/g, '⟹'], [/\\iff\b/g, '⟺'],
  [/\\sum\b/g, 'Σ'], [/\\prod\b/g, 'Π'], [/\\int\b/g, '∫'], [/\\iint\b/g, '∬'], [/\\oint\b/g, '∮'],
  [/\\partial\b/g, '∂'], [/\\nabla\b/g, '∇'], [/\\forall\b/g, '∀'], [/\\exists\b/g, '∃'],
  [/\\emptyset\b/g, '∅'], [/\\in\b/g, '∈'], [/\\notin\b/g, '∉'], [/\\subset\b/g, '⊂'],
  [/\\cup\b/g, '∪'], [/\\cap\b/g, '∩'], [/\\wedge\b/g, '∧'], [/\\vee\b/g, '∨'],
  [/\\alpha\b/g, 'α'], [/\\beta\b/g, 'β'], [/\\gamma\b/g, 'γ'], [/\\delta\b/g, 'δ'],
  [/\\epsilon\b/g, 'ε'], [/\\varepsilon\b/g, 'ε'], [/\\zeta\b/g, 'ζ'], [/\\eta\b/g, 'η'],
  [/\\theta\b/g, 'θ'], [/\\iota\b/g, 'ι'], [/\\kappa\b/g, 'κ'], [/\\lambda\b/g, 'λ'],
  [/\\mu\b/g, 'μ'], [/\\nu\b/g, 'ν'], [/\\xi\b/g, 'ξ'], [/\\pi\b/g, 'π'], [/\\rho\b/g, 'ρ'],
  [/\\sigma\b/g, 'σ'], [/\\tau\b/g, 'τ'], [/\\upsilon\b/g, 'υ'], [/\\phi\b/g, 'φ'],
  [/\\varphi\b/g, 'φ'], [/\\chi\b/g, 'χ'], [/\\psi\b/g, 'ψ'], [/\\omega\b/g, 'ω'],
  [/\\Gamma\b/g, 'Γ'], [/\\Delta\b/g, 'Δ'], [/\\Theta\b/g, 'Θ'], [/\\Lambda\b/g, 'Λ'],
  [/\\Xi\b/g, 'Ξ'], [/\\Pi\b/g, 'Π'], [/\\Sigma\b/g, 'Σ'], [/\\Phi\b/g, 'Φ'],
  [/\\Psi\b/g, 'Ψ'], [/\\Omega\b/g, 'Ω'],
  [/\\circ\b/g, '°'], [/\\degree\b/g, '°'], [/\\prime\b/g, '′'], [/\\ldots\b/g, '…'],
  [/\\dots\b/g, '…'], [/\\cdots\b/g, '…'], [/\\vdots\b/g, '⋮'],
  [/\\%/, '%'], [/\\&/g, '&'], [/\\#/g, '#'], [/\\_/g, '_'], [/\\\{/g, '{'], [/\\\}/g, '}'],
]

function toSuperscript(value) {
  const chars = [...value]
  if (chars.length && chars.every((ch) => SUPERSCRIPT[ch])) {
    return chars.map((ch) => SUPERSCRIPT[ch]).join('')
  }
  return `^(${value})`
}

function toSubscript(value) {
  const chars = [...value]
  if (chars.length && chars.every((ch) => SUBSCRIPT[ch])) {
    return chars.map((ch) => SUBSCRIPT[ch]).join('')
  }
  return `_(${value})`
}

/** 取 `{...}` 或单个 token（用于 \frac 这类命令的参数）。 */
function readGroup(source, start) {
  let i = start
  while (i < source.length && /\s/.test(source[i])) i += 1
  if (source[i] === '{') {
    let depth = 0
    for (let j = i; j < source.length; j += 1) {
      if (source[j] === '\\') { j += 1; continue }
      if (source[j] === '{') depth += 1
      else if (source[j] === '}') {
        depth -= 1
        if (depth === 0) return { value: source.slice(i + 1, j), end: j + 1 }
      }
    }
    return { value: source.slice(i + 1), end: source.length }
  }
  if (i >= source.length) return { value: '', end: i }
  if (source[i] === '\\') {
    const match = /^\\[a-zA-Z]+/.exec(source.slice(i))
    if (match) return { value: match[0], end: i + match[0].length }
  }
  return { value: source[i], end: i + 1 }
}

function wrapIfNeeded(value) {
  return /^[\w.]+$/.test(value) ? value : `(${value})`
}

function texToString(input) {
  let out = String(input ?? '')
  // 结构命令（递归处理参数里的内容）
  for (let guard = 0; guard < 200; guard += 1) {
    const frac = /\\[dt]?frac\s*/.exec(out)
    if (!frac) break
    const first = readGroup(out, frac.index + frac[0].length)
    const second = readGroup(out, first.end)
    const replacement = `${wrapIfNeeded(texToString(first.value))}/${wrapIfNeeded(texToString(second.value))}`
    out = out.slice(0, frac.index) + replacement + out.slice(second.end)
  }
  for (let guard = 0; guard < 200; guard += 1) {
    const sqrt = /\\sqrt\s*/.exec(out)
    if (!sqrt) break
    let cursor = sqrt.index + sqrt[0].length
    let index = ''
    if (out[cursor] === '[') {
      const close = out.indexOf(']', cursor)
      if (close !== -1) {
        index = out.slice(cursor + 1, close)
        cursor = close + 1
      }
    }
    const group = readGroup(out, cursor)
    const root = index ? `${texToString(index)}√` : '√'
    out = out.slice(0, sqrt.index) + `${root}(${texToString(group.value)})` + out.slice(group.end)
  }
  for (const [pattern, replacement] of [
    [/\\boxed\s*/g, ''],
    [/\\text\s*/g, ''], [/\\mathrm\s*/g, ''], [/\\mathbf\s*/g, ''], [/\\mathbb\s*/g, ''],
    [/\\operatorname\s*/g, ''], [/\\overline\s*/g, ''], [/\\bar\s*/g, ''],
  ]) {
    out = out.replace(pattern, replacement)
  }
  // 函数名 + 下标先转成括号参数（必须在 ^ _ 之前，否则 _{} 已被吃掉）
  for (let guard = 0; guard < 100; guard += 1) {
    const fn = /\\(lim|max|min|sup|inf|sum|prod|log|ln|exp|det|gcd)\s*(?=_)/.exec(out)
    if (!fn) break
    const at = fn.index
    // 跳过命令名与紧随的下划线，{...} 才是参数
    let cursor = at + fn[0].length
    while (cursor < out.length && /[\s_]/.test(out[cursor])) cursor += 1
    const group = readGroup(out, cursor)
    out = `${out.slice(0, at)}${fn[1]}(${texToString(group.value)})${out.slice(group.end)}`
  }

  // 上标 / 下标
  for (let guard = 0; guard < 400; guard += 1) {
    const sup = /[\^]\s*\{/.exec(out) ?? /[\^](?![({])\s*(\S)/.exec(out)
    if (!sup) break
    const at = sup.index
    const group = out[at + 1] === '{' ? readGroup(out, at + 1) : readGroup(out, at + 1)
    out = out.slice(0, at) + toSuperscript(texToString(group.value)) + out.slice(group.end)
  }
  for (let guard = 0; guard < 400; guard += 1) {
    const sub = /[_]\s*\{/.exec(out) ?? /[_](?![({])\s*(\S)/.exec(out)
    if (!sub) break
    const at = sub.index
    const group = readGroup(out, at + 1)
    out = out.slice(0, at) + toSubscript(texToString(group.value)) + out.slice(group.end)
  }

  out = out.replace(/\\lim(?=[^\sA-Za-z])/g, 'lim')
  // 函数名
  out = out.replace(/\\(sin|cos|tan|cot|sec|csc|arcsin|arccos|arctan|ln|log|exp|max|min|sup|inf|det|gcd|deg)\b/g, '$1')
  // 环境（矩阵/对齐）只留内容
  out = out.replace(/\\(begin|end)\{[a-zA-Z*]+\}/g, '')
  for (const [pattern, replacement] of SYMBOLS) out = out.replace(pattern, replacement)
  // 花括号定界符最后再去掉，否则 \infty}x 这类会先粘成 \inftyx
  out = out.replace(/[{}]/g, '')
  out = out.replace(/[ \t]*&[ \t]*/g, ' | ')
  // 未知命令 \foo → foo
  out = out.replace(/\\([A-Za-z]+)/g, '$1')
  // 收尾清理
  out = out.replace(/[ \t]{2,}/g, ' ')
  out = out.replace(/\s+([,.;:!?，。；：])/g, '$1')
  return out.trim()
}

/** 抽取并替换文本里的所有数学片段（代码块内不处理）。 */
export function flattenMath(source) {
  let out = ''
  let i = 0
  const text = String(source ?? '')
  while (i < text.length) {
    if (text.startsWith('```', i) || text.startsWith('~~~', i)) {
      const marker = text.slice(i, i + 3)
      const end = text.indexOf(marker, i + 3)
      const stop = end === -1 ? text.length : end + 3
      out += text.slice(i, stop)
      i = stop
      continue
    }
    if (text.startsWith('$$', i)) {
      const end = text.indexOf('$$', i + 2)
      if (end !== -1) {
        out += `\n${texToString(text.slice(i + 2, end))}\n`
        i = end + 2
        continue
      }
    }
    if (text.startsWith('\\[', i)) {
      const end = text.indexOf('\\]', i + 2)
      if (end !== -1) {
        out += `\n${texToString(text.slice(i + 2, end))}\n`
        i = end + 2
        continue
      }
    }
    if (text.startsWith('\\(', i)) {
      const end = text.indexOf('\\)', i + 2)
      if (end !== -1) {
        out += texToString(text.slice(i + 2, end))
        i = end + 2
        continue
      }
    }
    if (text[i] === '$') {
      let end = -1
      const next = i + 1
      if (next < text.length && !/\s/.test(text[next]) && text[next] !== '$') {
        const close = text.indexOf('$', next)
        if (close !== -1 && close > next && !/\s/.test(text[close - 1])) end = close
      }
      if (end !== -1) {
        out += texToString(text.slice(i + 1, end))
        i = end + 1
        continue
      }
    }
    out += text[i]
    i += 1
  }
  return out
}

/** markdown → 微信里看着干净的纯文本。 */
export function markdownToPlain(source) {
  let out = String(source ?? '')
  out = out.replace(/\r\n?/g, '\n')
  // 围栏代码块：保留内容，去掉围栏标记
  out = out.replace(/^```[^\n]*\n([\s\S]*?)^```\s*$/gm, (_, body) => {
    const indented = body.replace(/^\n+|\n+$/g, '')
    return indented.split('\n').map((line) => `    ${line}`).join('\n')
  })
  out = out.replace(/^~~~[^\n]*\n([\s\S]*?)^~~~\s*$/gm, '$1')
  // 数学
  out = flattenMath(out)
  // 标题
  out = out.replace(/^#{1,6}\s+(.*)$/gm, (_, title) => title.replace(/\s*#+\s*$/, ''))
  // 图片 / 链接
  out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g, (_, alt, url) => (alt ? `${alt}（${url}）` : url))
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)[^)]*\)/g, (_, label, url) => {
    return label.trim() === url.trim() ? url : `${label}（${url}）`
  })
  out = out.replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1')
  // 强调 / 行内代码
  out = out.replace(/(\*\*|__)(.*?)\1/g, '$2')
  out = out.replace(/(?<![\w*])(\*|_)(?!\s)([^*_\n]+?)(?<!\s)\1(?![\w*])/g, '$2')
  out = out.replace(/`([^`\n]+)`/g, '$1')
  out = out.replace(/~~(.*?)~~/g, '$1')
  // 分隔线
  out = out.replace(/^\s*([-*_])\1{2,}\s*$/gm, '────────')
  // 引用
  out = out.replace(/^\s*>\s?/gm, '')
  // 列表
  out = out.replace(/^\s*[-*+]\s+/gm, '· ')
  out = out.replace(/^\s*(\d+)\.\s+/gm, '$1. ')
  // 表格：保留管道但压掉分隔行（连它的换行一起删，否则表头和数据之间会空一行）
  out = out.replace(/^[ \t]*\|?[ \t:|-]+\|[ \t:|-]*\r?\n?/gm, '')
  out = out.replace(/^[ \t]*\|(.+)\|[ \t]*$/gm, (_, row) => row
    .split('|')
    .map((cell) => cell.trim())
    .filter(Boolean)
    .join(' | '))
  // 多余空行
  out = out.replace(/[ \t]+$/gm, '')
  out = out.replace(/\n{3,}/g, '\n\n')
  return out.trim()
}

/** 截断到指定长度，保留尾部提示。 */
export function truncatePlain(text, maxChars) {
  const value = String(text ?? '').trim()
  if (!maxChars || value.length <= maxChars) return value
  return `${value.slice(0, Math.max(0, maxChars - 12)).trimEnd()}\n…（后略）`
}
