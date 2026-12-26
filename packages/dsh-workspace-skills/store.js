import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { HttpError, PLUGIN_ID } from './lib.js'

export const STORE_VERSION = 2
export const NOTE_MAX_LENGTH = 4000
const MAX_WORKSPACE_IDS = 500
const MAX_WORKSPACE_ID_LENGTH = 256

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function skillKey(workspaceId, entry) {
  return `${workspaceId}/${entry}`
}

export function emptySettings() {
  return { version: STORE_VERSION, revision: 0, skills: {} }
}

export function settingsFileFor(profileDir) {
  return join(profileDir, 'plugin-data', PLUGIN_ID, 'settings.json')
}

function normalizeWorkspaceIds(value) {
  if (!Array.isArray(value)) return undefined
  const seen = new Set()
  for (const item of value) {
    if (typeof item !== 'string') continue
    const id = item.trim()
    if (id.length === 0 || id.length > MAX_WORKSPACE_ID_LENGTH) continue
    seen.add(id)
    if (seen.size >= MAX_WORKSPACE_IDS) break
  }
  return [...seen]
}

/** Tolerantly normalize a persisted or in-memory settings value. */
export function normalizeSettings(value) {
  if (!isPlainObject(value) || !isPlainObject(value.skills)) return emptySettings()
  const skills = {}
  for (const [key, raw] of Object.entries(value.skills)) {
    if (!key || !isPlainObject(raw)) continue
    const record = {}
    if (typeof raw.note === 'string') {
      const note = raw.note.replace(/\r\n/g, '\n').trim()
      if (note !== '') record.note = note.slice(0, NOTE_MAX_LENGTH)
    }
    if (raw.global === true) record.global = true
    if (Array.isArray(raw.workspaces)) record.workspaces = normalizeWorkspaceIds(raw.workspaces) ?? []
    if (Object.keys(record).length > 0) skills[key] = record
  }
  const revision = Number.isSafeInteger(value.revision) && value.revision >= 0 ? value.revision : 0
  return { version: STORE_VERSION, revision, skills }
}

/**
 * Load settings. A missing file is normal. A corrupt file is moved aside so
 * the next save never silently overwrites the user's previous bytes.
 */
export async function loadSettings(file) {
  let text
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return { settings: emptySettings(), recovered: false }
    throw error
  }
  try {
    const parsed = JSON.parse(text)
    if (!isPlainObject(parsed)) throw new SyntaxError('settings root is not an object')
    return { settings: normalizeSettings(parsed), recovered: false }
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    try {
      await rename(file, `${file}.corrupt-${Date.now()}`)
    } catch {
      // Recovery is best effort; the caller still starts from a clean store.
    }
    return { settings: emptySettings(), recovered: true }
  }
}

export async function saveSettings(file, settings) {
  const directory = dirname(file)
  await mkdir(directory, { recursive: true })
  const temp = join(directory, `.settings-${randomUUID()}.tmp`)
  try {
    await writeFile(temp, `${JSON.stringify(settings, null, 2)}\n`, 'utf8')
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

/** Return a detached, normalized per-skill view of the stored settings. */
export function getSetting(settings, key) {
  const raw = settings?.skills?.[key]
  if (!isPlainObject(raw)) return { note: '', global: false, workspaces: null }
  return {
    note: typeof raw.note === 'string' ? raw.note : '',
    global: raw.global === true,
    workspaces: Array.isArray(raw.workspaces) ? [...raw.workspaces] : null,
  }
}

export function sanitizeNote(value) {
  if (typeof value !== 'string') throw new HttpError(400, 'INVALID_NOTE', '备注必须是文本。')
  const note = value.replace(/\r\n?/g, '\n').trim()
  if (note.length > NOTE_MAX_LENGTH) {
    throw new HttpError(400, 'NOTE_TOO_LONG', `备注不能超过 ${NOTE_MAX_LENGTH} 个字符。`)
  }
  return note
}

export function sanitizeGlobal(value) {
  if (typeof value !== 'boolean') throw new HttpError(400, 'INVALID_GLOBAL', '全局开关必须是布尔值。')
  return value
}

export function sanitizeWorkspaces(value) {
  if (value === null) return null
  if (!Array.isArray(value)) {
    throw new HttpError(400, 'INVALID_WORKSPACES', '工作区列表必须是数组，或为 null 表示恢复默认。')
  }
  if (value.length > MAX_WORKSPACE_IDS) {
    throw new HttpError(400, 'TOO_MANY_WORKSPACES', `一次最多指定 ${MAX_WORKSPACE_IDS} 个工作区。`)
  }
  const result = []
  const seen = new Set()
  for (const item of value) {
    if (typeof item !== 'string') throw new HttpError(400, 'INVALID_WORKSPACES', '工作区 ID 必须是字符串。')
    const id = item.trim()
    if (id.length === 0 || id.length > MAX_WORKSPACE_ID_LENGTH) {
      throw new HttpError(400, 'INVALID_WORKSPACES', '工作区 ID 不能为空或过长。')
    }
    if (!seen.has(id)) {
      seen.add(id)
      result.push(id)
    }
  }
  return result
}

/** Produce the next settings snapshot for a note / global / workspaces change. */
export function updateSetting(settings, key, patch) {
  const current = getSetting(settings, key)
  const next = {
    note: patch.note !== undefined ? sanitizeNote(patch.note) : current.note,
    global: patch.global !== undefined ? sanitizeGlobal(patch.global) : current.global,
    workspaces: patch.workspaces !== undefined ? sanitizeWorkspaces(patch.workspaces) : current.workspaces,
  }
  const record = {}
  if (next.note !== '') record.note = next.note
  if (next.global) record.global = true
  if (next.workspaces !== null) record.workspaces = next.workspaces
  const skills = { ...settings.skills }
  if (Object.keys(record).length === 0) delete skills[key]
  else skills[key] = record
  return { version: STORE_VERSION, revision: settings.revision + 1, skills }
}

/** Re-key a moved skill's note and workspace assignment. */
export function moveSetting(settings, oldKey, newKey) {
  if (oldKey === newKey) {
    return { settings, changed: false }
  }
  const hasOld = Object.hasOwn(settings.skills, oldKey)
  const hasStaleTarget = Object.hasOwn(settings.skills, newKey)
  if (!hasOld && !hasStaleTarget) {
    return { settings, changed: false }
  }
  const skills = { ...settings.skills }
  // A target record can be left behind by an earlier skill at the same path.
  // A real move replaces it; a move without settings clears it instead of
  // letting the arriving skill inherit someone else's note or assignment.
  if (hasOld) skills[newKey] = skills[oldKey]
  else delete skills[newKey]
  delete skills[oldKey]
  return { settings: { version: STORE_VERSION, revision: settings.revision + 1, skills }, changed: true }
}

/**
 * Whether a skill should be exposed to a conversation.
 * workspaceId is the registered workspace containing the conversation's cwd;
 * isInWorkspace is true when that cwd lies inside the skill's own workspace.
 */
export function isEnabledForWorkspace(setting, { workspaceId, isInWorkspace }) {
  if (setting.global === true) return true
  if (Array.isArray(setting.workspaces)) {
    return workspaceId !== undefined && workspaceId !== null && setting.workspaces.includes(workspaceId)
  }
  return isInWorkspace === true
}
