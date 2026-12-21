import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'

import { apply } from '../index.js'
import {
  HttpError, emptyState, hasExplicitModelSelection, isEligibleSession, isSelectionAvailable,
  isReusableBlankSession, loadState, saveState, validateSelection,
} from '../lib.js'

const CATALOG = {
  default: { provider: 'deep', model: 'reasoner', reasoningEffort: 'high' },
  routableProviders: ['deep', 'local'],
  groups: [
    {
      id: 'deep', name: 'DeepSeek', models: [
        {
          id: 'reasoner', name: 'DeepSeek Reasoner',
          reasoning: {
            efforts: [
              { id: 'low', name: '低' }, { id: 'medium', name: '中' },
              { id: 'high', name: '高' }, { id: 'off', name: '关闭' },
            ],
            defaultEffort: 'medium',
          },
        },
        { id: 'chat', name: 'DeepSeek Chat' },
      ],
    },
    { id: 'local', name: 'Local', models: [{ id: 'coder', name: 'Local Coder' }] },
  ],
  failures: [],
}

async function freshDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-wsd-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('missing state is a clean installation and saved state round-trips', async t => {
  const dir = await freshDir(t)
  const file = join(dir, 'nested', 'state.json')
  assert.deepEqual(await loadState(file), emptyState())
  const state = emptyState()
  state.revision = 3
  state.workspaces['ws-a'] = { provider: 'deep', model: 'reasoner', reasoningEffort: 'high' }
  await saveState(file, state)
  const loaded = await loadState(file)
  assert.equal(loaded.revision, 3)
  assert.deepEqual(loaded.workspaces['ws-a'], { provider: 'deep', model: 'reasoner', reasoningEffort: 'high' })
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), JSON.parse(JSON.stringify(state)))
})

test('malformed state is rejected instead of being silently overwritten', async t => {
  const dir = await freshDir(t)
  const file = join(dir, 'state.json')
  await writeFile(file, '{ not json', 'utf8')
  await assert.rejects(loadState(file), error => error instanceof HttpError && error.code === 'STATE_CORRUPT')
  await writeFile(file, JSON.stringify({ version: 1, revision: 1.5, workspaces: {} }), 'utf8')
  await assert.rejects(loadState(file), error => error.code === 'STATE_CORRUPT')
  await writeFile(file, '{"version":1,"revision":1,"workspaces":{"__proto__":{"provider":"x","model":"y"}}}', 'utf8')
  await assert.rejects(loadState(file), error => error.code === 'STATE_CORRUPT')
})

test('selection validation checks live model and offered reasoning levels', () => {
  assert.deepEqual(validateSelection({ provider: 'deep', model: 'reasoner' }, CATALOG), { provider: 'deep', model: 'reasoner' })
  assert.deepEqual(validateSelection({ provider: 'deep', model: 'reasoner', reasoningEffort: 'high' }, CATALOG),
    { provider: 'deep', model: 'reasoner', reasoningEffort: 'high' })
  assert.deepEqual(validateSelection({ provider: 'local', model: 'coder' }, CATALOG), { provider: 'local', model: 'coder' })
  assert.equal(validateSelection(null, CATALOG), null)
  assert.throws(() => validateSelection({ provider: 'deep', model: 'gone' }, CATALOG), error => error.code === 'MODEL_UNAVAILABLE' && error.status === 409)
  assert.throws(() => validateSelection({ provider: 'deep', model: 'reasoner', reasoningEffort: 'turbo' }, CATALOG), error => error.code === 'INVALID_EFFORT')
  assert.throws(() => validateSelection({ provider: 'local', model: 'coder', reasoningEffort: 'high' }, CATALOG), error => error.code === 'INVALID_EFFORT')
  // Off follows the same visibility rule as DSH's model menu.
  assert.deepEqual(validateSelection({ provider: 'deep', model: 'reasoner', reasoningEffort: 'off' }, CATALOG),
    { provider: 'deep', model: 'reasoner', reasoningEffort: 'off' })
  assert.equal(isSelectionAvailable({ provider: 'deep', model: 'reasoner', reasoningEffort: 'off' }, CATALOG), true)
  const officialCatalog = { ...CATALOG, routableProviders: ['deepseek-official'], groups: [{ ...CATALOG.groups[0], id: 'deepseek-official' }] }
  assert.throws(() => validateSelection({ provider: 'deepseek-official', model: 'reasoner', reasoningEffort: 'off' }, officialCatalog), error => error.code === 'INVALID_EFFORT')
  assert.equal(isSelectionAvailable({ provider: 'deepseek-official', model: 'reasoner', reasoningEffort: 'off' }, officialCatalog), false)
  assert.throws(() => validateSelection({ provider: 'deep', model: 'reasoner', default: true }, CATALOG), error => error.code === 'INVALID_SELECTION')
  assert.equal(isSelectionAvailable({ provider: 'deep', model: 'reasoner', reasoningEffort: 'high' }, { ...CATALOG, groups: [CATALOG.groups[1]] }), false)
  assert.equal(isSelectionAvailable({ provider: 'deep', model: 'reasoner' }, CATALOG), true)
  assert.equal(isSelectionAvailable({ provider: 'deep', model: 'reasoner', reasoningEffort: 'turbo' }, CATALOG), false)
})

test('only new top-level startup sessions are eligible', () => {
  const header = { cwd: 'C:\\work\\alpha', isSeeded: false }
  assert.equal(isEligibleSession('startup', header), true)
  assert.equal(isEligibleSession('resume', header), false)
  assert.equal(isEligibleSession('startup', { ...header, isSeeded: true }), false)
  assert.equal(isEligibleSession('startup', { ...header, origin: 'subagent' }), false)
  assert.equal(isEligibleSession('startup', { ...header, origin: 'side' }), false)
  assert.equal(isEligibleSession('startup', { ...header, cwd: '' }), false)
  assert.equal(hasExplicitModelSelection({ session: { ownEvents: () => [{ type: 'model/selection' }] } }), true)
  assert.equal(hasExplicitModelSelection({ session: { ownEvents: () => [{ type: 'user/message' }] } }), false)
  // A reused empty draft has no turn/start, unlike an existing conversation.
  assert.equal(isReusableBlankSession('resume', header, [{ type: 'model/selection' }]), true)
  assert.equal(isReusableBlankSession('resume', header, [{ type: 'turn/start' }, { type: 'model/selection' }]), false)
  assert.equal(isReusableBlankSession('startup', header, []), false)
  assert.equal(isReusableBlankSession('resume', { ...header, origin: 'subagent' }, []), false)
})

class FakeContext {
  constructor(profileDir, { registry, catalog, logger = {}, sessions, globalSelection, saveGlobal } = {}) {
    this.services = new Map()
    this.services.set('profileContext', { dir: profileDir })
    this.services.set('workspaceRegistry', registry)
    this.services.set('modelController', { catalog: async () => structuredClone(catalog ?? CATALOG) })
    this.globalSelection = structuredClone(globalSelection ?? CATALOG.default)
    this.globalSaves = []
    this.services.set('agentDefaultModel', {
      currentSelection: () => structuredClone(this.globalSelection),
      saveSelection: async next => {
        this.globalSaves.push(structuredClone(next))
        if (saveGlobal) await saveGlobal(next, this)
        this.globalSelection = structuredClone(next)
      },
    })
    if (sessions !== undefined) this.services.set('sessions', sessions)
    this.logger = logger
    this.effects = []
    this.listeners = new Map()
    this.webServer = {
      register: route => {
        this.route = route
        return () => { this.route = null }
      },
    }
  }
  get(key) { return this.services.get(key) }
  effect(fn) { this.effects.push(fn()) }
  on(name, fn) { this.listeners.set(name, fn); return () => this.listeners.delete(name) }
}

function registryFixture() {
  const rows = [
    { id: '11111111-1111-4111-8111-111111111111', title: 'Alpha', path: 'C:\\work\\alpha' },
    { id: '22222222-2222-4222-8222-222222222222', title: 'Beta', path: 'C:\\work\\beta' },
  ]
  return {
    list: () => rows,
    get: id => rows.find(row => row.id === id),
    resolveByPath: async path => rows.find(row => row.path === path),
  }
}

test('override lifecycle persists, validates, detects conflicts, and resets', async t => {
  const profile = await freshDir(t)
  const registry = registryFixture()
  const ctx = new FakeContext(profile, { registry })
  const api = apply(ctx)
  const alpha = registry.list()[0]
  const beta = registry.list()[1]
  assert.equal(api.stateFile, join(profile, 'plugin-data', 'dsh-workspace-model-defaults', 'state.json'))

  let snapshot = await api.getSnapshot()
  assert.equal(snapshot.revision, 0)
  assert.deepEqual(snapshot.workspaces.map(row => row.title), ['Alpha', 'Beta'])
  assert.deepEqual(JSON.parse(JSON.stringify(snapshot.overrides)), {})
  assert.equal(snapshot.catalog.default.model, 'reasoner')
  assert.deepEqual(snapshot.globalSelection, { provider: 'deep', model: 'reasoner', reasoningEffort: 'high' })

  snapshot = await api.changeOverride({ workspaceId: alpha.id, expectedRevision: 0, selection: { provider: 'local', model: 'coder' } })
  assert.equal(snapshot.revision, 1)
  assert.deepEqual(snapshot.overrides[alpha.id], { provider: 'local', model: 'coder' })

  snapshot = await api.changeOverride({ workspaceId: beta.id, expectedRevision: 1, selection: { provider: 'deep', model: 'reasoner', reasoningEffort: 'low' } })
  assert.equal(snapshot.revision, 2)
  assert.deepEqual(snapshot.overrides[beta.id], { provider: 'deep', model: 'reasoner', reasoningEffort: 'low' })

  // Re-saving an identical effective selection is idempotent.
  snapshot = await api.changeOverride({ workspaceId: beta.id, expectedRevision: 2, selection: { provider: 'deep', model: 'reasoner', reasoningEffort: 'low' } })
  assert.equal(snapshot.revision, 2)

  await assert.rejects(api.changeOverride({ workspaceId: beta.id, expectedRevision: 1, selection: null }), error => error.code === 'REVISION_CONFLICT' && error.status === 409)
  await assert.rejects(api.changeOverride({ workspaceId: beta.id, expectedRevision: 2, selection: { provider: 'deep', model: 'reasoner', reasoningEffort: 'turbo' } }), error => error.code === 'INVALID_EFFORT')
  await assert.rejects(api.changeOverride({ workspaceId: alpha.id, expectedRevision: 2, selection: { provider: 'deep', model: 'missing' } }), error => error.code === 'MODEL_UNAVAILABLE')
  await assert.rejects(api.changeOverride({ workspaceId: 'missing', expectedRevision: 2, selection: null }), error => error.code === 'WORKSPACE_NOT_FOUND')
  assert.equal((await api.getSnapshot()).revision, 2)

  // A fresh plugin instance (for example after a host restart) sees durable state.
  const restarted = new FakeContext(profile, { registry })
  const restartedApi = apply(restarted)
  snapshot = await restartedApi.getSnapshot()
  assert.equal(snapshot.revision, 2)
  assert.deepEqual(snapshot.overrides[alpha.id], { provider: 'local', model: 'coder' })

  snapshot = await restartedApi.changeOverride({ workspaceId: alpha.id, expectedRevision: 2, selection: null })
  assert.equal(snapshot.revision, 3)
  assert.equal(Object.hasOwn(snapshot.overrides, alpha.id), false)
  assert.deepEqual(snapshot.overrides[beta.id], { provider: 'deep', model: 'reasoner', reasoningEffort: 'low' })
  // Resetting an already inherited workspace is also idempotent.
  assert.equal((await restartedApi.changeOverride({ workspaceId: alpha.id, expectedRevision: 3, selection: null })).revision, 3)
})

test('invalid requests leave the durable state untouched', async t => {
  const profile = await freshDir(t)
  const ctx = new FakeContext(profile, { registry: registryFixture() })
  const api = apply(ctx)
  const alpha = registryFixture().list()[0]
  await assert.rejects(api.changeOverride(null), error => error.code === 'INVALID_REQUEST')
  await assert.rejects(api.changeOverride({ workspaceId: alpha.id, expectedRevision: 0 }), error => error.code === 'INVALID_SELECTION')
  await assert.rejects(api.changeOverride({ workspaceId: alpha.id, expectedRevision: '0', selection: null }), error => error.code === 'INVALID_REVISION')
  await assert.rejects(api.changeOverride({ workspaceId: '', expectedRevision: 0, selection: null }), error => error.code === 'INVALID_WORKSPACE')
  assert.equal((await api.getSnapshot()).revision, 0)
  await assert.rejects(readFile(api.stateFile, 'utf8'), error => error.code === 'ENOENT')
})

test('global default uses the live host selection and saves through its service', async t => {
  const profile = await freshDir(t)
  const registry = registryFixture()
  const alpha = registry.list()[0]
  const ctx = new FakeContext(profile, {
    registry,
    // Deliberately different from catalog.default: the UI must show what is saved.
    globalSelection: { provider: 'local', model: 'coder' },
  })
  const api = apply(ctx)

  let snapshot = await api.getSnapshot()
  assert.deepEqual(snapshot.globalSelection, { provider: 'local', model: 'coder' })
  assert.equal(snapshot.catalog.default.provider, 'deep')

  snapshot = await api.changeOverride({
    workspaceId: alpha.id, expectedRevision: 0,
    selection: { provider: 'deep', model: 'reasoner', reasoningEffort: 'low' },
  })
  assert.equal(snapshot.revision, 1)

  // Omitting reasoningEffort means "follow the model default", not "keep the old effort".
  snapshot = await api.changeGlobal({ selection: { provider: 'deep', model: 'reasoner' } })
  assert.equal(snapshot.revision, 1)
  assert.deepEqual(snapshot.globalSelection, { provider: 'deep', model: 'reasoner' })
  assert.equal(Object.hasOwn(snapshot.globalSelection, 'reasoningEffort'), false)
  assert.equal(Object.hasOwn(snapshot.overrides[alpha.id], 'reasoningEffort'), true)
  assert.deepEqual(ctx.globalSaves, [{ provider: 'deep', model: 'reasoner' }])

  snapshot = await api.changeGlobal({ selection: { provider: 'deep', model: 'reasoner', reasoningEffort: 'high' } })
  assert.deepEqual(snapshot.globalSelection, { provider: 'deep', model: 'reasoner', reasoningEffort: 'high' })
  assert.deepEqual(snapshot.overrides[alpha.id], { provider: 'deep', model: 'reasoner', reasoningEffort: 'low' })
  assert.equal(ctx.globalSaves.length, 2)

  // Re-saving the same global choice is idempotent and does not touch config.
  snapshot = await api.changeGlobal({ selection: { provider: 'deep', model: 'reasoner', reasoningEffort: 'high' } })
  assert.equal(ctx.globalSaves.length, 2)
  assert.equal(snapshot.revision, 1)

  // The global selection belongs to the host config, not this plugin's override file.
  const persisted = JSON.parse(await readFile(api.stateFile, 'utf8'))
  assert.equal(persisted.revision, 1)
  assert.deepEqual(Object.keys(persisted.workspaces), [alpha.id])
  assert.equal(JSON.stringify(persisted).includes('globalSelection'), false)
})

test('invalid or failed global saves are structured and leave the default intact', async t => {
  const profile = await freshDir(t)
  const warnings = []
  const ctx = new FakeContext(profile, {
    registry: registryFixture(),
    logger: { warn: (...args) => warnings.push(args.join(' ')) },
    globalSelection: { provider: 'deep', model: 'chat' },
    saveGlobal: async next => {
      if (next.reasoningEffort === 'medium') throw new Error('config write refused')
    },
  })
  const api = apply(ctx)

  await assert.rejects(api.changeGlobal(null), error => error.code === 'INVALID_REQUEST' && error.status === 400)
  await assert.rejects(api.changeGlobal([]), error => error.code === 'INVALID_REQUEST')
  await assert.rejects(api.changeGlobal({}), error => error.code === 'INVALID_SELECTION')
  await assert.rejects(api.changeGlobal({ selection: null }), error => error.code === 'INVALID_SELECTION')
  await assert.rejects(api.changeGlobal({ selection: { provider: 'deep', model: 'reasoner', reasoningEffort: 'turbo' } }), error => error.code === 'INVALID_EFFORT')
  await assert.rejects(api.changeGlobal({ selection: { provider: 'deep', model: 'missing' } }), error => error.code === 'MODEL_UNAVAILABLE' && error.status === 409)
  assert.deepEqual((await api.getSnapshot()).globalSelection, { provider: 'deep', model: 'chat' })
  assert.equal(ctx.globalSaves.length, 0)

  await assert.rejects(api.changeGlobal({ selection: { provider: 'deep', model: 'reasoner', reasoningEffort: 'medium' } }),
    error => error.code === 'GLOBAL_SAVE_FAILED' && error.status === 409 && /config write refused/.test(error.message))
  assert.deepEqual((await api.getSnapshot()).globalSelection, { provider: 'deep', model: 'chat' })
  assert.match(warnings.at(-1), /could not save the global default/)

  // A failed save does not poison later requests.
  const saved = await api.changeGlobal({ selection: { provider: 'deep', model: 'reasoner', reasoningEffort: 'high' } })
  assert.deepEqual(saved.globalSelection, { provider: 'deep', model: 'reasoner', reasoningEffort: 'high' })
  assert.equal(saved.revision, 0)
  await assert.rejects(readFile(api.stateFile, 'utf8'), error => error.code === 'ENOENT')
})

function responseStore() {
  return {
    statusCode: 0, headers: {}, body: '',
    get status() { return this.statusCode },
    headersSent: false,
    setHeader(name, value) { this.headers[name.toLowerCase()] = value },
    end(body) { this.body = body; this.headersSent = true },
    json() { return JSON.parse(this.body) },
  }
}

function jsonRequest(method, path, body, headers = { 'content-type': 'application/json' }) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))])
  req.method = method
  req.url = `/dsh-workspace-model-defaults${path}`
  req.headers = headers
  return req
}

test('HTTP surface returns JSON snapshots and structured errors', async t => {
  const profile = await freshDir(t)
  const registry = registryFixture()
  const ctx = new FakeContext(profile, { registry })
  const api = apply(ctx)
  const handler = ctx.route.handler
  const alpha = registry.list()[0]

  let res = responseStore()
  await handler(jsonRequest('GET', '/state'), res)
  assert.equal(res.status, 200)
  assert.equal(res.headers['cache-control'], 'no-store')
  assert.equal(res.json().revision, 0)
  assert.deepEqual(res.json().globalSelection, { provider: 'deep', model: 'reasoner', reasoningEffort: 'high' })

  res = responseStore()
  await handler(jsonRequest('POST', '/override', { workspaceId: alpha.id, expectedRevision: 0, selection: { provider: 'deep', model: 'chat' } }), res)
  assert.equal(res.status, 200)
  assert.equal(res.json().revision, 1)
  assert.deepEqual(res.json().overrides[alpha.id], { provider: 'deep', model: 'chat' })

  res = responseStore()
  await handler(jsonRequest('POST', '/global', { selection: { provider: 'local', model: 'coder' } }), res)
  assert.equal(res.status, 200)
  assert.deepEqual(res.json().globalSelection, { provider: 'local', model: 'coder' })
  assert.equal(res.json().revision, 1)

  res = responseStore()
  await handler(jsonRequest('POST', '/global', { selection: null }), res)
  assert.equal(res.status, 400)
  assert.equal(res.json().code, 'INVALID_SELECTION')
  assert.deepEqual(ctx.globalSelection, { provider: 'local', model: 'coder' })

  res = responseStore()
  await handler(jsonRequest('POST', '/override', { workspaceId: alpha.id, expectedRevision: 0, selection: null }), res)
  assert.equal(res.status, 409)
  assert.equal(res.json().code, 'REVISION_CONFLICT')

  res = responseStore()
  await handler(jsonRequest('POST', '/override', '{ broken', {}), res)
  assert.equal(res.status, 415)
  assert.equal(res.json().code, 'JSON_REQUIRED')

  res = responseStore()
  await handler(jsonRequest('POST', '/override', '{ broken'), res)
  assert.equal(res.status, 400)
  assert.equal(res.json().code, 'INVALID_JSON')

  res = responseStore()
  await handler(jsonRequest('GET', '/unknown'), res)
  assert.equal(res.status, 404)
  assert.equal(res.json().code, 'NOT_FOUND')
  assert.equal((await api.getSnapshot()).revision, 1)
})

test('new top-level Session in a configured workspace receives the saved pin', async t => {
  const profile = await freshDir(t)
  const registry = registryFixture()
  const alpha = registry.list()[0]
  let flushed = 0
  const ctx = new FakeContext(profile, { registry, sessions: { flush: async () => { flushed += 1 } } })
  const api = apply(ctx)
  await api.changeOverride({ workspaceId: alpha.id, expectedRevision: 0, selection: { provider: 'deep', model: 'reasoner', reasoningEffort: 'low' } })
  const listener = ctx.listeners.get('agent/created')
  assert.equal(typeof listener, 'function')
  const calls = []
  const makeAgent = (cwd, events = []) => ({
    session: { header: { cwd, isSeeded: false }, ownEvents: () => events },
    model: { select: selection => { calls.push(selection) } },
  })

  const agent = makeAgent(alpha.path)
  await listener({ agent, source: 'startup', signal: new AbortController().signal })
  assert.deepEqual(calls, [{ provider: 'deep', model: 'reasoner', reasoningEffort: 'low' }])
  assert.equal(flushed, 1)
  // The saved object is copied, never handed to the Agent by reference.
  calls[0].reasoningEffort = 'changed'
  assert.equal((await api.getSnapshot()).overrides[alpha.id].reasoningEffort, 'low')

  await listener({ agent: makeAgent('C:\\work\\unconfigured'), source: 'startup' })
  // An existing conversation is never retargeted on resume.
  await listener({ agent: makeAgent(alpha.path, [{ type: 'turn/start' }]), source: 'resume' })
  await listener({ agent: { ...makeAgent(alpha.path), session: { header: { cwd: alpha.path, isSeeded: false, origin: 'subagent' }, ownEvents: () => [] }, model: { select: () => { throw new Error('must not select') } } }, source: 'startup' })
  await listener({ agent: makeAgent(alpha.path, [{ type: 'model/selection', data: { provider: 'local', model: 'coder' } }]), source: 'startup' })
  assert.equal(calls.length, 1)

  // A saved blank draft reopened by "New Session" is still a new conversation:
  // its old draft selection is replaced by the workspace default.
  await listener({
    agent: makeAgent(alpha.path, [{ type: 'model/selection', data: { provider: 'local', model: 'coder' } }]),
    source: 'resume',
  })
  assert.deepEqual(calls[1], { provider: 'deep', model: 'reasoner', reasoningEffort: 'low' })
  assert.equal(flushed, 2)
})

test('unavailable saved selections and listener failures fall back safely', async t => {
  const profile = await freshDir(t)
  const registry = registryFixture()
  const alpha = registry.list()[0]
  const file = join(profile, 'plugin-data', 'dsh-workspace-model-defaults', 'state.json')
  await mkdir(join(profile, 'plugin-data', 'dsh-workspace-model-defaults'), { recursive: true })
  await writeFile(file, JSON.stringify({ version: 1, revision: 1, workspaces: { [alpha.id]: { provider: 'old', model: 'retired', reasoningEffort: 'high' } } }), 'utf8')
  const warnings = []
  const sessions = { flush: async () => { throw new Error('disk full') } }
  const ctx = new FakeContext(profile, { registry, sessions, logger: { warn: (...args) => warnings.push(args.join(' ')) } })
  apply(ctx)
  const listener = ctx.listeners.get('agent/created')
  let selected = 0
  const agent = { session: { header: { cwd: alpha.path, isSeeded: false }, ownEvents: () => [] }, model: { select: () => { selected += 1 } } }
  await listener({ agent, source: 'startup' })
  assert.equal(selected, 0)
  assert.match(warnings.at(-1), /unavailable/)

  // The model is now valid, but a persistence error while flushing is logged,
  // not thrown into the Session creation lifecycle.
  const api = apply(ctx)
  await api.changeOverride({ workspaceId: alpha.id, expectedRevision: 1, selection: { provider: 'local', model: 'coder' } })
  await listener({ agent, source: 'startup' })
  assert.equal(selected, 1)
  assert.match(warnings.at(-1), /could not apply/)

  // Even corrupt state or a throwing select cannot reject Session creation.
  await writeFile(file, '{ broken', 'utf8')
  await listener({ agent, source: 'startup' })
  assert.equal(selected, 1)
  assert.match(warnings.at(-1), /could not apply/)
})
