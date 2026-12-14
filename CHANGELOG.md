# Changelog

Notable changes to the packages of this repository. Versions are the workspace version every publishable package
shares; dates are the day the version was released.

Every version from 0.7.5 on was tagged when it was released. The tags of 0.1.1–0.7.4 were reconstructed from the
publish history: each one points at the last commit that still carried the version when npm received it. 0.0.0-stage and
0.1.0 were published from a tree whose version bump was never committed, so they have no tag.

## Unreleased

### Added

- The vendor settings forms speak the same eight languages as the runtime pages (`en`, `zh`, `ja`, `es`, `fr`, `de`,
  `ru`, `pt`). Before, a Cohere, DashScope, Jina, Ollama, OpenAI, TypeSafe or LocalAI panel fell back to English under a
  translated page, because only `en` and `zh` carried a UI dictionary.
- Every plugin package has its own icon. The ten packages shared one drawing, so the Plugin Manager listed ten identical
  rows.
- Each vendor test asserts that its panel speaks all eight languages with the same keys and the same `{placeholders}` as
  English (`expectLocaleCoverage` in `@dsh-ai-providers/testkit`), so a language added without a translation fails the
  suite instead of falling back silently. The LocalAI dictionaries moved out of `src/client/index.ts` into
  `src/client/locales.ts` to be typed and checked the same way as every other vendor.
- `textToSpeech` and `speechToText` can be served by these providers: DSH's read-aloud and Voice Input work through the
  API-backed provider instead of the built-in one. The bridge registers both registries, enforces DSH's `auto` language,
  rejects a provider id called `auto`, offers read-aloud the PCM formats DSH can decode, and classifies provider failures
  into DSH's speech error codes.
- `@dsh-ai-providers/dsh-contract` proves at compile time that the speech bridge still matches the DSH types it adapts,
  and `pnpm check:dsh` now fails when the READMEs or the installation page promise a DSH release line other than the one
  `scripts/dsh-compat.mjs` derives.

### Changed

- Requires DSH `>=0.3.0-rc.1 <0.3.1` and Node.js `^24.22.3 || >=26.13.1`. The previous line, `>=0.2.2-rc.1 <0.2.3`, is no
  longer verified or installed: the runtime registers through DSH 0.3's service-availability checks and the client half
  composes against 0.3's plugin list. `engines.node` is now written by `pnpm sync:dsh` from the same one list as the DSH
  ranges.
- `@deepseek-ai/cordis` is accepted at `~4.2.0`, the line DSH 0.3 ships.

### Fixed

- The settings pages read nothing until their tab is opened. Nine controllers started with the client half, so every
  Web start issued about nine reads of `/api/ai-api` and the concurrency page kept its 3 s counter poll running while
  closed. Each page now starts its controller on mount and stops it on unmount (`FeaturePage.runtime`, `PagePanel`), and
  `refreshOn` returns the disposer that makes stopping possible.
- The Langfuse keys are staged in the settings form instead of being written beside it: saving the page writes them
  through `SettingsFormModel`'s `secrets`, discarding a draft leaves the credential store alone, and removing a stored
  key is the one immediate write because a removal is not a draft.
- The longest-wait field of the concurrency page is a `SettingsValueField`, so an invalid or overridden draft shows the
  same badge, reset and message as every other field, and the page explains what a reserved slot is instead of leaving
  the string unused.
- `pnpm check:dsh` fails when `scripts/dsh-compat.mjs` lists no release other than the development one, instead of
  passing without testing anything. `DSH_RELEASES` now names every supported release of the 0.2.2 line
  (`0.2.2-rc.1`, `0.2.2-rc.2`, `0.2.2-rc.3`), so CI really tests the other two.
- `node scripts/check-release.mjs` fails when `packages/dsh-ai-all/cordis.patch.yml` is not byte-identical to the rows
  the member bundles insert. The loader keys a mounted row by its id, so the umbrella and a member installed together
  mount one row whose options come from whichever patch the profile applies last; the two layers can no longer drift
  apart silently.
- `pnpm check:dsh` copies the workspace without `node_modules` on Windows too. The copy filter compared a path still
  carrying `\` against a pattern written with `/`, so it copied a linked `node_modules` and failed on a pnpm
  `.ignored_*` link.
- `asLlmError` passes a literal failure code (`ABORTED`, `TRANSPORT`, `INVALID_REQUEST`, `AUTH`) instead of a plain
  string, so the model-loop seam type-checks against DSH 0.2.2-rc.2 and rc.3 as well, where `LlmError` narrows its code
  to the built-in failures. The guard above is what surfaced it.
- The test-answer suffix of the language-model page is localised (`{count} tokens` no longer appears untranslated inside
  a translated sentence).
- The language-model page description no longer claims, in six languages, that the page replaces the built-in model
  providers and that endpoints are set in OpenAI connections.
- The capability pages no longer ship an unused `nav` string in eight languages.
- The `@deepseek-ai/schemastery` peer range matches the development dependency (`^3.18.5`) in all ten packages, so a
  peer warning no longer names a version the workspace does not build with.
- The image probe no longer calls a provider that answered with no picture a success. `answer.images[0]?.data.size === 0`
  is false when the list is empty, so an image page could report a provider healthy while it returned nothing; both an
  empty list and an empty payload now fail the probe with `emptyImage`.
- The locale coverage check compares keys and placeholders through `localeCompare`, so the assertion depends on the
  dictionaries rather than on the engine's default string order.
- An HTML error page is stripped in a single pass. The tag pattern excluded only `>`, so a page cut off mid-tag — a run
  of bare `<` with no `>` after it, which is what a proxy timeout leaves behind — was rescanned from every one of them:
  a 200 KB page took upwards of twenty seconds inside the function written to survive broken proxy responses.
  Excluding `<` too stops each attempt at the next tag. The `<title>` and `<h1>` patterns use the same excluded set, and
  a test fails if the scan goes quadratic again.

## 0.9.0 — 2026-12-08

### Added

- Music generation is a capability of its own (`MusicService`, `dsh-ai-core/src/music.ts`): length in seconds, lyrics,
  seed, tempo, key and per-provider `extra` options, plus `capabilities()` so a consumer shapes a request to what the
  provider does rather than sending what it drops. A provider reports the formats it returns and whether the service
  runs remotely, the way image generation does.

### Fixed

- Release housekeeping: an incorrect commit on the music-generation work was repaired before publishing.

## 0.8.0 — 2026-12-04

### Added

- `@dsh-ai-providers/comfyui`: image and music generation against a local ComfyUI server, with the workflow templates
  it needs.
- `@dsh-ai-providers/google`: the Google (Gemini) vendor, with the capabilities it had left for a follow-up release —
  image editing among them — and its image behaviour brought in line with the other vendors.

### Changed

- Code analysis and publishing are two workflows now: `publish.yml` is triggered by a tag (`v*`) and
  `check-published.mjs` skips packages npm already has, so a release is a tag push instead of a re-run of the whole
  pipeline.

## 0.7.5 — 2026-11-19

### Added

- Dependency-Track integration in the observability section.

### Fixed

- A model-loop failure is classified into DSH's error contract (`src/host/harness-error.ts`) before it leaves the
  plugin, keeping the original as the cause; SonarQube findings.

## 0.7.4 — 2026-11-14

The DSH contract pass spanned 0.7.1–0.7.4, so this entry collects it; the individual releases are below. Earlier
releases were documented only on the site's blog, which is what the reconstructed entries below draw from.

### Breaking

- **DSH support narrowed to the 0.2.2 line.** Peers and `engines.dsh` are `>=0.2.2-rc.1 <0.2.3`; the earlier
  `0.2.0-rc.2` and `>=0.2.1-0 <0.2.2` lines are no longer offered, so a DSH 0.2.1 install no longer loads these plugins.
  `scripts/dsh-compat.mjs` is the source of truth and `pnpm sync:dsh` writes the ranges.
- **The settings API moved onto DSH's shared `/api` channel.** The plugin now registers exact Fetch routes below
  `/api/ai-api` through `ctx.connection` instead of mounting a web-server prefix of its own, so the Host/Origin fence,
  browser authentication and the request body cap are DSH's. Anything that called `/ai-api/*` directly must call
  `/api/ai-api/*`.
- **A credential write is a `POST`.** The shared channel carries GET, HEAD and POST only, so `POST /api/ai-api/credentials`
  replaces the former `PUT`.

### Added

- The settings UI, the vendor forms and the documentation site speak `en`, `zh`, `ja`, `es`, `fr`, `de`, `ru` and `pt`;
  every plugin package publishes `locale/*.json` and an icon for the Plugin Manager.
- Probe failures carry a message key and values next to their English text, so the pages translate DSH's own reasons
  instead of showing English.

### Changed

- Capability services are declared once with a Cordis availability predicate instead of being added and removed with
  `set(undefined)`, so a consumer that injects a capability starts only while a selected provider offers it.
- The speech and model-loop seams convert a capability failure into DSH's own `HarnessError`/`LlmError`
  (`src/host/harness-error.ts`); the contracts package stays free of host imports.
- Failure facts are read once, in core: `describeLlmErrorBody`, `retryAfterMsOf` (now honouring `retry-after-ms` and
  HTTP dates for every vendor) and `requestIdOf` (headers or a body `request_id`). The same 429 now waits the same way
  on every provider.
- Every streaming language-model transport runs one lifecycle: `streamLlmHttp` owns the idle watchdog, cancellation and
  failure classification, so the OpenAI-compatible and Anthropic paths no longer carry their own copies.
- Connections are validated and authenticated by core's `validateHttpConnection` and `credentialHeaders` instead of a
  per-vendor copy.
- A route's model list is read at most once every 30 seconds (`LlmRoutes.discoverRoute`), so opening the settings page
  no longer queries the endpoint per render; a configuration change drops the reading.
- The concurrency page reads its live counters only while the page is visible.
- Settings pages subscribe to DSH's forwarded host events (`ctx.remote.$on`) — a settings document change, DSH's model
  routes changing, a stored credential changing — instead of waiting for a timed refresh.
- The settings pages are one section now: a tab per subject (providers, models, capabilities, concurrency,
  observability), with the six capability selections as a nested tab strip. Vendors still contribute cards through the
  provider slots the section owns, so adding a provider adds no page.
- The Langfuse credential inputs are `SettingsSecretField` from DSH's primitives: write-only, autofill-hostile, and
  reporting the configured state the host reports.
- The traced spool expands a leading `~` in `DSH_HOME` and in the configured trace directory.

### Fixed

- A Cohere generation no longer drops the wire body, so traces record the request it sent.
- Concurrency rules mint unique ids; a removed rule's id is not handed out again while its row may still be keyed by it.
- `RequestGate` releases its slots on every path, stops its watchdog on unload, and no longer keeps the process alive
  through an unfired timer.
- The settings routes register below `/api/ai-api` and the browser asks for exactly that path; the earlier registration
  omitted `/api` and matched nothing.
- `release:check` compares text with one line ending, so it passes on a Windows checkout; `check:dsh` copies the
  workspace on Windows and also builds each tested release.

### Packaging

- The declarations of `openai-compatible` and `openai` name the configuration instead of schemastery's generic
  machinery, so they no longer reach into `@deepseek-ai/cosmokit`; that peer is gone. A transport that extends the
  document uses `extendConfig(extra)`.
- `@dsh-ai-providers/testkit` (private) holds the provider conformance check every vendor test now calls.
- The library packages (`openai-compatible`, `jina-cohere`, `systemone`, `openai`) publish declarations built into
  `lib/` and ship no `src`.
- DSH packages are peer dependencies with ranges inside each verified patch line
  (`>=0.2.2-rc.1 <0.2.3`), and `engines.dsh` carries the same range. Exact versions are dev dependencies only.
- The `@deepseek-ai/dsh` CLI is no longer a peer of any package; `engines.dsh` is the gate.
- Every package declares `engines.dsh`, and the bundle package is importable (`main`/`exports`).
- `release:publish` builds and validates the workspace before packing anything.

## 0.7.3 — 2026-11-11

### Fixed

- The host and the plugin registered different URLs for the settings API, so the registered routes matched nothing. The
  registration now includes the `/api` prefix the browser asks for.

## 0.7.2 — 2026-11-11

### Added

- The settings UI is translated: an `en` and a `zh` dictionary per client half, and the vendor settings forms carry the
  same keys.

## 0.7.1 — 2026-11-10

### Breaking

- **The control API and the settings UI moved onto DSH's shipped components and RPC paths.** A consumer that imported
  the plugin's own settings components or called the old routes has to follow the new paths; the contract package no
  longer re-exports them.

### Fixed

- Published declarations no longer leak internal types, so a consumer can build against them without the workspace's
  own type graph.
- Multi-lingual localisation added on top of the UI translation; a CI fix and SonarQube findings.

## 0.7.0 — 2026-11-09

### Added

- AI observability: spans recorded through a pluggable sink — JSONL, Langfuse or an OTLP-shaped endpoint — with
  `aiTrace` provided only while a sink is configured.

### Fixed

- Security findings from the first static-analysis pass.

## 0.6.0 — 2026-11-05

### Added

- DSH 0.2.2 model metadata: the model list carries the limits and capabilities a consumer needs.
- More tests, including the first vendor contract checks.

## 0.5.5 — 2026-11-04

### Added

- Every plugin package has its own logo for the Plugin Manager.

## 0.5.4 — 2026-10-26

### Fixed

- Service lifecycle and settings-UI fixes: a provider's start/stop state and its configuration are independent, and the
  services the runtime provides follow the selection.

## 0.5.3 — 2026-10-25

### Fixed

- Critical: the service flag was read as the configuration flag, so every provider that should have served anything
  reported itself stopped.

## 0.5.2 — 2026-10-25

### Added

- Decision models for OpenAI: the decision capability can use the vendor's structured-output models.

## 0.5.1 — 2026-10-24

### Changed

- Settings UI consistency pass across the vendor forms: the same labels, hints and secret fields on every page.

## 0.5.0 — 2026-10-24

### Added

- The decision capability (`DecisionService`): a typed answer that satisfies a JSON schema, with the typing rules a
  provider accepts.
- `@dsh-ai-providers/typesafe` vendor, and decision models in LocalAI.

## 0.4.1 — 2026-10-24

### Added

- `@dsh-ai-providers/dashscope` vendor.

### Changed

- One streaming lifecycle for the language-model transports: `streamLlmHttp` owns the idle watchdog, cancellation and
  failure classification, shared by the OpenAI-compatible and Anthropic paths.

### Fixed

- Jina and Cohere fixes that came with the DashScope work.

## 0.4.0 — 2026-10-23

### Breaking

- **Jina and Cohere are two vendor packages now.** Each supports embedding and generation with its own API, so a
  consumer of the former combined package must move to one of them.

### Fixed

- Duplication findings split out of the transports, and the SonarQube issues the split exposed.

## 0.3.0 — 2026-10-23

### Changed

- Compatibility with DSH 0.2.1: the peers and `engines.dsh` moved to that line.

### Fixed

- SonarQube findings.

## 0.2.0 — 2026-10-21

### Added

- Optional model management: a consumer can ask a provider to load or offload a model where it supports it.
- SonarCloud analysis with coverage reporting, and more tests.

## 0.1.4 — 2026-10-18

### Added

- `@dsh-ai-providers/openai-compatible`, the wire transport the OpenAI vendor is built on.
- The documentation site gains its SEO metadata and screenshots.

### Fixed

- Token counting: the reported prompt and completion counts follow the provider's usage payload.

## 0.1.3 — 2026-10-15

### Changed

- The settings pages were reworked to sit inside DSH's own pages; logo and icon; clearer documentation.

## 0.1.2 — 2026-10-12

### Fixed

- The bundle package format was corrected for submission to the DSH plugin registry.

## 0.1.1 — 2026-10-12

The first release published to npm.

### Added

- `@dsh-ai-providers/anthropic` and `@dsh-ai-providers/localai` vendors.
- Concurrency control: a per-route and per-capability gate with queueing and a maximum wait.
- The first documentation.

### Fixed

- The release and documentation pipeline, which had published a staging version minutes earlier.

## 0.1.0 — 2026-10-12

Published a minute after 0.0.0-stage from the same working tree and withdrawn in favour of 0.1.1. The version was never
committed, so there is no tag.

## 0.0.0-stage — 2026-10-12

The staging publish that tested the pipeline before the first real release. The version was never committed, so there is
no tag.
