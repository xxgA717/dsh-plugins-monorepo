/**
 * hook.mjs — 端到端验证 dsh-im 补丁会走的那条路径：
 *   apply() → prepare(replyId, markdown) → take(replyId)
 * 不碰微信、不碰 DSH，只证明「插件侧的约定」是通的。
 *
 *   node test/hook.mjs
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { apply } from '../index.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const outDir = path.join(here, 'out')
mkdirSync(outDir, { recursive: true })

const answer = `## 极限计算

先看 $\\lim_{x\\to+\\infty}x\\left(\\sqrt{x^2+1}-x\\right)$，把式子有理化：

$$x\\left(\\sqrt{x^2+1}-x\\right)=\\frac{x}{\\sqrt{x^2+1}+x}=\\frac{1}{\\sqrt{1+\\frac{1}{x^2}}+1}$$

所以极限是 $\\dfrac{1}{2}$，也就是 0.5。

| 取值 | $f(x)$ |
| --- | --- |
| $10$ | 0.498756 |
| $10^6$ | 0.4999999 |

- 要点一：先有理化
- 要点二：不要靠「看起来像 $\\infty-\\infty$」猜答案

结论：$\\boxed{\\lim_{x\\to+\\infty}x\\left(\\sqrt{x^2+1}-x\\right)=\\dfrac{1}{2}}$
`

await apply({ logger: console }, {})

const rich = globalThis.__dshWeixinRich
if (!rich) throw new Error('插件没有挂上 globalThis.__dshWeixinRich')

console.log('version:', rich.version)
console.log('触发判断:', rich.status().config.triggers)

const replyId = 'test-message-1'
const prepared = await rich.prepare(replyId, answer)
console.log('\nprepare() =', { image: prepared?.image, textChars: prepared?.text?.length })
console.log('降级文本：\n' + prepared?.text)

const image = rich.take(replyId)
if (!image) throw new Error('take() 没取到图片')
const file = path.join(outDir, image.fileName)
writeFileSync(file, image.bytes)
console.log(`\ntake() = ${image.fileName} (${image.bytes.length} 字节) → ${file}`)

// 不该触发的普通回答必须原样放行
const passthrough = await rich.prepare('test-message-2', '好的，已经改完了，重启后生效。')
console.log('\n普通回答 prepare() =', passthrough, '（null 表示不干预）')
if (passthrough !== null) throw new Error('普通回答被误伤')

// 取过的图不能重复发
console.log('重复 take() =', rich.take(replyId), '（null 正确）')
console.log('\nSTATUS:', JSON.stringify(rich.status().stats))