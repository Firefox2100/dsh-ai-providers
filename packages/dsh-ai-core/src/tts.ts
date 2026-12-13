import { AiService, type CallOptions } from './service.ts'

export interface TtsOptions extends CallOptions { voice?: string }

export interface TtsVoice {
  id: string
  name?: string
  description?: string
}

export interface TtsResult {
  /** Audio bytes as the provider produces them; consumers may play or persist them without buffering the whole response. */
  audio: ReadableStream<Uint8Array>
  /** The response media type, such as `audio/mpeg`. */
  mediaType: string
  /** The model that produced the speech. */
  model: string
}

/** How a provider speaks DSH's raw-audio contract: the request options that produce 16-bit mono PCM and the facts DSH needs about it. */
export interface TtsPcm {
  /** Options added to a request so the answer is headerless signed 16-bit little-endian mono PCM. */
  readonly options: TtsOptions
  /** Whether the audio is produced on the machine running DSH, which DSH shows beside the provider. */
  readonly location: 'host-local' | 'cloud'
  /** Samples per second of that audio. */
  readonly sampleRate: number
  /** Longest text, in UTF-16 code units, one request accepts. */
  readonly maxCharacters: number
}

/** Turns text into streamed speech audio. Provider-specific voices and formats extend the request options. */
export abstract class TtsService<Options extends TtsOptions = TtsOptions> extends AiService {
  readonly capability = 'tts' as const

  /** @throws {AiError} with a code that says why synthesis could not start. */
  abstract synthesize(text: string, options?: Options): Promise<TtsResult>

  /** Present when the provider can answer in raw PCM, which DSH's own speech synthesis registry requires; absent otherwise. */
  pcm(): TtsPcm | undefined { return undefined }

  /** Voices the provider can enumerate. An empty list means callers should accept a manually entered id. */
  async voices(_options: CallOptions = {}): Promise<TtsVoice[]> { return [] }
}
