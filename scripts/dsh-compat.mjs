/** The DSH releases the packages are tested against, oldest first: the one list every constraint is derived from. */
export const DSH_RELEASES = ['0.3.0-rc.1']
/** The release the workspace is developed against: dev dependencies pin it exactly. */
export const DSH_DEVELOPMENT = '0.3.0-rc.1'
/**
 * Compatibility explicitly offered beyond the exact releases used by the test matrix.
 *
 * DSH ships alphas and release candidates, and a patch bump has carried breaking changes before, so every range stops
 * before the next patch line. Opening a new line is a deliberate release after the plugin has been run against it, not
 * something an upgrade slips past: widening a range requires a manual check plus a new version of these packages.
 */
const DSH_COMPATIBILITY = [
  { packages: '>=0.3.0-rc.1 <0.3.1', engines: '>=0.3.0-rc.1 <0.3.1' },
]
/** Peer range of the `@deepseek-ai/dsh-*` packages, which share the runtime's version. */
export const DSH_PACKAGE_PEERS = DSH_COMPATIBILITY.map(({ packages }) => packages).join(' || ')

/** `engines.dsh` of the plugin packages: each supported patch tuple, stopping before the next patch. */
export const DSH_ENGINES = DSH_COMPATIBILITY.map(({ engines }) => engines).join(' || ')
/**
 * Node.js floor of the supported DSH line. DSH 0.3 requires Node 24.22 or newer and accepts the next LTS line; the
 * workspace develops, tests and publishes on the same floor, so this value feeds every manifest and the docs.
 */
export const DSH_NODE = '^24.22.3 || >=26.13.1'
