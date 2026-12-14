/**
 * Type-checks and tests the workspace against another tested DSH release: copies it to a temporary folder,
 * pins the `@deepseek-ai` development dependencies to that release's own versions and runs the suites there.
 * Usage: pnpm check:dsh [dsh version]. Without a version it checks every tested release except
 * the one the workspace is developed against, so CI names none.
 */
import { execFileSync } from 'node:child_process'
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { DSH_DEVELOPMENT, DSH_ENGINES, DSH_NODE, DSH_RELEASES } from './dsh-compat.mjs'

const root = resolve(import.meta.dirname, '..')
/**
 * The pages that promise which DSH release these packages work with. They are prose, so they drift quietly; `check:dsh`
 * proves each one still carries the ranges `scripts/dsh-compat.mjs` derives instead of letting a release contradict its
 * own installation instructions.
 */
const DOC_PAGES = [
  'README.md',
  'README.zh-CN.md',
  'docs/docs/getting-started/installation.mdx',
  'docs/i18n/zh-Hans/docusaurus-plugin-content-docs/current/getting-started/installation.mdx',
]
async function checkDocs() {
  const stale = []
  for (const page of DOC_PAGES) {
    const text = await readFile(join(root, page), 'utf8')
    for (const [field, value] of [['engines.dsh', DSH_ENGINES], ['engines.node', DSH_NODE]]) {
      if (!text.includes(value)) stale.push(`${page} does not state \`${field}\` \`${value}\``)
    }
  }
  if (stale.length > 0) throw new Error(`the documentation is out of date with scripts/dsh-compat.mjs:\n${stale.join('\n')}`)
}
await checkDocs()

const requested = process.argv[2]
if (requested !== undefined && !DSH_RELEASES.includes(requested)) throw new Error(`usage: check-dsh-compat.mjs [${DSH_RELEASES.join(' | ')}]`)
const versions = requested === undefined ? DSH_RELEASES.filter(release => release !== DSH_DEVELOPMENT) : [requested]
if (versions.length === 0) {
  console.log(`Only the development release ${DSH_DEVELOPMENT} is supported, and the workspace already runs against it; there is no other release to check. Name a release on the command line to try one.`)
  process.exit(0)
}

const pnpmCli = process.env.npm_execpath
if (pnpmCli === undefined || !isAbsolute(pnpmCli)) throw new Error('run this compatibility check through pnpm')
const runPnpm = (args, cwd) => execFileSync(pnpmCli, args, { cwd, stdio: 'inherit' })
async function check(version) {
  const response = await fetch(`https://registry.npmjs.org/@deepseek-ai%2Fdsh/${encodeURIComponent(version)}`, {headers: {accept: 'application/json'}})
  if (!response.ok) throw new Error(`could not read @deepseek-ai/dsh@${version} from npm: ${response.status} ${response.statusText}`)
  const dependencies = (await response.json()).dependencies
  const bare = range => range.replace(/^[~^]/, '')
  const pins = new Map([
    ['@deepseek-ai/cordis', bare(dependencies['@deepseek-ai/cordis'])],
    ['@deepseek-ai/schemastery', bare(dependencies['@deepseek-ai/schemastery'])],
    ['@deepseek-ai/cordis-plugin-loader', bare(dependencies['@deepseek-ai/cordis-plugin-loader'])],
  ])
  const pinned = name => (name.startsWith('@deepseek-ai/dsh-') ? version : pins.get(name))

  const copy = await mkdtemp(join(tmpdir(), 'dsh-compat-'))
  try {
    await cp(root, copy, { recursive: true, filter: source => !/(^|\/)(node_modules|coverage|lib|\.git)(\/|$)/.test(source.slice(root.length).replaceAll('\\', '/')) })
    for (const folder of await readdir(join(copy, 'packages'))) {
      const file = join(copy, 'packages', folder, 'package.json')
      const manifest = JSON.parse(await readFile(file, 'utf8'))
      for (const [name] of Object.entries(manifest.devDependencies ?? {})) {
        const range = pinned(name)
        if (range !== undefined) manifest.devDependencies[name] = range
      }
      await writeFile(file, `${JSON.stringify(manifest, null, 2)}\n`)
    }
    // One copy of each shared library, as the release itself runs with.
    const workspaceFile = join(copy, 'pnpm-workspace.yaml')
    const overrides = [...pins].map(([name, pin]) => `  '${name}': ${pin}`).join('\n')
    const kept = (await readFile(workspaceFile, 'utf8')).split('\n').filter(line => ![...pins.keys()].some(name => line.startsWith(`  '${name}':`))).join('\n')
    await writeFile(workspaceFile, kept.replace('overrides:\n', `overrides:\n${overrides}\n`))
    runPnpm(['install', '--no-frozen-lockfile'], copy)
    runPnpm(['-r', 'run', 'typecheck'], copy)
    runPnpm(['-r', 'run', 'test'], copy)
    // A release also has to build against the release it claims: declarations, host bundles and the client bundles
    // whose module boundary fails the build when a browser half reaches for a host package.
    runPnpm(['--filter', './packages/*', 'run', 'build'], copy)
    console.log(`The packages type-check, pass their tests and build against DSH ${version}.`)
  } finally {
    if (process.env.KEEP_COPY === undefined) await rm(copy, { recursive: true, force: true })
    else console.log(`kept ${copy}`)
  }
}

for (const version of versions) await check(version)
