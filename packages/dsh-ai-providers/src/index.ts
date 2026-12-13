import type { Context } from '@deepseek-ai/cordis'
// Type-only: declares `ctx.aiProviders` and `ctx.embeddings`.
import type {} from '@dsh-ai-providers/core'
import { Config } from './host/config.ts'
import { registerApi } from './host/http.ts'
import { AiProviders } from './host/registry.ts'
import { AiServices } from './host/services.ts'
import { LlmRoutes } from './host/llm.ts'
import { RequestGate } from './host/gate.ts'
import { registerDshSpeech } from './host/dsh-speech.ts'
import { createTracer } from './host/trace/setup.ts'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type {} from '@deepseek-ai/dsh-llm'

export type { DshSpeechProvider, DshSynthesisProvider } from './host/dsh-speech.ts'
export { Config } from './host/config.ts'
export { AiProviders } from './host/registry.ts'
export { ConfiguredEmbedding } from './host/embedding.ts'
export { ConfiguredRerank } from './host/rerank.ts'
export { ConfiguredTts } from './host/tts.ts'
export { ConfiguredStt } from './host/stt.ts'
export { ConfiguredImageGeneration } from './host/image.ts'
export { ConfiguredMusicGeneration } from './host/music.ts'
export { ConfiguredDecision } from './host/decision.ts'
export { AiServices } from './host/services.ts'
export { RequestGate, type GateRequest, type GateRule, type GateStatus } from './host/gate.ts'
export { AiLlmAdapter, LlmRoutes, mergeSampling } from './host/llm.ts'
export { ModelControls } from './host/model-controls.ts'
export { Tracer, type ScoreRecord, type SpanRecord, type TraceItem, type TraceSink } from './host/trace/tracer.ts'
export { JsonlSink, LangfuseSink, otlpSpan } from './host/trace/sinks.ts'
export const name = '@dsh-ai-providers/runtime'

export function apply(ctx: Context, config: Config): void {
  const registry = new AiProviders(ctx)
  const gate = new RequestGate({ rules: () => config.limits.get(), maxWaitMs: () => config.maxWaitSeconds.get() * 1000, maxHoldMs: () => config.maxHoldSeconds.get() * 1000, onForced: (request, ms) => { ctx.logger.warn(`a ${request.capability} call${request.route === undefined ? '' : ` on ${request.route}`} held its place for ${Math.round(ms / 1000)} s and was let go of`) } })
  registry.gate = gate
  ctx.effect(() => () => { gate.dispose() }, 'dsh-ai-providers: request gate')
  ctx.on('loader/volatile-update', () => { gate.pump() })
  const tracer = createTracer(ctx, config, (message) => { ctx.logger.warn(message) })
  const services = new AiServices(ctx, registry, config, gate, tracer)
  const llm = new LlmRoutes(ctx, registry, (message) => { ctx.logger.warn(message) }, gate, tracer)
  registerLlm(ctx, registry, llm)
  registerApi(ctx, { registry, services, llm })
  registerDshSpeech(ctx, services, registry)
}

/** Serves the providers' language model routes to DSH while its model service is there, and follows providers and settings as they change. */
function registerLlm(ctx: Context, registry: AiProviders, llm: LlmRoutes): void {
  ctx.inject(['llm'], (llmCtx) => {
    const sync = (): void => { llm.sync() }
    sync()
    const unsubscribe = registry.subscribe(sync)
    const stopVolatile = ctx.on('loader/volatile-update', sync)
    llmCtx.effect(() => () => { unsubscribe(); stopVolatile(); llm.dispose() }, 'dsh-ai-providers: language model routes')
  })
}
