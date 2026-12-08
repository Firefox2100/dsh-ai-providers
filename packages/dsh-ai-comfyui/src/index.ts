import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-credentials'
import type { RequestOption } from '@dsh-ai-providers/core'
import { ComfyUiClient, resolveConnection } from './client.ts'
import { Config } from './config.ts'
import { ComfyUiModelControl } from './control.ts'
import { ENTRY_ID, PROVIDER_ID } from './ids.ts'
import { ComfyUiImageService } from './image.ts'
import { ComfyUiMusicService } from './music.ts'

export { BUILTIN_WORKFLOWS, BUILTIN_MUSIC_WORKFLOWS, builtinMusicWorkflow, builtinWorkflow, resolveMusic, resolveBuiltin, workflowForModel, type BuiltinWorkflow } from './builtin.ts'
export { ComfyUiClient, describePromptRefusal, resolveConnection, type ComfyUiConnection, type HistoryEntry, type OutputImage, type QueueState, type RunImage, type SystemStats } from './client.ts'
export { Config, IMAGE_WORKFLOWS, type ComfyUiConnectionConfig } from './config.ts'
export { ComfyUiModelControl } from './control.ts'
export { ComfyUiImageService, type ComfyUiImageDeps } from './image.ts'
export { ComfyUiMusicService, isLocalAddress, type ComfyUiMusicDeps } from './music.ts'
export { ENTRY_ID, PROVIDER_ID } from './ids.ts'
export { choicesOf, fillWorkflow, graphProblems, outputNodes, paramProblems, parseWorkflow, referencesOf, slotsOf, REQUEST_SLOTS, WORKFLOW_FORMAT, type GraphNode, type NodeInfo, type ObjectInfo, type ParamType, type WorkflowDocument, type WorkflowParam } from './workflow.ts'
export const name = '@dsh-ai-providers/comfyui'

export const inject = ['aiProviders']

/** The inputs a request may set that every built-in workflow has; a workflow's own parameters ride in `extra` under their names. */
export const IMAGE_REQUEST_OPTIONS: readonly RequestOption[] = [
  { key: 'size', type: 'string', label: { en: 'Image size', zh: '图像尺寸' }, description: { en: 'WIDTHxHEIGHT, such as 1024x1024. Leave empty to use the provider\'s setting.', zh: '宽x高，例如 1024x1024。留空则使用提供方的设置。' } },
  { key: 'steps', type: 'integer', label: { en: 'Sampling steps', zh: '采样步数' }, min: 1, max: 150 },
  { key: 'seed', type: 'integer', label: { en: 'Seed', zh: '随机种子' }, description: { en: 'For repeatable results.', zh: '用于获得可重复的结果。' }, min: 0, max: 4_294_967_295 },
]

export function apply(ctx: Context, config: Config): void {
  const client = new ComfyUiClient({
    connection: () => resolveConnection(config, config.imageConnection.get()),
    credentials: () => ctx.get('credentials'),
  })
  const musicClient = new ComfyUiClient({
    connection: () => resolveConnection(config, config.musicConnection.get()),
    credentials: () => ctx.get('credentials'),
  })
  ctx.effect(() => ctx.aiProviders.register({
    id: PROVIDER_ID,
    label: 'ComfyUI',
    configEntryId: ENTRY_ID,
    capabilities: {
      image: () => new ComfyUiImageService({ config, client: () => client }),
      music: () => new ComfyUiMusicService({ config, client: () => musicClient, baseUrl: () => resolveConnection(config, config.musicConnection.get()).baseUrl }),
    },
    modelControl: new ComfyUiModelControl(() => client),
    requestOptions: { image: IMAGE_REQUEST_OPTIONS },
  }), 'dsh-ai-comfyui: provider')
}
