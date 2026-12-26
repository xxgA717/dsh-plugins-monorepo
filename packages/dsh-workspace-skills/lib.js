import { constants as fsConstants } from 'node:fs'
import {
  copyFile,
  cp,
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  readlink,
  rename,
  rm,
  stat,
  symlink,
  utimes,
} from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { dirname, join, resolve } from 'node:path'

export const ROUTE = '/dsh-workspace-skills'
export const PLUGIN_ID = 'dsh-workspace-skills'

const SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const FRONTMATTER_READ_LIMIT = 128 * 1024
const TREE_ENTRY_LIMIT = 4000

/** Error carrying an HTTP status and a stable machine-readable code. */
export class HttpError extends Error {
  constructor(status, code, message) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.code = code
  }
}

export function isValidSkillName(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 128 && SKILL_NAME_PATTERN.test(value)
}

export function skillsDirOf(workspacePath) {
  return join(workspacePath, '.dsh', 'skills')
}

function samePath(a, b) {
  const left = resolve(a)
  const right = resolve(b)
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right
}

function unquoteScalar(raw) {
  const text = raw.trim()
  if (text.length >= 2 && text.startsWith("'") && text.endsWith("'")) {
    return text.slice(1, -1).replace(/''/g, "'")
  }
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) {
    try {
      return JSON.parse(text)
    } catch {
      return text.slice(1, -1)
    }
  }
  return text
}

/**
 * Minimal YAML frontmatter reader for SKILL.md metadata.
 * Only `name` and `description` are consumed; block scalars (`|`, `>`, `|-`, `>-`)
 * and quoted / plain values are supported.
 */
export function parseSkillFrontmatter(text) {
  const source = String(text ?? '').replace(/^\uFEFF/, '')
  const lines = source.split(/\r?\n/)
  if (lines[0]?.trim() !== '---') {
    return { hasFrontmatter: false, name: '', description: '', issues: ['缺少 YAML frontmatter'] }
  }
  let end = -1
  for (let index = 1; index < lines.length; index += 1) {
    const marker = lines[index].trim()
    if (marker === '---' || marker === '...') {
      end = index
      break
    }
  }
  if (end < 0) {
    return { hasFrontmatter: false, name: '', description: '', issues: ['YAML frontmatter 未闭合'] }
  }

  const frontmatter = lines.slice(1, end)
  const fields = {}
  let cursor = 0
  while (cursor < frontmatter.length) {
    const line = frontmatter[cursor]
    if (line.trim() === '' || line.trimStart().startsWith('#')) {
      cursor += 1
      continue
    }
    const match = /^([A-Za-z0-9_-]+)\s*:(.*)$/.exec(line)
    if (!match) {
      cursor += 1
      continue
    }
    const key = match[1]
    const rest = match[2].trim()
    cursor += 1

    const block = /^([>|])([+-]?)(\d*)$/.exec(rest) ?? /^([>|])(\d*)([+-]?)$/.exec(rest)
    if (block) {
      const style = block[1]
      const chomp = block[2] === '+' || block[2] === '-' ? block[2] : (block[3] === '+' || block[3] === '-' ? block[3] : '')
      const raw = []
      while (cursor < frontmatter.length) {
        const current = frontmatter[cursor]
        if (current.trim() === '') {
          raw.push('')
          cursor += 1
          continue
        }
        if (!/^[ \t]/.test(current)) break
        raw.push(current)
        cursor += 1
      }
      let trailingBlank = 0
      while (raw.length > 0 && raw[raw.length - 1] === '') {
        raw.pop()
        trailingBlank += 1
      }
      let indent = Infinity
      for (const current of raw) {
        if (current.trim() === '') continue
        indent = Math.min(indent, /^[ \t]*/.exec(current)[0].length)
      }
      if (!Number.isFinite(indent)) indent = 0
      const content = raw.map((current) => current.slice(Math.min(indent, current.length)))
      let value
      if (style === '|') {
        value = content.join('\n')
      } else {
        value = ''
        for (const current of content) {
          if (current === '') value += '\n'
          else {
            if (value !== '' && !value.endsWith('\n')) value += ' '
            value += current
          }
        }
      }
      if (chomp === '+') value += '\n'.repeat(trailingBlank + 1)
      else if (chomp === '') value += '\n'
      fields[key] = value
      continue
    }

    if (rest === '') {
      const parts = []
      while (cursor < frontmatter.length) {
        const current = frontmatter[cursor]
        if (current.trim() === '') {
          let lookahead = cursor + 1
          while (lookahead < frontmatter.length && frontmatter[lookahead].trim() === '') lookahead += 1
          if (lookahead < frontmatter.length && /^[ \t]+\S/.test(frontmatter[lookahead])) {
            cursor += 1
            continue
          }
          break
        }
        if (!/^[ \t]+\S/.test(current)) break
        parts.push(current.trim())
        cursor += 1
      }
      fields[key] = unquoteScalar(parts.join(' '))
    } else {
      const parts = [rest]
      while (cursor < frontmatter.length && /^[ \t]+\S/.test(frontmatter[cursor])) {
        parts.push(frontmatter[cursor].trim())
        cursor += 1
      }
      fields[key] = unquoteScalar(parts.join(' '))
    }
  }

  const name = typeof fields.name === 'string' ? fields.name.trim() : ''
  const description = typeof fields.description === 'string' ? fields.description.trim() : ''
  const whenToUse = typeof fields.whenToUse === 'string' ? fields.whenToUse.trim() : ''
  const issues = []
  if (name === '') issues.push('缺少 name')
  else if (!isValidSkillName(name)) issues.push('name 需为 kebab-case（小写字母、数字、连字符）')
  if (description === '') issues.push('缺少 description')

  function readBoolean(key) {
    if (!Object.hasOwn(fields, key)) return undefined
    const raw = fields[key]
    if (raw === true || raw === 1 || raw === '1') return true
    if (raw === false || raw === 0 || raw === '0') return false
    if (typeof raw === 'string') {
      switch (raw.toLowerCase()) {
        case 'true':
        case 'yes':
        case 'on':
          return true
        case 'false':
        case 'no':
        case 'off':
          return false
      }
    }
    issues.push(`${key} 必须是布尔值`)
    return undefined
  }
  const disableModel = readBoolean('disable-model-invocation')
  const userInvocable = readBoolean('user-invocable')
  const invocation = {
    modelInvocable: disableModel !== true,
    userInvocable: userInvocable !== false,
  }
  return { hasFrontmatter: true, name, description, whenToUse, invocation, issues }
}

/**
 * Parse a complete skill document into the definition shape expected by
 * DSH's skill registry. Returns null when required metadata is invalid.
 */
export function parseSkillDocument(text) {
  const source = String(text ?? '').replace(/^\uFEFF/, '')
  const parsed = parseSkillFrontmatter(source)
  if (!parsed.hasFrontmatter || parsed.issues.length > 0) return null
  const lines = source.split(/\r?\n/)
  let end = -1
  for (let index = 1; index < lines.length; index += 1) {
    const marker = lines[index].trim()
    if (marker === '---' || marker === '...') {
      end = index
      break
    }
  }
  if (end < 0) return null
  return {
    name: parsed.name,
    description: parsed.description,
    ...(parsed.whenToUse ? { whenToUse: parsed.whenToUse } : {}),
    invocation: parsed.invocation,
    content: lines.slice(end + 1).join('\n').trim(),
  }
}

async function readTextHead(filePath) {
  const handle = await open(filePath, 'r')
  try {
    const buffer = Buffer.alloc(FRONTMATTER_READ_LIMIT)
    const { bytesRead } = await handle.read(buffer, 0, FRONTMATTER_READ_LIMIT, 0)
    return buffer.subarray(0, bytesRead).toString('utf8')
  } finally {
    await handle.close()
  }
}

async function measureTree(rootPath) {
  let sizeBytes = 0
  let fileCount = 0
  let seen = 0
  let complete = true
  const hash = createHash('sha256')
  async function walk(currentPath, relativeDir) {
    if (seen >= TREE_ENTRY_LIMIT) {
      complete = false
      return
    }
    let entries
    try {
      entries = await readdir(currentPath, { withFileTypes: true })
    } catch {
      complete = false
      return
    }
    entries.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
    for (const entry of entries) {
      if (seen >= TREE_ENTRY_LIMIT) {
        complete = false
        return
      }
      seen += 1
      const fullPath = join(currentPath, entry.name)
      const relativePath = relativeDir === '' ? entry.name : `${relativeDir}/${entry.name}`
      let info
      try {
        info = await lstat(fullPath)
      } catch {
        complete = false
        continue
      }
      if (info.isSymbolicLink()) {
        try {
          hash.update(`L:${relativePath}:${await readlink(fullPath)}\0`)
        } catch {
          complete = false
        }
      } else if (info.isDirectory()) {
        hash.update(`D:${relativePath}\0`)
        await walk(fullPath, relativePath)
      } else if (info.isFile()) {
        sizeBytes += info.size
        fileCount += 1
        hash.update(`F:${relativePath}:${info.size}\0`)
        try {
          hash.update(await readFile(fullPath))
          hash.update('\0')
        } catch {
          complete = false
          hash.update('!unreadable!\0')
        }
      }
    }
  }
  await walk(rootPath, '')
  return {
    sizeBytes,
    fileCount,
    // Only complete scans can safely identify byte-identical copies.
    fingerprint: complete && fileCount > 0 ? `tree:${hash.digest('hex')}` : null,
  }
}

/**
 * Read one entry below a `.dsh/skills` directory. Returns null when the entry is
 * not a skill (no SKILL.md, not a flat .md file, or vanished while scanning).
 */
export async function readSkillEntry(skillsDir, entry) {
  const fullPath = join(skillsDir, entry)
  let info
  try {
    info = await stat(fullPath)
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return null
    throw error
  }

  if (info.isDirectory()) {
    const skillFile = join(fullPath, 'SKILL.md')
    let skillInfo
    try {
      skillInfo = await stat(skillFile)
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return null
      throw error
    }
    if (!skillInfo.isFile()) return null
    let parsed
    try {
      parsed = parseSkillFrontmatter(await readTextHead(skillFile))
    } catch {
      parsed = { hasFrontmatter: false, name: '', description: '', issues: ['无法读取 SKILL.md'] }
    }
    const { sizeBytes, fileCount, fingerprint } = await measureTree(fullPath)
    return {
      entry,
      kind: 'dir',
      name: parsed.name || entry,
      declaredName: parsed.name,
      description: parsed.description,
      whenToUse: parsed.whenToUse ?? '',
      invocation: parsed.invocation ?? { modelInvocable: true, userInvocable: true },
      valid: parsed.issues.length === 0,
      issues: parsed.issues,
      sizeBytes,
      fileCount,
      fingerprint,
      updatedAt: skillInfo.mtime.toISOString(),
    }
  }

  if (info.isFile() && entry.endsWith('.md')) {
    let parsed
    try {
      parsed = parseSkillFrontmatter(await readTextHead(fullPath))
    } catch {
      parsed = { hasFrontmatter: false, name: '', description: '', issues: ['无法读取技能文件'] }
    }
    let fingerprint = null
    try {
      fingerprint = `file:${createHash('sha256').update(await readFile(fullPath)).digest('hex')}`
    } catch {
      // A concurrent delete/read error simply makes this copy ineligible for duplicate merging.
    }
    return {
      entry,
      kind: 'file',
      name: parsed.name || entry.slice(0, -3),
      declaredName: parsed.name,
      description: parsed.description,
      whenToUse: parsed.whenToUse ?? '',
      invocation: parsed.invocation ?? { modelInvocable: true, userInvocable: true },
      valid: parsed.issues.length === 0,
      issues: parsed.issues,
      sizeBytes: info.size,
      fileCount: 1,
      fingerprint,
      updatedAt: info.mtime.toISOString(),
    }
  }

  return null
}

/** List skills in any DSH skills directory (project-level or user-level). */
export async function listSkillsDir(skillsDir) {
  let rootInfo
  try {
    rootInfo = await stat(skillsDir)
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
      return { skillsDir, skillsDirExists: false, skills: [] }
    }
    throw new HttpError(500, 'SCAN_FAILED', `无法读取技能目录（${error?.code ?? error?.message ?? 'unknown'}）。`)
  }
  if (!rootInfo.isDirectory()) return { skillsDir, skillsDirExists: false, skills: [] }

  let entries
  try {
    entries = await readdir(skillsDir, { withFileTypes: true })
  } catch (error) {
    throw new HttpError(500, 'SCAN_FAILED', `无法读取技能目录（${error?.code ?? error?.message ?? 'unknown'}）。`)
  }

  const skills = []
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    try {
      const skill = await readSkillEntry(skillsDir, entry.name)
      if (skill) skills.push(skill)
    } catch (error) {
      skills.push({
        entry: entry.name,
        kind: entry.isDirectory() ? 'dir' : 'file',
        name: entry.name,
        declaredName: '',
        description: '',
        whenToUse: '',
        invocation: { modelInvocable: true, userInvocable: true },
        valid: false,
        issues: [`无法读取该技能（${error?.code ?? error?.message ?? 'unknown'}）`],
        sizeBytes: 0,
        fileCount: 0,
        fingerprint: null,
        updatedAt: null,
      })
    }
  }
  skills.sort((left, right) => left.name.localeCompare(right.name, 'en', { numeric: true }) || left.entry.localeCompare(right.entry, 'en'))
  return { skillsDir, skillsDirExists: true, skills }
}

/** List downloaded project skills (`<workspace>/.dsh/skills`) for one workspace. */
export async function listWorkspaceSkills(workspacePath) {
  return listSkillsDir(skillsDirOf(workspacePath))
}

/** Inspect a workspace directory and its project skill root. */
export async function inspectWorkspace(workspace) {
  const skillsDir = skillsDirOf(workspace.path)
  let workspaceExists = true
  try {
    const info = await stat(workspace.path)
    workspaceExists = info.isDirectory()
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') workspaceExists = false
    else throw new HttpError(500, 'SCAN_FAILED', `无法访问工作区目录（${error?.code ?? error?.message ?? 'unknown'}）。`)
  }
  if (!workspaceExists) {
    return { workspaceExists: false, skillsDir, skillsDirExists: false, skills: [] }
  }
  const listed = await listWorkspaceSkills(workspace.path)
  return { workspaceExists: true, ...listed }
}

export function assertEntryName(entry) {
  if (
    typeof entry !== 'string' ||
    entry.length === 0 ||
    entry.length > 255 ||
    entry === '.' ||
    entry === '..' ||
    /[\\/\u0000-\u001f]/.test(entry)
  ) {
    throw new HttpError(400, 'INVALID_ENTRY', '无效的技能条目名称。')
  }
}

function mapMoveError(error) {
  if (error instanceof HttpError) return error
  switch (error?.code) {
    case 'ENOENT':
      return new HttpError(404, 'NOT_FOUND', '源技能或目标目录不存在，可能已被移动或删除。')
    case 'EEXIST':
    case 'ENOTEMPTY':
      return new HttpError(409, 'NAME_CONFLICT', '目标工作区已存在同名条目。')
    case 'EACCES':
    case 'EPERM':
    case 'EBUSY':
      return new HttpError(409, 'MOVE_FAILED', `移动失败：没有权限，或技能正被其他程序占用（${error.code}）。`)
    default:
      return new HttpError(500, 'MOVE_FAILED', `移动失败：${error?.message ?? String(error)}`)
  }
}

/**
 * Move one skill entry between two workspaces.
 * Uses rename on the same volume and a copy-to-temp + rename + delete-source
 * fallback across volumes (EXDEV), rolling the destination back on failure.
 */
export async function moveSkill({ fromPath, toPath, entry }, io = {}) {
  const ops = {
    rename,
    cp,
    copyFile,
    lstat,
    stat,
    mkdir,
    rm,
    readlink,
    symlink,
    utimes,
    randomUUID,
    ...io,
  }
  assertEntryName(entry)

  const fromRoot = resolve(skillsDirOf(fromPath))
  const toRoot = resolve(skillsDirOf(toPath))
  if (samePath(fromRoot, toRoot)) {
    throw new HttpError(400, 'SAME_WORKSPACE', '源工作区和目标工作区相同。')
  }
  const source = join(fromRoot, entry)
  const destination = join(toRoot, entry)
  if (dirname(source) !== fromRoot) throw new HttpError(400, 'INVALID_ENTRY', '无效的技能条目名称。')

  let sourceLinkInfo
  try {
    sourceLinkInfo = await ops.lstat(source)
  } catch (error) {
    if (error?.code === 'ENOENT') {
      throw new HttpError(404, 'NOT_FOUND', '该工作区中不存在这个技能，可能已被移动或删除。')
    }
    throw mapMoveError(error)
  }
  const sourceIsLink = sourceLinkInfo.isSymbolicLink()
  let sourceInfo = sourceLinkInfo
  if (sourceIsLink) {
    try {
      sourceInfo = await ops.stat(source)
    } catch {
      throw new HttpError(400, 'NOT_A_SKILL', '该条目是一个无法解析的符号链接。')
    }
  }

  let logicalKind
  if (sourceInfo.isDirectory()) {
    let skillInfo
    try {
      skillInfo = await ops.stat(join(source, 'SKILL.md'))
    } catch {
      throw new HttpError(400, 'NOT_A_SKILL', '该目录中没有 SKILL.md，无法作为技能移动。')
    }
    if (!skillInfo.isFile()) throw new HttpError(400, 'NOT_A_SKILL', '该目录中没有可用的 SKILL.md。')
    logicalKind = 'dir'
  } else if (sourceInfo.isFile() && entry.endsWith('.md')) {
    logicalKind = 'file'
  } else {
    throw new HttpError(400, 'NOT_A_SKILL', '该条目不是可识别的技能。')
  }

  try {
    await ops.lstat(destination)
    throw new HttpError(409, 'NAME_CONFLICT', `目标工作区已存在同名条目「${entry}」。`)
  } catch (error) {
    if (error instanceof HttpError) throw error
    if (error?.code !== 'ENOENT') throw mapMoveError(error)
  }

  try {
    await ops.mkdir(toRoot, { recursive: true })
  } catch (error) {
    throw new HttpError(409, 'TARGET_UNAVAILABLE', `无法创建目标技能目录（${error?.code ?? error?.message ?? 'unknown'}）。`)
  }

  let crossDevice = false
  try {
    await ops.rename(source, destination)
  } catch (error) {
    if (error?.code === 'EXDEV') crossDevice = true
    else throw mapMoveError(error)
  }

  if (crossDevice) {
    const temporary = join(toRoot, `.dsh-move-${ops.randomUUID()}.tmp`)
    const recursiveRemoval = logicalKind === 'dir' && !sourceIsLink
    try {
      if (sourceIsLink) {
        const linkTarget = await ops.readlink(source)
        const linkType = process.platform === 'win32' ? (sourceInfo.isDirectory() ? 'junction' : 'file') : (sourceInfo.isDirectory() ? 'dir' : 'file')
        await ops.symlink(linkTarget, temporary, linkType)
      } else if (logicalKind === 'dir') {
        await ops.cp(source, temporary, {
          recursive: true,
          errorOnExist: true,
          force: false,
          preserveTimestamps: true,
          verbatimSymlinks: true,
          dereference: false,
        })
      } else {
        await ops.copyFile(source, temporary, fsConstants.COPYFILE_EXCL)
        try {
          const info = await ops.stat(source)
          await ops.utimes(temporary, info.atime, info.mtime)
        } catch {
          // Timestamp preservation is best effort.
        }
      }
      await ops.rename(temporary, destination)
    } catch (error) {
      try {
        await ops.rm(temporary, { recursive: true, force: true })
      } catch {
        // Temp cleanup is best effort.
      }
      throw mapMoveError(error)
    }

    try {
      await ops.rm(source, { recursive: recursiveRemoval, force: false })
    } catch (error) {
      try {
        await ops.rm(destination, { recursive: recursiveRemoval, force: false })
      } catch (rollbackError) {
        throw new HttpError(
          500,
          'MOVE_ROLLBACK_FAILED',
          `技能已复制到目标工作区，但删除源技能失败，源和目标可能同时存在（${error?.code ?? error?.message ?? 'unknown'}；回滚失败：${rollbackError?.code ?? rollbackError?.message ?? 'unknown'}）。`,
        )
      }
      throw new HttpError(500, 'MOVE_FAILED', `无法从源工作区移除技能，已移除目标副本（${error?.code ?? error?.message ?? 'unknown'}）。`)
    }
  }

  return { entry, kind: logicalKind, crossDevice }
}
