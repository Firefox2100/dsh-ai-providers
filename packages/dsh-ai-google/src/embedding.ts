import type { CredentialProvider } from '@deepseek-ai/dsh-credentials'
import { AiError, EmbeddingService, requestJson, type EmbedOptions, type EmbeddingResult, type RequestOption } from '@dsh-ai-providers/core'
import type { Config } from './config.ts'
import { connectionHeaders, resolveConnection, type GoogleConnection } from './connection.ts'

export interface GoogleEmbedOptions extends EmbedOptions {
  dimensions?: number
}

export const EMBEDDING_REQUEST_OPTIONS: readonly RequestOption[] = [{
  key: 'dimensions', type: 'integer', atStart: true, min: 1,
  label: { en: 'Vector dimensions', zh: '向量维度' },
  description: { en: 'Reduce the vector to a model-supported size. Leave empty to use the provider setting. Vectors with different dimensions cannot be compared.', zh: '将向量缩短到模型支持的维度。留空则使用提供方设置。不同维度的向量无法比较。' },
}]

type Settings = Pick<Config, 'embeddingModel' | 'embeddingDimensions' | 'embeddingAutoTruncate' | 'embeddingConcurrency' | 'embeddingTimeoutMs'>
export interface GoogleEmbeddingDeps {
  config: Settings
  provider: string
  connection: () => GoogleConnection
  credentials: () => Pick<CredentialProvider, 'resolve'> | undefined
  fetch?: typeof fetch
}

interface Answer { embedding?: { values?: unknown }; usageMetadata?: { promptTokenCount?: unknown }; usage_metadata?: { prompt_token_count?: unknown }; error?: { message?: unknown } }

function messageOf(body: unknown): string {
  const message = (body as Answer | undefined)?.error?.message
  return typeof message === 'string' ? message : ''
}

function content(text: string, model: string, inputType: EmbedOptions['inputType']): string {
  if (!model.endsWith('embedding-2') || inputType === undefined) return text
  return inputType === 'query' ? `task: search result | query: ${text}` : `title: none | text: ${text}`
}

function taskType(model: string, inputType: EmbedOptions['inputType']): string | undefined {
  if (model.endsWith('embedding-2') || inputType === undefined) return undefined
  return inputType === 'query' ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT'
}

function readyVector(values: number[], model: string, dimensions: number): number[] {
  if (model.endsWith('embedding-2') || dimensions === 0 || dimensions === 3072) return values
  const magnitude = Math.sqrt(values.reduce((sum, value) => sum + value * value, 0))
  return magnitude === 0 ? values : values.map(value => value / magnitude)
}

/** Native Gemini `embedContent`, one request per text so multimodal Embedding 2 never aggregates separate inputs. */
export class GoogleEmbeddingService extends EmbeddingService<GoogleEmbedOptions> {
  private readonly send: typeof fetch
  constructor(private readonly deps: GoogleEmbeddingDeps) { super(); this.send = deps.fetch ?? fetch }
  get provider(): string { return this.deps.provider }
  get model(): string { return this.deps.config.embeddingModel.get() }

  async embed(texts: readonly string[], options: GoogleEmbedOptions = {}): Promise<EmbeddingResult> {
    texts.forEach((text, index) => { if (text.trim() === '') throw new AiError('invalid-input', `text ${index + 1} is empty: the API refuses an empty input`) })
    if (options.signal?.aborted === true) throw new AiError('cancelled', 'cancelled')
    const model = this.model.trim().replace(/^models\//, '')
    if (model === '') throw new AiError('not-configured', 'no embedding model is configured')
    const connection = this.deps.connection()
    const headers = await connectionHeaders(connection, this.deps.credentials)
    const dimensions = options.dimensions ?? this.deps.config.embeddingDimensions.get()
    const controls = {
      ...(taskType(model, options.inputType) === undefined ? {} : { task_type: taskType(model, options.inputType) }),
      ...(dimensions > 0 ? { output_dimensionality: dimensions } : {}),
      ...(this.deps.config.embeddingAutoTruncate.get() ? { auto_truncate: true } : {}),
    }
    const vectors: number[][] = new Array(texts.length)
    let tokens = 0
    const width = Math.max(1, this.deps.config.embeddingConcurrency.get())
    for (let start = 0; start < texts.length; start += width) await Promise.all(texts.slice(start, start + width).map(async (text, offset) => {
      const answer = await requestJson<Answer>(this.send, `${connection.baseUrl}/models/${encodeURIComponent(model)}:embedContent`, {
        headers,
        body: { model: `models/${model}`, content: { parts: [{ text: content(text, model, options.inputType) }] }, ...controls },
      }, this.deps.config.embeddingTimeoutMs.get(), messageOf, options.signal)
      const values = answer.embedding?.values
      if (!Array.isArray(values) || values.some(value => typeof value !== 'number')) throw new AiError('unavailable', `${connection.baseUrl} answered with something that is not a vector`)
      vectors[start + offset] = readyVector(values as number[], model, dimensions)
      const used = answer.usageMetadata?.promptTokenCount ?? answer.usage_metadata?.prompt_token_count
      if (typeof used === 'number') tokens += used
    }))
    return { vectors, model, dimensions: vectors[0]?.length ?? 0, ...(tokens === 0 ? {} : { tokens }) }
  }
}

export function googleEmbeddingConnection(config: Pick<Config, 'connections' | 'embeddingConnection'>): GoogleConnection {
  const id = config.embeddingConnection.get()
  return resolveConnection(config.connections.get(), id, 'embedding')
}
