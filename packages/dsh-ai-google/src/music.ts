import type { CredentialProvider } from '@deepseek-ai/dsh-credentials'
import { AiError, MusicGenerationService, type GeneratedMusic, type MusicCapabilities, type MusicGenerationOptions, type MusicGenerationResult, type RequestOption } from '@dsh-ai-providers/core'
import type { Config } from './config.ts'
import type { GoogleConnection } from './connection.ts'
import { createInteraction, decoded, outputBlocks } from './interaction.ts'

export type GoogleMusicOptions = MusicGenerationOptions
export const MUSIC_REQUEST_OPTIONS: readonly RequestOption[] = []
type Settings = Pick<Config, 'musicModel' | 'mediaTimeoutMs'>
export interface GoogleMusicDeps { config: Settings; provider: string; connection: () => GoogleConnection; credentials: () => Pick<CredentialProvider, 'resolve'> | undefined; fetch?: typeof fetch }

/** The clip model always makes 30 seconds; the full-length model takes its length from the prompt, so a range is all that can be promised. */
const CLIP = { min: 30, max: 30 }
const SONG = { min: 30, max: 180 }
const isClip = (model: string): boolean => /clip/i.test(model)

const MP3 = [0x49, 0x44, 0x33]
const RIFF = [0x52, 0x49, 0x46, 0x46]
const startsWith = (bytes: Uint8Array, sign: readonly number[]): boolean => sign.every((byte, index) => bytes[index] === byte)
/** The audio block may not name its type, and the API's own default is MP3, so the bytes decide. */
function mediaTypeOf(bytes: Uint8Array, declared: unknown): string {
  if (startsWith(bytes, MP3) || (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe0) === 0xe0)) return 'audio/mpeg'
  if (startsWith(bytes, RIFF)) return 'audio/wav'
  return typeof declared === 'string' && declared.startsWith('audio/') ? declared : 'audio/mpeg'
}

/** Lyria is steered by its prompt alone: length, tempo, key and whether anyone sings are words in it. */
export function musicPrompt(prompt: string, options: GoogleMusicOptions, clip: boolean, seconds: { min: number; max: number }): string {
  const parts = [prompt.trim()]
  const lyrics = options.lyrics?.trim() ?? ''
  if (!clip && options.seconds !== undefined) parts.push(`Make it about ${Math.round(Math.min(seconds.max, Math.max(seconds.min, options.seconds)))} seconds long.`)
  if (options.bpm !== undefined) parts.push(`Tempo: ${Math.round(options.bpm)} BPM.`)
  if (options.key !== undefined && options.key.trim() !== '') parts.push(`Key: ${options.key.trim()}.`)
  parts.push(lyrics === '' ? 'Instrumental only, no vocals.' : `Sing these lyrics:\n${lyrics}`)
  return parts.join('\n')
}

export class GoogleMusicService extends MusicGenerationService<GoogleMusicOptions> {
  private readonly send: typeof fetch
  constructor(private readonly deps: GoogleMusicDeps) { super(); this.send = deps.fetch ?? fetch }
  get provider() { return this.deps.provider }
  get model() { return this.deps.config.musicModel.get() }
  override capabilities(): MusicCapabilities {
    return { seconds: isClip(this.model) ? CLIP : SONG, lyrics: true, seed: false, tempo: true, key: true, formats: ['audio/mpeg', 'audio/wav'], remote: true }
  }
  async generate(prompt: string, options: GoogleMusicOptions = {}): Promise<MusicGenerationResult> {
    if (prompt.trim() === '') throw new AiError('invalid-input', 'the prompt is empty')
    if (options.signal?.aborted === true) throw new AiError('cancelled', 'cancelled')
    const unknown = Object.keys(options.extra ?? {})
    if (unknown.length > 0) throw new AiError('invalid-input', `the music service does not take: ${unknown.join(', ')}`)
    const model = this.model.trim()
    if (model === '') throw new AiError('not-configured', 'no music model is configured')
    const clip = isClip(model)
    const input = musicPrompt(prompt, options, clip, clip ? CLIP : SONG)
    const answer = await createInteraction({ fetch: this.send, connection: this.deps.connection(), credentials: this.deps.credentials, timeoutMs: this.deps.config.mediaTimeoutMs.get() }, { model, input, store: false }, options.signal)
    const audio = outputBlocks(answer).find(block => block.type === 'audio')
    if (audio === undefined) throw new AiError('unavailable', 'the interaction answered without audio')
    const bytes = decoded(audio.data, 'audio data')
    const mediaType = mediaTypeOf(bytes, audio.mime_type)
    const track: GeneratedMusic = { data: new Blob([bytes], { type: mediaType }), mediaType, ...clip ? { seconds: CLIP.min } : {} }
    return { track, model }
  }
}
