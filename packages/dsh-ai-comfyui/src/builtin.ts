import { AiError } from '@dsh-ai-providers/core'
import { choicesOf, WORKFLOW_FORMAT, type ObjectInfo, type WorkflowDocument, type WorkflowParam } from './workflow.ts'

export const BUILTIN_WORKFLOWS = ['checkpoint', 'anima', 'z-image'] as const
export type BuiltinWorkflow = (typeof BUILTIN_WORKFLOWS)[number]

const text = (default_: string, label: string): WorkflowParam => ({ type: 'string', default: default_, label })
const whole = (default_: number | null, label: string, min: number, max: number): WorkflowParam => ({ type: 'integer', default: default_, label, min, max })
const decimal = (default_: number | null, label: string, min: number, max: number): WorkflowParam => ({ type: 'number', default: default_, label, min, max })
const installed = (node: string, input: string, label: string): WorkflowParam => ({ type: 'choice', default: null, label, options: { node, input } })

const graph = (nodes: Record<string, [string, Record<string, unknown>]>): WorkflowDocument['graph'] => Object.fromEntries(Object.entries(nodes).map(([id, [class_type, inputs]]) => [id, { class_type, inputs }]))

/** A model file in one folder of checkpoints: the common text-to-image graph of Stable Diffusion models (1.5, XL and kin). */
const checkpoint: WorkflowDocument = {
  format: WORKFLOW_FORMAT, name: 'checkpoint',
  params: { checkpoint: installed('CheckpointLoaderSimple', 'ckpt_name', 'Checkpoint'), steps: whole(25, 'Sampling steps', 1, 150), cfg: decimal(7, 'Guidance', 0, 30), sampler: text('euler', 'Sampler'), scheduler: text('normal', 'Scheduler') },
  graph: graph({
    1: ['CheckpointLoaderSimple', { ckpt_name: '${checkpoint}' }],
    2: ['CLIPTextEncode', { clip: ['1', 1], text: '${prompt}' }],
    3: ['CLIPTextEncode', { clip: ['1', 1], text: '${negative}' }],
    4: ['EmptyLatentImage', { width: '${width}', height: '${height}', batch_size: 1 }],
    5: ['KSampler', { model: ['1', 0], seed: '${seed}', steps: '${steps}', cfg: '${cfg}', sampler_name: '${sampler}', scheduler: '${scheduler}', positive: ['2', 0], negative: ['3', 0], latent_image: ['4', 0], denoise: 1 }],
    6: ['VAEDecode', { samples: ['5', 0], vae: ['1', 2] }],
    7: ['PreviewImage', { images: ['6', 0] }],
  }),
}

/** Anima: a diffusion model file with its own text encoder and VAE. A turbo file needs far fewer steps and no guidance. */
const anima: WorkflowDocument = {
  format: WORKFLOW_FORMAT, name: 'anima',
  params: { unet: installed('UNETLoader', 'unet_name', 'Model file'), clip: installed('CLIPLoader', 'clip_name', 'Text encoder'), vae: installed('VAELoader', 'vae_name', 'VAE'), steps: whole(null, 'Sampling steps', 1, 150), cfg: decimal(null, 'Guidance', 0, 30), sampler: text('euler', 'Sampler'), scheduler: text('simple', 'Scheduler') },
  graph: graph({
    1: ['UNETLoader', { unet_name: '${unet}', weight_dtype: 'default' }],
    2: ['CLIPLoader', { clip_name: '${clip}', type: 'stable_diffusion', device: 'default' }],
    3: ['VAELoader', { vae_name: '${vae}' }],
    4: ['CLIPTextEncode', { clip: ['2', 0], text: '${prompt}' }],
    5: ['CLIPTextEncode', { clip: ['2', 0], text: '${negative}' }],
    6: ['EmptyLatentImage', { width: '${width}', height: '${height}', batch_size: 1 }],
    7: ['KSampler', { model: ['1', 0], seed: '${seed}', steps: '${steps}', cfg: '${cfg}', sampler_name: '${sampler}', scheduler: '${scheduler}', positive: ['4', 0], negative: ['5', 0], latent_image: ['6', 0], denoise: 1 }],
    8: ['VAEDecode', { samples: ['7', 0], vae: ['3', 0] }],
    9: ['PreviewImage', { images: ['8', 0] }],
  }),
}

/** Z-Image Turbo: guidance-free, so what to avoid is not used (the negative conditioning is the prompt's own, zeroed). */
const zImage: WorkflowDocument = {
  format: WORKFLOW_FORMAT, name: 'z-image',
  params: { unet: installed('UNETLoader', 'unet_name', 'Model file'), clip: installed('CLIPLoader', 'clip_name', 'Text encoder'), vae: installed('VAELoader', 'vae_name', 'VAE'), steps: whole(8, 'Sampling steps', 1, 50), cfg: decimal(1, 'Guidance', 0, 10), shift: decimal(3, 'Sampling shift', 0, 10), sampler: text('res_multistep', 'Sampler'), scheduler: text('simple', 'Scheduler') },
  graph: graph({
    1: ['UNETLoader', { unet_name: '${unet}', weight_dtype: 'default' }],
    2: ['CLIPLoader', { clip_name: '${clip}', type: 'lumina2', device: 'default' }],
    3: ['VAELoader', { vae_name: '${vae}' }],
    4: ['CLIPTextEncode', { clip: ['2', 0], text: '${prompt}' }],
    5: ['ConditioningZeroOut', { conditioning: ['4', 0] }],
    6: ['EmptySD3LatentImage', { width: '${width}', height: '${height}', batch_size: 1 }],
    7: ['ModelSamplingAuraFlow', { model: ['1', 0], shift: '${shift}' }],
    8: ['KSampler', { model: ['7', 0], seed: '${seed}', steps: '${steps}', cfg: '${cfg}', sampler_name: '${sampler}', scheduler: '${scheduler}', positive: ['4', 0], negative: ['5', 0], latent_image: ['6', 0], denoise: 1 }],
    9: ['VAEDecode', { samples: ['8', 0], vae: ['3', 0] }],
    10: ['PreviewImage', { images: ['9', 0] }],
  }),
}

const DOCUMENTS: Record<BuiltinWorkflow, WorkflowDocument> = { checkpoint, anima, 'z-image': zImage }

export function builtinWorkflow(name: string): WorkflowDocument {
  const found = DOCUMENTS[name as BuiltinWorkflow]
  if (found === undefined) throw new AiError('invalid-input', `there is no built-in workflow "${name}" (they are: ${BUILTIN_WORKFLOWS.join(', ')})`)
  return structuredClone(found)
}

/** The built-in a model file belongs to, from its name; a file the names do not tell about is taken to be a checkpoint. */
export function workflowForModel(model: string, info?: ObjectInfo): BuiltinWorkflow {
  const lower = model.toLowerCase()
  if (lower.includes('z-image') || lower.includes('z_image')) return 'z-image'
  if (lower.includes('anima')) return 'anima'
  if (info !== undefined && choicesOf(info, 'CheckpointLoaderSimple', 'ckpt_name')?.includes(model) === true) return 'checkpoint'
  return 'checkpoint'
}

/** First installed option that holds one of the hints, in the order of the hints; the first option when none does. */
function pick(options: readonly string[] | undefined, hints: readonly string[]): string | undefined {
  if (options === undefined || options.length === 0) return undefined
  for (const hint of hints) {
    const found = options.find(option => option.toLowerCase().includes(hint))
    if (found !== undefined) return found
  }
  return undefined
}

/**
 * The values a built-in workflow leaves to what is installed: the model file it is named for, its text encoder and VAE, and the steps and guidance a distilled file needs.
 * What is set explicitly always wins; this only fills what is `null`.
 */
export function resolveBuiltin(document: WorkflowDocument, info: ObjectInfo, model: string): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  const options = (node: string, input: string) => choicesOf(info, node, input)
  if (document.name === 'checkpoint') {
    const checkpoints = options('CheckpointLoaderSimple', 'ckpt_name')
    out['checkpoint'] = model !== '' ? model : checkpoints?.[0]
  } else {
    const units = options('UNETLoader', 'unet_name')
    const family = document.name === 'z-image' ? ['z-image', 'z_image'] : ['anima']
    const unet = model !== '' ? model : pick(units, family) ?? units?.[0]
    out['unet'] = unet
    out['clip'] = document.name === 'z-image' ? pick(options('CLIPLoader', 'clip_name'), ['qwen_3_4b', 'qwen3_4b']) : pick(options('CLIPLoader', 'clip_name'), ['anima', 'qwen_3_06b', 'qwen_3_600m'])
    out['vae'] = document.name === 'z-image' ? pick(options('VAELoader', 'vae_name'), ['ae.safetensors', 'flux']) : pick(options('VAELoader', 'vae_name'), ['qwen_image_vae'])
    if (document.name === 'anima') {
      const turbo = typeof unet === 'string' && unet.toLowerCase().includes('turbo')
      out['steps'] = turbo ? 8 : 30
      out['cfg'] = turbo ? 1 : 4
    }
  }
  return out
}
