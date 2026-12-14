import type { Context } from '@deepseek-ai/cordis'
import { AiError, type AiProviderRegistry } from '@dsh-ai-providers/core'
import { asHarnessError } from './harness-error.ts'
import type { AiServices } from './services.ts'

/**
 * What DSH's two speech registries take, written out here because their packages are experimental and optional:
 * importing them would make this plugin depend on them. The testkit checks these shapes against DSH's own types.
 */
export type SpeechFailureCode = 'sign-in-required' | 'api-key-invalid' | 'rate-limited' | 'quota-exceeded' | 'service-unavailable' | 'invalid-audio' | 'timeout' | 'service-error'
export type SynthesisFailureCode = 'sign-in-required' | 'api-key-invalid' | 'rate-limited' | 'quota-exceeded' | 'service-unavailable' | 'text-rejected' | 'timeout' | 'service-error'

export interface DshSpeechProvider {
  readonly info: { readonly id: string; readonly name: string; readonly location: 'host-local' | 'cloud'; readonly languages: readonly string[] }
  transcribe(input: { audio: Uint8Array; language: string }, signal: AbortSignal): Promise<{ text: string; audioSeconds: number; inferenceSeconds: number }>
}

export interface DshSynthesisProvider {
  readonly info: {
    readonly id: string; readonly name: string; readonly location: 'host-local' | 'cloud'
    readonly audio: { readonly encoding: 'pcm-s16le'; readonly sampleRate: number }
    readonly maxCharacters: number; readonly voices: readonly string[]
  }
  synthesize(input: { readonly text: string; readonly voice: string }, signal: AbortSignal): AsyncIterable<Uint8Array>
}

/** The registration surface of DSH's provider registries; nothing else of them is touched here. */
interface Registry<Provider> { register(provider: Provider): () => Promise<void> }

type ErrorClass<Code> = new (code: Code, message: string, options?: ErrorOptions) => Error

/**
 * DSH's classified failure classes are values of its optional packages, so they are read when a registry is present.
 * A specifier held in a variable keeps the host bundle from linking an optional peer.
 */
export async function failureClass<Code>(specifier: string, name: string): Promise<ErrorClass<Code> | undefined> {
  try {
    const found = (await import(specifier) as Record<string, unknown>)[name]
    return typeof found === 'function' ? found as ErrorClass<Code> : undefined
  } catch { return undefined }
}

/** The failure classes DSH localizes, from the coarser codes of this plugin's capabilities; a cancellation is left to the caller. */
export function speechFailureCode(error: AiError): SpeechFailureCode {
  switch (error.code) {
    case 'invalid-input': case 'unsupported': return 'invalid-audio'
    case 'rejected': return 'service-error'
    default: return 'service-unavailable'
  }
}

export function synthesisFailureCode(error: AiError): SynthesisFailureCode {
  switch (error.code) {
    case 'invalid-input': case 'unsupported': return 'text-rejected'
    case 'rejected': return 'service-error'
    default: return 'service-unavailable'
  }
}

/** A transcription failure as DSH's registry catches it: its own class when installed, otherwise a harness error. */
export function asSpeechFailure(error: unknown, Failure: ErrorClass<SpeechFailureCode> | undefined): unknown {
  if (error instanceof AiError && error.code !== 'cancelled' && Failure !== undefined) return new Failure(speechFailureCode(error), error.message, { cause: error })
  return asHarnessError(error)
}

/** A synthesis failure as DSH's registry catches it: its own class when installed; cancellation stays the caller's. */
export function asSynthesisFailure(error: unknown, Failure: ErrorClass<SynthesisFailureCode> | undefined): unknown {
  if (error instanceof AiError && error.code !== 'cancelled' && Failure !== undefined) return new Failure(synthesisFailureCode(error), error.message, { cause: error })
  return error
}

/** Keeps one provider registered in a DSH registry for as long as this plugin's selection names one that can be. */
function follow(ctx: Context, registry: AiProviders, capability: () => string, mount: (selected: string) => Promise<(() => Promise<void>) | undefined>, scope: Context, label: string): void {
  let selected = '', remove: (() => Promise<void>) | undefined
  let pending = Promise.resolve()
  const reconcile = (): void => {
    pending = pending.then(async () => {
      const next = capability()
      if (next === selected) return
      await remove?.(); remove = undefined; selected = ''
      if (next === '') return
      remove = await mount(next)
      selected = remove === undefined ? '' : next
    }).catch((error: unknown) => { ctx.logger.warn(`${label}: ${error instanceof Error ? error.message : String(error)}`) })
  }
  reconcile()
  const unsubscribe = registry.subscribe(reconcile)
  const stopVolatile = ctx.on('loader/volatile-update', () => { reconcile() })
  scope.effect(() => async () => { unsubscribe(); stopVolatile(); await pending; await remove?.() }, label)
}

type AiProviders = Pick<AiProviderRegistry, 'get'> & { subscribe(listener: () => void): () => void }

/** Contribute API transcription to DSH's speech recognition registry (its Voice Input) without owning it. */
function registerSpeechToText(ctx: Context, services: AiServices, registry: AiProviders): void {
  ctx.inject(['speechToText'], (speechCtx) => {
    const speech = Reflect.get(speechCtx, 'speechToText') as Registry<DshSpeechProvider>
    follow(ctx, registry, () => services.available('stt') ? services.selected('stt') : '', async () => {
      const Failure = await failureClass<SpeechFailureCode>('@deepseek-ai/dsh-experimental-speech-to-text', 'SpeechTranscriptionError')
      // The registry reads `info` again when the provider is removed, by which time the service may have no provider behind it.
      const stt = services.stt
      const offered = stt.info
      // DSH refuses a provider that does not accept `auto`, and reserves `auto` as a provider id.
      const languages = offered.languages.includes('auto') ? offered.languages : ['auto', ...offered.languages]
      if (offered.id === 'auto') throw new Error('a speech provider cannot be named "auto"')
      const info = { ...offered, languages }
      return speech.register({ info, transcribe: async (input, signal) => {
        try { return await stt.transcribe(input, signal) } catch (error) {
          throw asSpeechFailure(error, Failure)
        }
      } })
    }, speechCtx, 'dsh-ai-providers: DSH speech provider')
  })
}

/**
 * Contribute speech synthesis to DSH's registry (read-aloud) without owning it. DSH's contract is headerless 16-bit
 * mono PCM, so only a provider that can answer that way is offered; the richer service stays `ctx.apiTextToSpeech`.
 */
function registerTextToSpeech(ctx: Context, services: AiServices, registry: AiProviders): void {
  ctx.inject(['textToSpeech'], (synthesisCtx) => {
    const synthesis = Reflect.get(synthesisCtx, 'textToSpeech') as Registry<DshSynthesisProvider>
    follow(ctx, registry, () => services.available('tts') ? services.selected('tts') : '', async (id) => {
      const Failure = await failureClass<SynthesisFailureCode>('@deepseek-ai/dsh-text-to-speech', 'SpeechSynthesisError')
      const tts = services.tts
      const pcm = tts.pcm()
      if (pcm === undefined) { ctx.logger.warn(`dsh-ai-providers: ${id} cannot answer in PCM, so DSH's read-aloud does not offer it; ctx.apiTextToSpeech still serves it`); return undefined }
      if (id === 'auto') throw new Error('a speech provider cannot be named "auto"')
      const voices = (await tts.voices()).map(voice => voice.id)
      // A provider that cannot list its voices speaks its configured one; DSH needs a first voice to name.
      const listed = voices.length > 0
      const provider: DshSynthesisProvider = {
        info: {
          id, name: registry.get(id)?.label ?? id, location: pcm.location,
          audio: { encoding: 'pcm-s16le', sampleRate: pcm.sampleRate }, maxCharacters: pcm.maxCharacters, voices: listed ? voices : ['default'],
        },
        synthesize: (input, signal) => speak(tts, pcm.options, listed ? input.voice : undefined, input.text, signal, Failure),
      }
      return synthesis.register(provider)
    }, synthesisCtx, 'dsh-ai-providers: DSH speech synthesis provider')
  })
}

async function* speak(tts: AiServices['tts'], options: object, voice: string | undefined, text: string, signal: AbortSignal, Failure: ErrorClass<SynthesisFailureCode> | undefined): AsyncGenerator<Uint8Array> {
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  try {
    const answer = await tts.synthesize(text, { ...options, ...voice === undefined ? {} : { voice }, signal })
    reader = answer.audio.getReader()
    for (;;) {
      const part = await reader.read()
      if (part.done) return
      yield part.value
    }
  } catch (error) {
    throw asSynthesisFailure(error, Failure)
  } finally { await reader?.cancel().catch(() => undefined) }
}

export function registerDshSpeech(ctx: Context, services: AiServices, registry: AiProviders): void {
  registerSpeechToText(ctx, services, registry)
  registerTextToSpeech(ctx, services, registry)
}
