import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import {
  TRANSLATION_CACHE_LIMIT,
  TRANSLATION_ENDPOINT,
  TRANSLATION_TARGET,
  TranslationError,
  emptyTranslationCache,
  extractBingTranslation,
  getCachedTranslation,
  loadTranslationCache,
  needsChineseTranslation,
  putTranslation,
  saveTranslationCache,
  translateDescriptionText,
  translationFileFor,
  translationKey,
} from '../translate.js'

const ENGLISH = 'This skill helps engineers build reliable web applications with careful testing.'

function providerResponse(text, options = {}) {
  return {
    ok: options.ok ?? true,
    status: options.status ?? 200,
    async text() {
      return options.raw ?? JSON.stringify([{ translations: [{ text }] }])
    },
  }
}

async function expectTranslationError(promise, code) {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof TranslationError)
    assert.equal(error.code, code)
    return true
  })
}

test('translation target detection covers English prose and mixed Chinese text', () => {
  assert.equal(TRANSLATION_TARGET, 'zh-CN')
  assert.equal(needsChineseTranslation(''), false)
  assert.equal(needsChineseTranslation('   '), false)
  assert.equal(needsChineseTranslation('这是一个完全用中文写成的技能说明。'), false)
  assert.equal(needsChineseTranslation('使用 React 构建界面。'), false)
  assert.equal(needsChineseTranslation(ENGLISH), true)
  assert.equal(needsChineseTranslation(`这是一个中文技能说明。\n${ENGLISH}`), true)
  assert.equal(needsChineseTranslation('Hello world'), false)
  assert.equal(needsChineseTranslation('Short English words.'), true)
})

test('translation keys normalize surrounding whitespace and separate targets', () => {
  const key = translationKey(`  ${ENGLISH}\n`)
  assert.match(key, /^[a-f0-9]{64}$/)
  assert.equal(key, translationKey(ENGLISH))
  assert.notEqual(key, translationKey(ENGLISH, 'ja'))
  assert.notEqual(key, translationKey(`${ENGLISH} Extra`))
})

test('extractBingTranslation accepts only a non-empty bounded translation', () => {
  assert.equal(extractBingTranslation([{ translations: [{ text: '  可靠的中文译文。 ' }] }]), '可靠的中文译文。')
  for (const payload of [null, {}, [], [{ translations: [] }], [{ translations: [{ text: '  ' }] }], [{ translations: [{ text: 'x'.repeat(24001) }] }]]) {
    assert.throws(() => extractBingTranslation(payload), (error) => error instanceof TranslationError && error.code === 'INVALID_RESPONSE')
  }
})

test('English descriptions use one anonymous Bing request', async () => {
  const calls = []
  const result = await translateDescriptionText(`  ${ENGLISH}  `, {
    async fetchImpl(url, options) {
      calls.push({ url, options })
      return providerResponse('这个技能帮助工程师通过细致测试构建可靠的 Web 应用。')
    },
  })
  assert.equal(result, '这个技能帮助工程师通过细致测试构建可靠的 Web 应用。')
  assert.equal(calls.length, 1)
  const { url, options } = calls[0]
  assert.ok(url.startsWith(TRANSLATION_ENDPOINT))
  const parsed = new URL(url)
  assert.equal(parsed.searchParams.get('to'), 'zh-Hans')
  assert.equal(parsed.searchParams.get('isEnterpriseClient'), 'false')
  assert.equal(options.method, 'POST')
  assert.deepEqual(options.headers, { 'content-type': 'application/json' })
  assert.deepEqual(JSON.parse(options.body), [ENGLISH])
  assert.equal(options.credentials, 'omit')
  assert.equal(options.redirect, 'error')
  assert.ok(options.signal instanceof AbortSignal)
})

test('mixed Chinese descriptions translate only their English sentences and preserve layout', async () => {
  const source = `这是中文说明，保留原文。\n${ENGLISH}\n中文结尾，也不要改动。`
  const sent = []
  const result = await translateDescriptionText(source, {
    endpoint: 'http://127.0.0.1:9/translate',
    async fetchImpl(_url, options) {
      const [text] = JSON.parse(options.body)
      sent.push(text)
      return providerResponse('这个技能帮助工程师通过细致测试构建可靠的 Web 应用。')
    },
  })
  assert.deepEqual(sent, [ENGLISH])
  assert.equal(result, `这是中文说明，保留原文。\n这个技能帮助工程师通过细致测试构建可靠的 Web 应用。\n中文结尾，也不要改动。`)
})

test('text that needs no translation returns unchanged without a provider call', async () => {
  let called = 0
  const fetchImpl = async () => {
    called += 1
    return providerResponse('unused')
  }
  assert.equal(await translateDescriptionText('', { fetchImpl }), '')
  assert.equal(await translateDescriptionText('  纯中文说明。  ', { fetchImpl }), '纯中文说明。')
  assert.equal(called, 0)
})

test('oversized sources are rejected before calling the provider', async () => {
  let called = 0
  const source = `${ENGLISH} ${'word '.repeat(1400)}`
  await expectTranslationError(translateDescriptionText(source, {
    fetchImpl: async () => {
      called += 1
      return providerResponse('unused')
    },
  }), 'TOO_LONG')
  assert.equal(called, 0)
})

test('provider failures and malformed responses use stable translation error codes', async () => {
  const options = (fetchImpl) => ({ endpoint: 'http://127.0.0.1:9/translate', fetchImpl })
  await expectTranslationError(translateDescriptionText(ENGLISH, options(async () => providerResponse('', { ok: false, status: 429 }))), 'FAILED')
  await expectTranslationError(translateDescriptionText(ENGLISH, options(async () => { throw new TypeError('offline') })), 'UNAVAILABLE')
  await expectTranslationError(translateDescriptionText(ENGLISH, options(async () => providerResponse('', { raw: 'not json' }))), 'INVALID_RESPONSE')
  await expectTranslationError(translateDescriptionText(ENGLISH, options(async () => providerResponse('', { raw: '{}' }))), 'INVALID_RESPONSE')
  await expectTranslationError(translateDescriptionText(ENGLISH, { endpoint: 'ftp://invalid.example/translate', fetchImpl: async () => providerResponse('unused') }), 'UNAVAILABLE')
})

test('slow providers time out and abort the request', async () => {
  let aborted = false
  const started = Date.now()
  await expectTranslationError(translateDescriptionText(ENGLISH, {
    endpoint: 'http://127.0.0.1:9/translate',
    timeoutMs: 25,
    fetchImpl(_url, options) {
      return new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => {
          aborted = true
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
        })
      })
    },
  }), 'TIMEOUT')
  assert.equal(aborted, true)
  assert.ok(Date.now() - started < 1000)
})

test('translation cache normalizes text, rejects invalid entries, and evicts the oldest records', () => {
  let cache = emptyTranslationCache()
  assert.equal(getCachedTranslation(cache, ENGLISH), null)
  cache = putTranslation(cache, `  ${ENGLISH}  `, '  中文译文。 ')
  assert.equal(getCachedTranslation(cache, ENGLISH), '中文译文。')
  assert.equal(getCachedTranslation(cache, 'Different English description.'), null)
  assert.equal(getCachedTranslation(cache, ENGLISH, 'ja'), null)
  assert.equal(putTranslation(cache, ENGLISH, '   '), cache)
  const empty = emptyTranslationCache()
  assert.equal(putTranslation(empty, '', '中文'), empty)

  let bounded = emptyTranslationCache()
  for (let index = 0; index <= TRANSLATION_CACHE_LIMIT; index += 1) {
    bounded = putTranslation(bounded, `English source number ${index}.`, `中文译文 ${index}。`)
  }
  assert.equal(Object.keys(bounded.entries).length, TRANSLATION_CACHE_LIMIT)
  assert.equal(getCachedTranslation(bounded, 'English source number 0.'), null)
  assert.equal(getCachedTranslation(bounded, `English source number ${TRANSLATION_CACHE_LIMIT}.`), `中文译文 ${TRANSLATION_CACHE_LIMIT}。`)
})

test('translation cache persists atomically and recovers from corrupt JSON', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-wsk-translations-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
  const file = translationFileFor(root)
  assert.equal(file, join(root, 'plugin-data', 'dsh-workspace-skills', 'translations.json'))
  assert.deepEqual(await loadTranslationCache(file), { cache: emptyTranslationCache(), recovered: false })

  const saved = putTranslation(emptyTranslationCache(), ENGLISH, '保存后的中文译文。')
  await saveTranslationCache(file, saved)
  const loaded = await loadTranslationCache(file)
  assert.equal(loaded.recovered, false)
  assert.equal(getCachedTranslation(loaded.cache, ENGLISH), '保存后的中文译文。')
  assert.equal(JSON.parse(await readFile(file, 'utf8')).version, 1)
  assert.deepEqual((await readdir(dirname(file))).filter((name) => name.endsWith('.tmp')), [])

  await writeFile(file, '{not valid json', 'utf8')
  const recovered = await loadTranslationCache(file)
  assert.equal(recovered.recovered, true)
  assert.deepEqual(recovered.cache, emptyTranslationCache())
  assert.equal((await readdir(dirname(file))).some((name) => name.startsWith('translations.json.corrupt-')), true)

  await mkdir(file, { recursive: true })
  await assert.rejects(loadTranslationCache(file), (error) => error?.code === 'EISDIR')
})
