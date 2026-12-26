import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import {
  HttpError,
  PLUGIN_ID,
  ROUTE,
  inspectWorkspace,
  listSkillsDir,
  moveSkill,
  parseSkillDocument,
  skillsDirOf,
} from './lib.js'
import {
  emptySettings,
  getSetting,
  isEnabledForWorkspace,
  loadSettings,
  moveSetting,
  sanitizeGlobal,
  sanitizeNote,
  sanitizeWorkspaces,
  saveSettings,
  settingsFileFor,
  skillKey,
  updateSetting,
} from './store.js'
import {
  TRANSLATION_TARGET,
  TranslationError,
  emptyTranslationCache,
  getCachedTranslation,
  loadTranslationCache,
  needsChineseTranslation,
  putTranslation,
  saveTranslationCache,
  translateDescriptionText,
  translationFileFor,
} from './translate.js'

export const name = PLUGIN_ID
export const inject = ['webServer']

const BODY_LIMIT = 64 * 1024
const PROVIDER_NAME = PLUGIN_ID
const PROVIDER_RANK = 50
const PROVIDER_SOURCE = 'project-dsh'
const TRANSLATION_ERRORS = {
  TIMEOUT: { status: 504, code: 'TRANSLATION_TIMEOUT', message: '翻译服务响应超时，请稍后重试。' },
  FAILED: { status: 502, code: 'TRANSLATION_FAILED', message: '翻译服务暂时不可用，请稍后重试。' },
  UNAVAILABLE: { status: 503, code: 'TRANSLATION_UNAVAILABLE', message: '暂时无法连接翻译服务，请检查网络后重试。' },
  INVALID_RESPONSE: { status: 502, code: 'TRANSLATION_INVALID_RESPONSE', message: '翻译服务返回了无法识别的内容。' },
  TOO_LONG: { status: 400, code: 'TRANSLATION_TOO_LONG', message: '描述过长，暂时无法翻译。' },
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8')
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': body.length,
    'cache-control': 'no-store',
    ...extraHeaders,
  })
  res.end(body)
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let overflow = false
    req.on('data', (chunk) => {
      if (overflow) return
      size += chunk.length
      if (size > BODY_LIMIT) {
        overflow = true
        chunks.length = 0
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (overflow) {
        reject(new HttpError(413, 'BODY_TOO_LARGE', '请求体过大。'))
        return
      }
      const text = Buffer.concat(chunks).toString('utf8')
      try {
        resolve(JSON.parse(text))
      } catch {
        reject(new HttpError(400, 'INVALID_JSON', '请求体不是有效的 JSON。'))
      }
    })
    req.on('error', (error) => reject(error))
  })
}

function normalizedPath(value) {
  const absolute = resolve(value)
  return process.platform === 'win32' ? absolute.toLowerCase() : absolute
}

/** True when candidate is the root itself or lives somewhere below it. */
function isPathWithin(root, candidate) {
  if (typeof root !== 'string' || typeof candidate !== 'string' || root === '' || candidate === '') return false
  try {
    const rel = relative(normalizedPath(root), normalizedPath(candidate))
    return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
  } catch {
    return false
  }
}

/** The deepest registered workspace whose directory contains cwd. */
function workspaceIdForCwd(workspaces, cwd) {
  if (typeof cwd !== 'string' || cwd === '') return undefined
  let best
  let bestLength = -1
  for (const workspace of workspaces) {
    if (typeof workspace?.path !== 'string' || workspace.path === '') continue
    if (!isPathWithin(workspace.path, cwd)) continue
    let length = 0
    try {
      length = normalizedPath(workspace.path).length
    } catch {
      continue
    }
    if (length > bestLength) {
      best = workspace
      bestLength = length
    }
  }
  return best?.id
}

function filePathOf(skillsDir, skill) {
  return skill.kind === 'dir' ? join(skillsDir, skill.entry, 'SKILL.md') : join(skillsDir, skill.entry)
}

function baseDirOf(skillsDir, skill) {
  return skill.kind === 'dir' ? join(skillsDir, skill.entry) : skillsDir
}

/** Exact-content identity used only for valid skills with a complete scan. */
function duplicateIdentity(skill) {
  if (!skill || skill.valid !== true || typeof skill.name !== 'string' || skill.name === '') return null
  if (typeof skill.fingerprint !== 'string' || skill.fingerprint === '') return null
  return `${skill.name}\u0000${skill.fingerprint}`
}

/**
 * A user-level skill can represent its exact workspace copies in every
 * workspace. Keep the first user-level copy and hide identical later user
 * copies and workspace copies; distinct content is never merged.
 */
function keepCanonicalEntries(entries) {
  const canonicalByUser = new Map()
  for (const entry of entries) {
    if (!entry.userLevel) continue
    const identity = duplicateIdentity(entry.skill)
    if (identity && !canonicalByUser.has(identity)) canonicalByUser.set(identity, entry.key)
  }
  return entries.filter((entry) => {
    const identity = duplicateIdentity(entry.skill)
    if (!identity) return true
    const canonical = canonicalByUser.get(identity)
    return canonical === undefined || entry.key === canonical
  })
}

function expandHomePath(value) {
  const text = String(value ?? '').trim()
  if (text === '~') return homedir()
  if (text.startsWith('~/') || text.startsWith('~\\')) return join(homedir(), text.slice(2))
  return text
}

function userHomeRoot(envName, defaultDir, source, rootLabel, title) {
  const override = typeof process.env[envName] === 'string' && process.env[envName].trim() !== ''
    ? process.env[envName]
    : defaultDir
  return {
    id: `user:${source === 'user-agents' ? 'agents' : 'dsh'}`,
    title,
    skillsDir: join(resolve(expandHomePath(override)), 'skills'),
    source,
    rootLabel,
  }
}

/** User-level skill roots follow the same home resolution as DSH itself. */
function defaultUserRoots() {
  return [
    userHomeRoot('DSH_HOME', join(homedir(), '.dsh'), 'user-dsh', '.dsh/skills', '用户技能 · .dsh'),
    userHomeRoot('DSH_AGENTS_HOME', join(homedir(), '.agents'), 'user-agents', '.agents/skills', '用户技能 · .agents'),
  ]
}

/**
 * User-level roots are enabled by default. Tests can pass an explicit
 * `userRoots` array (including an empty one) for deterministic filesystem data.
 */
function resolveUserRoots(config) {
  if (!config || !Object.hasOwn(config, 'userRoots')) return defaultUserRoots()
  if (!Array.isArray(config.userRoots)) return []
  const roots = []
  const seen = new Set()
  for (const item of config.userRoots) {
    if (!item || typeof item !== 'object') continue
    const id = typeof item.id === 'string' ? item.id.trim() : ''
    const rawDir = typeof item.skillsDir === 'string' ? item.skillsDir : item.path
    if (id === '' || typeof rawDir !== 'string' || rawDir.trim() === '' || seen.has(id)) continue
    seen.add(id)
    const source = item.source === 'user-agents' || (item.source === undefined && (id === 'user:agents' || id === 'user-agents'))
      ? 'user-agents'
      : 'user-dsh'
    const rootLabel = typeof item.rootLabel === 'string' && item.rootLabel.trim() !== ''
      ? item.rootLabel.trim()
      : source === 'user-agents' ? '.agents/skills' : '.dsh/skills'
    const title = typeof item.title === 'string' && item.title.trim() !== ''
      ? item.title.trim()
      : `用户技能 · ${rootLabel}`
    roots.push({ id, title, skillsDir: resolve(expandHomePath(rawDir)), source, rootLabel })
  }
  return roots
}

export function apply(ctx, config = {}) {
  const logger = ctx.logger
  const profile = typeof ctx.get === 'function' ? ctx.get('profileContext') : undefined
  const settingsFile = typeof profile?.dir === 'string' && profile.dir !== '' ? settingsFileFor(profile.dir) : null
  const translationsFile = typeof profile?.dir === 'string' && profile.dir !== '' ? translationFileFor(profile.dir) : null
  const userRoots = resolveUserRoots(config)
  const translationOptions = {}
  if (typeof config.translationFetch === 'function') translationOptions.fetchImpl = config.translationFetch
  if (typeof config.translationEndpoint === 'string' && config.translationEndpoint !== '') translationOptions.endpoint = config.translationEndpoint
  if (Number.isFinite(config.translationTimeoutMs) && config.translationTimeoutMs > 0) translationOptions.timeoutMs = config.translationTimeoutMs
  let store = emptySettings()
  let settingsLoaded = false
  let settingsLoadPromise = null
  let translationCache = emptyTranslationCache()
  let translationCachePersisted = false
  let translationsLoaded = false
  let translationsLoadPromise = null

  async function ensureLoaded() {
    if (settingsLoaded) return
    if (!settingsLoadPromise) {
      settingsLoadPromise = (async () => {
        if (settingsFile) {
          try {
            const { settings, recovered } = await loadSettings(settingsFile)
            store = settings
            if (recovered) logger?.warn?.(`[${PLUGIN_ID}] 设置文件损坏，已备份并重置为空设置。`)
          } catch (error) {
            logger?.warn?.(`[${PLUGIN_ID}] 读取技能设置失败：${error?.message ?? error}`)
          }
        }
        settingsLoaded = true
      })()
    }
    await settingsLoadPromise
  }

  async function persist(next) {
    if (!settingsFile) {
      throw new HttpError(503, 'SETTINGS_UNAVAILABLE', '无法定位 DSH 配置目录，备注和工作区分配暂时无法保存。')
    }
    try {
      await saveSettings(settingsFile, next)
    } catch (error) {
      logger?.warn?.(`[${PLUGIN_ID}] 保存技能设置失败：${error?.stack ?? error}`)
      throw new HttpError(500, 'SETTINGS_SAVE_FAILED', '保存技能设置失败，请检查磁盘空间和文件权限。')
    }
    store = next
  }

  async function ensureTranslationsLoaded() {
    if (translationsLoaded) return
    if (!translationsLoadPromise) {
      translationsLoadPromise = (async () => {
        if (translationsFile) {
          try {
            const { cache, recovered } = await loadTranslationCache(translationsFile)
            translationCache = cache
            translationCachePersisted = Object.keys(cache.entries).length > 0
            if (recovered) logger?.warn?.(`[${PLUGIN_ID}] 译文缓存损坏，已备份并重置。`)
          } catch (error) {
            logger?.warn?.(`[${PLUGIN_ID}] 读取译文缓存失败：${error?.message ?? error}`)
          }
        }
        translationsLoaded = true
      })()
    }
    await translationsLoadPromise
  }

  function registryWorkspaces() {
    const listed = workspaceRegistry().list()
    return Array.isArray(listed) ? listed : []
  }

  function workspaceRegistry() {
    const registry = typeof ctx.get === 'function' ? ctx.get('workspaceRegistry') : undefined
    if (!registry || typeof registry.list !== 'function') {
      throw new HttpError(503, 'WORKSPACE_REGISTRY_UNAVAILABLE', '工作区列表服务当前不可用。')
    }
    return registry
  }

  function warn(message, error) {
    logger?.warn?.(`[${PLUGIN_ID}] ${message}: ${error?.message ?? error}`)
  }

  /** Scan managed project and user-level skill roots; return valid, loadable entries. */
  async function collectProviderEntries() {
    const registry = typeof ctx.get === 'function' ? ctx.get('workspaceRegistry') : undefined
    if (!registry || typeof registry.list !== 'function') return []
    let workspaces = []
    try {
      const listed = registry.list()
      workspaces = Array.isArray(listed) ? listed : []
    } catch (error) {
      warn('读取工作区失败', error)
      return []
    }
    const entries = []
    for (const workspace of workspaces) {
      try {
        const info = await inspectWorkspace({ id: workspace.id, path: workspace.path })
        for (const skill of info.skills) {
          if (!skill.valid || !skill.name) continue
          entries.push({
            workspace: { id: workspace.id, title: workspace.title, path: workspace.path },
            skill,
            skillsDir: info.skillsDir,
            filePath: filePathOf(info.skillsDir, skill),
            baseDir: baseDirOf(info.skillsDir, skill),
            key: skillKey(workspace.id, skill.entry),
            userLevel: false,
            source: PROVIDER_SOURCE,
          })
        }
      } catch (error) {
        warn(`扫描工作区「${workspace.title ?? workspace.id}」失败`, error)
      }
    }
    for (const root of userRoots) {
      try {
        const info = await listSkillsDir(root.skillsDir)
        for (const skill of info.skills) {
          if (!skill.valid || !skill.name) continue
          entries.push({
            workspace: { id: root.id, title: root.title, path: root.skillsDir },
            skill,
            skillsDir: info.skillsDir,
            filePath: filePathOf(info.skillsDir, skill),
            baseDir: baseDirOf(info.skillsDir, skill),
            key: skillKey(root.id, skill.entry),
            userLevel: true,
            source: root.source,
          })
        }
      } catch (error) {
        warn(`扫描用户技能目录「${root.skillsDir}」失败`, error)
      }
    }
    return keepCanonicalEntries(entries)
  }

  function makeCandidate(entry, enabled) {
    const { skill } = entry
    return {
      name: skill.name,
      description: skill.description,
      ...(skill.whenToUse ? { whenToUse: skill.whenToUse } : {}),
      invocation: enabled
        ? { ...(skill.invocation ?? { modelInvocable: true, userInvocable: true }) }
        : { modelInvocable: false, userInvocable: false },
      source: entry.source ?? PROVIDER_SOURCE,
      provider: PROVIDER_NAME,
      rank: PROVIDER_RANK,
      locator: {
        disabled: !enabled,
        workspaceId: entry.workspace.id,
        entry: skill.entry,
        filePath: entry.filePath,
      },
      resourceBase: { kind: 'directory', path: entry.baseDir },
      path: entry.filePath,
    }
  }

  /**
   * Skill provider for DSH. Managed project skills are surfaced only when the
   * current conversation's workspace is assigned to them (or they are global).
   * User-level skills default to every workspace and can be narrowed in the
   * same panel. Precedence is project enabled > project disabled shadow >
   * user enabled > user disabled shadow, so turning a project skill off still
   * hides a same-name native fallback while untouched user skills keep working.
   */
  async function providerList(options = {}) {
    await ensureLoaded()
    options?.signal?.throwIfAborted?.()
    // Workspace skills live on this machine's filesystem. A lookup against a
    // remote execution host must keep using that host's own providers.
    if (typeof options?.host === 'string' && options.host !== '') return []
    const entries = await collectProviderEntries()
    options?.signal?.throwIfAborted?.()
    const cwd = typeof options?.cwd === 'string' && options.cwd !== '' ? options.cwd : undefined
    let currentWorkspaceId
    if (cwd) {
      try {
        currentWorkspaceId = workspaceIdForCwd(registryWorkspaces(), cwd)
      } catch {
        currentWorkspaceId = undefined
      }
    }
    const hasScope = options?.scope !== undefined && options?.scope !== null
    const projectEnabled = new Map()
    const projectShadows = new Map()
    const userEnabled = new Map()
    const userShadows = new Map()
    for (const entry of entries) {
      const setting = getSetting(store, entry.key)
      const name = entry.skill.name
      if (entry.userLevel) {
        let enabled
        if (!hasScope || setting.global === true) enabled = true
        else if (Array.isArray(setting.workspaces)) {
          enabled = currentWorkspaceId !== undefined && setting.workspaces.includes(currentWorkspaceId)
        } else enabled = true
        const bucket = enabled ? userEnabled : userShadows
        if (!bucket.has(name)) bucket.set(name, makeCandidate(entry, enabled))
        continue
      }
      // Normally the registered workspace containing cwd is authoritative.
      // The path fallback keeps lookups working if the registry is mid-change.
      const inWorkspace = currentWorkspaceId !== undefined
        ? currentWorkspaceId === entry.workspace.id
        : cwd !== undefined && isPathWithin(entry.workspace.path, cwd)
      const enabled = !hasScope || isEnabledForWorkspace(setting, { workspaceId: currentWorkspaceId, isInWorkspace: inWorkspace })
      if (enabled) {
        if (!projectEnabled.has(name)) projectEnabled.set(name, makeCandidate(entry, true))
      } else if (inWorkspace && !projectShadows.has(name)) {
        projectShadows.set(name, makeCandidate(entry, false))
      }
    }
    const names = new Set([...projectEnabled.keys(), ...projectShadows.keys(), ...userEnabled.keys(), ...userShadows.keys()])
    const candidates = []
    for (const name of names) {
      if (projectEnabled.has(name)) candidates.push(projectEnabled.get(name))
      else if (projectShadows.has(name)) candidates.push(projectShadows.get(name))
      else if (userEnabled.has(name)) candidates.push(userEnabled.get(name))
      else if (userShadows.has(name)) candidates.push(userShadows.get(name))
    }
    return candidates.sort((left, right) => left.name.localeCompare(right.name))
  }

  async function providerGet(candidate, options = {}) {
    if (!candidate || candidate.locator?.disabled === true) return undefined
    const locator = candidate.locator
    if (!locator || typeof locator.filePath !== 'string') return undefined
    options?.signal?.throwIfAborted?.()
    try {
      const text = await readFile(locator.filePath, 'utf8')
      const parsed = parseSkillDocument(text)
      if (!parsed || parsed.name !== candidate.name) return undefined
      return {
        name: parsed.name,
        description: parsed.description,
        ...(parsed.whenToUse ? { whenToUse: parsed.whenToUse } : {}),
        invocation: parsed.invocation,
        source: candidate.source ?? PROVIDER_SOURCE,
        provider: PROVIDER_NAME,
        resourceBase: candidate.resourceBase,
        path: locator.filePath,
        content: parsed.content,
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') warn(`读取技能「${candidate.name}」失败`, error)
      return undefined
    }
  }

  // Register the real provider and borrow the registry's control.invalidate()
  // so settings/moves take effect immediately instead of waiting for a rescan.
  let invalidateSkills
  function invalidateSkillCache() {
    try {
      invalidateSkills?.()
    } catch (error) {
      // Cache invalidation is best effort; the persisted state is authoritative.
      logger?.warn?.(`[${PLUGIN_ID}] skill cache invalidation failed: ${error?.message ?? error}`)
    }
  }
  try {
    if (typeof ctx.inject === 'function') {
      ctx.inject(['skills'], (skillsCtx) => {
        const skills = (typeof skillsCtx.get === 'function' ? skillsCtx.get('skills') : undefined) ?? skillsCtx.skills
        if (!skills || typeof skills.registerProvider !== 'function') return
        try {
          skills.registerProvider((control) => {
            invalidateSkills = () => {
              if (control?.signal?.aborted) return
              if (typeof control?.invalidate === 'function') control.invalidate()
            }
            return { name: PROVIDER_NAME, list: providerList, get: providerGet }
          })
        } catch (error) {
          warn('注册技能提供器失败', error)
        }
      })
    }
  } catch (error) {
    warn('技能提供器不可用', error)
  }

  function skillViews(items, userItems = []) {
    const skills = []
    function addSkills(workspace, userLevel) {
      for (const skill of workspace.skills ?? []) {
        const key = skillKey(workspace.id, skill.entry)
        const setting = getSetting(store, key)
        const description = typeof skill.description === 'string' ? skill.description : ''
        const translatedDescription = getCachedTranslation(translationCache, description)
        const effectiveWorkspaceIds = []
        if (skill.valid) {
          for (const candidate of items) {
            const inWorkspace = userLevel || candidate.id === workspace.id
            if (isEnabledForWorkspace(setting, { workspaceId: candidate.id, isInWorkspace: inWorkspace })) {
              effectiveWorkspaceIds.push(candidate.id)
            }
          }
        }
        skills.push({
          id: key,
          workspaceId: workspace.id,
          workspaceTitle: workspace.title,
          workspacePath: workspace.path,
          userLevel,
          rootLabel: userLevel ? workspace.rootLabel : '.dsh/skills',
          entry: skill.entry,
          kind: skill.kind,
          name: skill.name,
          declaredName: skill.declaredName,
          description,
          descriptionTranslation: translatedDescription
            ? { text: translatedDescription, targetLanguage: TRANSLATION_TARGET }
            : null,
          translationNeeded: needsChineseTranslation(description),
          whenToUse: skill.whenToUse ?? '',
          valid: skill.valid,
          issues: skill.issues ?? [],
          sizeBytes: skill.sizeBytes ?? 0,
          fileCount: skill.fileCount ?? 0,
          updatedAt: skill.updatedAt ?? null,
          note: setting.note,
          global: setting.global,
          workspaces: setting.workspaces,
          effectiveWorkspaceIds,
          enabledCount: effectiveWorkspaceIds.length,
          defaultAll: userLevel && setting.global !== true && setting.workspaces === null,
        })
      }
    }
    for (const workspace of items) addSkills(workspace, false)
    for (const workspace of userItems) addSkills(workspace, true)
    return skills
  }

  async function collectUserItems() {
    return Promise.all(
      userRoots.map(async (root) => {
        const base = { id: root.id, title: root.title, path: root.skillsDir, rootLabel: root.rootLabel }
        try {
          const info = await listSkillsDir(root.skillsDir)
          return { ...base, ...info }
        } catch (error) {
          warn(`扫描用户技能目录「${root.skillsDir}」失败`, error)
          return { ...base, skillsDir: root.skillsDir, skillsDirExists: false, skills: [], error: '读取用户技能目录失败。' }
        }
      }),
    )
  }

  function canonicalizeScans(items, userItems) {
    const canonicalByUser = new Map()
    for (const workspace of userItems) {
      for (const skill of workspace.skills ?? []) {
        const identity = duplicateIdentity(skill)
        if (!identity || canonicalByUser.has(identity)) continue
        canonicalByUser.set(identity, {
          workspaceId: workspace.id,
          entry: skill.entry,
          key: skillKey(workspace.id, skill.entry),
        })
      }
    }
    if (canonicalByUser.size === 0) return { items, userItems, duplicateNotes: [] }

    const duplicateNotes = []
    const projectItems = items.map((workspace) => {
      const kept = []
      for (const skill of workspace.skills ?? []) {
        const identity = duplicateIdentity(skill)
        const canonical = identity ? canonicalByUser.get(identity) : undefined
        if (canonical) {
          duplicateNotes.push({ key: skillKey(workspace.id, skill.entry), canonicalKey: canonical.key })
        } else {
          kept.push(skill)
        }
      }
      return { ...workspace, skills: kept }
    })
    const rootItems = userItems.map((workspace) => {
      const kept = []
      for (const skill of workspace.skills ?? []) {
        const identity = duplicateIdentity(skill)
        const canonical = identity ? canonicalByUser.get(identity) : undefined
        if (canonical && (workspace.id !== canonical.workspaceId || skill.entry !== canonical.entry)) {
          duplicateNotes.push({ key: skillKey(workspace.id, skill.entry), canonicalKey: canonical.key })
        } else {
          kept.push(skill)
        }
      }
      return { ...workspace, skills: kept }
    })
    return { items: projectItems, userItems: rootItems, duplicateNotes }
  }

  /** Preserve a note written on a now-hidden exact copy on the canonical card. */
  async function migrateDuplicateNotes(duplicateNotes) {
    if (!settingsFile || duplicateNotes.length === 0) return
    let next = store
    let changed = false
    const filled = new Set()
    for (const { key, canonicalKey } of duplicateNotes) {
      if (filled.has(canonicalKey) || getSetting(next, canonicalKey).note !== '') continue
      const note = getSetting(next, key).note
      if (note === '') continue
      next = updateSetting(next, canonicalKey, { note })
      filled.add(canonicalKey)
      changed = true
    }
    if (!changed) return
    try {
      await persist(next)
      logger?.info?.(`[${PLUGIN_ID}] 已将相同副本的备注合并到用户级技能。`)
    } catch (error) {
      // A read-only settings location must not prevent the skill list from loading.
      warn('合并相同技能副本的备注失败', error)
    }
  }

  async function buildSnapshot() {
    await ensureLoaded()
    await ensureTranslationsLoaded()
    const workspaces = registryWorkspaces()
    const [items, userItems] = await Promise.all([
      Promise.all(
        workspaces.map(async (workspace) => {
          const base = { id: workspace.id, title: workspace.title, path: workspace.path }
          try {
            const info = await inspectWorkspace(base)
            return { ...base, ...info }
          } catch (error) {
            return {
              ...base,
              skillsDir: skillsDirOf(base.path),
              skillsDirExists: false,
              skills: [],
              error: error instanceof HttpError ? error.message : '读取技能目录失败。',
            }
          }
        }),
      ),
      collectUserItems(),
    ])
    const scans = canonicalizeScans(items, userItems)
    await migrateDuplicateNotes(scans.duplicateNotes)
    const skills = skillViews(scans.items, scans.userItems)
    return {
      ok: true,
      version: 3,
      generatedAt: new Date().toISOString(),
      revision: store.revision,
      settingsAvailable: Boolean(settingsFile),
      workspaces: scans.items,
      skills,
      totals: {
        workspaces: items.length,
        skills: skills.length,
        validSkills: skills.filter((skill) => skill.valid).length,
        globals: skills.filter((skill) => skill.global).length,
      },
    }
  }

  let queueTail = Promise.resolve()
  function enqueue(task) {
    const run = queueTail.then(task, task)
    queueTail = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  let translationTail = Promise.resolve()
  function enqueueTranslation(task) {
    const run = translationTail.then(task, task)
    translationTail = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  function getSnapshot() {
    return enqueue(buildSnapshot)
  }

  async function translateSkill(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new HttpError(400, 'BAD_REQUEST', '请求体必须是 JSON 对象。')
    }
    const { id } = body
    if (typeof id !== 'string' || id.length === 0 || id.length > 1024) {
      throw new HttpError(400, 'BAD_REQUEST', '缺少要翻译的技能 id。')
    }
    const snapshot = await getSnapshot()
    const skill = snapshot.skills.find((item) => item.id === id)
    if (!skill) throw new HttpError(404, 'NOT_FOUND', '该技能已不存在，可能已被移动或删除。')
    const description = typeof skill.description === 'string' ? skill.description : ''
    if (!needsChineseTranslation(description)) {
      throw new HttpError(400, 'NOTHING_TO_TRANSLATE', '这个技能没有需要翻译的英文描述。')
    }
    await ensureTranslationsLoaded()

    return enqueueTranslation(async () => {
      const cached = getCachedTranslation(translationCache, description)
      if (cached) {
        let cacheSaved = translationCachePersisted
        if (translationsFile && !cacheSaved) {
          try {
            await saveTranslationCache(translationsFile, translationCache)
            translationCachePersisted = true
            cacheSaved = true
          } catch (error) {
            warn('保存译文缓存失败', error)
          }
        }
        return {
          ok: true,
          id,
          translation: { text: cached, targetLanguage: TRANSLATION_TARGET },
          cached: true,
          cacheSaved,
        }
      }

      let text
      try {
        text = await translateDescriptionText(description, translationOptions)
      } catch (error) {
        if (error instanceof TranslationError) {
          const mapped = TRANSLATION_ERRORS[error.code]
          if (mapped) throw new HttpError(mapped.status, mapped.code, mapped.message)
          throw new HttpError(502, 'TRANSLATION_FAILED', '翻译服务暂时不可用，请稍后重试。')
        }
        warn('翻译技能描述失败', error)
        throw new HttpError(502, 'TRANSLATION_FAILED', '翻译服务暂时不可用，请稍后重试。')
      }

      const next = putTranslation(translationCache, description, text)
      if (next === translationCache) {
        throw new HttpError(502, 'TRANSLATION_INVALID_RESPONSE', '翻译服务返回了无法识别的内容。')
      }
      translationCache = next
      let cacheSaved = false
      if (translationsFile) {
        try {
          await saveTranslationCache(translationsFile, next)
          translationCachePersisted = true
          cacheSaved = true
        } catch (error) {
          translationCachePersisted = false
          warn('保存译文缓存失败', error)
        }
      }
      return {
        ok: true,
        id,
        translation: { text, targetLanguage: TRANSLATION_TARGET },
        cached: false,
        cacheSaved,
      }
    })
  }

  async function move(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new HttpError(400, 'BAD_REQUEST', '请求体必须是 JSON 对象。')
    }
    const { fromWorkspaceId, toWorkspaceId, entry } = body
    if (
      typeof fromWorkspaceId !== 'string' ||
      fromWorkspaceId.length === 0 ||
      typeof toWorkspaceId !== 'string' ||
      toWorkspaceId.length === 0 ||
      typeof entry !== 'string' ||
      entry.length === 0
    ) {
      throw new HttpError(400, 'BAD_REQUEST', '缺少 fromWorkspaceId、toWorkspaceId 或 entry。')
    }
    if (fromWorkspaceId === toWorkspaceId) {
      throw new HttpError(400, 'SAME_WORKSPACE', '源工作区和目标工作区相同。')
    }
    const workspaces = registryWorkspaces()
    const from = workspaces.find((workspace) => workspace.id === fromWorkspaceId)
    const to = workspaces.find((workspace) => workspace.id === toWorkspaceId)
    if (!from || !to) {
      throw new HttpError(404, 'UNKNOWN_WORKSPACE', '找不到指定的工作区，可能已被移除。')
    }

    return enqueue(async () => {
      await ensureLoaded()
      const fromInfo = await inspectWorkspace({ id: from.id, path: from.path })
      if (fromInfo.workspaceExists === false) {
        throw new HttpError(404, 'SOURCE_MISSING', '源工作区的目录不存在。')
      }
      const sourceSkill = fromInfo.skills.find((skill) => skill.entry === entry)
      if (!sourceSkill) {
        throw new HttpError(404, 'NOT_FOUND', '该工作区中不存在这个技能，可能已被移动或删除。')
      }
      const toInfo = await inspectWorkspace({ id: to.id, path: to.path })
      if (toInfo.workspaceExists === false) {
        throw new HttpError(409, 'TARGET_MISSING', '目标工作区的目录不存在，请先确认该工作区路径。')
      }
      const conflict = toInfo.skills.find((skill) => skill.entry === entry || skill.name === sourceSkill.name)
      if (conflict) {
        const message =
          conflict.entry === entry
            ? `目标工作区已存在同名条目「${entry}」。`
            : `目标工作区已有名为「${sourceSkill.name}」的技能（${conflict.entry}），移动后会重名。`
        throw new HttpError(409, conflict.entry === entry ? 'NAME_CONFLICT' : 'SKILL_NAME_CONFLICT', message)
      }
      // Moving a default (workspace-scoped) skill changes which workspace it
      // enters. Check that the migrated assignment will not collide with
      // another enabled skill carrying the same name before touching the disk.
      if (sourceSkill.valid) {
        const sourceKey = skillKey(from.id, entry)
        const entries = await collectProviderEntries()
        const assignmentConflict = findAssignmentConflict({
          targetWorkspace: to,
          targetEntry: entry,
          targetSkill: sourceSkill,
          nextSetting: getSetting(store, sourceKey),
          entries,
          excludeKeys: new Set([sourceKey, skillKey(to.id, entry)]),
        })
        if (assignmentConflict) throw new HttpError(409, 'SKILL_CONFLICT', assignmentConflict)
      }

      const result = await moveSkill({ fromPath: from.path, toPath: to.path, entry })
      let settingsWarning = null
      const migration = moveSetting(store, skillKey(from.id, entry), skillKey(to.id, entry))
      if (migration.changed) {
        if (settingsFile) {
          try {
            await saveSettings(settingsFile, migration.settings)
            store = migration.settings
          } catch (error) {
            warn('迁移技能设置失败', error)
            settingsWarning = '技能已移动，但它的备注和工作区分配未能保存。'
          }
        } else {
          store = migration.settings
        }
      }
      invalidateSkillCache()
      const state = await buildSnapshot()
      return {
        ok: true,
        moved: {
          entry: sourceSkill.entry,
          name: sourceSkill.name,
          kind: sourceSkill.kind,
          crossDevice: result.crossDevice,
        },
        ...(settingsWarning ? { settingsWarning } : {}),
        state,
      }
    })
  }

  function conflictMessage(skill, other) {
    return `「${skill.name}」已在工作区「${other.workspace.title ?? other.workspace.id}」中启用；同一工作区不能同时启用两个同名技能。`
  }

  /** Workspaces in which an existing skill can be active. */
  function activeWorkspaceIds(entry, setting) {
    if (Array.isArray(setting.workspaces)) return new Set(setting.workspaces)
    return new Set([entry.workspace.id])
  }

  /**
   * Check same-name collisions for the proposed assignment. Global enables
   * are also checked against other skills that could become active locally
   * (their workspace default or non-empty explicit assignment).
   */
  function findAssignmentConflict({
    targetWorkspace,
    targetEntry,
    targetSkill,
    nextSetting,
    entries,
    excludeKeys,
  }) {
    const targetKey = skillKey(targetWorkspace.id, targetEntry)
    const excluded = excludeKeys instanceof Set ? excludeKeys : new Set([targetKey])
    const others = entries.filter((entry) => !entry.userLevel && !excluded.has(entry.key) && entry.skill.name === targetSkill.name)
    if (others.length === 0) return null

    if (nextSetting.global === true) {
      for (const other of others) {
        const setting = getSetting(store, other.key)
        const couldBeActive = setting.global === true
          || (Array.isArray(setting.workspaces) ? setting.workspaces.length > 0 : true)
        if (couldBeActive) return conflictMessage(targetSkill, other)
      }
      return null
    }

    const targetIds = Array.isArray(nextSetting.workspaces)
      ? new Set(nextSetting.workspaces)
      : new Set([targetWorkspace.id])
    if (targetIds.size === 0) return null

    for (const other of others) {
      const setting = getSetting(store, other.key)
      if (setting.global === true) return conflictMessage(targetSkill, other)
      for (const id of activeWorkspaceIds(other, setting)) {
        if (targetIds.has(id)) return conflictMessage(targetSkill, other)
      }
    }
    return null
  }

  async function updateSkill(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new HttpError(400, 'BAD_REQUEST', '请求体必须是 JSON 对象。')
    }
    const { workspaceId, entry } = body
    if (typeof workspaceId !== 'string' || workspaceId.length === 0 || typeof entry !== 'string' || entry.length === 0) {
      throw new HttpError(400, 'BAD_REQUEST', '缺少 workspaceId 或 entry。')
    }
    const hasNote = Object.hasOwn(body, 'note')
    const hasGlobal = Object.hasOwn(body, 'global')
    const hasWorkspaces = Object.hasOwn(body, 'workspaces')
    if (!hasNote && !hasGlobal && !hasWorkspaces) {
      throw new HttpError(400, 'BAD_REQUEST', '至少需要提供 note、global 或 workspaces 中的一项。')
    }
    // Validate scalar payloads before touching the serialized queue.
    const patch = {}
    if (hasNote) patch.note = sanitizeNote(body.note)
    if (hasGlobal) patch.global = sanitizeGlobal(body.global)
    if (hasWorkspaces) patch.workspaces = sanitizeWorkspaces(body.workspaces)

    const workspaces = registryWorkspaces()
    const workspace = workspaces.find((item) => item.id === workspaceId)
    const userRoot = workspace ? undefined : userRoots.find((item) => item.id === workspaceId)
    if (!workspace && !userRoot) throw new HttpError(404, 'UNKNOWN_WORKSPACE', '找不到指定的工作区，可能已被移除。')
    if (Array.isArray(patch.workspaces)) {
      const known = new Set(workspaces.map((item) => item.id))
      if (patch.workspaces.some((id) => !known.has(id))) {
        throw new HttpError(404, 'UNKNOWN_WORKSPACE', '要分配的工作区不存在，可能已被移除。')
      }
    }

    return enqueue(async () => {
      await ensureLoaded()
      let skill
      if (userRoot) {
        const info = await listSkillsDir(userRoot.skillsDir)
        skill = info.skills.find((item) => item.entry === entry)
      } else {
        const info = await inspectWorkspace({ id: workspace.id, path: workspace.path })
        if (info.workspaceExists === false) {
          throw new HttpError(404, 'SOURCE_MISSING', '该工作区的目录不存在。')
        }
        skill = info.skills.find((item) => item.entry === entry)
      }
      if (!skill) throw new HttpError(404, 'NOT_FOUND', '该工作区中不存在这个技能，可能已被移动或删除。')
      const key = skillKey(userRoot ? userRoot.id : workspace.id, entry)
      const current = getSetting(store, key)
      const nextSetting = {
        note: hasNote ? patch.note : current.note,
        global: hasGlobal ? patch.global : current.global,
        workspaces: hasWorkspaces ? patch.workspaces : current.workspaces,
      }

      if (hasGlobal || hasWorkspaces) {
        const enablingExplicitly = nextSetting.global === true
          || (Array.isArray(nextSetting.workspaces) && nextSetting.workspaces.length > 0)
        if (!skill.valid && enablingExplicitly) {
          throw new HttpError(409, 'SKILL_INVALID', '该技能的元数据无效，修复前不能启用到工作区。')
        }
        if (skill.valid && !userRoot) {
          const entries = await collectProviderEntries()
          const assignmentConflict = findAssignmentConflict({
            targetWorkspace: workspace,
            targetEntry: entry,
            targetSkill: skill,
            nextSetting,
            entries,
          })
          if (assignmentConflict) throw new HttpError(409, 'SKILL_CONFLICT', assignmentConflict)
        }
      }

      const next = updateSetting(store, key, patch)
      await persist(next)
      if (hasGlobal || hasWorkspaces) invalidateSkillCache()
      const state = await buildSnapshot()
      return { ok: true, state }
    })
  }

  const handler = async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const path = url.pathname.startsWith(ROUTE) ? url.pathname.slice(ROUTE.length) || '/' : '/'
      if (path === '/state') {
        if (req.method !== 'GET') {
          sendJson(res, 405, { ok: false, code: 'METHOD_NOT_ALLOWED', message: '该接口仅支持 GET 请求。' }, { allow: 'GET' })
          return
        }
        sendJson(res, 200, await getSnapshot())
        return
      }
      if (path === '/move' || path === '/update' || path === '/translate') {
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, code: 'METHOD_NOT_ALLOWED', message: '该接口仅支持 POST 请求。' }, { allow: 'POST' })
          return
        }
        const contentType = String(req.headers['content-type'] ?? '').toLowerCase()
        if (!contentType.startsWith('application/json')) {
          throw new HttpError(415, 'JSON_REQUIRED', '请求必须使用 application/json。')
        }
        const body = await readJsonBody(req)
        const result = path === '/move'
          ? await move(body)
          : path === '/update'
            ? await updateSkill(body)
            : await translateSkill(body)
        sendJson(res, 200, result)
        return
      }
      sendJson(res, 404, { ok: false, code: 'ROUTE_NOT_FOUND', message: '接口不存在。' })
    } catch (error) {
      if (error instanceof HttpError) {
        sendJson(res, error.status, { ok: false, code: error.code, message: error.message })
        return
      }
      ctx.logger?.warn?.(`[${PLUGIN_ID}] request failed: ${error?.stack ?? error}`)
      sendJson(res, 500, { ok: false, code: 'INTERNAL_ERROR', message: '服务器内部错误。' })
    }
  }

  const dispose = ctx.webServer.register({ kind: 'prefix', path: ROUTE, handler })
  ctx.effect(() => dispose, `${PLUGIN_ID}: http routes`)

  return { getSnapshot, move, updateSkill, translateSkill }
}
