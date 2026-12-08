import { AiService, type CallOptions } from './service.ts'

export interface MusicGenerationOptions extends CallOptions {
  /** How long the piece should be, in seconds; a provider clamps it to `capabilities().seconds`. */
  seconds?: number
  /** Words to sing. Empty or absent is an instrumental piece; only for a provider whose `capabilities().lyrics` is true, others refuse it. */
  lyrics?: string
  /** A fixed seed makes the same request repeatable where the provider can; the one used is reported on the piece. */
  seed?: number
  /** Beats per minute, where the provider takes one (`capabilities().tempo`). */
  bpm?: number
  /** The key, such as `D major`, where the provider takes one (`capabilities().key`). */
  key?: string
  /** Inputs that are only one provider's, named by that provider's `requestOptions`; a key the provider does not know is refused, not ignored. */
  extra?: Readonly<Record<string, unknown>>
}

/** What a provider's music service does with the options, so a consumer shapes its request to it instead of sending what will be dropped. */
export interface MusicCapabilities {
  /** The shortest and longest piece one call makes. */
  seconds: { min: number; max: number }
  lyrics: boolean
  seed: boolean
  tempo: boolean
  key: boolean
  /** The media types it can return. */
  formats: readonly string[]
  /** Whether the service runs somewhere else (a cloud API) and so competes with nothing on this machine. */
  remote: boolean
}

export const BASIC_MUSIC_CAPABILITIES: MusicCapabilities = { seconds: { min: 10, max: 60 }, lyrics: false, seed: false, tempo: false, key: false, formats: ['audio/mpeg'], remote: false }

export interface GeneratedMusic {
  data: Blob
  mediaType: string
  /** The length of the piece, when the provider says. */
  seconds?: number
  /** The seed the piece was made with, when the provider says. */
  seed?: number
}

export interface MusicGenerationResult {
  track: GeneratedMusic
  model: string
}

/** Generates a piece of music from a text description of its style, mood and instruments. */
export abstract class MusicGenerationService<Options extends MusicGenerationOptions = MusicGenerationOptions> extends AiService {
  readonly capability = 'music' as const
  /** What this service does with the options; a provider that offers more than a description and a length overrides it. */
  capabilities(): MusicCapabilities { return BASIC_MUSIC_CAPABILITIES }
  abstract generate(prompt: string, options?: Options): Promise<MusicGenerationResult>
}
