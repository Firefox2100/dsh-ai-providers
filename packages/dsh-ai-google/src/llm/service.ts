import type { RetryPolicyConfig, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { CredentialProvider } from '@deepseek-ai/dsh-credentials'
import { AiError, LlmRequestError, LlmService, sseData, streamLlmHttp, type LlmCall, type LlmEndpointDraft, type LlmModelSpec, type LlmRouteSpec } from '@dsh-ai-providers/core'
import type { GoogleLlmModelConfig, GoogleLlmRouteConfig, Config } from '../config.ts'
import { connectionHeaders, validateConnection, type GoogleConnection } from '../connection.ts'
import { PROVIDER_ID } from '../ids.ts'
import { httpError } from './errors.ts'
import { wireBody } from './serialize.ts'
import { translate } from './translate.ts'

interface AttachmentReader { readImage(ref: never, signal?: AbortSignal): Promise<{ data: Uint8Array; ref: { mediaType: string } }> }
export interface GoogleLlmDeps {
  config: Pick<Config, 'connections' | 'llmRoutes' | 'llmIdleTimeoutMs'>
  credentials: () => Pick<CredentialProvider, 'resolve'> | undefined
  attachments?: () => AttachmentReader | undefined
  fetch?: typeof fetch
}

const modelSpec = (model: GoogleLlmModelConfig): LlmModelSpec => ({
  id: model.id, name: model.name, inputs: model.vision === true ? ['text', 'image'] : ['text'],
  ...(model.contextWindow === undefined ? {} : { contextWindow: model.contextWindow }),
  ...(model.maxTokens === undefined ? {} : { maxTokens: model.maxTokens }),
  ...(model.reasoningLevels === undefined || model.reasoningLevels.length === 0 ? {} : { reasoning: { levels: model.reasoningLevels, ...(model.defaultReasoning === undefined ? {} : { default: model.defaultReasoning }) } }),
  ...(model.sampling === undefined ? {} : { sampling: model.sampling }),
  ...(model.badge === undefined || model.badge.text.trim() === '' ? {} : { badge: model.badge }),
})
const addressOf = (connection: { baseUrl: string } | undefined): string | undefined => {
  let address = connection?.baseUrl.trim()
  while (address?.endsWith('/')) address = address.slice(0, -1)
  return address === undefined || address === '' ? undefined : address
}
const routeSpec = (route: GoogleLlmRouteConfig, baseUrl: string | undefined): LlmRouteSpec => ({
  id: route.id, name: route.name, models: route.models.map(modelSpec),
  ...(route.sampling === undefined ? {} : { sampling: route.sampling }),
  ...(baseUrl === undefined ? {} : { baseUrl }),
  ...(route.retry === undefined ? {} : { retry: route.retry as RetryPolicyConfig }),
})

export class GoogleLlmService extends LlmService {
  readonly provider = PROVIDER_ID
  private readonly send: typeof fetch
  constructor(private readonly deps: GoogleLlmDeps) { super(); this.send = deps.fetch ?? fetch }
  routes(): readonly LlmRouteSpec[] {
    const connections = this.deps.config.connections.get()
    return this.deps.config.llmRoutes.get().map(route => routeSpec(route, addressOf(connections.find(item => item.id === route.connection))))
  }
  private configOf(id: string): { route: GoogleLlmRouteConfig; connection: GoogleConnection } {
    const route = this.deps.config.llmRoutes.get().find(item => item.id === id)
    if (route === undefined) throw new AiError('not-configured', `there is no language model route "${id}"`)
    const connection = this.deps.config.connections.get().find(item => item.id === route.connection)
    if (connection === undefined) throw new AiError('not-configured', `the route "${route.name}" uses a connection that does not exist`)
    return { route, connection: validateConnection(connection) }
  }
  override async discover(routeId: string, signal?: AbortSignal): Promise<LlmModelSpec[]> {
    const { connection } = this.configOf(routeId)
    return this.models(connection.baseUrl, await connectionHeaders(connection, this.deps.credentials), signal)
  }
  override async interrogate(draft: LlmEndpointDraft, signal?: AbortSignal): Promise<LlmModelSpec[]> {
    const connection = validateConnection({ id: 'draft', name: 'the endpoint', baseUrl: draft.baseUrl, apiKeyRef: '' })
    return this.models(connection.baseUrl, draft.apiKey === undefined || draft.apiKey === '' ? {} : { 'x-goog-api-key': draft.apiKey }, signal)
  }
  private async models(baseUrl: string, headers: Record<string, string>, signal?: AbortSignal): Promise<LlmModelSpec[]> {
    let response: Response
    try { response = await this.send(`${baseUrl}/models`, { headers, ...(signal === undefined ? {} : { signal }) }) }
    catch (error) { throw new AiError(signal?.aborted ? 'cancelled' : 'unavailable', `${baseUrl} could not be reached`, { cause: error }) }
    const raw = await response.json().catch(() => undefined)
    if (!response.ok) throw httpError(response, raw)
    const body = raw as { models?: unknown }
    return Array.isArray(body?.models) ? body.models.flatMap((value): LlmModelSpec[] => {
      if (typeof value !== 'object' || value === null) return []
      const row = value as Record<string, unknown>
      const methods = Array.isArray(row['supportedGenerationMethods']) ? row['supportedGenerationMethods'] : []
      if (!methods.includes('generateContent') && !methods.includes('interactions')) return []
      const rawId = typeof row['name'] === 'string' ? row['name'] : ''
      const id = rawId.startsWith('models/') ? rawId.slice(7) : rawId
      if (id === '') return []
      return [{ id, name: typeof row['displayName'] === 'string' ? row['displayName'] : id, inputs: ['text', 'image'], ...(typeof row['inputTokenLimit'] === 'number' ? { contextWindow: row['inputTokenLimit'] } : {}), ...(typeof row['outputTokenLimit'] === 'number' ? { maxTokens: row['outputTokenLimit'] } : {}) }]
    }) : []
  }
  stream(call: LlmCall): AsyncIterable<StreamChunk> { return this.generate(call) }
  private async * generate(call: LlmCall): AsyncGenerator<StreamChunk> {
    const { route, connection } = this.configOf(call.options.provider)
    yield* streamLlmHttp({
      signal: call.options.signal, idleMs: this.deps.config.llmIdleTimeoutMs.get(), url: connection.baseUrl,
      request: async signal => {
        const body = await wireBody(call, async ref => {
          const stored = await this.deps.attachments?.()?.readImage(ref as never, signal)
          if (stored === undefined) throw new LlmRequestError('UNSUPPORTED_CONTENT', 'this deployment has no attachment service for image input')
          return { data: stored.data, mediaType: stored.ref.mediaType }
        })
        call.wire?.(body)
        return this.send(`${connection.baseUrl}/interactions`, {
          method: 'POST', signal, redirect: 'error',
          headers: { ...route.headers, ...call.headers, ...await connectionHeaders(connection, this.deps.credentials), 'content-type': 'application/json', accept: 'text/event-stream' },
          body: JSON.stringify(body),
        })
      },
      responseError: async response => httpError(response, await response.json().catch(() => undefined)),
      translate: (stream, pulse, signal) => translate(sseData(stream, pulse, signal)),
    })
  }
}
