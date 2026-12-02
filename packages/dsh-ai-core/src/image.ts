import { AiService, type CallOptions } from './service.ts'

export interface ImageGenerationOptions extends CallOptions {
  /** Number of images requested; providers may impose their own upper bound. */
  count?: number
  /** Existing images whose identity or composition the result should preserve. */
  references?: ImageReference[]
  /** Renders larger in a second pass over the first result, when the provider can; providers that cannot ignore it. */
  highRes?: boolean
  /** What the picture must not show, as its own input where the provider has one (`capabilities().negativePrompt`); a provider without one leaves it out. */
  negativePrompt?: string
  /** The size in pixels as `WIDTHxHEIGHT`; a provider whose own notation differs converts it. */
  size?: string
  /** A fixed seed makes the same request repeatable where the provider can; the one used is reported on the image. */
  seed?: number
  /** Sampling steps, where the provider has them. */
  steps?: number
  /** Inputs that are only one provider's, named by that provider's `requestOptions`; a key the provider does not know is refused, not ignored. */
  extra?: Readonly<Record<string, unknown>>
}

/** What a provider's image service does with the options, so a consumer shapes its request to it instead of sending what will be dropped. */
export interface ImageCapabilities {
  negativePrompt: boolean
  seed: boolean
  size: boolean
  steps: boolean
  /** What `references` are for: ignored, repainted into the result (image to image), or kept as references the picture should resemble. */
  references: 'none' | 'repaint' | 'reference'
  /** The most pictures one call returns. */
  maxCount: number
  /** The media types it can return. */
  formats: readonly string[]
}

/** What a provider that says nothing is taken to offer: a prompt, and one picture back. */
export const BASIC_IMAGE_CAPABILITIES: ImageCapabilities = { negativePrompt: false, seed: false, size: false, steps: false, references: 'none', maxCount: 1, formats: ['image/png'] }

export interface ImageReference {
  data: Blob
  /** A short provider-neutral instruction for how this image is used. */
  description?: string
}

export interface GeneratedImage {
  data: Blob
  mediaType: string
  revisedPrompt?: string
  /** The seed the picture was made with, when the provider says. */
  seed?: number
}

export interface ImageGenerationResult {
  images: GeneratedImage[]
  model: string
}

/** Generates bitmap images from a text prompt. */
export abstract class ImageGenerationService<Options extends ImageGenerationOptions = ImageGenerationOptions> extends AiService {
  readonly capability = 'image' as const
  /** What this service does with the options; a provider that offers more than a prompt overrides it. */
  capabilities(): ImageCapabilities { return BASIC_IMAGE_CAPABILITIES }
  abstract generate(prompt: string, options?: Options): Promise<ImageGenerationResult>
}
