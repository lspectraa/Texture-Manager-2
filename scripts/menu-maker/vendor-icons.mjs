#!/usr/bin/env node
// Vendors the icon sets Menu Maker bundles.
//
//   node scripts/menu-maker/vendor-icons.mjs [--cache <folder>]
//
// Reads, under src-tauri/resources/menu-maker:
//   icons/sources.json   the five sets, pinned by version and archive SHA-256
//   preset-symbols.json  every icon a preset meaning names
//   icons/extras.json    more icons to bundle
// and writes, under icons/:
//   <set>/<license file>  the set's own license file, unchanged
//   <set>/<name>.svg      each wanted icon, unchanged (game-icons: <set>/<author>/<name>.svg)
//   manifest.json         one record per bundled icon
//
// SVG and license files are copied byte for byte: the manifest records each file's SHA-256, and
// the app does what a set needs (game-icons' black background square) when it draws an icon.
// An icon a JSON file names that the pinned archive does not have is an error, never skipped.
//
// --cache keeps the downloaded archives in a folder and reuses them when their hash matches.
// Each archive is unpacked into its own new, empty temporary folder with the system `tar`.

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const dataDir = path.join(repoRoot, 'src-tauri', 'resources', 'menu-maker')
const iconsDir = path.join(dataDir, 'icons')

function fail(message) {
  console.error(`[vendor-icons] ${message}`)
  process.exit(1)
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

// A set's icon names become file paths, so they are checked before they are used as one.
function isSafeIconName(name) {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)?$/.test(name)
}

function parseArgs(argv) {
  const args = { cache: null }
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--cache' && argv[index + 1]) {
      args.cache = path.resolve(argv[index + 1])
      index += 1
    } else {
      fail(`unknown argument: ${argv[index]}`)
    }
  }
  return args
}

async function archiveBytes(set, cacheDir) {
  const cached = cacheDir ? path.join(cacheDir, `${set.id}.tgz`) : null
  if (cached && fs.existsSync(cached)) {
    const bytes = fs.readFileSync(cached)
    if (sha256(bytes) === set.archive.sha256) {
      return bytes
    }
  }
  console.log(`[vendor-icons] downloading ${set.archive.url}`)
  const response = await fetch(set.archive.url, { headers: { 'user-agent': 'icon-vendor-script' } })
  if (!response.ok) {
    fail(`${set.id}: download failed with HTTP ${response.status}`)
  }
  const bytes = Buffer.from(await response.arrayBuffer())
  const actual = sha256(bytes)
  if (actual !== set.archive.sha256) {
    fail(`${set.id}: archive SHA-256 is ${actual}, sources.json pins ${set.archive.sha256}`)
  }
  if (cached) {
    fs.mkdirSync(cacheDir, { recursive: true })
    fs.writeFileSync(cached, bytes)
  }
  return bytes
}

function unpack(set, bytes) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), `tm2-icons-${set.id}-`))
  const archive = path.join(folder, 'archive.tgz')
  const target = path.join(folder, 'files')
  fs.mkdirSync(target)
  fs.writeFileSync(archive, bytes)
  const result = spawnSync(
    'tar',
    ['-xzf', archive, '-C', target, '--no-same-owner', '--no-same-permissions'],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  )
  if (result.status !== 0) {
    fail(`${set.id}: tar failed: ${String(result.stderr ?? result.error)}`)
  }
  return { folder, target }
}

/** The icons each set must hold, with the preset meanings that name them. */
function wantedIcons(sets, preset, extras) {
  const wanted = new Map(sets.map((set) => [set.id, new Map()]))
  const want = (setId, name, meaning) => {
    const icons = wanted.get(setId)
    if (!icons) {
      fail(`"${setId}" is not a set in sources.json`)
    }
    if (!isSafeIconName(name)) {
      fail(`${setId}: "${name}" is not a usable icon name`)
    }
    if (!icons.has(name)) {
      icons.set(name, [])
    }
    if (meaning) {
      icons.get(name).push(meaning)
    }
  }
  for (const meaning of preset.meanings) {
    for (const [setId, name] of Object.entries(meaning.symbols)) {
      want(setId, name, meaning.id)
    }
  }
  for (const set of sets) {
    for (const name of extras[set.id] ?? []) {
      want(set.id, name, null)
    }
  }
  return wanted
}

/** Sprites whose preset meaning is `meaning`, by meaning. */
function spritesByMeaning(preset) {
  const byMeaning = new Map()
  for (const [sprite, meaning] of Object.entries(preset.sprites)) {
    if (!byMeaning.has(meaning)) {
      byMeaning.set(meaning, [])
    }
    byMeaning.get(meaning).push(sprite)
  }
  return byMeaning
}

function removeStaleFiles(setDir, keep) {
  if (!fs.existsSync(setDir)) {
    return
  }
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full)
        if (fs.readdirSync(full).length === 0) {
          fs.rmdirSync(full)
        }
      } else if (!keep.has(full)) {
        fs.rmSync(full)
      }
    }
  }
  walk(setDir)
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const sources = readJson(path.join(iconsDir, 'sources.json'))
  const preset = readJson(path.join(dataDir, 'preset-symbols.json'))
  const extras = readJson(path.join(iconsDir, 'extras.json'))
  const wanted = wantedIcons(sources.sets, preset, extras)
  const sprites = spritesByMeaning(preset)

  const manifestSets = []
  const manifestIcons = []
  for (const set of sources.sets) {
    const { folder, target } = unpack(set, await archiveBytes(set, args.cache))
    try {
      const setDir = path.join(iconsDir, set.id)
      const keep = new Set()
      fs.mkdirSync(setDir, { recursive: true })

      const license = fs.readFileSync(path.join(target, set.licensePath))
      const licenseOut = path.join(setDir, set.licenseFile)
      fs.writeFileSync(licenseOut, license)
      keep.add(licenseOut)

      const names = [...wanted.get(set.id).keys()].sort()
      for (const name of names) {
        const inArchive = set.iconPath.replace('{name}', name)
        const source = path.join(target, inArchive)
        if (!fs.existsSync(source)) {
          fail(`${set.id}: the pinned archive has no "${name}" (${inArchive})`)
        }
        const bytes = fs.readFileSync(source)
        const out = path.join(setDir, `${name}.svg`)
        fs.mkdirSync(path.dirname(out), { recursive: true })
        fs.writeFileSync(out, bytes)
        keep.add(out)

        const authorKey = set.authors ? name.split('/')[0] : null
        const author = authorKey ? set.authors[authorKey] : null
        if (set.authors && !author) {
          fail(`${set.id}: no author entry for "${authorKey}" in sources.json`)
        }
        const meanings = [...new Set(wanted.get(set.id).get(name))]
        const icon = {
          id: `${set.id}:${name}`,
          set: set.id,
          name,
          file: `${set.id}/${name}.svg`,
          source: `${set.archive.url}#${inArchive}`,
          license: author?.spdx ?? set.spdx,
          author: author?.name ?? set.author,
          sha256: sha256(bytes),
          meanings,
          sprites: meanings.flatMap((meaning) => sprites.get(meaning) ?? []).sort(),
        }
        if (author?.url) {
          icon.authorUrl = author.url
        }
        manifestIcons.push(icon)
      }
      removeStaleFiles(setDir, keep)

      manifestSets.push({
        id: set.id,
        name: set.name,
        style: set.style,
        version: set.version,
        license: set.spdx,
        licenseFile: `${set.id}/${set.licenseFile}`,
        licenseUrl: set.licenseUrl ?? null,
        licenseSha256: sha256(license),
        author: set.author,
        homepage: set.homepage,
        repository: set.repository,
        package: set.package,
        archive: set.archive,
        attributionRequired: set.attributionRequired,
        background: set.background,
        icons: names.length,
      })
      console.log(`[vendor-icons] ${set.id}: ${names.length} icons`)
    } finally {
      fs.rmSync(folder, { recursive: true, force: true })
    }
  }

  const lines = [
    '{',
    '  "schema": 1,',
    '  "generatedBy": "scripts/menu-maker/vendor-icons.mjs",',
    `  "sets": ${JSON.stringify(manifestSets, null, 2).replaceAll('\n', '\n  ')},`,
    '  "icons": [',
    manifestIcons.map((icon) => `    ${JSON.stringify(icon)}`).join(',\n'),
    '  ]',
    '}',
    '',
  ]
  fs.writeFileSync(path.join(iconsDir, 'manifest.json'), lines.join('\n'))
  console.log(`[vendor-icons] wrote manifest.json with ${manifestIcons.length} icons`)
}

await main()
