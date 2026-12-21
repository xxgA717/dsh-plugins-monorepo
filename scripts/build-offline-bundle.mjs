#!/usr/bin/env node
/**
 * Build the archive imported by dshmarket's "Import offline bundle" action.
 * Run through npm so npm's own JavaScript entry point is available:
 *
 *   npm run offline:build
 *
 * Layout expected by dshmarket/lib/offline.js:
 *   plugins.json
 *   tarballs/<one npm-pack archive per plugin>
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const catalog = readJson(join(root, 'market', 'catalog.json'));
const rootManifest = readJson(join(root, 'package.json'));
const staging = join(root, '.tmp', 'offline-bundle');
const tarballs = join(staging, 'tarballs');
const release = join(root, 'release');
const archiveName = `dsh-plugins-offline-v${rootManifest.version}.tgz`;
const archivePath = join(release, archiveName);

if (!process.env.npm_execpath) {
  throw new Error('Run this builder through npm: npm run offline:build');
}

rmSync(staging, { recursive: true, force: true });
mkdirSync(tarballs, { recursive: true });
mkdirSync(release, { recursive: true });

const packages = [];
const tarballFiles = [];
for (const entry of catalog.plugins) {
  const packageDirectory = join(root, entry.directory);
  const manifest = readJson(join(packageDirectory, 'package.json'));
  if (!manifest.dsh?.bundle?.patch) {
    throw new Error(`${manifest.name}: missing dsh.bundle.patch`);
  }

  const packed = spawnSync(
    process.execPath,
    [
      process.env.npm_execpath,
      'pack',
      packageDirectory,
      '--pack-destination',
      tarballs,
      '--ignore-scripts',
      '--json',
    ],
    { cwd: root, encoding: 'utf8' },
  );
  if (packed.status !== 0) {
    throw new Error(`npm pack failed for ${manifest.name}:\n${packed.stderr || packed.stdout}`);
  }
  let detail;
  try {
    detail = JSON.parse(packed.stdout.trim())[0];
  } catch {
    throw new Error(`npm pack returned unexpected output for ${manifest.name}:\n${packed.stdout}`);
  }
  const filename = detail.filename;
  if (typeof filename !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._@+-]*\.tgz$/u.test(filename)) {
    throw new Error(`${manifest.name}: unsafe npm pack filename ${JSON.stringify(filename)}`);
  }
  const tarballPath = join(tarballs, filename);
  if (statSync(tarballPath).size === 0) {
    throw new Error(`${manifest.name}: npm produced an empty archive`);
  }
  tarballFiles.push(`tarballs/${filename}`);

  const zhTitle = entry.title['zh-cn'] ?? entry.title.zh;
  const enTitle = entry.title.en;
  const zhDescription = entry.description['zh-cn'] ?? entry.description.zh;
  const enDescription = entry.description.en;
  packages.push({
    name: manifest.name,
    owner: catalog.repository.split('/')[0],
    url: `https://github.com/${catalog.repository}/tree/main/${entry.directory}`,
    category: entry.category,
    title: { zh: zhTitle, en: enTitle },
    description: { zh: zhDescription, en: enDescription },
    version: manifest.version,
    // The legacy catalog reader keeps the resolved absolute path private; this
    // relative value is inspected only against the unpacked bundle directory.
    tarball: `./tarballs/${filename}`,
  });
  process.stdout.write(`${manifest.name}@${manifest.version}: ${filename} (${statSync(tarballPath).size} bytes packed)\n`);
}

const catalogDocument = {
  name: 'xxgA717-dsh-plugins-offline',
  label: {
    zh: catalog.title['zh-cn'],
    en: catalog.title.en,
  },
  updated: new Date().toISOString().slice(0, 10),
  categories: Object.fromEntries(
    catalog.categories.map((category) => [category.id, category.title['zh-cn'] ?? category.title.en]),
  ),
  plugins: packages,
};
writeFileSync(join(staging, 'plugins.json'), `${JSON.stringify(catalogDocument, null, 2)}\n`, 'utf8');

const tar = spawnSync(
  'tar',
  ['-czf', archivePath, '-C', staging, 'plugins.json', ...tarballFiles],
  { cwd: root, encoding: 'utf8' },
);
if (tar.status !== 0) {
  throw new Error(`Could not create ${archivePath}:\n${tar.stderr || tar.stdout}`);
}
if (statSync(archivePath).size === 0) {
  throw new Error(`${archivePath} is empty`);
}
process.stdout.write(`\nOffline bundle: ${archivePath} (${statSync(archivePath).size} bytes, ${packages.length} plugins)\n`);
