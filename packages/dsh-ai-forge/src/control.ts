import type { LlmModelControl, LlmModelRuntimeStatus } from '@dsh-ai-providers/core'
import type { ForgeClient } from './client.ts'

/** What a residency manager may ask of the server: whether it is drawing, and to unload its checkpoint. */
export class ForgeModelControl implements LlmModelControl {
  readonly operations = ['status', 'unload'] as const
  constructor(private readonly client: () => ForgeClient) {}

  async status(_route: string, _model: string, signal?: AbortSignal): Promise<LlmModelRuntimeStatus> {
    const client = this.client()
    const [progress, used] = await Promise.all([client.progress(signal), client.memoryUsed(signal).catch(() => 0)])
    return { state: progress.jobs > 0 ? 'busy' : 'ready', memoryBytes: used }
  }

  async unload(_route: string, _model: string, signal?: AbortSignal): Promise<void> {
    await this.client().unload(signal)
  }
}
