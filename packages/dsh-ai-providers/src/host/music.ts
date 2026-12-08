import type { RequestGate } from './gate.ts'
import { observeCall } from './trace/observe.ts'
import type { Tracer } from './trace/tracer.ts'
import { AiError, BASIC_MUSIC_CAPABILITIES, MusicGenerationService, type AiProviderRegistry, type MusicCapabilities, type MusicGenerationOptions, type MusicGenerationResult } from '@dsh-ai-providers/core'

interface Source { selected: () => string; registry: Pick<AiProviderRegistry, 'get'>; gate?: RequestGate; trace?: Tracer }
const NONE = 'none'

export class ConfiguredMusicGeneration extends MusicGenerationService {
  constructor(private readonly source: Source) { super() }
  get provider(): string { return this.source.selected() || NONE }
  get model(): string { return this.current()?.model ?? NONE }

  /** What the selected provider does with the options; a consumer that read the default here would leave out what the provider can take. */
  override capabilities(): MusicCapabilities { return this.current()?.capabilities() ?? BASIC_MUSIC_CAPABILITIES }

  async generate(prompt: string, options: MusicGenerationOptions = {}): Promise<MusicGenerationResult> {
    const service = this.current()
    if (service === undefined) throw new AiError('not-configured', 'no music generation provider is selected, or the selected one is not loaded')
    if (options.signal?.aborted === true) throw new AiError('cancelled', 'cancelled')
    if (prompt.trim() === '') throw new AiError('invalid-input', 'the music prompt is empty')
    if (options.seconds !== undefined && (!Number.isFinite(options.seconds) || options.seconds <= 0)) throw new AiError('invalid-input', 'seconds must be a positive number')
    const { signal: _signal, ...settings } = options
    const call = (): Promise<MusicGenerationResult> => observeCall(this.source.trace, { capability: 'music', provider: service.provider, model: service.model, input: { prompt, options: settings } }, () => service.generate(prompt, options), found => ({ output: { mediaType: found.track.mediaType, bytes: found.track.data.size } }))
    const answer = this.source.gate === undefined ? await call() : await this.source.gate.run({ capability: 'music', priority: options.priority, signal: options.signal }, call)
    if (answer.track.data.size === 0 || answer.track.mediaType.trim() === '') throw new AiError('unavailable', `${service.provider} returned empty music or no media type`)
    return answer
  }

  private current(): MusicGenerationService | undefined {
    const id = this.source.selected()
    return (id === '' ? undefined : this.source.registry.get(id)?.capabilities.music)?.()
  }
}
