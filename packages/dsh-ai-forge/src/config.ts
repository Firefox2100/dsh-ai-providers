import type { Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'

export interface ForgeConnectionConfig {
  id: string
  name: string
  /** The server's root, such as `http://localhost:7860` (started with `--api`). */
  baseUrl: string
  /** The credential sent as a bearer token to a server behind a proxy that asks for one; empty sends none. */
  apiKeyRef: string
}

export interface Config {
  connections: Volatile<ForgeConnectionConfig[]>
  imageConnection: Volatile<string>
  /** The checkpoint pictures are drawn with, by its title or file name as the server lists it; empty keeps the one the server has loaded. */
  imageModel: Volatile<string>
  /** The size of a picture as `WIDTHxHEIGHT` when a request gives none. */
  imageSize: Volatile<string>
  steps: Volatile<number>
  cfgScale: Volatile<number>
  /** The sampler and scheduler by the names the server lists; empty leaves them to the server. */
  sampler: Volatile<string>
  scheduler: Volatile<string>
  /** The second pass of a request that asks for more detail: how much larger, how many steps (0 = as many as the first) and how far it may move from the first. */
  hiresScale: Volatile<number>
  hiresSteps: Volatile<number>
  hiresDenoise: Volatile<number>
  hiresUpscaler: Volatile<string>
  /** How far a masked change blends into what it keeps, in pixels. */
  maskBlur: Volatile<number>
  /** Whether the server is asked to unload its checkpoint after each picture, so that the memory is there for a language model again. */
  freeAfter: Volatile<'never' | 'each'>
  /** How long one picture may take. */
  timeoutMs: Volatile<number>
}

export const Config = z.object({
  connections: z.array(z.object({
    id: z.string().required(),
    name: z.string().required(),
    baseUrl: z.string().required(),
    apiKeyRef: z.string().default(''),
  })).default([{ id: 'forge', name: 'Forge', baseUrl: 'http://localhost:7860', apiKeyRef: '' }]).volatile(),
  imageConnection: z.string().default('forge').volatile(),
  imageModel: z.string().default('').volatile(),
  imageSize: z.string().default('1024x1024').volatile(),
  steps: z.natural().min(1).max(150).default(25).volatile(),
  cfgScale: z.number().min(1).max(30).default(6).volatile(),
  sampler: z.string().default('').volatile(),
  scheduler: z.string().default('').volatile(),
  hiresScale: z.number().min(1).max(4).default(1.5).volatile(),
  hiresSteps: z.natural().max(150).default(0).volatile(),
  hiresDenoise: z.number().min(0).max(1).default(0.45).volatile(),
  hiresUpscaler: z.string().default('Latent').volatile(),
  maskBlur: z.natural().max(64).default(4).volatile(),
  freeAfter: z.union(['never', 'each'] as const).default('never').volatile(),
  timeoutMs: z.natural().default(600_000).volatile(),
})
