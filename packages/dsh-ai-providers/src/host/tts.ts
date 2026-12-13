import type { RequestGate } from './gate.ts'
import { observeCall } from './trace/observe.ts'
import type { Tracer } from './trace/tracer.ts'
import { AiError, TtsService, type AiProviderRegistry, type CallOptions, type TtsOptions, type TtsPcm, type TtsResult, type TtsVoice } from '@dsh-ai-providers/core'

interface Source {
  selected: () => string
  registry: Pick<AiProviderRegistry, 'get'>
  gate?: RequestGate
  trace?: Tracer
}

const NAME_OF_NONE = 'none'

/** What `ctx.apiTextToSpeech` is: a live facade over the selected provider. */
export class ConfiguredTts extends TtsService {
  constructor(private readonly source: Source) { super() }

  get provider(): string { return this.source.selected() || NAME_OF_NONE }
  get model(): string { return this.current()?.model ?? NAME_OF_NONE }

  async synthesize(text: string, options: TtsOptions = {}): Promise<TtsResult> {
    const service = this.current()
    if (service === undefined) throw new AiError('not-configured', 'no text-to-speech provider is selected, or the selected one is not loaded')
    if (options.signal?.aborted === true) throw new AiError('cancelled', 'cancelled')
    if (text.trim() === '') throw new AiError('invalid-input', 'the text is empty')
    const release = await this.source.gate?.acquire({ capability: 'tts', priority: options.priority, signal: options.signal }) ?? (() => undefined)
    let answer: TtsResult
    const { signal: _signal, ...settings } = options
    try { answer = await observeCall(this.source.trace, { capability: 'tts', provider: service.provider, model: service.model, input: { text, options: settings } }, () => service.synthesize(text, options), found => ({ output: { mediaType: found.mediaType } })) } catch (error) { release(); throw error }
    // A provider that answers with nothing usable must not hold its place until the watchdog lets it go.
    if (!(answer.audio instanceof ReadableStream)) { release(); throw new AiError('unavailable', `${service.provider} returned no audio stream`) }
    if (answer.mediaType.trim() === '') { release(); throw new AiError('unavailable', `${service.provider} returned no audio media type`) }
    // The synthesis goes on while the audio is read, so the resource is held until the body ends or is dropped.
    answer = { ...answer, audio: releasing(answer.audio, release) }
    return answer
  }

  override pcm(): TtsPcm | undefined { return this.current()?.pcm() }

  override async voices(options: CallOptions = {}): Promise<TtsVoice[]> {
    const service = this.current()
    if (service === undefined) throw new AiError('not-configured', 'no text-to-speech provider is selected, or the selected one is not loaded')
    return await service.voices(options)
  }

  private current(): TtsService | undefined {
    const id = this.source.selected()
    const factory = id === '' ? undefined : this.source.registry.get(id)?.capabilities.tts
    return factory?.()
  }
}

/** The same stream; `release` is called once when it ends, fails or is cancelled. */
function releasing(stream: ReadableStream<Uint8Array>, release: () => void): ReadableStream<Uint8Array> {
  const reader = stream.getReader()
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const part = await reader.read()
        if (part.done) { release(); controller.close() } else controller.enqueue(part.value)
      } catch (error) { release(); controller.error(error) }
    },
    async cancel(reason) { release(); await reader.cancel(reason) },
  })
}
