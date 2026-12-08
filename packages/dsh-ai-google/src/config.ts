import type { Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { LlmSampling } from '@dsh-ai-providers/core'

export interface GoogleConnectionConfig {
  id: string
  name: string
  /** Gemini Developer API root including its version, normally `/v1beta`. */
  baseUrl: string
  apiKeyRef: string
}

export interface GoogleSampling extends LlmSampling {
  thinkingLevel?: string | undefined
  thinkingSummaries?: 'auto' | 'none' | undefined
  responseFormat?: unknown
}

export interface GoogleReasoningLevelConfig { id: string; name: string; body: Readonly<Record<string, unknown>> }
export interface GoogleLlmModelConfig {
  id: string
  name: string
  contextWindow?: number | undefined
  maxTokens?: number | undefined
  vision?: boolean | undefined
  reasoningLevels?: readonly GoogleReasoningLevelConfig[] | undefined
  defaultReasoning?: string | undefined
  sampling?: GoogleSampling | undefined
  badge?: { text: string; tone: 'neutral' | 'info' | 'success' | 'warning' } | undefined
}
export interface GoogleRetryConfig {
  mode: 'normal' | 'always'
  maxRetries?: number | undefined
  retryableCodes?: readonly string[] | undefined
  backoff?: { initialDelayMs?: number | undefined; maxDelayMs?: number | undefined; jitterRatio?: number | undefined } | undefined
}
export interface GoogleLlmRouteConfig {
  id: string
  name: string
  connection: string
  models: readonly GoogleLlmModelConfig[]
  sampling?: GoogleSampling | undefined
  headers?: Readonly<Record<string, string>> | undefined
  retry?: GoogleRetryConfig | undefined
}
export interface Config {
  connections: Volatile<GoogleConnectionConfig[]>
  llmRoutes: Volatile<GoogleLlmRouteConfig[]>
  llmIdleTimeoutMs: Volatile<number>
  embeddingConnection: Volatile<string>
  embeddingModel: Volatile<string>
  embeddingDimensions: Volatile<number>
  embeddingAutoTruncate: Volatile<boolean>
  embeddingConcurrency: Volatile<number>
  embeddingTimeoutMs: Volatile<number>
  imageConnection: Volatile<string>
  imageModel: Volatile<string>
  imageAspectRatio: Volatile<string>
  imageSize: Volatile<string>
  ttsConnection: Volatile<string>
  ttsModel: Volatile<string>
  ttsVoice: Volatile<string>
  ttsStyle: Volatile<string>
  ttsFormat: Volatile<'audio/wav'|'audio/l16'|'audio/mulaw'|'audio/alaw'>
  ttsSampleRate: Volatile<number>
  musicConnection: Volatile<string>
  musicModel: Volatile<string>
  sttConnection: Volatile<string>
  sttModel: Volatile<string>
  sttPrompt: Volatile<string>
  mediaTimeoutMs: Volatile<number>
}

function samplingSchema() {
  return z.object({
    temperature: z.number().min(0).max(2), topP: z.number().min(0).max(1), topK: z.natural(), minP: z.number().min(0).max(1),
    frequencyPenalty: z.number().min(-2).max(2), presencePenalty: z.number().min(-2).max(2), repetitionPenalty: z.number().min(0),
    seed: z.natural(), stop: z.array(z.string()), maxTokens: z.natural(), toolChoice: z.union(['auto', 'none', 'required'] as const), body: z.dict(z.any()),
    thinkingLevel: z.string(), thinkingSummaries: z.union(['auto', 'none'] as const), responseFormat: z.any(),
  })
}

export const Config = z.object({
  connections: z.array(z.object({ id: z.string().required(), name: z.string().required(), baseUrl: z.string().required(), apiKeyRef: z.string().default('') }))
    .default([{ id: 'google', name: 'Google AI', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', apiKeyRef: 'GOOGLE_API_KEY' }]).volatile(),
  llmRoutes: z.array(z.object({
    id: z.string().required(), name: z.string().required(), connection: z.string().required(),
    models: z.array(z.object({
      id: z.string().required(), name: z.string().required(), contextWindow: z.natural(), maxTokens: z.natural(), vision: z.boolean(),
      reasoningLevels: z.array(z.object({ id: z.string().required(), name: z.string().required(), body: z.dict(z.any()).default({}) })),
      defaultReasoning: z.string(), sampling: samplingSchema(), badge: z.object({ text: z.string().default(''), tone: z.union(['neutral', 'info', 'success', 'warning'] as const).default('neutral') }),
    })).default([]),
    sampling: samplingSchema(), headers: z.dict(z.string()), retry: z.any(),
  })).default([]).volatile(),
  llmIdleTimeoutMs: z.natural().default(300_000).volatile(),
  embeddingConnection: z.string().default('google').volatile(),
  embeddingModel: z.string().default('gemini-embedding-2').volatile(),
  embeddingDimensions: z.natural().default(0).volatile(),
  embeddingAutoTruncate: z.boolean().default(false).volatile(),
  embeddingConcurrency: z.natural().min(1).default(4).volatile(),
  embeddingTimeoutMs: z.natural().default(30_000).volatile(),
  imageConnection: z.string().default('google').volatile(),
  imageModel: z.string().default('gemini-nano-banana-2.1').volatile(),
  imageAspectRatio: z.string().default('1:1').volatile(),
  imageSize: z.string().default('1K').volatile(),
  ttsConnection: z.string().default('google').volatile(),
  ttsModel: z.string().default('gemini-3.8-flash-tts').volatile(),
  ttsVoice: z.string().default('Kore').volatile(),
  ttsStyle: z.string().default('').volatile(),
  ttsFormat: z.union(['audio/wav','audio/l16','audio/mulaw','audio/alaw'] as const).default('audio/wav').volatile(),
  ttsSampleRate: z.natural().default(24_000).volatile(),
  musicConnection: z.string().default('google').volatile(),
  musicModel: z.string().default('lyria-3.5').volatile(),
  sttConnection: z.string().default('google').volatile(),
  sttModel: z.string().default('gemini-3.5-transcribe').volatile(),
  sttPrompt: z.string().default('').volatile(),
  mediaTimeoutMs: z.natural().default(300_000).volatile(),
})
