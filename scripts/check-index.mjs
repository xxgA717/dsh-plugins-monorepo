#!/usr/bin/env node
/** Dependency-free repository checks for the generated DSH market index. */
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const index = JSON.parse(await readFile(path.join(ROOT, 'index.json'), 'utf8'))
const catalog = JSON.parse(await readFile(path.join(ROOT, 'market', 'catalog.json'), 'utf8'))
const failures = []
const check = (condition, message) => { if (!condition) failures.push(message) }
const text = value => typeof value === 'string' && value.trim() !== ''
const localized = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && text(value.en) && Object.keys(value).every(key => /^[a-z]{2,8}(?:-[a-z0-9]{1,8})*$/u.test(key) && text(value[key]))

check(index.format === 1, 'index.format must be 1')
check(localized(index.title), 'index.title must be localized text including en')
check(localized(index.description), 'index.description must be localized text including en')
check(Array.isArray(index.plugins), 'index.plugins must be an array')
check(index.metadata && typeof index.metadata === 'object', 'index.metadata is required')
const categories = index.metadata?.categories ?? {}
check(Object.keys(categories).length > 0, 'index.metadata.categories must declare categories')
for (const [id, declaration] of Object.entries(categories)) check(localized(declaration.title), `categories.${id}.title is not localized`)

const names = new Set()
const directories = new Set()
for (const [position, plugin] of index.plugins.entries()) {
  const at = `plugins[${position}]`
  check(text(plugin.name) && /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/u.test(plugin.name), `${at}.name is not a valid npm package name`)
  check(!names.has(plugin.name), `${at}.name is duplicated`)
  names.add(plugin.name)
  check(localized(plugin.title) && localized(plugin.description), `${at} must have localized title and description`)
  check(text(plugin.author), `${at}.author is required`)
  check(Object.hasOwn(categories, plugin.metadata?.category), `${at}.metadata.category must be declared`)
  check(plugin.repository?.url === `https://github.com/${catalog.repository}`, `${at}.repository.url is not this repository`)
  check(typeof plugin.repository?.directory === 'string' && plugin.repository.directory.startsWith('packages/'), `${at}.repository.directory must be a packages path`)
  check(!directories.has(plugin.repository?.directory), `${at}.repository.directory is duplicated`)
  directories.add(plugin.repository?.directory)
  if (plugin.icon !== undefined) {
    const match = /^data:image\/svg\+xml;base64,([A-Za-z0-9+/]*={0,2})$/u.exec(plugin.icon)
    check(match !== null && Buffer.from(match?.[1] ?? '', 'base64').length <= 32 * 1024, `${at}.icon must be a small base64 SVG`)
  }
  check(Array.isArray(plugin.versions) && plugin.versions.length > 0, `${at}.versions must not be empty`)
  for (const [versionPosition, version] of (plugin.versions ?? []).entries()) {
    const versionAt = `${at}.versions[${versionPosition}]`
    check(text(version.version) && /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u.test(version.version), `${versionAt}.version is not exact SemVer`)
    check(Number.isInteger(version.publishTimestamp) && version.publishTimestamp >= 0, `${versionAt}.publishTimestamp is invalid`)
    check(version.source?.type === 'git' && version.source?.url === `https://github.com/${catalog.repository}.git`, `${versionAt}.source must be this Git repository over https`)
    check(/^[0-9a-f]{40}$/u.test(version.source?.commit ?? ''), `${versionAt}.source.commit is not a full SHA`)
    check(version.source?.path === plugin.repository?.directory, `${versionAt}.source.path differs from repository.directory`)
    check(version.engines && typeof version.engines === 'object', `${versionAt}.engines is required`)
    if (!text(version.source?.commit) || !/^[0-9a-f]{40}$/u.test(version.source?.commit ?? '')) continue
    let committedManifest
    try {
      committedManifest = JSON.parse(execFileSync('git', ['show', `${version.source.commit}:${version.source.path}/package.json`], { cwd: ROOT, encoding: 'utf8' }))
    } catch {
      failures.push(`${versionAt}.source.commit does not contain ${version.source.path}/package.json`)
      continue
    }
    check(committedManifest.name === plugin.name, `${versionAt} commit manifest has a different name`)
    check(committedManifest.version === version.version, `${versionAt} version is stale; rebuild the index`)
    const currentManifest = JSON.parse(await readFile(path.join(ROOT, version.source.path, 'package.json'), 'utf8'))
    check(currentManifest.name === committedManifest.name && currentManifest.version === committedManifest.version, `${versionAt} is stale relative to the working tree`)
  }
}

const listed = new Set(catalog.plugins.map(plugin => plugin.directory))
for (const directory of directories) check(listed.has(directory), `${directory} is missing from catalog.json`)
for (const directory of listed) check(directories.has(directory), `${directory} is missing from index.json`)
const expectedOrder = catalog.plugins.map(plugin => plugin.directory)
check(JSON.stringify([...directories]) === JSON.stringify(expectedOrder), 'index plugin order does not match catalog.json')

if (failures.length > 0) {
  console.error(`Market index check failed:\n- ${failures.join('\n- ')}`)
  process.exit(1)
}
console.log(`Market index check passed: ${index.plugins.length} plugins, each pinned to a reachable commit containing its matching manifest.`)
