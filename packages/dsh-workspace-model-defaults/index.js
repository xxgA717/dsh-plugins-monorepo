/**
 * dsh-workspace-model-defaults — host half.
 *
 * Stores per-workspace overrides beside the active DSH profile, exposes a
 * small same-origin JSON API for the Settings page, and pins a saved selection
 * on brand-new top-level Sessions before their first model request.
 */
import { join } from 'node:path'
import {
  HttpError, ROUTE, emptyState, hasExplicitModelSelection, isEligibleSession,
  isReusableBlankSession, isSelectionAvailable, loadState, sameSelection, saveState, validateSelection,
} from './lib.js'

export const name = 'dsh-workspace-model-defaults'
export const inject = ['webServer']

const MAX_BODY_BYTES = 64 * 1024

function sendJson(res, status, payload) {
  if (res.headersSent) return
  const body = JSON.stringify(payload)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.setHeader('x-content-type-options', 'nosniff')
  res.setHeader('content-length', Buffer.byteLength(body))
  res.end(body)
}

async function readBody(req) {
  const type = String(req.headers?.['content-type'] ?? '').toLowerCase()
  if (!type.startsWith('application/json')) {
    throw new HttpError(415, 'JSON_REQUIRED', '请求体应使用 application/json。')
  }
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += bytes.length
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'BODY_TOO_LARGE', '请求体过大。')
    chunks.push(bytes)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new HttpError(400, 'INVALID_JSON', '请求体不是有效的 JSON。')
  }
}

function snapshotOf(state, catalog, registry, defaults) {
  return {
    version: state.version,
    revision: state.revision,
    workspaces: registry.list().map(workspace => ({
      id: workspace.id,
      title: workspace.title,
      path: workspace.path,
    })),
    overrides: state.workspaces,
    catalog,
    // Read the real saved default through the host service. `catalog.default`
    // is the deployment fallback, not necessarily the user's current choice.
    globalSelection: defaults.currentSelection(),
  }
}

/**
 * Cordis entry point. `ctx.effect` owns both registrations so disabling or
 * hot-reloading this plugin removes the route and Session listener cleanly.
 */
export function apply(ctx) {
  const logger = ctx.logger ?? {}
  const logInfo = typeof logger.info === 'function' ? logger.info.bind(logger) : () => {}
  const logWarn = typeof logger.warn === 'function' ? logger.warn.bind(logger) : () => {}
  const profile = ctx.get('profileContext') ?? ctx.profileContext
  const stateFile = profile?.dir
    ? join(profile.dir, 'plugin-data', name, 'state.json')
    : null
  if (!stateFile) logWarn('[workspace-models] profileContext unavailable; settings endpoints will report unavailable')

  // All reads and writes of the state file are serialized. A failed operation
  // never poisons the queue for the next save.
  let queue = Promise.resolve()
  function serialized(task) {
    const run = queue.then(task, task)
    queue = run.then(() => undefined, () => undefined)
    return run
  }

  function requireStateFile() {
    if (!stateFile) throw new HttpError(503, 'PROFILE_UNAVAILABLE', '当前运行环境没有可用的 DSH 配置目录。')
    return stateFile
  }

  async function services() {
    const registry = ctx.get('workspaceRegistry')
    const models = ctx.get('modelController')
    const defaults = ctx.get('agentDefaultModel')
    if (!registry || typeof registry.list !== 'function') {
      throw new HttpError(503, 'WORKSPACES_UNAVAILABLE', '工作区服务尚未就绪，请稍后刷新。')
    }
    if (!models || typeof models.catalog !== 'function') {
      throw new HttpError(503, 'MODELS_UNAVAILABLE', '模型目录尚未就绪，请稍后刷新。')
    }
    if (!defaults || typeof defaults.currentSelection !== 'function' || typeof defaults.saveSelection !== 'function') {
      throw new HttpError(503, 'DEFAULTS_UNAVAILABLE', '全局默认模型服务尚未就绪，请稍后刷新。')
    }
    return { registry, models, defaults }
  }

  async function getSnapshot() {
    const file = requireStateFile()
    return serialized(async () => {
      const { registry, models, defaults } = await services()
      const [state, catalog] = await Promise.all([loadState(file), models.catalog()])
      return snapshotOf(state, catalog, registry, defaults)
    })
  }

  async function changeGlobal(body) {
    const file = requireStateFile()
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      throw new HttpError(400, 'INVALID_REQUEST', '请求体应为对象。')
    }
    if (!Object.hasOwn(body, 'selection')) {
      throw new HttpError(400, 'INVALID_SELECTION', '缺少 selection 字段。')
    }
    if (body.selection === null) {
      throw new HttpError(400, 'INVALID_SELECTION', '全局默认必须保留一个模型。')
    }
    return serialized(async () => {
      const { registry, models, defaults } = await services()
      const catalog = await models.catalog()
      const next = validateSelection(body.selection, catalog)
      if (sameSelection(defaults.currentSelection(), next)) {
        const state = await loadState(file)
        return snapshotOf(state, catalog, registry, defaults)
      }
      try {
        // The public service validates and persists the host's own config entry.
        // Omitting reasoningEffort deliberately means "follow the model default".
        await defaults.saveSelection(next)
      } catch (error) {
        logWarn('[workspace-models] could not save the global default:', error)
        const detail = error instanceof Error && error.message ? `：${error.message}` : '。'
        throw new HttpError(409, 'GLOBAL_SAVE_FAILED', `全局默认保存失败${detail}`)
      }
      if (!sameSelection(defaults.currentSelection(), next)) {
        throw new HttpError(409, 'GLOBAL_SAVE_FAILED', '全局默认未按所选值生效，请刷新后重试。')
      }
      const state = await loadState(file)
      return snapshotOf(state, catalog, registry, defaults)
    })
  }

  async function changeOverride(body) {
    const file = requireStateFile()
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      throw new HttpError(400, 'INVALID_REQUEST', '请求体应为对象。')
    }
    const { workspaceId, expectedRevision, selection } = body
    if (typeof workspaceId !== 'string' || !workspaceId) {
      throw new HttpError(400, 'INVALID_WORKSPACE', '缺少工作区标识。')
    }
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
      throw new HttpError(400, 'INVALID_REVISION', '缺少有效的设置版本号，请刷新后重试。')
    }
    if (!Object.hasOwn(body, 'selection')) {
      throw new HttpError(400, 'INVALID_SELECTION', '缺少 selection 字段。')
    }
    return serialized(async () => {
      const { registry, models, defaults } = await services()
      const workspace = registry.get(workspaceId)
      if (!workspace) throw new HttpError(404, 'WORKSPACE_NOT_FOUND', '该工作区已不存在，请刷新列表。')
      const state = await loadState(file)
      if (state.revision !== expectedRevision) {
        throw new HttpError(409, 'REVISION_CONFLICT', '工作区设置已在别处更新，请刷新后重新选择。')
      }
      const catalog = await models.catalog()
      const next = validateSelection(selection, catalog)
      const previous = state.workspaces[workspaceId] ?? null
      if (sameSelection(previous, next)) return snapshotOf(state, catalog, registry, defaults)
      if (next === null) delete state.workspaces[workspaceId]
      else state.workspaces[workspaceId] = next
      state.revision += 1
      await saveState(file, state)
      return snapshotOf(state, catalog, registry, defaults)
    })
  }

  const handler = async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (url.pathname === `${ROUTE}/state` && req.method === 'GET') {
        sendJson(res, 200, await getSnapshot())
        return
      }
      if (url.pathname === `${ROUTE}/override` && req.method === 'POST') {
        const body = await readBody(req)
        sendJson(res, 200, await changeOverride(body))
        return
      }
      if (url.pathname === `${ROUTE}/global` && req.method === 'POST') {
        const body = await readBody(req)
        sendJson(res, 200, await changeGlobal(body))
        return
      }
      sendJson(res, 404, { ok: false, code: 'NOT_FOUND', message: '未知的工作区模型接口。' })
    } catch (error) {
      const known = error instanceof HttpError
      if (!known) logWarn('[workspace-models] request failed:', error)
      sendJson(res, known ? error.status : 500, {
        ok: false,
        code: known ? error.code : 'INTERNAL_ERROR',
        message: known ? error.message : '模型默认设置服务发生内部错误，请稍后重试。',
      })
    }
  }
  const dispose = ctx.webServer.register({ kind: 'prefix', path: ROUTE, handler })
  ctx.effect(() => dispose, 'dsh-workspace-model-defaults:http')

  ctx.on('agent/created', async ({ agent, source, signal }) => {
    try {
      if (!stateFile) return
      const header = agent?.session?.header
      const fresh = isEligibleSession(source, header)
      // The desktop's "New Session" button can reuse an empty saved draft,
      // announced as "resume". Treat it as new only while it has no turn.
      const reusedDraft = !fresh && isReusableBlankSession(source, header, agent?.session?.ownEvents?.())
      if (!fresh && !reusedDraft) return
      if (fresh && hasExplicitModelSelection(agent)) return
      const state = await loadState(stateFile)
      if (Object.keys(state.workspaces).length === 0) return
      const registry = ctx.get('workspaceRegistry')
      const models = ctx.get('modelController')
      if (!registry || !models) return
      let workspace
      try {
        workspace = await registry.resolveByPath(header.cwd)
      } catch {
        // The directory vanished between Session creation and this lookup.
        return
      }
      if (!workspace || !Object.hasOwn(state.workspaces, workspace.id)) return
      const saved = state.workspaces[workspace.id]
      const catalog = await models.catalog()
      if (!isSelectionAvailable(saved, catalog)) {
        logWarn(`[workspace-models] ${saved.provider}/${saved.model} is unavailable; Session keeps the global default`)
        return
      }
      if (signal?.aborted) return
      // Do not overwrite a selection made while the catalog was being read.
      if (fresh && hasExplicitModelSelection(agent)) return
      const selection = { ...saved }
      const llm = ctx.get('llm')
      if (llm && typeof llm.resolveCallConfig === 'function') {
        await llm.resolveCallConfig(selection)
      }
      if (signal?.aborted) return
      if (fresh && hasExplicitModelSelection(agent)) return
      agent.model.select(selection)
      const sessions = ctx.get('sessions')
      if (sessions && typeof sessions.flush === 'function') await sessions.flush(agent.session)
      logInfo(`[workspace-models] applied ${saved.provider}/${saved.model} for workspace ${workspace.title}`)
    } catch (error) {
      // A defaults helper must never prevent a Session from starting.
      logWarn('[workspace-models] could not apply workspace default:', error)
    }
  })

  // Returning the small operations surface makes host-side integration tests
  // possible without adding a public Cordis service or mutating `ctx`.
  return { getSnapshot, changeOverride, changeGlobal, stateFile }
}
