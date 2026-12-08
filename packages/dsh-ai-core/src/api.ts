import type { Capability } from './capabilities.ts'
import type { RequestOption } from './options.ts'
import type { AiErrorCode } from './errors.ts'

/**
 * The browser API of the main plugin, which the UI of the main plugin and of every vendor plugin uses.
 *
 * DSH's Connection service owns the shared `/api` channel: it applies the Host/Origin fence, admits only an
 * authenticated owner Peer, and enforces the body cap. This plugin registers its routes below that channel rather than
 * mounting a transport of its own, so the plugin inherits those rules and the deployment's transport (HTTP today, a
 * worker or another carrier tomorrow) without re-implementing them.
 */
/** The channel DSH's Connection service mounts on the web server. */
export const AI_API_CHANNEL = '/api'

/** The path below {@link AI_API_CHANNEL} this plugin owns. */
export const AI_API_PATH = 'ai-api'

/** What the browser prepends to a route: absolute, so a mounted deployment resolves it against the origin. */
export const AI_API_PREFIX = `${AI_API_CHANNEL}/${AI_API_PATH}`

/** One provider as the settings UI shows it. */
export interface ProviderSummary {
  id: string
  label: string
  /** The profile entry whose form configures the provider. */
  configEntryId?: string
  /** What can be set per request to it for the capability, for whatever keeps its own session configuration. */
  requestOptions?: RequestOption[]
}

/** One capability as the settings UI shows it: what can supply it, and which one the profile chose. */
export interface CapabilityState {
  capability: Capability
  providers: ProviderSummary[]
  /** The id of the selected provider; absent when none is, or when the selected one is not loaded. */
  selected?: string
  /** Whether the service is on the context right now. */
  available: boolean
}

/** `GET /ai-api/capabilities` */
export interface CapabilitiesPayload {
  capabilities: CapabilityState[]
}

/** What the credentials service says about one reference, never its value. */
export interface CredentialStatus {
  ref: string
  configured: boolean
  /** Whether a value can be stored for it from here. */
  writable: boolean
  /** Where the value comes from (the environment, the private store). */
  source?: string
}

/** `GET /ai-api/credentials?ref=NAME` */
export type CredentialsPayload = CredentialStatus

/** `POST /ai-api/credentials` with `{ ref, value }`; an empty value removes the stored one. `POST` because DSH's shared channel carries GET, HEAD and POST only. */
export interface CredentialWrite {
  ref: string
  value: string
}

/** `POST /ai-api/probe?capability=<capability>`: whether the configured service works, as the user would see it. */
export type ProbeResult =
  | { ok: true; provider: string; model: string; milliseconds: number; /** For embedding: how many dimensions its vectors have. */ dimensions?: number }
  | { ok: false; code: AiErrorCode | 'internal'; message: string; messageKey?: 'noProvider' | 'oddRanking' | 'emptyAudio' | 'emptyImage' | 'emptyMusic' | 'oddDecision'; values?: Record<string, string | number> }

/** The paths of the API. */
/** One route of a provider's language models as the settings UI shows it. */
export interface LlmRouteSummary {
  provider: string
  providerLabel: string
  id: string
  name: string
  models: { id: string; name: string; contextWindow?: number; maxTokens?: number }[]
  /** Whether DSH is served this route by the plugin now; when not, `problem` says why (another adapter holds the id, for example). */
  active: boolean
  problem?: string
}

/** `GET /ai-api/llm` */
export interface LlmPayload {
  routes: LlmRouteSummary[]
}

/** `POST /ai-api/llm/probe?route=&model=`: one short request through DSH's own model service, as a chat would send it. */
export type LlmProbeResult =
  | { ok: true; route: string; model: string; milliseconds: number; outputTokens?: number; text: string }
  | { ok: false; code: string; message: string; messageKey?: 'noModelService' | 'reasonedWithoutAnswer' | 'emptyAnswer'; values?: Record<string, string | number> }

/** `GET /ai-api/llm/discover?provider=&route=`: the models the endpoint of a route lists. */
export interface LlmDiscoverPayload {
  models: { id: string; name: string; contextWindow?: number; maxTokens?: number; inputs?: ('text' | 'image')[]; reasoning?: { levels: { id: string; name: string; body: Record<string, unknown> }[]; default?: string } }[]
}

/** What one limit of the gate serves and keeps waiting right now. */
export interface ConcurrencyStatus {
  id: string
  max: number
  active: number
  queued: { foreground: number; background: number }
  /** How long the call that has waited longest has waited, in milliseconds. */
  oldestWaitMs: number
  /** What holds the places now, longest first. */
  running: { capability: string; route?: string; priority: string; ms: number }[]
}

/** `GET /ai-api/concurrency`: the state of each configured limit, and the language model routes a limit can name. */
export interface ConcurrencyPayload {
  limits: ConcurrencyStatus[]
  routes: { id: string; name: string }[]
}

export const AI_API_ROUTES = {
  capabilities: '/capabilities',
  credentials: '/credentials',
  probe: '/probe',
  llm: '/llm',
  llmProbe: '/llm/probe',
  llmDiscover: '/llm/discover',
  concurrency: '/concurrency',
} as const
