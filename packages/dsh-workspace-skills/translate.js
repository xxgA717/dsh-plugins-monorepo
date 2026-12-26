import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { PLUGIN_ID } from './lib.js'

export const TRANSLATION_TARGET = 'zh-CN'
export const TRANSLATION_ENDPOINT = 'https://edge.microsoft.com/translate/translatetext'
export const TRANSLATION_TIMEOUT_MS = 12000
export const TRANSLATION_MAX_SOURCE_CHARS = 6000
export const TRANSLATION_CACHE_VERSION = 1
export const TRANSLATION_CACHE_LIMIT = 2000

const MAX_TRANSLATION_CHARS = 24000
const MAX_PROVIDER_RESPONSE_CHARS = 250000
const MIN_LATIN_LETTERS = 12
const CACHE_KEY_RE = /^[a-f0-9]{64}$/

export class TranslationError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'TranslationError'
    this.code = code
  }
}

export function translationFileFor(profileDir) {
  return join(profileDir, 'plugin-data', PLUGIN_ID, 'translations.json')
}

function normalizedText(value) {
  return typeof value === 'string' ? value.trim() : ''
}

export function translationKey(text, targetLanguage = TRANSLATION_TARGET) {
  return createHash('sha256')
    .update(`${targetLanguage}\u0000${normalizedText(text)}`, 'utf8')
    .digest('hex')
}

function isEnglishMajority(fragment) {
  const cjk = (fragment.match(/[\u3400-\u9fff]/g) ?? []).length
  const latin = (fragment.match(/[A-Za-z]/g) ?? []).length
  // Chinese characters carry much more meaning per character than Latin
  // letters. Even a short Chinese lead-in means the fragment is mixed prose,
  // not an English sentence with a stray CJK term.
  return latin >= MIN_LATIN_LETTERS && cjk * 4 <= latin
}

/** Split mixed text into sentences without dropping punctuation or whitespace. */
function sentencePieces(text) {
  return text.match(/[^.!?。！？\n]+(?:[.!?。！？]+|(?=\n|$))|[ \t]*\n+/g) ?? [text]
}

/**
 * True for English prose and for Chinese text containing English sentences
 * (for example, a Chinese summary followed by an English paragraph).
 */
export function needsChineseTranslation(text) {
  const source = normalizedText(text)
  if (source === '') return false
  if (isEnglishMajority(source)) return true
  return sentencePieces(source).some(isEnglishMajority)
}

export function extractBingTranslation(payload) {
  const translated = Array.isArray(payload)
    ? payload[0]?.translations?.[0]?.text
    : undefined
  const text = normalizedText(translated)
  if (text === '' || text.length > MAX_TRANSLATION_CHARS) {
    throw new TranslationError('INVALID_RESPONSE', '翻译服务返回了无法识别的内容。')
  }
  return text
}

function providerUrl(endpoint) {
  let url
  try {
    url = new URL(endpoint)
  } catch {
    throw new TranslationError('UNAVAILABLE', '翻译服务地址无效。')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new TranslationError('UNAVAILABLE', '翻译服务地址无效。')
  }
  url.searchParams.set('to', 'zh-Hans')
  url.searchParams.set('isEnterpriseClient', 'false')
  return url.toString()
}

async function requestBing(text, options = {}) {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  if (typeof fetchImpl !== 'function') {
    throw new TranslationError('UNAVAILABLE', '当前环境没有可用的网络请求功能。')
  }
  const endpoint = options.endpoint ?? TRANSLATION_ENDPOINT
  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
    ? options.timeoutMs
    : TRANSLATION_TIMEOUT_MS
  const url = providerUrl(endpoint)
  const controller = new AbortController()
  let timer
  try {
    const request = (async () => {
      const response = await fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify([text]),
        signal: controller.signal,
        credentials: 'omit',
        redirect: 'error',
      })
      if (!response || !response.ok) {
        const status = response && Number.isInteger(response.status) ? response.status : undefined
        throw new TranslationError('FAILED', status ? `翻译服务返回 HTTP ${status}。` : '翻译服务暂时不可用。')
      }
      const raw = await response.text()
      return raw
    })()
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort()
        reject(new TranslationError('TIMEOUT', '翻译服务响应超时。'))
      }, timeoutMs)
    })
    const raw = await Promise.race([request, timeout])
    if (typeof raw !== 'string' || raw.length > MAX_PROVIDER_RESPONSE_CHARS) {
      throw new TranslationError('INVALID_RESPONSE', '翻译服务返回了无法识别的内容。')
    }
    let payload
    try {
      payload = JSON.parse(raw)
    } catch {
      throw new TranslationError('INVALID_RESPONSE', '翻译服务返回了无法识别的内容。')
    }
    return extractBingTranslation(payload)
  } catch (error) {
    if (error instanceof TranslationError) throw error
    throw new TranslationError('UNAVAILABLE', '暂时无法连接翻译服务。')
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Translate English prose (or only the English sentences inside mixed text)
 * into Simplified Chinese. Returns the source unchanged when nothing needs it.
 */
export async function translateDescriptionText(text, options = {}) {
  const source = normalizedText(text)
  if (source === '' || !needsChineseTranslation(source)) return source
  if (source.length > TRANSLATION_MAX_SOURCE_CHARS) {
    throw new TranslationError('TOO_LONG', '描述过长，暂时无法翻译。')
  }
  if (isEnglishMajority(source)) return requestBing(source, options)

  let translated = ''
  for (const piece of sentencePieces(source)) {
    if (!isEnglishMajority(piece)) {
      translated += piece
      continue
    }
    const leading = piece.match(/^\s*/)?.[0] ?? ''
    const trailing = piece.match(/\s*$/)?.[0] ?? ''
    const core = piece.slice(leading.length, piece.length - trailing.length)
    if (core === '' || !isEnglishMajority(core)) {
      translated += piece
      continue
    }
    translated += leading + await requestBing(core, options) + trailing
  }
  return translated.trim()
}

export function emptyTranslationCache() {
  return { version: TRANSLATION_CACHE_VERSION, entries: {} }
}

function normalizeCache(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !value.entries || typeof value.entries !== 'object') {
    return emptyTranslationCache()
  }
  const entries = []
  for (const [key, raw] of Object.entries(value.entries)) {
    if (!CACHE_KEY_RE.test(key) || !raw || typeof raw !== 'object') continue
    const text = normalizedText(raw.text)
    if (text === '' || text.length > MAX_TRANSLATION_CHARS || raw.targetLanguage !== TRANSLATION_TARGET) continue
    entries.push([key, {
      text,
      targetLanguage: TRANSLATION_TARGET,
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
    }])
  }
  return { version: TRANSLATION_CACHE_VERSION, entries: Object.fromEntries(entries) }
}

export async function loadTranslationCache(file) {
  let text
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return { cache: emptyTranslationCache(), recovered: false }
    throw error
  }
  try {
    return { cache: normalizeCache(JSON.parse(text)), recovered: false }
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    try {
      await rename(file, `${file}.corrupt-${Date.now()}`)
    } catch {
      // Recovery is best effort; translation can still proceed without a cache.
    }
    return { cache: emptyTranslationCache(), recovered: true }
  }
}

export function getCachedTranslation(cache, text, targetLanguage = TRANSLATION_TARGET) {
  const source = normalizedText(text)
  if (source === '' || targetLanguage !== TRANSLATION_TARGET) return null
  const entry = cache?.entries?.[translationKey(source, targetLanguage)]
  return entry && typeof entry.text === 'string' && entry.text !== '' ? entry.text : null
}

export function putTranslation(cache, text, translatedText, targetLanguage = TRANSLATION_TARGET) {
  const source = normalizedText(text)
  const result = normalizedText(translatedText)
  if (source === '' || result === '' || result.length > MAX_TRANSLATION_CHARS) return cache
  const next = {
    version: TRANSLATION_CACHE_VERSION,
    entries: {
      ...(cache?.entries ?? {}),
      [translationKey(source, targetLanguage)]: {
        text: result,
        targetLanguage,
        updatedAt: new Date().toISOString(),
      },
    },
  }
  const keys = Object.keys(next.entries)
  if (keys.length > TRANSLATION_CACHE_LIMIT) {
    keys.sort((a, b) => String(next.entries[a].updatedAt).localeCompare(String(next.entries[b].updatedAt)))
    for (const key of keys.slice(0, keys.length - TRANSLATION_CACHE_LIMIT)) delete next.entries[key]
  }
  return next
}

export async function saveTranslationCache(file, cache) {
  const directory = dirname(file)
  await mkdir(directory, { recursive: true })
  const temp = join(directory, `.translations-${randomUUID()}.tmp`)
  try {
    await writeFile(temp, `${JSON.stringify(cache, null, 2)}\n`, 'utf8')
    await rename(temp, file)
  } catch (error) {
    try {
      await rm(temp, { force: true })
    } catch {
      // Ignore cleanup failure and report the original write error.
    }
    throw error
  }
}
