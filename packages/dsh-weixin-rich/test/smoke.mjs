import { promises as fs } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { renderAnswerPng, needsRichRender } from '../lib/render.mjs'
import { markdownToPlain, truncatePlain } from '../lib/plain.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))

const fence = '```'
const sample = String.raw`## 极限计算

先看 $\lim_{x\to+\infty}x\left(\sqrt{x^2+1}-x\right)$，把式子有理化：

$$x\left(\sqrt{x^2+1}-x\right)=\frac{x}{\sqrt{x^2+1}+x}=\frac{1}{\sqrt{1+\frac{1}{x^2}}+1}$$

所以极限是 $\frac{1}{2}$，也就是 $0.5$。

| 取值 | $f(x)$ |
| --- | --- |
| $10$ | 0.498756 |
| $10^6$ | 0.4999999 |

- 要点一：先有理化
- 要点二：不要靠「看起来像 $\infty-\infty$」猜答案

> 引用：这一步只是代数变形。

` + fence + String.raw`python
import math
def f(x): return x * (math.sqrt(x * x + 1) - x)
print(f(1e6))
` + fence + String.raw`

顺带一提，方向改成 $x\to-\infty$ 后符号相反：$\frac{x}{\sqrt{x^2+1}+x}\to-\frac12$。

结论：$\boxed{\lim_{x\to+\infty}x(\sqrt{x^2+1}-x)=\tfrac12}$`

console.log('needsRichRender =', needsRichRender(sample))
console.log('--- plain ---')
const plain = markdownToPlain(sample)
console.log(plain)
console.log('--- plain length ---', plain.length, '→', truncatePlain(plain, 200).length)

const result = await renderAnswerPng(sample, {
  debug: true,
  debugDir: path.join(here, 'out'),
  footer: 'DeepSeek Harness · 微信排版图',
})
const target = path.join(here, 'out', 'sample.png')
await fs.mkdir(path.dirname(target), { recursive: true })
await fs.writeFile(target, result.buffer)
console.log('--- png ---')
console.log(target, `${result.width}x${result.height}`, result.buffer.length, 'bytes')