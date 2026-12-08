import type { Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'

export interface ComfyUiConnectionConfig {
  id: string
  name: string
  /** The server's root, such as `http://localhost:8188`. */
  baseUrl: string
  /** The credential sent as a bearer token to a server behind a proxy that asks for one; empty sends none. */
  apiKeyRef: string
}

export const IMAGE_WORKFLOWS = ['auto', 'checkpoint', 'anima', 'z-image', 'custom'] as const

export interface Config {
  connections: Volatile<ComfyUiConnectionConfig[]>
  imageConnection: Volatile<string>
  /** The model file the built-in workflows use (a checkpoint, or a diffusion model file); empty picks one that is installed. */
  imageModel: Volatile<string>
  /** `auto` takes the built-in workflow the model file belongs to; `custom` reads the document at `imageWorkflowFile`. */
  imageWorkflow: Volatile<(typeof IMAGE_WORKFLOWS)[number]>
  imageWorkflowFile: Volatile<string>
  /** The size of a picture as `WIDTHxHEIGHT` when a request gives none. */
  imageSize: Volatile<string>
  /** Values for the workflow's parameters (steps, cfg, sampler and the like), under the names its document declares. */
  imageParams: Volatile<Record<string, unknown>>
  /** Whether the server is asked to free its models after each picture, so that the memory is there for a language model again. */
  freeAfter: Volatile<'never' | 'each'>
  /** The connection music is made on; the same server as the pictures by default. */
  musicConnection: Volatile<string>
  /** The model file of the music workflow; empty picks one that is installed. */
  musicModel: Volatile<string>
  /** `ace-step` is built in; `custom` reads the document at `musicWorkflowFile`. */
  musicWorkflow: Volatile<'ace-step' | 'custom'>
  musicWorkflowFile: Volatile<string>
  /** Values for the music workflow's parameters, under the names its document declares. */
  musicParams: Volatile<Record<string, unknown>>
  /** How long one picture may take, from queueing to the last byte. */
  timeoutMs: Volatile<number>
  /** `pulid` keeps each person's face from the reference picture a request brings (needs the PuLID_ComfyUI nodes and their models; Stable Diffusion XL checkpoints). */
  identity: Volatile<'off' | 'pulid'>
  /** How strongly a reference face is kept: higher follows the face more and the prompt less. */
  identityWeight: Volatile<number>
  identityMethod: Volatile<'fidelity' | 'style' | 'neutral'>
  /** Where the face detector runs. */
  identityDevice: Volatile<'CUDA' | 'CPU'>
  /** How often the server is asked whether a picture is done. */
  pollMs: Volatile<number>
}

export const Config = z.object({
  connections: z.array(z.object({
    id: z.string().required(),
    name: z.string().required(),
    baseUrl: z.string().required(),
    apiKeyRef: z.string().default(''),
  })).default([{ id: 'comfyui', name: 'ComfyUI', baseUrl: 'http://localhost:8188', apiKeyRef: '' }]).volatile(),
  imageConnection: z.string().default('comfyui').volatile(),
  imageModel: z.string().default('').volatile(),
  imageWorkflow: z.union(IMAGE_WORKFLOWS).default('auto').volatile(),
  imageWorkflowFile: z.string().default('').volatile(),
  imageSize: z.string().default('1024x1024').volatile(),
  imageParams: z.dict(z.any()).default({}).volatile(),
  musicConnection: z.string().default('comfyui').volatile(),
  musicModel: z.string().default('').volatile(),
  musicWorkflow: z.union(['ace-step', 'custom'] as const).default('ace-step').volatile(),
  musicWorkflowFile: z.string().default('').volatile(),
  musicParams: z.dict(z.any()).default({}).volatile(),
  freeAfter: z.union(['never', 'each'] as const).default('never').volatile(),
  timeoutMs: z.natural().default(600_000).volatile(),
  pollMs: z.natural().default(500).volatile(),
  identity: z.union(['off', 'pulid'] as const).default('off').volatile(),
  identityWeight: z.number().min(0).max(5).default(0.4).volatile(),
  identityMethod: z.union(['fidelity', 'style', 'neutral'] as const).default('style').volatile(),
  identityDevice: z.union(['CUDA', 'CPU'] as const).default('CUDA').volatile(),
})
