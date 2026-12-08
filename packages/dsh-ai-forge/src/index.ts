import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-credentials'
import type { RequestOption } from '@dsh-ai-providers/core'
import { ForgeClient, resolveConnection } from './client.ts'
import { Config } from './config.ts'
import { ForgeModelControl } from './control.ts'
import { ENTRY_ID, PROVIDER_ID } from './ids.ts'
import { ForgeImageService } from './image.ts'

export { ForgeClient, resolveConnection, type Checkpoint, type DrawAnswer, type ForgeConnection } from './client.ts'
export { Config, type ForgeConnectionConfig } from './config.ts'
export { ForgeModelControl } from './control.ts'
export { DEFAULT_EDIT_STRENGTH, EXTRA_KEYS, ForgeImageService, sizeOf, type ForgeImageDeps } from './image.ts'
export { ENTRY_ID, PROVIDER_ID } from './ids.ts'
export const name = '@dsh-ai-providers/forge'

export const inject = ['aiProviders']

/** The inputs a request may set. */
export const IMAGE_REQUEST_OPTIONS: readonly RequestOption[] = [
  { key: 'size', type: 'string', label: { en: 'Image size', zh: '图像尺寸' }, description: { en: 'WIDTHxHEIGHT, such as 1024x1024. Leave empty to use the provider\'s setting.', zh: '宽x高，例如 1024x1024。留空则使用提供方的设置。' } },
  { key: 'steps', type: 'integer', label: { en: 'Sampling steps', zh: '采样步数' }, min: 1, max: 150 },
  { key: 'seed', type: 'integer', label: { en: 'Seed', zh: '随机种子' }, description: { en: 'For repeatable results.', zh: '用于获得可重复的结果。' }, min: 0, max: 4_294_967_295 },
  { key: 'sampler', type: 'string', label: { en: 'Sampler', zh: '采样器' }, description: { en: 'A sampler the server lists, such as Euler a.', zh: '服务器列出的采样器，例如 Euler a。' } },
  { key: 'scheduler', type: 'string', label: { en: 'Scheduler', zh: '调度器' } },
  { key: 'cfg_scale', type: 'number', label: { en: 'CFG scale', zh: 'CFG 强度' }, min: 1, max: 30 },
]

export function apply(ctx: Context, config: Config): void {
  const client = new ForgeClient({
    connection: () => resolveConnection(config, config.imageConnection.get()),
    credentials: () => ctx.get('credentials'),
    timeoutMs: () => config.timeoutMs.get(),
  })
  ctx.effect(() => ctx.aiProviders.register({
    id: PROVIDER_ID,
    label: 'Forge',
    configEntryId: ENTRY_ID,
    capabilities: { image: () => new ForgeImageService({ config, client: () => client }) },
    modelControl: new ForgeModelControl(() => client),
    requestOptions: { image: IMAGE_REQUEST_OPTIONS },
  }), 'dsh-ai-forge: provider')
}
