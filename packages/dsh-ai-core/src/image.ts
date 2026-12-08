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
  /**
   * Parts of the picture with a prompt of their own, one for each person in it, so that what describes one is not drawn on another. Only for a provider whose
   * `capabilities().regions` is at least their number; the main prompt still describes the whole picture.
   */
  regions?: readonly ImageRegion[]
  /** A picture to change instead of drawing a new one; only for a provider whose `capabilities().edit` says so. */
  edit?: ImageEdit
}

/** A picture to draw again with the prompt: all of it, or only where the mask is white. */
export interface ImageEdit {
  image: Blob
  /** Same size as the picture; white is repainted, black is kept. Needs `capabilities().edit` of `inpaint`. */
  mask?: Blob
  /** How far the result may move from the picture, from 0 (unchanged) to 1 (drawn anew); the provider's own default when absent. */
  strength?: number
}

/** One value a workflow lets a request set, as the provider declares it; `choices` are what the server has installed, when it says. */
export interface WorkflowParamInfo {
  name: string
  type: 'integer' | 'number' | 'string' | 'boolean' | 'choice'
  /** `null` leaves the value to what the provider picks from what is installed. */
  default: string | number | boolean | null
  label?: string
  min?: number
  max?: number
  choices?: readonly string[]
}

/** What a provider makes of a workflow document and the values given for it, before anything is drawn. */
export interface WorkflowCheck {
  /** The document in the provider's own format: the one given, or one made from an export of the provider's own tool. */
  document?: Record<string, unknown>
  name?: string
  params: WorkflowParamInfo[]
  /** Why the document or a value cannot be used; empty when it can. */
  problems: string[]
  /** What was done to make the document usable (slots bound in an export), for the person to check. */
  notes: string[]
}

/** A part of a picture and what it shows; the box is in fractions of the picture's width and height, from its top left. */
export interface ImageRegion {
  prompt: string
  x: number
  y: number
  width: number
  height: number
  /** The `references` that show who is in this part, for a provider that keeps a face by its reference (`capabilities().identity`). */
  references?: readonly number[]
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
  /** The most `regions` one request may have; none when absent. */
  regions?: number
  /** Whether a reference of a person keeps that person's face in the picture, not only its look in general. */
  identity?: boolean
  /** Whether a request may bring a workflow document (`extra.workflow`) in this format, and its declared values by name in `extra`. */
  workflows?: { format: string }
  /** Whether `edit` is taken: the whole picture changed, or also only where a mask says. */
  edit?: 'repaint' | 'inpaint'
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
  /**
   * What this service makes of a workflow document and values for it, checked against what the server has where it can be asked. A service without workflows
   * says so as a problem; `capabilities().workflows` tells beforehand.
   */
  checkWorkflow(_document: unknown, _values: Readonly<Record<string, unknown>> = {}, _signal?: AbortSignal): Promise<WorkflowCheck> {
    return Promise.resolve({ params: [], problems: [`the image service of ${this.provider} does not take workflows`], notes: [] })
  }
}
