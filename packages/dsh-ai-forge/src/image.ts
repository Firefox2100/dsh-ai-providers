import { AiError, ImageGenerationService, type GeneratedImage, type ImageCapabilities, type ImageGenerationOptions, type ImageGenerationResult } from '@dsh-ai-providers/core'
import type { Checkpoint, ForgeClient } from './client.ts'
import type { Config } from './config.ts'

export interface ForgeImageDeps {
  config: Config
  client: () => ForgeClient
}

/** The inputs a request may set in `extra`, beyond the common options. */
export const EXTRA_KEYS = ['sampler', 'scheduler', 'cfg_scale'] as const

/** How far a change may move from the picture when the request does not say. */
export const DEFAULT_EDIT_STRENGTH = 0.6

/** How long the server's list of checkpoints is trusted before it is asked for again. */
const LIST_TTL_MS = 60_000

const base64 = async (blob: Blob): Promise<string> => Buffer.from(await blob.arrayBuffer()).toString('base64')

/**
 * Pictures from Stable Diffusion WebUI Forge (or another server of the A1111 web API): text to image, a second larger pass when asked, and changing a picture
 * whole or where a mask is white. The checkpoint is the profile's, checked against what the server lists.
 */
export class ForgeImageService extends ImageGenerationService {
  readonly provider = 'forge'
  private listed: { value: Checkpoint[]; at: number } | undefined

  constructor(private readonly deps: ForgeImageDeps) { super() }

  get model(): string { return this.deps.config.imageModel.get() || 'forge' }

  override capabilities(): ImageCapabilities {
    return { negativePrompt: true, seed: true, size: true, steps: true, references: 'none', maxCount: 4, formats: ['image/png'], edit: 'inpaint' }
  }

  async generate(prompt: string, options: ImageGenerationOptions = {}): Promise<ImageGenerationResult> {
    if (prompt.trim() === '') throw new AiError('invalid-input', 'the image prompt is empty')
    const { signal } = options
    if (signal?.aborted === true) throw new AiError('cancelled', 'cancelled')
    const count = options.count ?? 1
    if (!Number.isInteger(count) || count < 1 || count > 4) throw new AiError('invalid-input', 'count must be a whole number from 1 to 4')
    const extra = options.extra ?? {}
    const unknown = Object.keys(extra).filter(key => !(EXTRA_KEYS as readonly string[]).includes(key))
    if (unknown.length > 0) throw new AiError('invalid-input', `Forge takes no ${unknown.join(', ')}${unknown.includes('workflow') ? ' (it draws without workflows)' : ''}; it takes ${EXTRA_KEYS.join(', ')}`)
    if ((options.regions ?? []).length > 0) throw new AiError('invalid-input', 'Forge cannot draw parts of a picture with prompts of their own')
    const { edit } = options
    if (edit !== undefined && edit.strength !== undefined && !(Number.isFinite(edit.strength) && edit.strength > 0 && edit.strength <= 1)) throw new AiError('invalid-input', 'the strength of an edit must be above 0 and at most 1')
    const { config } = this.deps
    const client = this.deps.client()
    const [width, height] = sizeOf(options.size ?? config.imageSize.get())
    const checkpoint = await this.checkpoint(client, signal)
    const text = (key: string, fallback: string): string => {
      const value = extra[key]
      if (value === undefined) return fallback
      if (typeof value !== 'string') throw new AiError('invalid-input', `${key} must be text`)
      return value
    }
    const cfg = extra['cfg_scale'] ?? config.cfgScale.get()
    if (typeof cfg !== 'number' || !(cfg >= 1 && cfg <= 30)) throw new AiError('invalid-input', 'cfg_scale must be a number from 1 to 30')
    const sampler = text('sampler', config.sampler.get())
    const scheduler = text('scheduler', config.scheduler.get())
    const seed = options.seed ?? -1
    const body: Record<string, unknown> = {
      prompt, negative_prompt: options.negativePrompt ?? '', width, height, steps: options.steps ?? config.steps.get(), cfg_scale: cfg, seed, batch_size: count, n_iter: 1,
      ...(sampler === '' ? {} : { sampler_name: sampler }), ...(scheduler === '' ? {} : { scheduler }),
      ...(checkpoint === undefined ? {} : { override_settings: { sd_model_checkpoint: checkpoint }, override_settings_restore_afterwards: false }),
      send_images: true, save_images: false,
    }
    const answer = edit === undefined
      ? await client.txt2img({ ...body, ...(options.highRes === true ? { enable_hr: true, hr_scale: config.hiresScale.get(), hr_second_pass_steps: config.hiresSteps.get(), denoising_strength: config.hiresDenoise.get(), hr_upscaler: config.hiresUpscaler.get() } : {}) }, signal)
      : await client.img2img({
          ...body, init_images: [await base64(edit.image)], denoising_strength: edit.strength ?? DEFAULT_EDIT_STRENGTH,
          ...(edit.mask === undefined ? {} : { mask: await base64(edit.mask), mask_blur: config.maskBlur.get(), inpainting_fill: 1, inpaint_full_res: false, inpainting_mask_invert: 0 }),
        }, signal)
    if (config.freeAfter.get() === 'each') await client.unload(signal).catch(() => undefined)
    const images: GeneratedImage[] = answer.images.slice(0, count).map((data, index) => ({
      data: new Blob([Buffer.from(data.replace(/^data:image\/\w+;base64,/, ''), 'base64')], { type: 'image/png' }), mediaType: 'image/png',
      ...(answer.seeds[index] === undefined ? {} : { seed: answer.seeds[index] }),
    }))
    return { images, model: checkpoint ?? this.model }
  }

  /** The checkpoint the profile names, as the server titles it; nothing when the profile names none. @throws {AiError} when the server has no such checkpoint. */
  private async checkpoint(client: ForgeClient, signal?: AbortSignal): Promise<string | undefined> {
    const wanted = this.deps.config.imageModel.get().trim()
    if (wanted === '') return undefined
    if (this.listed === undefined || Date.now() - this.listed.at > LIST_TTL_MS) this.listed = { value: await client.checkpoints(signal), at: Date.now() }
    const found = this.listed.value.find(entry => entry.title === wanted || entry.modelName === wanted || entry.filename.endsWith(wanted))
    if (found === undefined) {
      this.listed = undefined
      throw new AiError('not-configured', `Forge has no checkpoint "${wanted}"; it has ${(await client.checkpoints(signal)).map(entry => entry.title).join(', ') || 'none'}`)
    }
    return found.title
  }
}

export function sizeOf(size: string): [number, number] {
  const match = /^(\d{2,5})x(\d{2,5})$/i.exec(size.trim())
  if (match === null) throw new AiError('invalid-input', `the image size "${size}" must be WIDTHxHEIGHT, such as 1024x1024`)
  return [Number(match[1]), Number(match[2])]
}
