import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HttpError, inspectWorkspace, listWorkspaceSkills, moveSkill, parseSkillFrontmatter, skillsDirOf } from '../lib.js'

async function makeTemp(prefix = 'dsh-wsk-lib-') {
  return mkdtemp(join(tmpdir(), prefix))
}

function frontmatter(name, description, body = '# Skill\n') {
  return `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}`
}

async function writeDirSkill(workspace, entry, name, description, options = {}) {
  const dir = join(skillsDirOf(workspace), entry)
  await mkdir(dir, { recursive: true })
  const text = options.raw ?? frontmatter(name, description)
  await writeFile(join(dir, 'SKILL.md'), text, 'utf8')
  for (const [relative, content] of Object.entries(options.extra ?? {})) {
    const target = join(dir, relative)
    await mkdir(join(target, '..'), { recursive: true })
    await writeFile(target, content, 'utf8')
  }
  return dir
}

async function writeFlatSkill(workspace, filename, name, description, raw) {
  const dir = skillsDirOf(workspace)
  await mkdir(dir, { recursive: true })
  const target = join(dir, filename)
  await writeFile(target, raw ?? frontmatter(name, description), 'utf8')
  return target
}

async function exists(path) {
  try {
    await stat(path)
    return true
  } catch (error) {
    if (error.code === 'ENOENT') return false
    throw error
  }
}

test('parseSkillFrontmatter reads plain, quoted, folded and literal values', () => {
  const simple = parseSkillFrontmatter(frontmatter('simple-skill', 'A simple description'))
  assert.equal(simple.hasFrontmatter, true)
  assert.equal(simple.name, 'simple-skill')
  assert.equal(simple.description, 'A simple description')
  assert.deepEqual(simple.issues, [])

  const foldedText = [
    '\uFEFF---',
    'name: "folded-skill"',
    'description: >-',
    '  first line',
    '  second line',
    '',
    '  third paragraph',
    'license: MIT',
    '---',
    '',
    'Body text',
  ].join('\r\n')
  const folded = parseSkillFrontmatter(foldedText)
  assert.equal(folded.name, 'folded-skill')
  assert.equal(folded.description, 'first line second line\nthird paragraph')
  assert.deepEqual(folded.issues, [])

  const literal = parseSkillFrontmatter("---\nname: 'literal-skill'\ndescription: |\n  line one\n  line two\n---\nbody")
  assert.equal(literal.name, 'literal-skill')
  assert.equal(literal.description, 'line one\nline two')
  assert.deepEqual(literal.issues, [])

  const blockThenKey = parseSkillFrontmatter('---\nname: block-key\ndescription: |-\n  alpha\n  beta\nother: value\n---\n')
  assert.equal(blockThenKey.description, 'alpha\nbeta')
  assert.deepEqual(blockThenKey.issues, [])
})

test('parseSkillFrontmatter reports missing and invalid metadata', () => {
  const missing = parseSkillFrontmatter('# Just a markdown file\n')
  assert.equal(missing.hasFrontmatter, false)
  assert.equal(missing.issues.length, 1)

  const unclosed = parseSkillFrontmatter('---\nname: unclosed\n')
  assert.equal(unclosed.hasFrontmatter, false)

  const invalid = parseSkillFrontmatter('---\nname: Bad_Name\n---\nbody')
  assert.equal(invalid.hasFrontmatter, true)
  assert.equal(invalid.name, 'Bad_Name')
  assert.equal(invalid.issues.length, 2)
  assert.match(invalid.issues[0], /kebab-case/)
  assert.match(invalid.issues[1], /description/)
})

test('listWorkspaceSkills discovers directory and flat skills and ignores other entries', async (t) => {
  const workspace = await makeTemp()
  t.after(() => rm(workspace, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))

  await writeDirSkill(workspace, 'alpha', 'alpha', 'Alpha skill for testing.', {
    extra: { 'references/guide.md': 'guide content' },
  })
  await writeFlatSkill(workspace, 'flat-skill.md', 'flat-skill', 'Flat file skill.')
  await writeDirSkill(workspace, 'bad-name', 'Bad_Name', '')
  await writeDirSkill(workspace, 'broken', '', '', { raw: '# No frontmatter here\n' })
  await mkdir(join(skillsDirOf(workspace), 'empty-dir'), { recursive: true })
  await writeDirSkill(workspace, '.hidden', 'hidden', 'Should not be listed.')
  await writeFile(join(skillsDirOf(workspace), 'notes.txt'), 'not a skill', 'utf8')

  const result = await listWorkspaceSkills(workspace)
  assert.equal(result.skillsDirExists, true)
  assert.deepEqual(
    result.skills.map((skill) => skill.entry).sort(),
    ['alpha', 'bad-name', 'broken', 'flat-skill.md'],
  )

  const byEntry = Object.fromEntries(result.skills.map((skill) => [skill.entry, skill]))
  assert.equal(byEntry.alpha.kind, 'dir')
  assert.equal(byEntry.alpha.valid, true)
  assert.equal(byEntry.alpha.name, 'alpha')
  assert.equal(byEntry.alpha.description, 'Alpha skill for testing.')
  assert.equal(byEntry.alpha.fileCount, 2)
  assert.ok(byEntry.alpha.sizeBytes > 0)
  assert.match(byEntry.alpha.fingerprint, /^tree:[0-9a-f]{64}$/)
  assert.ok(!Number.isNaN(Date.parse(byEntry.alpha.updatedAt)))

  assert.equal(byEntry['flat-skill.md'].kind, 'file')
  assert.equal(byEntry['flat-skill.md'].valid, true)
  assert.equal(byEntry['flat-skill.md'].fileCount, 1)
  assert.match(byEntry['flat-skill.md'].fingerprint, /^file:[0-9a-f]{64}$/)

  assert.equal(byEntry['bad-name'].valid, false)
  assert.equal(byEntry['bad-name'].name, 'Bad_Name')
  assert.equal(byEntry['bad-name'].issues.length, 2)

  assert.equal(byEntry.broken.valid, false)
  assert.equal(byEntry.broken.name, 'broken')
  assert.match(byEntry.broken.issues[0], /frontmatter/)
})

test('listWorkspaceSkills handles workspaces without a skills directory', async (t) => {
  const workspace = await makeTemp()
  t.after(() => rm(workspace, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
  const listed = await listWorkspaceSkills(workspace)
  assert.equal(listed.skillsDirExists, false)
  assert.deepEqual(listed.skills, [])

  const inspected = await inspectWorkspace({ id: 'missing', title: 'Missing', path: join(workspace, 'does-not-exist') })
  assert.equal(inspected.workspaceExists, false)
  assert.deepEqual(inspected.skills, [])
})

test('moveSkill moves directory and flat skills on the same volume', async (t) => {
  const source = await makeTemp()
  const target = await makeTemp()
  t.after(() => Promise.all([rm(source, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }), rm(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })]))

  const alphaDir = await writeDirSkill(source, 'alpha', 'alpha', 'Alpha skill.', {
    extra: { 'references/guide.md': 'guide content' },
  })
  await writeFlatSkill(source, 'flat-skill.md', 'flat-skill', 'Flat skill.')

  const dirResult = await moveSkill({ fromPath: source, toPath: target, entry: 'alpha' })
  assert.deepEqual(dirResult, { entry: 'alpha', kind: 'dir', crossDevice: false })
  assert.equal(await exists(alphaDir), false)
  assert.equal(await exists(join(skillsDirOf(target), 'alpha', 'SKILL.md')), true)
  assert.equal(await readFile(join(skillsDirOf(target), 'alpha', 'references', 'guide.md'), 'utf8'), 'guide content')

  const flatResult = await moveSkill({ fromPath: source, toPath: target, entry: 'flat-skill.md' })
  assert.deepEqual(flatResult, { entry: 'flat-skill.md', kind: 'file', crossDevice: false })
  assert.equal(await exists(join(skillsDirOf(source), 'flat-skill.md')), false)
  assert.equal(await exists(join(skillsDirOf(target), 'flat-skill.md')), true)
})

test('moveSkill rejects conflicts, invalid names, non-skills and same-workspace moves', async (t) => {
  const source = await makeTemp()
  const target = await makeTemp()
  t.after(() => Promise.all([rm(source, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }), rm(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })]))

  await writeDirSkill(source, 'dup', 'dup', 'Source duplicate.')
  await writeDirSkill(target, 'dup', 'dup', 'Target duplicate.')
  await assert.rejects(
    () => moveSkill({ fromPath: source, toPath: target, entry: 'dup' }),
    (error) => error instanceof HttpError && error.status === 409 && error.code === 'NAME_CONFLICT',
  )
  assert.equal(await exists(join(skillsDirOf(source), 'dup', 'SKILL.md')), true)
  assert.equal(await readFile(join(skillsDirOf(target), 'dup', 'SKILL.md'), 'utf8'), frontmatter('dup', 'Target duplicate.'))

  for (const badEntry of ['../escape', 'sub/dir', 'sub\\dir', '', '.', '..']) {
    await assert.rejects(
      () => moveSkill({ fromPath: source, toPath: target, entry: badEntry }),
      (error) => error instanceof HttpError && error.status === 400 && error.code === 'INVALID_ENTRY',
    )
  }

  const notASkill = join(skillsDirOf(source), 'not-a-skill')
  await mkdir(notASkill, { recursive: true })
  await writeFile(join(notASkill, 'readme.txt'), 'plain folder', 'utf8')
  await assert.rejects(
    () => moveSkill({ fromPath: source, toPath: target, entry: 'not-a-skill' }),
    (error) => error instanceof HttpError && error.status === 400 && error.code === 'NOT_A_SKILL',
  )

  await assert.rejects(
    () => moveSkill({ fromPath: source, toPath: source, entry: 'dup' }),
    (error) => error instanceof HttpError && error.status === 400 && error.code === 'SAME_WORKSPACE',
  )

  await assert.rejects(
    () => moveSkill({ fromPath: source, toPath: target, entry: 'ghost' }),
    (error) => error instanceof HttpError && error.status === 404 && error.code === 'NOT_FOUND',
  )
})

test('moveSkill falls back to copy + delete across volumes (EXDEV)', async (t) => {
  const source = await makeTemp()
  const target = await makeTemp()
  t.after(() => Promise.all([rm(source, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }), rm(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })]))

  const alphaDir = await writeDirSkill(source, 'alpha', 'alpha', 'Alpha skill.', {
    extra: { 'references/guide.md': 'guide content' },
  })
  const flatFile = await writeFlatSkill(source, 'flat-skill.md', 'flat-skill', 'Flat skill.')

  const exdevRename = async (from, to) => {
    if (from === alphaDir || from === flatFile) {
      const error = new Error('cross-device link not permitted')
      error.code = 'EXDEV'
      throw error
    }
    return rename(from, to)
  }

  const dirResult = await moveSkill({ fromPath: source, toPath: target, entry: 'alpha' }, { rename: exdevRename })
  assert.deepEqual(dirResult, { entry: 'alpha', kind: 'dir', crossDevice: true })
  assert.equal(await exists(alphaDir), false)
  assert.equal(await readFile(join(skillsDirOf(target), 'alpha', 'references', 'guide.md'), 'utf8'), 'guide content')
  assert.deepEqual(await readdir(skillsDirOf(target)), ['alpha'])

  const flatResult = await moveSkill({ fromPath: source, toPath: target, entry: 'flat-skill.md' }, { rename: exdevRename })
  assert.deepEqual(flatResult, { entry: 'flat-skill.md', kind: 'file', crossDevice: true })
  assert.equal(await exists(flatFile), false)
  assert.equal(await readFile(join(skillsDirOf(target), 'flat-skill.md'), 'utf8'), frontmatter('flat-skill', 'Flat skill.'))
  assert.deepEqual((await readdir(skillsDirOf(target))).sort(), ['alpha', 'flat-skill.md'])
})

test('moveSkill keeps the source intact when the cross-volume copy fails', async (t) => {
  const source = await makeTemp()
  const target = await makeTemp()
  t.after(() => Promise.all([rm(source, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }), rm(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })]))

  const alphaDir = await writeDirSkill(source, 'alpha', 'alpha', 'Alpha skill.')
  const io = {
    rename: async (from, to) => {
      if (from === alphaDir) {
        const error = new Error('cross-device link not permitted')
        error.code = 'EXDEV'
        throw error
      }
      return rename(from, to)
    },
    cp: async () => {
      const error = new Error('no space left on device')
      error.code = 'ENOSPC'
      throw error
    },
  }
  await assert.rejects(
    () => moveSkill({ fromPath: source, toPath: target, entry: 'alpha' }, io),
    (error) => error instanceof HttpError && error.status === 500 && error.code === 'MOVE_FAILED',
  )
  assert.equal(await exists(join(alphaDir, 'SKILL.md')), true)
  assert.equal(await exists(join(skillsDirOf(target), 'alpha')), false)
  assert.deepEqual(await readdir(skillsDirOf(target)), [])
})

test('moveSkill rolls the destination back when deleting the source fails', async (t) => {
  const source = await makeTemp()
  const target = await makeTemp()
  t.after(() => Promise.all([rm(source, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }), rm(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })]))

  const alphaDir = await writeDirSkill(source, 'alpha', 'alpha', 'Alpha skill.')
  const io = {
    rename: async (from, to) => {
      if (from === alphaDir) {
        const error = new Error('cross-device link not permitted')
        error.code = 'EXDEV'
        throw error
      }
      return rename(from, to)
    },
    rm: async (path, options) => {
      if (path === alphaDir) {
        const error = new Error('permission denied')
        error.code = 'EACCES'
        throw error
      }
      return rm(path, options)
    },
  }
  await assert.rejects(
    () => moveSkill({ fromPath: source, toPath: target, entry: 'alpha' }, io),
    (error) => error instanceof HttpError && error.status === 500 && error.code === 'MOVE_FAILED',
  )
  assert.equal(await exists(join(alphaDir, 'SKILL.md')), true)
  assert.equal(await exists(join(skillsDirOf(target), 'alpha')), false)
  assert.deepEqual(await readdir(skillsDirOf(target)), [])
})
