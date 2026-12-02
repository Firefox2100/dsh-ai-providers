import type { LlmModelControl, LlmModelRuntimeStatus } from '@dsh-ai-providers/core'
import type { ComfyUiClient } from './client.ts'

/** What a residency manager may ask of the server: whether it is working, and to give its memory back. */
export class ComfyUiModelControl implements LlmModelControl {
  readonly operations = ['status', 'unload'] as const
  constructor(private readonly client: () => ComfyUiClient) {}

  async status(_route: string, _model: string, signal?: AbortSignal): Promise<LlmModelRuntimeStatus> {
    const client = this.client()
    const [queue, stats] = await Promise.all([client.queue(signal), client.systemStats(signal)])
    const used = stats.devices.reduce((sum, device) => sum + Math.max(0, device.vramTotal - device.vramFree), 0)
    return { state: queue.running + queue.pending > 0 ? 'busy' : 'ready', memoryBytes: used }
  }

  async unload(_route: string, _model: string, signal?: AbortSignal): Promise<void> {
    await this.client().free(signal)
  }
}
