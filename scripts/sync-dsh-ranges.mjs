/** Writes the DSH constraints of `scripts/dsh-compat.mjs` into every package manifest, so a new tested release is one edit there. */
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { DSH_DEVELOPMENT, DSH_ENGINES, DSH_NODE, DSH_PACKAGE_PEERS } from './dsh-compat.mjs'

const root = resolve(import.meta.dirname, '..')
const section = (text, field, edit) => text.replace(new RegExp(`("${field}"\\s*:\\s*\\{)([^{}]*)(\\})`), (_match, open, body, close) => open + edit(body) + close)
const dshPackages = /("@deepseek-ai\/dsh-[a-z-]+")(\s*:\s*)"[^"]*"/g
/** `engines.node` tracks the DSH line too, so it is written from the one list rather than hand-maintained. */
const nodeFloor = text => text.replace(/("engines"\s*:\s*\{[^{}]*"node"\s*:\s*)"[^"]*"/, `$1"${DSH_NODE}"`)

for (const folder of await readdir(resolve(root, 'packages'))) {
  const file = resolve(root, 'packages', folder, 'package.json')
  const before = await readFile(file, 'utf8')
  let text = section(before, 'peerDependencies', body => body
    .replace(/("@deepseek-ai\/dsh")(\s*:\s*)"[^"]*"/, `$1$2"${DSH_ENGINES}"`)
    .replace(dshPackages, `$1$2"${DSH_PACKAGE_PEERS}"`))
  text = section(text, 'devDependencies', body => body.replace(dshPackages, `$1$2"${DSH_DEVELOPMENT}"`))
  text = text.replace(/("engines"\s*:\s*\{[^{}]*"dsh"\s*:\s*)"[^"]*"/, `$1"${DSH_ENGINES}"`)
  text = nodeFloor(text)
  JSON.parse(text)
  if (text !== before) await writeFile(file, text)
}

// The root manifest installs and runs the same packages, so it carries the same Node floor.
const rootManifest = resolve(root, 'package.json')
const rootBefore = await readFile(rootManifest, 'utf8')
const rootAfter = nodeFloor(rootBefore)
if (rootAfter !== rootBefore) await writeFile(rootManifest, rootAfter)

// A peer dependency resolves to the lowest release of its range, so the workspace names the development release.
const workspaceFile = resolve(root, 'pnpm-workspace.yaml')
const workspace = await readFile(workspaceFile, 'utf8')
const override = `  '@deepseek-ai/dsh': ${DSH_DEVELOPMENT}`
const pinned = /^  '@deepseek-ai\/dsh': .*$/m.test(workspace) ? workspace.replace(/^  '@deepseek-ai\/dsh': .*$/m, override) : workspace.replace('overrides:\n', `overrides:\n${override}\n`)
if (pinned !== workspace) await writeFile(workspaceFile, pinned)
