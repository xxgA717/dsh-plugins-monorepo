import { flattenMath, markdownToPlain } from '../lib/plain.mjs'

const cases = [
  'A $5 与 $6 之间差一元。',
  '$\\lim_{x\\to+\\infty}x(\\sqrt{x^2+1}-x)$',
  '$\\sum_{n=1}^{\\infty}1/n^2$',
  '$\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}$',
]
for (const input of cases) {
  console.log(JSON.stringify(input))
  console.log('  flatten =>', JSON.stringify(flattenMath(input)))
  console.log('  plain   =>', JSON.stringify(markdownToPlain(input)))
}