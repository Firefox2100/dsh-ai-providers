import { AiError } from '@dsh-ai-providers/core'
import type { ComfyUiClient, HistoryEntry, RunImage } from './client.ts'
import type { GraphNode } from './workflow.ts'

export interface RunLimits {
  timeoutMs: number
  pollMs: number
  now?: () => number
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
}

export const wait = (ms: number, signal?: AbortSignal): Promise<void> => new Promise((resolve, reject) => {
  const timer = setTimeout(resolve, ms)
  signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new AiError('cancelled', 'cancelled')) }, { once: true })
})

/**
 * Queues a graph and polls until the server finishes it, then hands back what `pick` takes from the result. A run that is cancelled, times out or fails is taken out of the
 * server's queue, so it does not go on using the machine after the caller gave up.
 */
export async function runGraph(client: ComfyUiClient, graph: Readonly<Record<string, GraphNode>>, limits: RunLimits, pick: (entry: HistoryEntry) => RunImage | undefined, nothing: string, kind: string, signal?: AbortSignal): Promise<RunImage> {
  const now = limits.now ?? Date.now
  const id = await client.enqueue(graph, signal)
  const began = now()
  try {
    for (;;) {
      if (signal?.aborted === true) throw new AiError('cancelled', 'cancelled')
      if (now() - began > limits.timeoutMs) throw new AiError('unavailable', `ComfyUI did not finish the ${kind} within ${limits.timeoutMs} ms`)
      const entry = await client.history(id, signal)
      if (entry?.completed === true) {
        if (entry.failure !== undefined) throw new AiError('unavailable', `ComfyUI could not make the ${kind}: ${entry.failure}`)
        const found = pick(entry)
        if (found === undefined) throw new AiError('unavailable', nothing)
        return found
      }
      await (limits.sleep ?? wait)(limits.pollMs, signal)
    }
  } catch (error) {
    await client.cancel(id)
    throw error
  }
}
