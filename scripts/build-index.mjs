#!/usr/bin/env node
/**
 * Build the format-1 DSH market index from the packages in this repository.
 *
 * The index pins every version to a Git commit. Commit plugin changes first;
 * this script refuses to advertise a commit whose package files are dirty.
 */
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PACKAGES = path.join(ROOT, 'packages')
const CATALOG_PATH = path.join(ROOT, 'market', 'catalog.json')
const OUTPUT_PATH = path.join(ROOT, 'index.json')

function git(...args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim()
}

function nonEmpty(value, at) {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${at} must be a non-empty string`)
  return value
}

function localized(value, at) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`${at} must be an object`)
  for (const [language, text] of Object.entries(value)) {
    if (!/^[a-z]{2,8}(?:-[a-z0-9]{1,8})*$/u.test(language)) throw new Error(`${at}.${language} is not a lowercase language id`)
    nonEmpty(text, `${at}.${language}`)
  }
  nonEmpty(value.en, `${at}.en`)
  return value
}

function argument(name) {
  const index = process.argv.indexOf(name)
  if (index === -1) return undefined
  const value = process.argv[index + 1]
  if (value === undefined) throw new Error(`${name} requires a value`)
  return value
}

const explicitCommit = argument('--commit')
const commit = explicitCommit ?? git('rev-parse', 'HEAD')
if (!/^[0-9a-f]{40}$/u.test(commit)) throw new Error(`Commit must be a lowercase 40-hex SHA: ${commit}`)
git('cat-file', '-e', `${commit}^{commit}`)

const dirty = git('status', '--porcelain', '--', 'packages', 'market/catalog.json')
if (dirty !== '') {
  throw new Error(`Commit package and catalog changes before building the index:\n${dirty}`)
}

const timestamp = Number(git('show', '-s', '--format=%ct', commit))
if (!Number.isInteger(timestamp) || timestamp < 0) throw new Error('Could not read the commit timestamp')

const catalog = JSON.parse(await readFile(CATALOG_PATH, 'utf8'))
const slug = nonEmpty(catalog.repository, 'repository')
if (!/^[\w.-]+\/[\w.-]+$/u.test(slug)) throw new Error('repository must be a GitHub owner/name slug')
const repoUrl = `https://github.com/${slug}`
const gitUrl = `${repoUrl}.git`

const categoryDeclarations = {}
for (const [index, category] of catalog.categories.entries()) {
  nonEmpty(category.id, `categories[${index}].id`)
  if (Object.hasOwn(categoryDeclarations, category.id)) throw new Error(`Duplicate category: ${category.id}`)
  categoryDeclarations[category.id] = { title: localized(category.title, `categories[${index}].title`) }
}

const packageDirectories = (await readdir(PACKAGES, { withFileTypes: true }))
  .filter(entry => entry.isDirectory())
  .map(entry => `packages/${entry.name}`)
  .sort()
const catalogDirectories = catalog.plugins.map(plugin => plugin.directory)
if (new Set(catalogDirectories).size !== catalogDirectories.length) throw new Error('catalog.json lists a directory more than once')
const missingFromCatalog = packageDirectories.filter(directory => !catalogDirectories.includes(directory))
if (missingFromCatalog.length > 0) throw new Error(`Catalog is missing package directories: ${missingFromCatalog.join(', ')}`)

const plugins = []
for (const [index, entry] of catalog.plugins.entries()) {
  const at = `plugins[${index}]`
  const directory = nonEmpty(entry.directory, `${at}.directory`)
  if (!directory.startsWith('packages/') || directory.split('/').some(segment => segment === '' || segment === '.' || segment === '..')) {
    throw new Error(`${at}.directory must be a clean path under packages/`)
  }
  const packageRoot = path.join(ROOT, directory)
  const manifest = JSON.parse(await readFile(path.join(packageRoot, 'package.json'), 'utf8'))
  nonEmpty(manifest.name, `${at}.name`)
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u.test(manifest.version)) throw new Error(`${at}.version is not exact SemVer`)
  nonEmpty(manifest.author, `${at}.author`)
  if (!Object.hasOwn(categoryDeclarations, entry.category)) throw new Error(`${at}.category references an undeclared category`)
  const patch = manifest.dsh?.bundle?.patch
  if (typeof patch !== 'string' || !existsSync(path.resolve(packageRoot, patch))) throw new Error(`${at} does not declare an existing DSH bundle patch`)
  if (manifest.repository?.url !== `git+${gitUrl}` || manifest.repository?.directory !== directory) throw new Error(`${at} has incorrect repository metadata`)

  let icon
  if (entry.icon !== undefined) {
    const iconBytes = await readFile(path.resolve(packageRoot, entry.icon))
    if (iconBytes.length === 0 || iconBytes.length > 32 * 1024) throw new Error(`${at}.icon must be 1 byte to 32 KiB`)
    icon = `data:image/svg+xml;base64,${iconBytes.toString('base64')}`
  }

  plugins.push({
    name: manifest.name,
    title: localized(entry.title, `${at}.title`),
    description: localized(entry.description, `${at}.description`),
    ...(icon ? { icon } : {}),
    author: manifest.author,
    homepage: `${repoUrl}/tree/main/${directory}#readme`,
    repository: { url: repoUrl, directory },
    metadata: {
      category: entry.category,
      keywords: manifest.keywords ?? [],
      labels: [],
      sortKeys: {},
    },
    versions: [
      {
        version: manifest.version,
        publishTimestamp: timestamp,
        source: { type: 'git', url: gitUrl, commit, path: directory },
        engines: {},
      },
    ],
  })
}

const index = {
  format: 1,
  title: localized(catalog.title, 'title'),
  description: localized(catalog.description, 'description'),
  metadata: { categories: categoryDeclarations, labels: {}, sortKeys: {} },
  plugins,
}
await writeFile(OUTPUT_PATH, `${JSON.stringify(index, null, 2)}\n`, 'utf8')
console.log(`Wrote ${path.relative(ROOT, OUTPUT_PATH)}: ${plugins.length} plugins pinned to ${commit}.`)
