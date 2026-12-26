import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { parseSkillDocument } from '../lib.js'
import {
  NOTE_MAX_LENGTH,
  STORE_VERSION,
  emptySettings,
  getSetting,
  isEnabledForWorkspace,
  loadSettings,
  moveSetting,
  normalizeSettings,
  sanitizeGlobal,
  sanitizeNote,
  sanitizeWorkspaces,
  saveSettings,
  settingsFileFor,
  skillKey,
  updateSetting,
} from '../store.js'

function expectHttpError(fn, status, code) {
  assert.throws(fn, (error) => {
    assert.equal(error.status, status)
    assert.equal(error.code, code)
    return true
  })
}

test('empty settings have a stable path and version', () => {
  assert.equal(STORE_VERSION, 2)
  assert.deepEqual(emptySettings(), { version: 2, revision: 0, skills: {} })
  assert.equal(settingsFileFor('P'), join('P', 'plugin-data', 'dsh-workspace-skills', 'settings.json'))
  assert.equal(skillKey('workspace-a', 'demo'), 'workspace-a/demo')
})

test('normalizeSettings tolerates old and malformed records', () => {
  const normalized = normalizeSettings({
    version: 1,
    revision: 7,
    conversations: [{ id: 'old' }],
    skills: {
      'a/one': { note: '  first\r\nsecond  ', global: true, workspaces: ['w1', 'w2', 'w1'], sessions: ['s1'] },
      'a/two': { note: 42, global: 'yes', workspaces: [' w2 ', '', 3], sessions: ['s2'] },
      'a/three': { note: '   ', global: false, workspaces: null },
      'a/four': 'bad',
      '': { note: 'no key' },
    },
  })
  assert.deepEqual(normalized, {
    version: 2,
    revision: 7,
    skills: {
      'a/one': { note: 'first\nsecond', global: true, workspaces: ['w1', 'w2'] },
      'a/two': { workspaces: ['w2'] },
    },
  })
  assert.deepEqual(normalizeSettings(null), emptySettings())
  assert.deepEqual(normalizeSettings({ skills: [], revision: -1 }), emptySettings())
  assert.equal(normalizeSettings({ skills: {}, revision: 1.5 }).revision, 0)
})

test('getSetting returns detached defaults and copies arrays', () => {
  const settings = {
    version: 2,
    revision: 1,
    skills: { 'a/one': { note: 'hello', global: true, workspaces: ['w1'] } },
  }
  const view = getSetting(settings, 'a/one')
  assert.deepEqual(view, { note: 'hello', global: true, workspaces: ['w1'] })
  view.workspaces.push('mutated')
  assert.deepEqual(settings.skills['a/one'].workspaces, ['w1'])
  assert.deepEqual(getSetting(settings, 'missing'), { note: '', global: false, workspaces: null })
  assert.deepEqual(getSetting(null, 'missing'), { note: '', global: false, workspaces: null })
})

test('sanitizers normalize input and reject invalid types and sizes', () => {
  assert.equal(sanitizeNote('  first\r\nsecond\rthird  '), 'first\nsecond\nthird')
  assert.equal(sanitizeNote('a'.repeat(NOTE_MAX_LENGTH)).length, NOTE_MAX_LENGTH)
  expectHttpError(() => sanitizeNote('a'.repeat(NOTE_MAX_LENGTH + 1)), 400, 'NOTE_TOO_LONG')
  expectHttpError(() => sanitizeNote(12), 400, 'INVALID_NOTE')
  assert.equal(sanitizeGlobal(false), false)
  expectHttpError(() => sanitizeGlobal('true'), 400, 'INVALID_GLOBAL')
  assert.equal(sanitizeWorkspaces(null), null)
  assert.deepEqual(sanitizeWorkspaces([' w1 ', 'w2', 'w1']), ['w1', 'w2'])
  assert.deepEqual(sanitizeWorkspaces([]), [])
  expectHttpError(() => sanitizeWorkspaces('w1'), 400, 'INVALID_WORKSPACES')
  expectHttpError(() => sanitizeWorkspaces([1]), 400, 'INVALID_WORKSPACES')
  expectHttpError(() => sanitizeWorkspaces(['']), 400, 'INVALID_WORKSPACES')
  expectHttpError(() => sanitizeWorkspaces(['a'.repeat(257)]), 400, 'INVALID_WORKSPACES')
  expectHttpError(() => sanitizeWorkspaces(Array.from({ length: 501 }, (_, i) => `w${i}`)), 400, 'TOO_MANY_WORKSPACES')
})

test('updateSetting builds compact records, merges patches, and removes empty records', () => {
  const original = emptySettings()
  const one = updateSetting(original, 'w1/demo', { note: '  remember this\r\nline two  ' })
  assert.deepEqual(one, {
    version: 2,
    revision: 1,
    skills: { 'w1/demo': { note: 'remember this\nline two' } },
  })
  assert.deepEqual(original, emptySettings())
  const two = updateSetting(one, 'w1/demo', { global: true, workspaces: ['w1', 'w2'] })
  assert.deepEqual(two.skills['w1/demo'], {
    note: 'remember this\nline two',
    global: true,
    workspaces: ['w1', 'w2'],
  })
  const three = updateSetting(two, 'w1/demo', { workspaces: [] })
  assert.deepEqual(three.skills['w1/demo'], {
    note: 'remember this\nline two',
    global: true,
    workspaces: [],
  })
  const four = updateSetting(three, 'w1/demo', { note: '', global: false, workspaces: null })
  assert.deepEqual(four, { version: 2, revision: 4, skills: {} })
  assert.ok(Object.hasOwn(two.skills, 'w1/demo'))
})

test('moveSetting transfers a record, overwrites stale targets, and clears stale targets when source is absent', () => {
  const settings = {
    version: 2,
    revision: 4,
    skills: {
      'from/demo': { note: 'move me', workspaces: ['from', 'to'] },
      'target/stale': { note: 'old skill', global: true },
      'elsewhere/stale': { note: 'old skill' },
    },
  }
  const same = moveSetting(settings, 'from/demo', 'from/demo')
  assert.equal(same.changed, false)
  assert.equal(same.settings, settings)
  const changed = moveSetting(settings, 'from/demo', 'target/stale')
  assert.equal(changed.changed, true)
  assert.equal(changed.settings.revision, 5)
  assert.deepEqual(changed.settings.skills['target/stale'], { note: 'move me', workspaces: ['from', 'to'] })
  assert.equal(Object.hasOwn(changed.settings.skills, 'from/demo'), false)
  assert.ok(settings.skills['from/demo'], 'input is not mutated')
  const stale = moveSetting(changed.settings, 'not/here', 'elsewhere/stale')
  assert.equal(stale.changed, true)
  assert.equal(stale.settings.revision, 6)
  assert.equal(Object.hasOwn(stale.settings.skills, 'elsewhere/stale'), false)
  const absent = moveSetting(stale.settings, 'x/y', 'z/w')
  assert.equal(absent.changed, false)
  assert.equal(absent.settings, stale.settings)
})

test('workspace and global activation semantics', () => {
  const base = getSetting(emptySettings(), 'none')
  assert.equal(isEnabledForWorkspace(base, { workspaceId: 'w1', isInWorkspace: true }), true)
  assert.equal(isEnabledForWorkspace(base, { workspaceId: 'w2', isInWorkspace: false }), false)
  assert.equal(isEnabledForWorkspace(base, { workspaceId: 'w1', isInWorkspace: undefined }), false)
  const explicit = { note: '', global: false, workspaces: ['w2', 'w3'] }
  assert.equal(isEnabledForWorkspace(explicit, { workspaceId: 'w1', isInWorkspace: true }), false)
  assert.equal(isEnabledForWorkspace(explicit, { workspaceId: 'w2', isInWorkspace: false }), true)
  assert.equal(isEnabledForWorkspace(explicit, { workspaceId: 'w1', isInWorkspace: false }), false)
  assert.equal(isEnabledForWorkspace(explicit, { workspaceId: undefined, isInWorkspace: true }), false)
  const disabled = { note: '', global: false, workspaces: [] }
  assert.equal(isEnabledForWorkspace(disabled, { workspaceId: 'w1', isInWorkspace: true }), false)
  const global = { note: '', global: true, workspaces: [] }
  assert.equal(isEnabledForWorkspace(global, { workspaceId: 'anything', isInWorkspace: false }), true)
  assert.equal(isEnabledForWorkspace(global, { workspaceId: undefined, isInWorkspace: false }), true)
})

test('loadSettings and saveSettings round-trip and recover corrupt files', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-wsk-store-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
  const file = settingsFileFor(root)

  const missing = await loadSettings(file)
  assert.equal(missing.recovered, false)
  assert.deepEqual(missing.settings, emptySettings())

  const saved = updateSetting(emptySettings(), 'w1/demo', { note: 'hello', workspaces: ['w1', 'w2'] })
  await saveSettings(file, saved)
  const reloaded = await loadSettings(file)
  assert.equal(reloaded.recovered, false)
  assert.deepEqual(reloaded.settings, saved)
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), saved)
  assert.deepEqual(await readdir(dirname(file)), ['settings.json'], 'temporary file is renamed away')

  await writeFile(file, '{ broken json', 'utf8')
  const corrupt = await loadSettings(file)
  assert.equal(corrupt.recovered, true)
  assert.deepEqual(corrupt.settings, emptySettings())
  const names = await readdir(dirname(file))
  assert.equal(names.includes('settings.json'), false)
  const backup = names.find((name) => name.startsWith('settings.json.corrupt-'))
  assert.ok(backup, 'corrupt bytes are kept aside')
  assert.equal(await readFile(join(dirname(file), backup), 'utf8'), '{ broken json')

  await writeFile(file, '[]', 'utf8')
  const wrongRoot = await loadSettings(file)
  assert.equal(wrongRoot.recovered, true)
  assert.deepEqual(wrongRoot.settings, emptySettings())
})

test('parseSkillDocument returns registry-ready definitions', () => {
  const parsed = parseSkillDocument([
    '\uFEFF---',
    'name: demo-skill',
    'description: Demo skill description',
    'whenToUse: When testing the parser',
    'disable-model-invocation: true',
    'user-invocable: false',
    '---',
    '',
    '# Demo',
    '',
    'Body with instructions.',
    '',
  ].join('\n'))
  assert.deepEqual(parsed, {
    name: 'demo-skill',
    description: 'Demo skill description',
    whenToUse: 'When testing the parser',
    invocation: { modelInvocable: false, userInvocable: false },
    content: '# Demo\n\nBody with instructions.',
  })
  const defaults = parseSkillDocument('---\nname: plain-skill\ndescription: Plain\n---\nBody\n')
  assert.deepEqual(defaults, {
    name: 'plain-skill',
    description: 'Plain',
    invocation: { modelInvocable: true, userInvocable: true },
    content: 'Body',
  })
  assert.equal(parseSkillDocument('---\nname: Bad_Name\ndescription: Bad\n---\nBody'), null)
  assert.equal(parseSkillDocument('---\nname: missing-description\n---\nBody'), null)
  assert.equal(parseSkillDocument('# No frontmatter'), null)
})
