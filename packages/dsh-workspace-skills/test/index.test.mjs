import test from 'node:test'
import assert from 'node:assert/strict'
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { apply as applyPlugin } from '../index.js'
import { ROUTE, skillsDirOf } from '../lib.js'
import { settingsFileFor } from '../store.js'
import { translationFileFor } from '../translate.js'

function createHarness(workspaces, options = {}) {
  const state = {
    providers: [],
    route: null,
    invalidateCalls: 0,
    invalidateThrows: false,
    disposed: false,
    effectLabel: '',
    warnings: [],
    abortController: new AbortController(),
  }
  const skills = {
    registerProvider(create) {
      state.providers.push(create)
      return () => {}
    },
  }
  state.skills = skills
  state.provider = () => {
    assert.equal(state.providers.length, 1, 'one real provider is registered')
    return state.providers[0]({
      signal: state.abortController.signal,
      invalidate() {
        state.invalidateCalls += 1
        if (state.invalidateThrows) throw new Error('cache offline')
      },
    })
  }
  const ctx = {
    logger: {
      info() {},
      warn(message) {
        state.warnings.push(String(message))
      },
    },
    get(name) {
      if (name === 'skills') return skills
      if (name === 'workspaceRegistry') return options.noRegistry ? undefined : { list: () => workspaces }
      if (name === 'profileContext') return options.profileDir ? { dir: options.profileDir } : undefined
      return undefined
    },
    inject(_names, callback) {
      callback(ctx)
      return () => {}
    },
    webServer: {
      register(route) {
        state.route = route
        return () => {
          state.disposed = true
        }
      },
    },
    effect(fn, label) {
      state.effectLabel = label
      return fn()
    },
  }
  return { ctx, state, skills }
}

async function writeSkill(workspacePath, entry, name, description, body = '# Skill\n\nFollow these steps.') {
  const directory = join(skillsDirOf(workspacePath), entry)
  await mkdir(directory, { recursive: true })
  await writeFile(
    join(directory, 'SKILL.md'),
    `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`,
    'utf8',
  )
}

async function setup(t, options = {}) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-wsk-host-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
  const ws1 = join(root, 'ws1')
  const ws2 = join(root, 'ws2')
  const ws3 = join(root, 'missing-ws')
  const elsewhere = join(root, 'elsewhere')
  await mkdir(ws1, { recursive: true })
  await mkdir(ws2, { recursive: true })
  await mkdir(elsewhere, { recursive: true })
  await writeSkill(ws1, 'alpha', 'alpha', 'Alpha workspace skill.')
  const workspaces = [
    { id: 'ws1', title: 'Workspace One', path: ws1 },
    { id: 'ws2', title: 'Workspace Two', path: ws2 },
    { id: 'ws3', title: 'Workspace Three', path: ws3 },
  ]
  const profileDir = options.noProfile ? undefined : options.profileDir ?? join(root, 'profile')
  const harness = createHarness(options.noRegistry ? undefined : workspaces, { ...options, profileDir })
  // Keep project-level assertions deterministic: tests opt in to user roots.
  const api = applyPlugin(harness.ctx, { userRoots: options.userRoots ?? [], ...(options.pluginConfig ?? {}) })
  assert.ok(harness.state.route, 'HTTP route is registered')
  assert.equal(harness.state.route.kind, 'prefix')
  assert.equal(harness.state.route.path, ROUTE)
  const server = createServer((req, res) => harness.state.route.handler(req, res))
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const url = `http://127.0.0.1:${server.address().port}${ROUTE}`
  return {
    ...harness,
    api,
    root,
    ws1,
    ws2,
    ws3,
    elsewhere,
    workspaces,
    profileDir,
    url,
    server,
  }
}

async function post(h, path, body) {
  return fetch(`${h.url}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function update(h, body) {
  return post(h, '/update', body)
}

function move(h, body) {
  return post(h, '/move', body)
}

function translate(h, body) {
  return post(h, '/translate', body)
}

function fakeTranslationResponse(text, { ok = true, status = 200, raw } = {}) {
  return {
    ok,
    status,
    async text() {
      return raw ?? JSON.stringify([{ translations: [{ text }] }])
    },
  }
}

async function expectError(response, status, code) {
  const body = await response.json()
  assert.equal(response.status, status, JSON.stringify(body))
  assert.equal(body.ok, false)
  assert.equal(body.code, code)
  assert.equal(typeof body.message, 'string')
  return body
}

async function getState(h) {
  const response = await fetch(`${h.url}/state`)
  assert.equal(response.status, 200)
  return response.json()
}

function findSkill(state, workspaceId, entry) {
  return state.skills.find((skill) => skill.workspaceId === workspaceId && skill.entry === entry)
}

test('state v3 lists skills individually and the provider serves real workspace definitions', async (t) => {
  const h = await setup(t)
  const provider = h.state.provider()
  assert.equal(h.state.effectLabel, 'dsh-workspace-skills: http routes')

  const state = await getState(h)
  assert.equal(state.ok, true)
  assert.equal(state.version, 3)
  assert.equal(state.settingsAvailable, true)
  assert.equal(state.revision, 0)
  assert.equal(Object.hasOwn(state, 'conversations'), false)
  assert.deepEqual(state.totals, { workspaces: 3, skills: 1, validSkills: 1, globals: 0 })
  assert.deepEqual(state.workspaces.map((workspace) => [workspace.id, workspace.workspaceExists]), [
    ['ws1', true],
    ['ws2', true],
    ['ws3', false],
  ])
  const skill = findSkill(state, 'ws1', 'alpha')
  assert.equal(skill.id, 'ws1/alpha')
  assert.equal(skill.workspaceTitle, 'Workspace One')
  assert.equal(skill.name, 'alpha')
  assert.equal(skill.description, 'Alpha workspace skill.')
  assert.equal(skill.valid, true)
  assert.equal(skill.note, '')
  assert.equal(skill.global, false)
  assert.equal(skill.workspaces, null)
  assert.deepEqual(skill.effectiveWorkspaceIds, ['ws1'])
  assert.equal(skill.enabledCount, 1)

  const scope = { id: 'ordinary-session' }
  const candidates = await provider.list({ cwd: join(h.ws1, 'src', 'feature'), scope })
  assert.equal(candidates.length, 1)
  assert.equal(candidates[0].name, 'alpha')
  assert.deepEqual(candidates[0].invocation, { modelInvocable: true, userInvocable: true })
  assert.equal(candidates[0].provider, 'dsh-workspace-skills')
  assert.equal(candidates[0].source, 'project-dsh')
  assert.equal(candidates[0].locator.disabled, false)
  assert.equal(candidates[0].locator.workspaceId, 'ws1')
  const definition = await provider.get(candidates[0], { cwd: h.ws1, scope })
  assert.equal(definition.name, 'alpha')
  assert.equal(definition.provider, 'dsh-workspace-skills')
  assert.match(definition.content, /Follow these steps\./)
  assert.equal(definition.path, join(skillsDirOf(h.ws1), 'alpha', 'SKILL.md'))
  assert.deepEqual(definition.resourceBase, { kind: 'directory', path: join(skillsDirOf(h.ws1), 'alpha') })

  assert.deepEqual(await provider.list({ cwd: h.ws1, scope, host: 'remote-ssh' }), [])
  const management = await provider.list()
  assert.deepEqual(management.map((candidate) => candidate.name), ['alpha'])
  assert.deepEqual(await provider.list({ cwd: h.ws2, scope }), [])
})

test('workspace assignments, global switch, local default, and disabled shadows', async (t) => {
  const h = await setup(t)
  const provider = h.state.provider()
  const scope = { id: 'chat' }

  let response = await update(h, { workspaceId: 'ws1', entry: 'alpha', workspaces: ['ws2'] })
  assert.equal(response.status, 200)
  let state = (await response.json()).state
  assert.deepEqual(findSkill(state, 'ws1', 'alpha').workspaces, ['ws2'])
  assert.deepEqual(findSkill(state, 'ws1', 'alpha').effectiveWorkspaceIds, ['ws2'])
  assert.equal(h.state.invalidateCalls, 1)

  let candidates = await provider.list({ cwd: h.ws1, scope })
  assert.equal(candidates.length, 1)
  assert.equal(candidates[0].name, 'alpha')
  assert.equal(candidates[0].locator.disabled, true)
  assert.deepEqual(candidates[0].invocation, { modelInvocable: false, userInvocable: false })
  assert.equal(await provider.get(candidates[0], { cwd: h.ws1, scope }), undefined)

  candidates = await provider.list({ cwd: h.ws2, scope })
  assert.equal(candidates.length, 1)
  assert.equal(candidates[0].locator.disabled, false)
  assert.equal(candidates[0].locator.workspaceId, 'ws1')
  assert.equal((await provider.get(candidates[0], { cwd: h.ws2, scope })).name, 'alpha')
  assert.deepEqual(await provider.list({ cwd: h.elsewhere, scope }), [])
  assert.equal((await provider.list({ cwd: h.elsewhere }))[0].locator.disabled, false, 'unscoped management lookup sees all skills')

  response = await update(h, { workspaceId: 'ws1', entry: 'alpha', global: true })
  assert.equal(response.status, 200)
  state = (await response.json()).state
  assert.equal(findSkill(state, 'ws1', 'alpha').global, true)
  assert.deepEqual(findSkill(state, 'ws1', 'alpha').workspaces, ['ws2'], 'global preserves the explicit list')
  assert.equal(h.state.invalidateCalls, 2)
  candidates = await provider.list({ cwd: h.elsewhere, scope })
  assert.equal(candidates[0].locator.disabled, false)
  candidates = await provider.list({ cwd: h.ws1, scope })
  assert.equal(candidates[0].locator.disabled, false, 'enabled global skill wins over its own shadow')

  response = await update(h, { workspaceId: 'ws1', entry: 'alpha', global: false, workspaces: [] })
  assert.equal(response.status, 200)
  state = (await response.json()).state
  assert.deepEqual(findSkill(state, 'ws1', 'alpha').effectiveWorkspaceIds, [])
  assert.equal(h.state.invalidateCalls, 3)
  candidates = await provider.list({ cwd: h.ws1, scope })
  assert.equal(candidates.length, 1)
  assert.equal(candidates[0].locator.disabled, true)
  assert.deepEqual(await provider.list({ cwd: h.ws2, scope }), [], 'other workspaces do not receive shadows')

  response = await update(h, { workspaceId: 'ws1', entry: 'alpha', workspaces: null })
  assert.equal(response.status, 200)
  state = (await response.json()).state
  assert.equal(findSkill(state, 'ws1', 'alpha').workspaces, null)
  assert.deepEqual(findSkill(state, 'ws1', 'alpha').effectiveWorkspaceIds, ['ws1'])
  assert.equal(h.state.invalidateCalls, 4)
  assert.equal((await provider.list({ cwd: h.ws1, scope }))[0].locator.disabled, false)
  assert.deepEqual(await provider.list({ cwd: h.ws2, scope }), [])

  await writeSkill(h.ws2, 'beta', 'beta', 'Beta workspace skill.')
  response = await update(h, { workspaceId: 'ws2', entry: 'beta', workspaces: ['ws1', 'ws2'] })
  assert.equal(response.status, 200)
  state = (await response.json()).state
  assert.deepEqual(findSkill(state, 'ws2', 'beta').effectiveWorkspaceIds, ['ws1', 'ws2'])
  assert.equal(h.state.invalidateCalls, 5)
  candidates = await provider.list({ cwd: h.ws1, scope })
  assert.deepEqual(candidates.map((candidate) => candidate.name), ['alpha', 'beta'])
  candidates = await provider.list({ cwd: h.ws2, scope })
  assert.deepEqual(candidates.map((candidate) => [candidate.name, candidate.locator.workspaceId]), [['beta', 'ws2']])
})

test('deepest registered workspace controls local availability', async (t) => {
  const h = await setup(t)
  const nested = join(h.ws1, 'nested')
  await mkdir(nested, { recursive: true })
  await writeSkill(nested, 'gamma', 'gamma', 'Nested workspace skill.')
  h.workspaces.push({ id: 'ws-nested', title: 'Nested Workspace', path: nested })
  const provider = h.state.provider()
  const scope = { id: 'nested-chat' }

  let candidates = await provider.list({ cwd: join(nested, 'src'), scope })
  assert.deepEqual(candidates.map((candidate) => candidate.name), ['gamma'])
  assert.equal(candidates[0].locator.disabled, false)

  let response = await update(h, { workspaceId: 'ws1', entry: 'alpha', workspaces: ['ws-nested'] })
  assert.equal(response.status, 200)
  candidates = await provider.list({ cwd: join(nested, 'src'), scope })
  assert.deepEqual(candidates.map((candidate) => [candidate.name, candidate.locator.disabled]), [
    ['alpha', false],
    ['gamma', false],
  ])

  candidates = await provider.list({ cwd: join(h.ws1, 'other-folder'), scope })
  assert.deepEqual(candidates.map((candidate) => [candidate.name, candidate.locator.disabled]), [['alpha', true]])
})

test('notes and workspace settings persist, survive reload, and reset cleanly', async (t) => {
  const h = await setup(t)
  const provider = h.state.provider()
  const settingsFile = settingsFileFor(h.profileDir)

  let response = await update(h, {
    workspaceId: 'ws1',
    entry: 'alpha',
    note: '  first line\r\nsecond line  ',
    global: false,
    workspaces: ['ws2', 'ws1', 'ws2'],
  })
  assert.equal(response.status, 200)
  let state = (await response.json()).state
  let skill = findSkill(state, 'ws1', 'alpha')
  assert.equal(skill.note, 'first line\nsecond line')
  assert.deepEqual(skill.workspaces, ['ws2', 'ws1'])
  assert.deepEqual(skill.effectiveWorkspaceIds, ['ws1', 'ws2'])
  assert.equal(skill.enabledCount, 2)
  assert.equal(state.revision, 1)
  assert.equal(h.state.invalidateCalls, 1)
  assert.deepEqual(JSON.parse(await readFile(settingsFile, 'utf8')), {
    version: 2,
    revision: 1,
    skills: { 'ws1/alpha': { note: 'first line\nsecond line', workspaces: ['ws2', 'ws1'] } },
  })

  response = await update(h, { workspaceId: 'ws1', entry: 'alpha', global: true })
  assert.equal(response.status, 200)
  state = (await response.json()).state
  skill = findSkill(state, 'ws1', 'alpha')
  assert.equal(skill.global, true)
  assert.deepEqual(skill.workspaces, ['ws2', 'ws1'])
  assert.deepEqual(skill.effectiveWorkspaceIds, ['ws1', 'ws2', 'ws3'])
  assert.equal(skill.enabledCount, 3)
  assert.equal(h.state.invalidateCalls, 2)
  assert.deepEqual(JSON.parse(await readFile(settingsFile, 'utf8')).skills['ws1/alpha'], {
    note: 'first line\nsecond line',
    global: true,
    workspaces: ['ws2', 'ws1'],
  })

  response = await update(h, { workspaceId: 'ws1', entry: 'alpha', note: 'updated note' })
  assert.equal(response.status, 200)
  state = (await response.json()).state
  skill = findSkill(state, 'ws1', 'alpha')
  assert.equal(skill.note, 'updated note')
  assert.equal(skill.global, true)
  assert.deepEqual(skill.workspaces, ['ws2', 'ws1'])
  assert.equal(state.revision, 3)
  assert.equal(h.state.invalidateCalls, 2, 'a note-only change does not invalidate the skill catalog')

  const h2 = createHarness(h.workspaces, { profileDir: h.profileDir })
  const api2 = applyPlugin(h2.ctx, { userRoots: [] })
  const provider2 = h2.state.provider()
  state = await api2.getSnapshot()
  skill = findSkill(state, 'ws1', 'alpha')
  assert.equal(skill.note, 'updated note')
  assert.equal(skill.global, true)
  assert.deepEqual(skill.workspaces, ['ws2', 'ws1'])
  assert.equal(state.revision, 3)
  const remoteConversation = await provider2.list({ cwd: h.elsewhere, scope: { id: 'other-chat' } })
  assert.equal(remoteConversation.length, 1)
  assert.equal(remoteConversation[0].locator.disabled, false)

  const reset = await api2.updateSkill({ workspaceId: 'ws1', entry: 'alpha', global: false, workspaces: null })
  assert.equal(reset.ok, true)
  skill = findSkill(reset.state, 'ws1', 'alpha')
  assert.equal(skill.global, false)
  assert.equal(skill.workspaces, null)
  assert.equal(skill.note, 'updated note')
  assert.deepEqual(skill.effectiveWorkspaceIds, ['ws1'])
  assert.equal(reset.state.revision, 4)
  assert.deepEqual(JSON.parse(await readFile(settingsFile, 'utf8')).skills['ws1/alpha'], { note: 'updated note' })
  assert.equal(h2.state.invalidateCalls, 1)
})

test('update validates payloads and refuses to explicitly enable invalid skills', async (t) => {
  const h = await setup(t)
  const provider = h.state.provider()
  await writeSkill(h.ws1, 'bad-skill', 'Bad_Skill', 'Invalid declared name.')
  let state = await getState(h)
  const bad = findSkill(state, 'ws1', 'bad-skill')
  assert.equal(bad.valid, false)
  assert.ok(bad.issues.length > 0)
  assert.deepEqual(bad.effectiveWorkspaceIds, [])
  assert.equal(bad.enabledCount, 0)
  const candidates = await provider.list({ cwd: h.ws1, scope: { id: 'chat' } })
  assert.deepEqual(candidates.map((candidate) => candidate.name), ['alpha'])

  await expectError(await update(h, { workspaceId: 'ws1', entry: 'bad-skill', global: true }), 409, 'SKILL_INVALID')
  await expectError(await update(h, { workspaceId: 'ws1', entry: 'bad-skill', workspaces: ['ws1'] }), 409, 'SKILL_INVALID')
  let response = await update(h, { workspaceId: 'ws1', entry: 'bad-skill', note: 'allowed note' })
  assert.equal(response.status, 200)
  state = (await response.json()).state
  assert.equal(findSkill(state, 'ws1', 'bad-skill').note, 'allowed note')
  assert.equal(h.state.invalidateCalls, 0)
  assert.equal(findSkill(state, 'ws1', 'alpha').note, '')

  const base = { workspaceId: 'ws1', entry: 'alpha' }
  await expectError(await update(h, {}), 400, 'BAD_REQUEST')
  await expectError(await update(h, { workspaceId: 'ws1', entry: 'alpha' }), 400, 'BAD_REQUEST')
  await expectError(await update(h, { ...base, note: 42 }), 400, 'INVALID_NOTE')
  await expectError(await update(h, { ...base, note: 'a'.repeat(4001) }), 400, 'NOTE_TOO_LONG')
  await expectError(await update(h, { ...base, global: 'yes' }), 400, 'INVALID_GLOBAL')
  await expectError(await update(h, { ...base, workspaces: 'ws1' }), 400, 'INVALID_WORKSPACES')
  await expectError(await update(h, { ...base, workspaces: [1] }), 400, 'INVALID_WORKSPACES')
  await expectError(await update(h, { ...base, workspaces: [''] }), 400, 'INVALID_WORKSPACES')
  await expectError(await update(h, { ...base, workspaces: Array.from({ length: 501 }, (_, i) => `w${i}`) }), 400, 'TOO_MANY_WORKSPACES')
  await expectError(await update(h, { ...base, workspaces: ['ghost'] }), 404, 'UNKNOWN_WORKSPACE')
  await expectError(await update(h, { workspaceId: 'ghost', entry: 'alpha', global: true }), 404, 'UNKNOWN_WORKSPACE')
  await expectError(await update(h, { workspaceId: 'ws1', entry: 'missing', global: true }), 404, 'NOT_FOUND')
  await expectError(await update(h, { workspaceId: 'ws3', entry: 'alpha', global: true }), 404, 'SOURCE_MISSING')
  state = await getState(h)
  assert.equal(state.revision, 1)
  assert.equal(state.skills.length, 2)
  assert.equal(h.state.invalidateCalls, 0)
})

test('same-name conflicts are checked per workspace, global, and local default', async (t) => {
  const h = await setup(t)
  const provider = h.state.provider()
  await writeSkill(h.ws2, 'alpha-copy', 'alpha', 'Second skill with the same machine name.')
  let state = await getState(h)
  assert.deepEqual(state.skills.map((skill) => [skill.id, skill.name, skill.valid]), [
    ['ws1/alpha', 'alpha', true],
    ['ws2/alpha-copy', 'alpha', true],
  ])
  assert.deepEqual(findSkill(state, 'ws1', 'alpha').effectiveWorkspaceIds, ['ws1'])
  assert.deepEqual(findSkill(state, 'ws2', 'alpha-copy').effectiveWorkspaceIds, ['ws2'])
  assert.deepEqual((await provider.list({ cwd: h.ws1, scope: { id: 'chat' } })).map((c) => c.locator.workspaceId), ['ws1'])
  assert.deepEqual((await provider.list({ cwd: h.ws2, scope: { id: 'chat' } })).map((c) => c.locator.workspaceId), ['ws2'])

  await expectError(await update(h, { workspaceId: 'ws1', entry: 'alpha', global: true }), 409, 'SKILL_CONFLICT')
  await expectError(await update(h, { workspaceId: 'ws1', entry: 'alpha', workspaces: ['ws1', 'ws2'] }), 409, 'SKILL_CONFLICT')
  assert.equal(h.state.invalidateCalls, 0)
  assert.equal(JSON.parse(await readFile(settingsFileFor(h.profileDir), 'utf8').catch(() => '{"revision":0}')).revision, 0)

  let response = await update(h, { workspaceId: 'ws2', entry: 'alpha-copy', workspaces: [] })
  assert.equal(response.status, 200)
  state = (await response.json()).state
  assert.deepEqual(findSkill(state, 'ws2', 'alpha-copy').workspaces, [])
  assert.deepEqual(findSkill(state, 'ws2', 'alpha-copy').effectiveWorkspaceIds, [])
  assert.equal(h.state.invalidateCalls, 1)

  response = await update(h, { workspaceId: 'ws1', entry: 'alpha', workspaces: ['ws1', 'ws2'] })
  assert.equal(response.status, 200)
  state = (await response.json()).state
  assert.deepEqual(findSkill(state, 'ws1', 'alpha').effectiveWorkspaceIds, ['ws1', 'ws2'])
  assert.equal(h.state.invalidateCalls, 2)
  const ws2Candidates = await provider.list({ cwd: h.ws2, scope: { id: 'chat' } })
  assert.equal(ws2Candidates.length, 1)
  assert.equal(ws2Candidates[0].locator.workspaceId, 'ws1')
  assert.equal(ws2Candidates[0].locator.disabled, false, 'an enabled same-name skill wins over the local disabled shadow')

  response = await update(h, { workspaceId: 'ws2', entry: 'alpha-copy', workspaces: ['ws3'] })
  assert.equal(response.status, 200)
  state = (await response.json()).state
  assert.deepEqual(findSkill(state, 'ws2', 'alpha-copy').effectiveWorkspaceIds, ['ws3'], 'disjoint workspaces may hold same-name skills')
  assert.equal(h.state.invalidateCalls, 3)

  await expectError(await update(h, { workspaceId: 'ws2', entry: 'alpha-copy', global: true }), 409, 'SKILL_CONFLICT')
  await expectError(await update(h, { workspaceId: 'ws2', entry: 'alpha-copy', workspaces: null }), 409, 'SKILL_CONFLICT')
  response = await update(h, { workspaceId: 'ws2', entry: 'alpha-copy', workspaces: [] })
  assert.equal(response.status, 200)
  assert.equal(h.state.invalidateCalls, 4)
  await expectError(await update(h, { workspaceId: 'ws2', entry: 'alpha-copy', global: true }), 409, 'SKILL_CONFLICT')

  response = await update(h, { workspaceId: 'ws1', entry: 'alpha', workspaces: [] })
  assert.equal(response.status, 200)
  assert.equal(h.state.invalidateCalls, 5)
  response = await update(h, { workspaceId: 'ws2', entry: 'alpha-copy', global: true })
  assert.equal(response.status, 200)
  state = (await response.json()).state
  const copy = findSkill(state, 'ws2', 'alpha-copy')
  assert.equal(copy.global, true)
  assert.deepEqual(copy.workspaces, [])
  assert.deepEqual(copy.effectiveWorkspaceIds, ['ws1', 'ws2', 'ws3'])
  assert.equal(h.state.invalidateCalls, 6)

  await expectError(await update(h, { workspaceId: 'ws1', entry: 'alpha', workspaces: ['ws3'] }), 409, 'SKILL_CONFLICT')
  response = await update(h, { workspaceId: 'ws2', entry: 'alpha-copy', global: false, workspaces: null })
  assert.equal(response.status, 200)
  state = (await response.json()).state
  assert.equal(findSkill(state, 'ws2', 'alpha-copy').global, false)
  assert.equal(findSkill(state, 'ws2', 'alpha-copy').workspaces, null)
  assert.deepEqual(findSkill(state, 'ws2', 'alpha-copy').effectiveWorkspaceIds, ['ws2'])
  assert.equal(h.state.invalidateCalls, 7)

  const ws1Candidates = await provider.list({ cwd: h.ws1, scope: { id: 'chat' } })
  assert.deepEqual(ws1Candidates.map((candidate) => [candidate.name, candidate.locator.disabled]), [['alpha', true]])
  const finalWs2 = await provider.list({ cwd: h.ws2, scope: { id: 'chat' } })
  assert.deepEqual(finalWs2.map((candidate) => [candidate.name, candidate.locator.disabled, candidate.locator.workspaceId]), [
    ['alpha', false, 'ws2'],
  ])
})

test('move refuses an assignment collision before touching disk', async (t) => {
  const h = await setup(t)
  h.state.provider()
  const ws4 = join(h.root, 'ws4')
  await mkdir(ws4, { recursive: true })
  h.workspaces.push({ id: 'ws4', title: 'Workspace Four', path: ws4 })
  await writeSkill(ws4, 'alpha-remote', 'alpha', 'Same-name skill assigned elsewhere.')

  let response = await update(h, { workspaceId: 'ws4', entry: 'alpha-remote', workspaces: ['ws2'] })
  assert.equal(response.status, 200)
  assert.equal(h.state.invalidateCalls, 1)
  response = await move(h, { fromWorkspaceId: 'ws1', toWorkspaceId: 'ws2', entry: 'alpha' })
  const conflict = await expectError(response, 409, 'SKILL_CONFLICT')
  assert.match(conflict.message, /Workspace Four/)
  assert.equal(h.state.invalidateCalls, 1)
  assert.equal((await readFile(join(skillsDirOf(h.ws1), 'alpha', 'SKILL.md'), 'utf8')).includes('name: alpha'), true)
  await assert.rejects(access(join(skillsDirOf(h.ws2), 'alpha')))
  let state = await getState(h)
  assert.equal(findSkill(state, 'ws1', 'alpha')?.workspaceId, 'ws1')
  assert.deepEqual(findSkill(state, 'ws4', 'alpha-remote').effectiveWorkspaceIds, ['ws2'])

  response = await update(h, { workspaceId: 'ws4', entry: 'alpha-remote', workspaces: ['ws4'] })
  assert.equal(response.status, 200)
  response = await move(h, { fromWorkspaceId: 'ws1', toWorkspaceId: 'ws2', entry: 'alpha' })
  assert.equal(response.status, 200)
  const moved = await response.json()
  assert.equal(moved.ok, true)
  assert.equal(moved.moved.entry, 'alpha')
  assert.equal(moved.moved.name, 'alpha')
  assert.equal(findSkill(moved.state, 'ws2', 'alpha').workspaceId, 'ws2')
  assert.equal(h.state.invalidateCalls, 3)
})

test('moving a skill migrates its note and workspace assignment', async (t) => {
  const h = await setup(t)
  h.state.provider()
  let response = await update(h, { workspaceId: 'ws1', entry: 'alpha', note: 'keep me', workspaces: ['ws1', 'ws2'] })
  assert.equal(response.status, 200)
  response = await move(h, { fromWorkspaceId: 'ws1', toWorkspaceId: 'ws2', entry: 'alpha' })
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.ok, true)
  assert.equal(body.moved.entry, 'alpha')
  assert.equal(body.moved.name, 'alpha')
  assert.equal(body.moved.kind, 'dir')
  assert.equal(body.moved.crossDevice, false)
  assert.equal(body.settingsWarning, undefined)
  const skill = findSkill(body.state, 'ws2', 'alpha')
  assert.equal(skill.workspaceId, 'ws2')
  assert.equal(skill.workspaceTitle, 'Workspace Two')
  assert.equal(skill.note, 'keep me')
  assert.deepEqual(skill.workspaces, ['ws1', 'ws2'])
  assert.deepEqual(skill.effectiveWorkspaceIds, ['ws1', 'ws2'])
  assert.equal(h.state.invalidateCalls, 2)
  assert.equal((await readFile(join(skillsDirOf(h.ws2), 'alpha', 'SKILL.md'), 'utf8')).includes('name: alpha'), true)
  await assert.rejects(access(join(skillsDirOf(h.ws1), 'alpha')))
  const stored = JSON.parse(await readFile(settingsFileFor(h.profileDir), 'utf8'))
  assert.equal(stored.skills['ws1/alpha'], undefined)
  assert.deepEqual(stored.skills['ws2/alpha'], { note: 'keep me', workspaces: ['ws1', 'ws2'] })
})

test('cache invalidation is best effort when it throws or is aborted', async (t) => {
  const h = await setup(t)
  h.state.provider()
  h.state.invalidateThrows = true
  let response = await move(h, { fromWorkspaceId: 'ws1', toWorkspaceId: 'ws2', entry: 'alpha' })
  assert.equal(response.status, 200)
  assert.equal(h.state.invalidateCalls, 1)
  assert.ok(h.state.warnings.some((line) => line.includes('skill cache invalidation failed')))
  assert.equal((await readFile(join(skillsDirOf(h.ws2), 'alpha', 'SKILL.md'), 'utf8')).includes('name: alpha'), true)

  const h2 = await setup(t)
  h2.state.provider()
  h2.state.abortController.abort()
  response = await move(h2, { fromWorkspaceId: 'ws1', toWorkspaceId: 'ws2', entry: 'alpha' })
  assert.equal(response.status, 200)
  assert.equal(h2.state.invalidateCalls, 0)
  assert.equal((await response.json()).moved.entry, 'alpha')
})

test('concurrent moves of one entry are serialized', async (t) => {
  const h = await setup(t)
  h.state.provider()
  const payload = { fromWorkspaceId: 'ws1', toWorkspaceId: 'ws2', entry: 'alpha' }
  const responses = await Promise.all([move(h, payload), move(h, payload)])
  const bodies = await Promise.all(responses.map((response) => response.json()))
  assert.deepEqual(responses.map((response) => response.status).sort((a, b) => a - b), [200, 404])
  assert.equal(bodies.find((body) => body.ok === true).moved.entry, 'alpha')
  assert.equal(bodies.find((body) => body.ok === false).code, 'NOT_FOUND')
  assert.equal(h.state.invalidateCalls, 1)
})

test('move rejects file conflicts and malformed or impossible requests', async (t) => {
  const h = await setup(t)
  h.state.provider()
  await writeSkill(h.ws2, 'alpha', 'other-skill', 'Entry name conflict.')
  await expectError(await move(h, { fromWorkspaceId: 'ws1', toWorkspaceId: 'ws2', entry: 'alpha' }), 409, 'NAME_CONFLICT')
  await rm(join(skillsDirOf(h.ws2), 'alpha'), { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  await writeSkill(h.ws2, 'alpha-copy', 'alpha', 'Declared name conflict.')
  await expectError(await move(h, { fromWorkspaceId: 'ws1', toWorkspaceId: 'ws2', entry: 'alpha' }), 409, 'SKILL_NAME_CONFLICT')
  assert.equal(h.state.invalidateCalls, 0)
  assert.equal((await readFile(join(skillsDirOf(h.ws1), 'alpha', 'SKILL.md'), 'utf8')).includes('name: alpha'), true)

  await expectError(await post(h, '/move', null), 400, 'BAD_REQUEST')
  await expectError(await move(h, { fromWorkspaceId: 'ws1', toWorkspaceId: 'ws2' }), 400, 'BAD_REQUEST')
  await expectError(await move(h, { fromWorkspaceId: 'ws1', toWorkspaceId: 'ws1', entry: 'alpha' }), 400, 'SAME_WORKSPACE')
  await expectError(await move(h, { fromWorkspaceId: 'ws1', toWorkspaceId: 'ghost', entry: 'alpha' }), 404, 'UNKNOWN_WORKSPACE')
  await expectError(await move(h, { fromWorkspaceId: 'ghost', toWorkspaceId: 'ws2', entry: 'alpha' }), 404, 'UNKNOWN_WORKSPACE')
  await expectError(await move(h, { fromWorkspaceId: 'ws1', toWorkspaceId: 'ws2', entry: 'missing' }), 404, 'NOT_FOUND')
  await expectError(await move(h, { fromWorkspaceId: 'ws3', toWorkspaceId: 'ws1', entry: 'alpha' }), 404, 'SOURCE_MISSING')
  await expectError(await move(h, { fromWorkspaceId: 'ws1', toWorkspaceId: 'ws3', entry: 'alpha' }), 409, 'TARGET_MISSING')
  assert.equal((await readFile(join(skillsDirOf(h.ws1), 'alpha', 'SKILL.md'), 'utf8')).includes('name: alpha'), true)
})

test('HTTP routes enforce methods, JSON content type, body limit, and unknown paths', async (t) => {
  const h = await setup(t)
  h.state.provider()
  let response = await fetch(`${h.url}/update`)
  assert.equal(response.headers.get('allow'), 'POST')
  await expectError(response, 405, 'METHOD_NOT_ALLOWED')
  response = await fetch(`${h.url}/state`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
  assert.equal(response.headers.get('allow'), 'GET')
  await expectError(response, 405, 'METHOD_NOT_ALLOWED')
  response = await fetch(`${h.url}/update`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' })
  await expectError(response, 415, 'JSON_REQUIRED')
  response = await fetch(`${h.url}/update`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{broken' })
  await expectError(response, 400, 'INVALID_JSON')
  response = await fetch(`${h.url}/move`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ padding: 'x'.repeat(70 * 1024) }),
  })
  await expectError(response, 413, 'BODY_TOO_LARGE')
  response = await fetch(`${h.url}/nope`)
  await expectError(response, 404, 'ROUTE_NOT_FOUND')
})

test('missing settings directory or workspace registry degrades predictably', async (t) => {
  const h = await setup(t, { noProfile: true })
  const provider = h.state.provider()
  let state = await getState(h)
  assert.equal(state.settingsAvailable, false)
  assert.equal(state.version, 3)
  assert.equal((await provider.list({ cwd: h.ws1, scope: { id: 'chat' } })).length, 1, 'defaults still work without persistence')
  await expectError(await update(h, { workspaceId: 'ws1', entry: 'alpha', note: 'cannot save' }), 503, 'SETTINGS_UNAVAILABLE')
  assert.equal(h.state.invalidateCalls, 0)

  const h2 = await setup(t, { noRegistry: true })
  const provider2 = h2.state.provider()
  await expectError(await fetch(`${h2.url}/state`), 503, 'WORKSPACE_REGISTRY_UNAVAILABLE')
  assert.deepEqual(await provider2.list({ cwd: h2.ws1, scope: { id: 'chat' } }), [])
  await expectError(await update(h2, { workspaceId: 'ws1', entry: 'alpha', note: 'no registry' }), 503, 'WORKSPACE_REGISTRY_UNAVAILABLE')
  await expectError(await move(h2, { fromWorkspaceId: 'ws1', toWorkspaceId: 'ws2', entry: 'alpha' }), 503, 'WORKSPACE_REGISTRY_UNAVAILABLE')
})

async function userRootFixture(t, label = 'agents') {
  const dir = await mkdtemp(join(tmpdir(), `dsh-wsk-${label}-`))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
  const skillsDir = join(dir, 'skills')
  await mkdir(skillsDir, { recursive: true })
  return {
    id: `user:${label}`,
    title: `用户技能 · ${label}`,
    skillsDir,
    source: label === 'agents' ? 'user-agents' : 'user-dsh',
    rootLabel: label === 'agents' ? '.agents/skills' : '.dsh/skills',
  }
}

async function writeUserSkill(root, entry, name, description, body = '# User skill\n\nUse this user-level skill.') {
  const directory = join(root.skillsDir, entry)
  await mkdir(directory, { recursive: true })
  await writeFile(
    join(directory, 'SKILL.md'),
    `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`,
    'utf8',
  )
}

test('user-level skills are listed and active in every workspace by default', async (t) => {
  const root = await userRootFixture(t)
  await writeUserSkill(root, 'math-skill', 'math-skill', 'Solve math problems.')
  const h = await setup(t, { userRoots: [root] })
  const provider = h.state.provider()
  const scope = { id: 'chat' }

  const state = await getState(h)
  assert.deepEqual(state.totals, { workspaces: 3, skills: 2, validSkills: 2, globals: 0 })
  assert.deepEqual(state.workspaces.map((workspace) => workspace.id), ['ws1', 'ws2', 'ws3'], 'synthetic user roots are not workspaces')
  const math = findSkill(state, 'user:agents', 'math-skill')
  assert.ok(math, 'user-level skill is listed separately')
  assert.equal(math.userLevel, true)
  assert.equal(math.workspaceTitle, '用户技能 · agents')
  assert.equal(math.rootLabel, '.agents/skills')
  assert.equal(math.defaultAll, true)
  assert.equal(math.workspaces, null)
  assert.equal(math.global, false)
  assert.equal(math.enabledCount, 3)
  assert.deepEqual(math.effectiveWorkspaceIds, ['ws1', 'ws2', 'ws3'])
  assert.equal(findSkill(state, 'ws1', 'alpha').userLevel, false)

  let candidates = await provider.list({ cwd: h.ws1, scope })
  assert.deepEqual(candidates.map((candidate) => candidate.name), ['alpha', 'math-skill'])
  const userCandidate = candidates.find((candidate) => candidate.name === 'math-skill')
  assert.equal(userCandidate.source, 'user-agents')
  assert.equal(userCandidate.locator.disabled, false)
  assert.equal(userCandidate.locator.workspaceId, 'user:agents')
  assert.deepEqual(userCandidate.invocation, { modelInvocable: true, userInvocable: true })
  const definition = await provider.get(userCandidate, { cwd: h.ws1, scope })
  assert.equal(definition.name, 'math-skill')
  assert.equal(definition.source, 'user-agents')
  assert.match(definition.content, /Use this user-level skill/)
  assert.equal(definition.path, join(root.skillsDir, 'math-skill', 'SKILL.md'))

  candidates = await provider.list({ cwd: h.ws2, scope })
  assert.deepEqual(candidates.map((candidate) => candidate.name), ['math-skill'], 'unrelated project skills stay hidden')
  assert.equal((await provider.get(candidates[0], { cwd: h.ws2, scope })).name, 'math-skill')
  candidates = await provider.list({ cwd: h.elsewhere, scope })
  assert.deepEqual(candidates.map((candidate) => candidate.name), ['math-skill'])
  assert.equal((await provider.list())[0].locator.disabled, false, 'unscoped management sees actual definitions')
  assert.deepEqual(await provider.list({ cwd: h.ws1, scope, host: 'remote-ssh' }), [])
})

test('user-level skills support workspace selection, global override, reset, and validation', async (t) => {
  const root = await userRootFixture(t)
  await writeUserSkill(root, 'math-skill', 'math-skill', 'Solve math problems.')
  const h = await setup(t, { userRoots: [root] })
  const provider = h.state.provider()
  const scope = { id: 'chat' }
  const target = { workspaceId: 'user:agents', entry: 'math-skill' }

  let response = await update(h, { ...target, workspaces: ['ws1'] })
  assert.equal(response.status, 200)
  let state = (await response.json()).state
  let math = findSkill(state, 'user:agents', 'math-skill')
  assert.deepEqual(math.workspaces, ['ws1'])
  assert.equal(math.global, false)
  assert.equal(math.defaultAll, false)
  assert.equal(math.enabledCount, 1)
  assert.deepEqual(math.effectiveWorkspaceIds, ['ws1'])
  assert.equal(h.state.invalidateCalls, 1)
  let candidates = await provider.list({ cwd: h.ws1, scope })
  let candidate = candidates.find((item) => item.name === 'math-skill')
  assert.equal(candidate.locator.disabled, false)
  assert.equal((await provider.get(candidate, { cwd: h.ws1, scope })).name, 'math-skill')
  candidates = await provider.list({ cwd: h.ws2, scope })
  assert.deepEqual(candidates.map((item) => item.name), ['math-skill'], 'unselected workspaces receive a disabled shadow')
  assert.equal(candidates[0].locator.disabled, true)
  assert.deepEqual(candidates[0].invocation, { modelInvocable: false, userInvocable: false })
  assert.equal(await provider.get(candidates[0], { cwd: h.ws2, scope }), undefined)

  response = await update(h, { ...target, global: true })
  state = (await response.json()).state
  math = findSkill(state, 'user:agents', 'math-skill')
  assert.equal(math.global, true)
  assert.deepEqual(math.workspaces, ['ws1'], 'global preserves the explicit list')
  assert.deepEqual(math.effectiveWorkspaceIds, ['ws1', 'ws2', 'ws3'])
  assert.equal(h.state.invalidateCalls, 2)
  candidate = (await provider.list({ cwd: h.ws2, scope })).find((item) => item.name === 'math-skill')
  assert.equal(candidate.locator.disabled, false)
  assert.equal((await provider.get(candidate, { cwd: h.ws2, scope })).name, 'math-skill')

  response = await update(h, { ...target, global: false, workspaces: ['ws2', 'ws2', 'ws1'] })
  state = (await response.json()).state
  math = findSkill(state, 'user:agents', 'math-skill')
  assert.equal(math.global, false)
  assert.deepEqual(math.workspaces, ['ws2', 'ws1'], 'explicit assignments are normalized')
  assert.deepEqual(math.effectiveWorkspaceIds, ['ws1', 'ws2'])
  assert.equal(h.state.invalidateCalls, 3)

  response = await update(h, { ...target, workspaces: [] })
  state = (await response.json()).state
  math = findSkill(state, 'user:agents', 'math-skill')
  assert.equal(math.enabledCount, 0)
  assert.deepEqual(math.effectiveWorkspaceIds, [])
  assert.equal(h.state.invalidateCalls, 4)
  assert.equal((await provider.list({ cwd: h.ws1, scope })).find((item) => item.name === 'math-skill').locator.disabled, true)
  assert.equal((await provider.list({ cwd: h.ws1 })).find((item) => item.name === 'math-skill').locator.disabled, false, 'management lookups still see the definition')

  response = await update(h, { ...target, global: false, workspaces: null })
  state = (await response.json()).state
  math = findSkill(state, 'user:agents', 'math-skill')
  assert.equal(math.workspaces, null)
  assert.equal(math.defaultAll, true)
  assert.deepEqual(math.effectiveWorkspaceIds, ['ws1', 'ws2', 'ws3'])
  assert.equal(h.state.invalidateCalls, 5)
  assert.equal((await provider.list({ cwd: h.ws2, scope }))[0].locator.disabled, false)

  await expectError(await update(h, { ...target, workspaces: ['ws1', 'ghost'] }), 404, 'UNKNOWN_WORKSPACE')
  await expectError(await update(h, { ...target, workspaces: ['user:agents'] }), 404, 'UNKNOWN_WORKSPACE')
  await expectError(await update(h, { workspaceId: 'ws1', entry: 'alpha', workspaces: ['user:agents'] }), 404, 'UNKNOWN_WORKSPACE')
  await expectError(await update(h, { workspaceId: 'user:ghost', entry: 'math-skill', note: 'x' }), 404, 'UNKNOWN_WORKSPACE')
  await expectError(await update(h, { workspaceId: 'user:agents', entry: 'missing', note: 'x' }), 404, 'NOT_FOUND')
  assert.equal(h.state.invalidateCalls, 5, 'rejected updates do not invalidate the catalog')
})

test('user-level notes and assignments persist across a plugin reload', async (t) => {
  const root = await userRootFixture(t, 'dsh')
  await writeUserSkill(root, 'mechanical-drafting', 'mechanical-drafting', 'Mechanical drafting reference.')
  const h = await setup(t, { userRoots: [root] })
  const target = { workspaceId: 'user:dsh', entry: 'mechanical-drafting' }
  const response = await update(h, { ...target, note: '先查公差与制图标准。', workspaces: ['ws2'] })
  assert.equal(response.status, 200)
  assert.equal(findSkill((await response.json()).state, 'user:dsh', 'mechanical-drafting').rootLabel, '.dsh/skills')

  const h2 = await setup(t, { profileDir: h.profileDir, userRoots: [root] })
  const state = await getState(h2)
  const skill = findSkill(state, 'user:dsh', 'mechanical-drafting')
  assert.equal(skill.note, '先查公差与制图标准。')
  assert.deepEqual(skill.workspaces, ['ws2'])
  assert.deepEqual(skill.effectiveWorkspaceIds, ['ws2'])
  assert.equal(skill.userLevel, true)
  assert.equal(h2.state.invalidateCalls, 0)
  const provider = h2.state.provider()
  const scope = { id: 'chat' }
  assert.equal((await provider.list({ cwd: h2.ws2, scope }))[0].locator.disabled, false)
  const ws1Candidates = await provider.list({ cwd: h2.ws1, scope })
  assert.equal(ws1Candidates.find((item) => item.name === 'mechanical-drafting').locator.disabled, true)
})

test('an enabled project skill wins over a user skill; a disabled project shadow hides it', async (t) => {
  const root = await userRootFixture(t)
  await writeUserSkill(root, 'math-skill', 'math-skill', 'User math.', '# User math\n\nUSER-BODY')
  const h = await setup(t, { userRoots: [root] })
  const provider = h.state.provider()
  const scope = { id: 'chat' }

  let response = await update(h, { workspaceId: 'user:agents', entry: 'math-skill', global: true })
  assert.equal(response.status, 200)
  await writeSkill(h.ws2, 'math-local', 'math-skill', 'Project math.', '# Project math\n\nPROJECT-BODY')
  let state = await getState(h)
  assert.equal(findSkill(state, 'user:agents', 'math-skill').global, true)
  assert.ok(findSkill(state, 'ws2', 'math-local'))

  let candidate = (await provider.list({ cwd: h.ws2, scope })).find((item) => item.name === 'math-skill')
  assert.equal(candidate.locator.workspaceId, 'ws2')
  assert.equal(candidate.source, 'project-dsh')
  assert.equal(candidate.locator.disabled, false)
  let definition = await provider.get(candidate, { cwd: h.ws2, scope })
  assert.equal(definition.source, 'project-dsh')
  assert.match(definition.content, /PROJECT-BODY/)
  candidate = (await provider.list({ cwd: h.ws1, scope })).find((item) => item.name === 'math-skill')
  assert.equal(candidate.source, 'user-agents')
  definition = await provider.get(candidate, { cwd: h.ws1, scope })
  assert.match(definition.content, /USER-BODY/)

  response = await update(h, { workspaceId: 'ws2', entry: 'math-local', workspaces: [] })
  assert.equal(response.status, 200)
  candidate = (await provider.list({ cwd: h.ws2, scope })).find((item) => item.name === 'math-skill')
  assert.equal(candidate.locator.workspaceId, 'ws2')
  assert.equal(candidate.locator.disabled, true, 'project shadow outranks the globally enabled user skill')
  assert.equal(await provider.get(candidate, { cwd: h.ws2, scope }), undefined)
  candidate = (await provider.list({ cwd: h.ws1, scope })).find((item) => item.name === 'math-skill')
  assert.equal(candidate.source, 'user-agents')
  assert.equal(candidate.locator.disabled, false, 'other workspaces still use the user skill')
})

test('invalid user-level skills can carry notes but cannot be enabled', async (t) => {
  const root = await userRootFixture(t)
  await writeUserSkill(root, 'bad-user', 'Bad_User_Skill', 'Invalid declared name.')
  const h = await setup(t, { userRoots: [root] })
  let state = await getState(h)
  const bad = findSkill(state, 'user:agents', 'bad-user')
  assert.equal(bad.valid, false)
  assert.equal(bad.userLevel, true)
  const target = { workspaceId: 'user:agents', entry: 'bad-user' }
  await expectError(await update(h, { ...target, global: true }), 409, 'SKILL_INVALID')
  await expectError(await update(h, { ...target, workspaces: ['ws1'] }), 409, 'SKILL_INVALID')
  const response = await update(h, { ...target, note: '修复前先记下问题。' })
  assert.equal(response.status, 200)
  state = (await response.json()).state
  assert.equal(findSkill(state, 'user:agents', 'bad-user').note, '修复前先记下问题。')
  assert.equal(h.state.invalidateCalls, 0)
  const candidates = await h.state.provider().list({ cwd: h.ws1, scope: { id: 'chat' } })
  assert.deepEqual(candidates.map((item) => item.name), ['alpha'], 'invalid definitions never reach the registry provider')
})

test('an exact user-level copy replaces its workspace duplicate and receives its note', async (t) => {
  const root = await userRootFixture(t)
  await writeUserSkill(root, 'alpha', 'alpha', 'Alpha workspace skill.', '# Skill\n\nFollow these steps.')
  const h = await setup(t, { userRoots: [root] })
  const provider = h.state.provider()
  const scope = { id: 'chat' }

  // Start with a note on the workspace copy, exactly like the reported case.
  let response = await update(h, { workspaceId: 'ws1', entry: 'alpha', note: '前端设计' })
  assert.equal(response.status, 200)
  let state = (await response.json()).state
  assert.deepEqual(state.totals, { workspaces: 3, skills: 1, validSkills: 1, globals: 0 })
  assert.equal(findSkill(state, 'ws1', 'alpha'), undefined, 'the identical workspace card is hidden')
  let skill = findSkill(state, 'user:agents', 'alpha')
  assert.ok(skill, 'the user-level card is canonical')
  assert.equal(skill.note, '前端设计')
  assert.equal(skill.defaultAll, true)
  assert.deepEqual(skill.effectiveWorkspaceIds, ['ws1', 'ws2', 'ws3'])
  assert.equal(state.revision, 2, 'the note was copied to the canonical settings record')
  const stored = JSON.parse(await readFile(settingsFileFor(h.profileDir), 'utf8'))
  assert.equal(stored.skills['user:agents/alpha'].note, '前端设计')
  assert.equal(stored.skills['ws1/alpha'].note, '前端设计', 'the original note is not destroyed')

  for (const workspace of [h.ws1, h.ws2]) {
    const candidates = await provider.list({ cwd: workspace, scope })
    const candidate = candidates.find((item) => item.name === 'alpha')
    assert.equal(candidate.locator.workspaceId, 'user:agents')
    assert.equal(candidate.source, 'user-agents')
    assert.equal(candidate.locator.disabled, false)
    assert.equal((await provider.get(candidate, { cwd: workspace, scope })).path, join(root.skillsDir, 'alpha', 'SKILL.md'))
  }
  assert.equal((await provider.list()).filter((item) => item.name === 'alpha').length, 1)

  // The visible card is the single source of truth: narrowing it must not let
  // the hidden workspace copy silently re-enable the skill in ws1.
  response = await update(h, { workspaceId: 'user:agents', entry: 'alpha', workspaces: ['ws2'] })
  state = (await response.json()).state
  skill = findSkill(state, 'user:agents', 'alpha')
  assert.equal(skill.note, '前端设计')
  assert.deepEqual(skill.effectiveWorkspaceIds, ['ws2'])
  let candidate = (await provider.list({ cwd: h.ws1, scope })).find((item) => item.name === 'alpha')
  assert.equal(candidate.locator.disabled, true)
  assert.equal(candidate.locator.workspaceId, 'user:agents')
  assert.equal(await provider.get(candidate, { cwd: h.ws1, scope }), undefined)
  candidate = (await provider.list({ cwd: h.ws2, scope })).find((item) => item.name === 'alpha')
  assert.equal(candidate.locator.disabled, false)

  // Once the workspace copy becomes genuinely different, it is a separate
  // workspace-specific variant again rather than being lost.
  await writeSkill(h.ws1, 'alpha', 'alpha', 'Alpha workspace skill.', '# Workspace variant')
  state = await getState(h)
  assert.ok(findSkill(state, 'ws1', 'alpha'))
  assert.equal(findSkill(state, 'ws1', 'alpha').note, '前端设计')
  assert.equal(findSkill(state, 'user:agents', 'alpha').note, '前端设计')
  candidate = (await provider.list({ cwd: h.ws1, scope })).find((item) => item.name === 'alpha')
  assert.equal(candidate.source, 'project-dsh', 'a distinct workspace variant follows normal precedence')
  assert.equal(candidate.locator.disabled, false)
})

test('duplicate detection hashes nested files, not just SKILL.md', async (t) => {
  const root = await userRootFixture(t)
  const h = await setup(t, { userRoots: [root] })
  const shared = ['frontend-design', 'frontend-design', 'Frontend design.', '# Frontend design\n\nShared instructions.']
  await writeUserSkill(root, ...shared)
  await writeSkill(h.ws2, ...shared)
  await mkdir(join(root.skillsDir, 'frontend-design', 'references'), { recursive: true })
  await mkdir(join(skillsDirOf(h.ws2), 'frontend-design', 'references'), { recursive: true })
  const relative = join('references', 'checklist.md')
  await writeFile(join(root.skillsDir, 'frontend-design', relative), 'same checklist', 'utf8')
  await writeFile(join(skillsDirOf(h.ws2), 'frontend-design', relative), 'same checklist', 'utf8')

  let state = await getState(h)
  assert.equal(state.skills.filter((skill) => skill.name === 'frontend-design').length, 1)
  assert.ok(findSkill(state, 'user:agents', 'frontend-design'))

  // SKILL.md stays byte-identical; only a bundled reference differs.
  await writeFile(join(skillsDirOf(h.ws2), 'frontend-design', relative), 'workspace-specific checklist', 'utf8')
  state = await getState(h)
  const variants = state.skills.filter((skill) => skill.name === 'frontend-design')
  assert.equal(variants.length, 2)
  assert.deepEqual(variants.map((skill) => [skill.workspaceId, skill.userLevel]).sort(), [
    ['user:agents', true],
    ['ws2', false],
  ])
})

test('identical copies in two user roots collapse to the first root and keep a hidden note', async (t) => {
  const dshRoot = await userRootFixture(t, 'dsh')
  const agentsRoot = await userRootFixture(t, 'agents')
  const shared = ['math-skill', 'math-skill', 'Solve math problems.', '# Math\n\nSame content in both roots.']
  await writeUserSkill(dshRoot, ...shared)
  await writeUserSkill(agentsRoot, ...shared)
  const h = await setup(t, { userRoots: [dshRoot, agentsRoot] })
  const provider = h.state.provider()

  let response = await update(h, { workspaceId: 'user:agents', entry: 'math-skill', note: '数学推导' })
  assert.equal(response.status, 200)
  let state = (await response.json()).state
  const matches = state.skills.filter((skill) => skill.name === 'math-skill')
  assert.equal(matches.length, 1)
  assert.equal(matches[0].workspaceId, 'user:dsh')
  assert.equal(matches[0].note, '数学推导')
  assert.equal(matches[0].effectiveWorkspaceIds.length, 3)
  const candidates = (await provider.list({ cwd: h.ws1, scope: { id: 'chat' } })).filter((item) => item.name === 'math-skill')
  assert.equal(candidates.length, 1)
  assert.equal(candidates[0].source, 'user-dsh')

  response = await update(h, { workspaceId: 'user:dsh', entry: 'math-skill', workspaces: [] })
  state = (await response.json()).state
  assert.equal(findSkill(state, 'user:dsh', 'math-skill').enabledCount, 0)
  assert.equal(findSkill(state, 'user:dsh', 'math-skill').note, '数学推导')
  const hidden = (await provider.list({ cwd: h.ws1, scope: { id: 'chat' } })).find((item) => item.name === 'math-skill')
  assert.equal(hidden.locator.disabled, true)
  assert.equal(hidden.source, 'user-dsh', 'the second user root must not resurrect the disabled skill')
  assert.equal(await provider.get(hidden, { cwd: h.ws1, scope: { id: 'chat' } }), undefined)
})

test('translation endpoint caches a successful translation, reports it in state, and restores it after reload', async (t) => {
  const translated = '这个技能帮助工程师通过细致测试构建可靠的 Web 应用。'
  const calls = []
  const translationFetch = async (url, options) => {
    calls.push({ url, options })
    return fakeTranslationResponse(translated)
  }
  const h = await setup(t, { pluginConfig: { translationFetch } })
  h.state.provider()
  let state = await getState(h)
  let skill = findSkill(state, 'ws1', 'alpha')
  assert.equal(skill.description, 'Alpha workspace skill.')
  assert.equal(skill.translationNeeded, true)
  assert.equal(skill.descriptionTranslation, null)

  let response = await translate(h, { id: skill.id })
  assert.equal(response.status, 200)
  let body = await response.json()
  assert.equal(body.ok, true)
  assert.equal(body.id, skill.id)
  assert.equal(body.cached, false)
  assert.equal(body.cacheSaved, true)
  assert.deepEqual(body.translation, { text: translated, targetLanguage: 'zh-CN' })
  assert.equal(calls.length, 1)
  assert.deepEqual(JSON.parse(calls[0].options.body), ['Alpha workspace skill.'])
  assert.equal(calls[0].options.credentials, 'omit')
  assert.equal(calls[0].options.redirect, 'error')

  state = await getState(h)
  skill = findSkill(state, 'ws1', 'alpha')
  assert.equal(skill.description, 'Alpha workspace skill.', 'the original description is never overwritten')
  assert.deepEqual(skill.descriptionTranslation, { text: translated, targetLanguage: 'zh-CN' })
  assert.equal(skill.translationNeeded, true)

  response = await translate(h, { id: skill.id })
  assert.equal(response.status, 200)
  body = await response.json()
  assert.equal(body.cached, true)
  assert.equal(body.cacheSaved, true)
  assert.equal(calls.length, 1, 'a cached translation does not call the provider again')

  const cacheFile = translationFileFor(h.profileDir)
  const cache = JSON.parse(await readFile(cacheFile, 'utf8'))
  assert.equal(cache.version, 1)
  assert.equal(Object.keys(cache.entries).length, 1)

  const h2 = await setup(t, {
    profileDir: h.profileDir,
    pluginConfig: {
      translationFetch: async () => {
        throw new Error('the reloaded plugin must use its translation cache')
      },
    },
  })
  state = await getState(h2)
  skill = findSkill(state, 'ws1', 'alpha')
  assert.deepEqual(skill.descriptionTranslation, { text: translated, targetLanguage: 'zh-CN' })
  response = await translate(h2, { id: skill.id })
  assert.equal(response.status, 200)
  body = await response.json()
  assert.equal(body.cached, true)
  assert.equal(body.cacheSaved, true)
})

test('concurrent translation requests share one provider call', async (t) => {
  let calls = 0
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const h = await setup(t, {
    pluginConfig: {
      translationFetch: async () => {
        calls += 1
        await gate
        return fakeTranslationResponse('并发请求共享的中文译文。')
      },
    },
  })
  const state = await getState(h)
  const skill = findSkill(state, 'ws1', 'alpha')
  const first = translate(h, { id: skill.id })
  const second = translate(h, { id: skill.id })
  for (let attempt = 0; attempt < 100 && calls === 0; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  assert.equal(calls, 1)
  release()
  const responses = await Promise.all([first, second])
  assert.deepEqual(responses.map((response) => response.status), [200, 200])
  const bodies = await Promise.all(responses.map((response) => response.json()))
  assert.deepEqual(bodies.map((body) => body.cached).sort(), [false, true])
  assert.deepEqual(bodies.map((body) => body.translation.text), ['并发请求共享的中文译文。', '并发请求共享的中文译文。'])
  assert.equal(calls, 1)
})

test('translation failures use stable codes, are not cached, and can be retried', async (t) => {
  let mode = 'offline'
  const h = await setup(t, {
    pluginConfig: {
      translationFetch: async () => {
        if (mode === 'offline') throw new TypeError('offline')
        if (mode === 'http') return fakeTranslationResponse('', { ok: false, status: 503 })
        if (mode === 'invalid') return fakeTranslationResponse('', { raw: 'not json' })
        return fakeTranslationResponse('服务恢复后返回的中文译文。')
      },
    },
  })
  const state = await getState(h)
  const skill = findSkill(state, 'ws1', 'alpha')
  await expectError(await translate(h, { id: skill.id }), 503, 'TRANSLATION_UNAVAILABLE')
  mode = 'http'
  await expectError(await translate(h, { id: skill.id }), 502, 'TRANSLATION_FAILED')
  mode = 'invalid'
  await expectError(await translate(h, { id: skill.id }), 502, 'TRANSLATION_INVALID_RESPONSE')
  assert.equal(findSkill(await getState(h), 'ws1', 'alpha').descriptionTranslation, null)
  await assert.rejects(readFile(translationFileFor(h.profileDir), 'utf8'), (error) => error?.code === 'ENOENT')

  await writeSkill(h.ws2, 'too-long', 'too-long', `Long description ${'word '.repeat(1400)}`)
  const longSkill = findSkill(await getState(h), 'ws2', 'too-long')
  await expectError(await translate(h, { id: longSkill.id }), 400, 'TRANSLATION_TOO_LONG')

  mode = 'ok'
  const response = await translate(h, { id: skill.id })
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.cached, false)
  assert.equal(body.translation.text, '服务恢复后返回的中文译文。')
})

test('translation requests validate ids and skip descriptions that need no translation', async (t) => {
  let calls = 0
  const h = await setup(t, {
    pluginConfig: {
      translationFetch: async () => {
        calls += 1
        return fakeTranslationResponse('不应被调用。')
      },
    },
  })
  await writeSkill(h.ws2, 'chinese', 'chinese', '这是一个完全用中文写成的技能说明。')
  const state = await getState(h)
  const chinese = findSkill(state, 'ws2', 'chinese')
  assert.equal(chinese.translationNeeded, false)
  assert.equal(chinese.descriptionTranslation, null)
  await expectError(await translate(h, []), 400, 'BAD_REQUEST')
  await expectError(await translate(h, {}), 400, 'BAD_REQUEST')
  await expectError(await translate(h, { id: 42 }), 400, 'BAD_REQUEST')
  await expectError(await translate(h, { id: 'missing' }), 404, 'NOT_FOUND')
  await expectError(await translate(h, { id: chinese.id }), 400, 'NOTHING_TO_TRANSLATE')
  assert.equal(calls, 0)
  const response = await fetch(`${h.url}/translate`)
  assert.equal(response.headers.get('allow'), 'POST')
  await expectError(response, 405, 'METHOD_NOT_ALLOWED')
})
