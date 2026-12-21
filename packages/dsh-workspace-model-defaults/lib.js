/**
 * Pure state, validation, and matching helpers for workspace model defaults.
 * No DSH imports live here: the same file is loaded by the host and by tests.
 */
import { promises as fs } from 'node:fs'
import { dirname } from 'node:path'

export const STATE_VERSION = 1
export const ROUTE = '/dsh-workspace-model-defaults'
const WORKSPACE_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/
// Match DSH's own model menu: these providers accept `off` on the wire, but
// only expose it as an explicit choice when it is already the model default.
export const OFF_HIDDEN_PROVIDERS = new Set(['deepseek-account', 'deepseek-official'])

export class HttpError extends Error {
  constructor(status, code, message) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.code = code
  }
}

export function emptyState() {
  return { version: STATE_VERSION, revision: 0, workspaces: {} }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0
}

function corrupt(message) {
  return new HttpError(500, 'STATE_CORRUPT', `工作区模型设置文件格式无效：${message}`)
}

/** Validate the on-disk document instead of trusting parsed JSON. */
export function normalizeStoredState(raw) {
  if (!isRecord(raw)) throw corrupt('根节点应为对象')
  if (raw.version !== STATE_VERSION) throw corrupt(`不支持的版本 ${String(raw.version)}`)
  if (!Number.isSafeInteger(raw.revision) || raw.revision < 0) throw corrupt('revision 应为非负整数')
  if (!isRecord(raw.workspaces)) throw corrupt('workspaces 应为对象')
  // Workspace IDs cannot be prototype keys (they start with an alphanumeric),
  // so plain objects are safe here and serialize naturally.
  const workspaces = {}
  for (const [id, value] of Object.entries(raw.workspaces)) {
    if (!WORKSPACE_ID.test(id)) throw corrupt(`无效的工作区标识 ${id}`)
    if (!isRecord(value)) throw corrupt(`工作区 ${id} 的设置应为对象`)
    if (!isNonEmptyString(value.provider) || !isNonEmptyString(value.model)) {
      throw corrupt(`工作区 ${id} 缺少有效的模型标识`)
    }
    if (value.reasoningEffort !== undefined && !isNonEmptyString(value.reasoningEffort)) {
      throw corrupt(`工作区 ${id} 的推理等级无效`)
    }
    workspaces[id] = value.reasoningEffort === undefined
      ? { provider: value.provider, model: value.model }
      : { provider: value.provider, model: value.model, reasoningEffort: value.reasoningEffort }
  }
  return { version: STATE_VERSION, revision: raw.revision, workspaces }
}

/** A missing file is a fresh installation; a malformed existing file is reported. */
export async function loadState(file) {
  let text
  try {
    text = await fs.readFile(file, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return emptyState()
    throw new HttpError(500, 'STATE_READ_FAILED', `读取工作区模型设置失败：${error.message}`)
  }
  let raw
  try {
    raw = JSON.parse(text)
  } catch (error) {
    throw corrupt(`不是有效的 JSON（${error.message}）`)
  }
  return normalizeStoredState(raw)
}

/** Write a sibling temporary file first, then replace the state atomically. */
export async function saveState(file, state) {
  await fs.mkdir(dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`
  try {
    await fs.writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    await fs.rename(temporary, file)
  } catch (error) {
    await fs.rm(temporary, { force: true }).catch(() => {})
    throw new HttpError(500, 'STATE_WRITE_FAILED', `保存工作区模型设置失败：${error.message}`)
  }
}

function findModel(catalog, provider, model) {
  if (!isRecord(catalog) || !Array.isArray(catalog.groups)) return undefined
  if (Array.isArray(catalog.routableProviders) && !catalog.routableProviders.includes(provider)) return undefined
  const group = catalog.groups.find(item => item?.id === provider)
  return group?.models?.find(item => item?.id === model)
}

/**
 * Validate a client-submitted override against the current live catalog.
 * `null` is the explicit reset-to-global choice and is returned unchanged.
 */
export function validateSelection(input, catalog) {
  if (input === null) return null
  if (!isRecord(input)) throw new HttpError(400, 'INVALID_SELECTION', '模型设置应为对象，或使用 null 恢复继承。')
  const extra = Object.keys(input).filter(key => !['provider', 'model', 'reasoningEffort'].includes(key))
  if (extra.length > 0) throw new HttpError(400, 'INVALID_SELECTION', `包含不支持的字段：${extra.join('、')}`)
  const { provider, model, reasoningEffort } = input
  if (!isNonEmptyString(provider) || !isNonEmptyString(model)) {
    throw new HttpError(400, 'INVALID_SELECTION', '请选择一个模型。')
  }
  const found = findModel(catalog, provider, model)
  if (!found) {
    throw new HttpError(409, 'MODEL_UNAVAILABLE', `模型 ${provider} / ${model} 当前不可用，请刷新模型列表后重新选择。`)
  }
  if (reasoningEffort === undefined) return { provider, model }
  if (!isNonEmptyString(reasoningEffort)) {
    throw new HttpError(400, 'INVALID_EFFORT', '推理等级应为非空字符串，或省略以跟随模型默认。')
  }
  const efforts = found.reasoning?.efforts
  if (!Array.isArray(efforts) || !efforts.some(item => item?.id === reasoningEffort)) {
    throw new HttpError(400, 'INVALID_EFFORT', `模型「${found.name ?? model}」不支持推理等级「${reasoningEffort}」。`)
  }
  if (reasoningEffort === 'off') {
    if (OFF_HIDDEN_PROVIDERS.has(provider) && found.reasoning?.defaultEffort !== 'off') {
      throw new HttpError(400, 'INVALID_EFFORT', '该提供方不提供显式「关闭推理」选项；请跟随模型默认或选择其他等级。')
    }
  }
  return { provider, model, reasoningEffort }
}

/** Whether a persisted override can still be applied against this catalog. */
export function isSelectionAvailable(selection, catalog) {
  const found = findModel(catalog, selection.provider, selection.model)
  if (!found) return false
  if (selection.reasoningEffort === undefined) return true
  if (!Array.isArray(found.reasoning?.efforts)
    || !found.reasoning.efforts.some(item => item?.id === selection.reasoningEffort)) return false
  return selection.reasoningEffort !== 'off'
    || !OFF_HIDDEN_PROVIDERS.has(selection.provider)
    || found.reasoning?.defaultEffort === 'off'
}

export function sameSelection(left, right) {
  return left?.provider === right?.provider
    && left?.model === right?.model
    && left?.reasoningEffort === right?.reasoningEffort
}

/** Only brand-new top-level startup sessions inherit a workspace default. */
export function isEligibleSession(source, header) {
  return source === 'startup'
    && isRecord(header)
    && header.isSeeded === false
    && header.origin == null
    && isNonEmptyString(header.cwd)
}

/**
 * "New Session" can reopen a saved, still-empty draft instead of minting a
 * fresh identity. DSH announces that reuse as a resume, even though the user
 * is starting a new conversation. Such a draft has no turn/start event; its
 * old model selection belongs to the draft, not to a conversation to preserve.
 */
export function isReusableBlankSession(source, header, events) {
  return source === 'resume'
    && isEligibleSession('startup', header)
    && Array.isArray(events)
    && !events.some(event => event?.type === 'turn/start')
}

/** A caller-supplied model/selection for the fresh Session always wins. */
export function hasExplicitModelSelection(agent) {
  const events = agent?.session?.ownEvents?.()
  return Array.isArray(events) && events.some(event => event?.type === 'model/selection')
}
