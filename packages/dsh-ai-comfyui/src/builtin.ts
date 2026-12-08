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

/** ACE-Step 1.5: a diffusion model for music with two text encoders and its own VAE; the prompt is the style tags, the lyrics are `[Instrumental]` or words to sing. */
const aceStep: WorkflowDocument = {
  format: WORKFLOW_FORMAT, name: 'ace-step',
  params: {
    unet: installed('UNETLoader', 'unet_name', 'Model file'), clip1: installed('DualCLIPLoader', 'clip_name1', 'Small text encoder'), clip2: installed('DualCLIPLoader', 'clip_name2', 'Large text encoder'), vae: installed('VAELoader', 'vae_name', 'VAE'),
    steps: whole(8, 'Sampling steps', 1, 100), shift: decimal(3, 'Sampling shift', 0, 10), sampler: text('euler', 'Sampler'), scheduler: text('simple', 'Scheduler'),
    textCfg: decimal(2, 'Guidance of the text stage', 0, 10), temperature: decimal(0.85, 'Temperature of the text stage', 0, 2), audioCodes: { type: 'boolean', default: true, label: 'Plan the piece with the language stage first' },
  },
  graph: graph({
    1: ['UNETLoader', { unet_name: '${unet}', weight_dtype: 'default' }],
    2: ['DualCLIPLoader', { clip_name1: '${clip1}', clip_name2: '${clip2}', type: 'ace', device: 'default' }],
    3: ['VAELoader', { vae_name: '${vae}' }],
    4: ['EmptyAceStep1.5LatentAudio', { seconds: '${seconds}', batch_size: 1 }],
    5: ['TextEncodeAceStepAudio1.5', { clip: ['2', 0], tags: '${prompt}', lyrics: '${lyrics}', seed: '${seed}', bpm: '${bpm}', duration: '${seconds}', timesignature: '4', language: 'en', keyscale: '${keyscale}', generate_audio_codes: '${audioCodes}', cfg_scale: '${textCfg}', temperature: '${temperature}', top_p: 0.9, top_k: 0, min_p: 0 }],
    6: ['ConditioningZeroOut', { conditioning: ['5', 0] }],
    7: ['ModelSamplingAuraFlow', { model: ['1', 0], shift: '${shift}' }],
    8: ['KSampler', { model: ['7', 0], seed: '${seed}', steps: '${steps}', cfg: 1, sampler_name: '${sampler}', scheduler: '${scheduler}', positive: ['5', 0], negative: ['6', 0], latent_image: ['4', 0], denoise: 1 }],
    9: ['VAEDecodeAudio', { samples: ['8', 0], vae: ['3', 0] }],
    10: ['SaveAudioMP3', { audio: ['9', 0], filename_prefix: 'dsh/music', quality: 'V0' }],
  }),
}

const DOCUMENTS: Record<BuiltinWorkflow, WorkflowDocument> = { checkpoint, anima, 'z-image': zImage }

export const BUILTIN_MUSIC_WORKFLOWS = ['ace-step'] as const
export const builtinMusicWorkflow = (): WorkflowDocument => structuredClone(aceStep)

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

/** The values the built-in music workflow leaves to what is installed: the model file, its two text encoders and its VAE. What is set explicitly wins. */
export function resolveMusic(info: ObjectInfo, model: string): Record<string, unknown> {
  const options = (node: string, input: string) => choicesOf(info, node, input)
  const encoders = options('DualCLIPLoader', 'clip_name1')
  const units = options('UNETLoader', 'unet_name')
  return {
    unet: model !== '' ? model : pick(units, ['acestep', 'ace_step', 'ace-step']) ?? units?.[0],
    clip1: pick(encoders, ['0.6b_ace', '0.6b', '0_6b']) ?? encoders?.[0],
    clip2: pick(options('DualCLIPLoader', 'clip_name2'), ['4b_ace', 'ace15', '4b']) ?? options('DualCLIPLoader', 'clip_name2')?.[0],
    vae: pick(options('VAELoader', 'vae_name'), ['ace_1', 'ace_step', 'acestep']) ?? options('VAELoader', 'vae_name')?.[0],
  }
}
