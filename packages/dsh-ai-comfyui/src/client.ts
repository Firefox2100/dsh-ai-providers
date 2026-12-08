import { credentialRef, type CredentialProvider } from '@deepseek-ai/dsh-credentials'
import { AiError, credentialHeaders, httpFailure, readJson, validateHttpConnection, type HttpConnection } from '@dsh-ai-providers/core'
import type { Config } from './config.ts'
import type { GraphNode, ObjectInfo } from './workflow.ts'

export type ComfyUiConnection = HttpConnection

export function resolveConnection(config: Pick<Config, 'connections'>, selected: string): ComfyUiConnection {
  const connection = config.connections.get().find(item => item.id === selected)
  if (connection === undefined) throw new AiError('not-configured', selected === '' ? 'no connection is selected' : `the selected connection "${selected}" does not exist`)
  return validateHttpConnection(connection)
}

export interface OutputImage { filename: string; subfolder: string; type: string }

/** A picture a run handed back, and the node that handed it. */
export interface RunImage extends OutputImage { node: string }

export interface HistoryEntry {
  completed: boolean
  /** The server's own words when the run failed. */
  failure?: string
  images: RunImage[]
  /** Sound a run handed back, by the node that handed it. */
  audio: RunImage[]
}

export interface SystemStats { devices: { name: string; vramTotal: number; vramFree: number }[] }
export interface QueueState { running: number; pending: number }

export interface ClientDeps {
  connection: () => ComfyUiConnection
  credentials: () => Pick<CredentialProvider, 'resolve'> | undefined
  fetch?: typeof fetch
  /** How long one request may take; a picture's own time is bounded by the caller. */
  timeoutMs?: () => number
}

interface PromptAnswer {
  prompt_id?: string
  error?: { type?: string; message?: string; details?: string }
  node_errors?: Record<string, { class_type?: string; errors?: { message?: string; details?: string }[] }>
}

/** What a rejected graph says, node by node, so that the cause can be read without the server's log. */
export function describePromptRefusal(body: PromptAnswer | undefined): string {
  if (body === undefined) return 'the server refused the graph'
  const nodes = Object.entries(body.node_errors ?? {}).flatMap(([id, error]) => (error.errors ?? []).map(entry => `node ${id}${error.class_type === undefined ? '' : ` (${error.class_type})`}: ${[entry.message, entry.details].filter(part => part !== undefined && part !== '').join(': ')}`))
  return [body.error?.message, ...nodes].filter(part => part !== undefined && part !== '').join('; ') || 'the server refused the graph'
}

/** ComfyUI's HTTP API: the node list, queueing a graph, reading what came out, and freeing memory. */
export class ComfyUiClient {
  private readonly send: typeof fetch
  readonly clientId = crypto.randomUUID()
  constructor(private readonly deps: ClientDeps) { this.send = deps.fetch ?? fetch }

  async objectInfo(signal?: AbortSignal): Promise<ObjectInfo> {
    return await this.json<ObjectInfo>('GET', '/object_info', undefined, signal)
  }

  async systemStats(signal?: AbortSignal): Promise<SystemStats> {
    const body = await this.json<{ devices?: { name?: string; vram_total?: number; vram_free?: number; torch_vram_total?: number; torch_vram_free?: number }[] }>('GET', '/system_stats', undefined, signal)
    return { devices: (body.devices ?? []).map(device => ({ name: device.name ?? '', vramTotal: device.vram_total ?? 0, vramFree: device.vram_free ?? 0 })) }
  }

  async queue(signal?: AbortSignal): Promise<QueueState> {
    const body = await this.json<{ queue_running?: unknown[]; queue_pending?: unknown[] }>('GET', '/queue', undefined, signal)
    return { running: body.queue_running?.length ?? 0, pending: body.queue_pending?.length ?? 0 }
  }

  /** @returns the id the server gives the run. @throws {AiError} `invalid-input` with the server's reasons when the graph is refused. */
  async enqueue(graph: Readonly<Record<string, GraphNode>>, signal?: AbortSignal): Promise<string> {
    const response = await this.request('POST', '/prompt', JSON.stringify({ prompt: graph, client_id: this.clientId }), { 'content-type': 'application/json' }, signal)
    const body = await readJson<PromptAnswer>(response)
    if (response.status === 400) throw new AiError('invalid-input', `ComfyUI refused the workflow: ${describePromptRefusal(body)}`)
    if (!response.ok) throw httpFailure(response, body?.error?.message)
    if (typeof body?.prompt_id !== 'string') throw new AiError('unavailable', 'ComfyUI did not name the run it queued')
    return body.prompt_id
  }

  async history(id: string, signal?: AbortSignal): Promise<HistoryEntry | undefined> {
    const body = await this.json<Record<string, { outputs?: Record<string, { images?: OutputImage[]; audio?: OutputImage[] }>; status?: { status_str?: string; completed?: boolean; messages?: unknown[][] } }>>('GET', `/history/${encodeURIComponent(id)}`, undefined, signal)
    const entry = body[id]
    if (entry === undefined) return undefined
    const failed = entry.status?.status_str === 'error'
    const message = failed ? (entry.status?.messages ?? []).find(item => item[0] === 'execution_error')?.[1] as { exception_message?: string; node_type?: string } | undefined : undefined
    return {
      completed: entry.status?.completed === true || failed,
      ...failed ? { failure: message === undefined ? 'the run failed' : `${message.node_type ?? 'a node'} failed: ${message.exception_message ?? 'no reason given'}` } : {},
      images: Object.entries(entry.outputs ?? {}).flatMap(([node, output]) => (output.images ?? []).map(image => ({ ...image, node }))),
      audio: Object.entries(entry.outputs ?? {}).flatMap(([node, output]) => (output.audio ?? []).map(sound => ({ ...sound, node }))),
    }
  }

  async view(image: OutputImage, signal?: AbortSignal): Promise<Blob> {
    const query = new URLSearchParams({ filename: image.filename, subfolder: image.subfolder, type: image.type })
    const response = await this.request('GET', `/view?${query.toString()}`, undefined, {}, signal)
    if (!response.ok) throw httpFailure(response)
    return await response.blob()
  }

  /** Puts a picture in the server's input folder under a name of its own, which a `LoadImage` node then names. @returns that name. */
  async upload(data: Blob, name: string, signal?: AbortSignal): Promise<string> {
    const form = new FormData()
    form.append('image', data, name)
    form.append('type', 'input')
    form.append('overwrite', 'true')
    const response = await this.request('POST', '/upload/image', form, {}, signal)
    const body = await readJson<{ name?: string; subfolder?: string; error?: string }>(response)
    if (!response.ok || typeof body?.name !== 'string') throw httpFailure(response, body?.error)
    return body.subfolder === undefined || body.subfolder === '' ? body.name : `${body.subfolder}/${body.name}`
  }

  /** Stops what the server is running now and takes the run out of the queue when it is still waiting. */
  async cancel(id: string): Promise<void> {
    await this.request('POST', '/queue', JSON.stringify({ delete: [id] }), { 'content-type': 'application/json' }).catch(() => undefined)
    await this.request('POST', '/interrupt', '{}', { 'content-type': 'application/json' }).catch(() => undefined)
  }

  /** Unloads the models and frees what they held, so that the memory is there for something else. */
  async free(signal?: AbortSignal): Promise<void> {
    const response = await this.request('POST', '/free', JSON.stringify({ unload_models: true, free_memory: true }), { 'content-type': 'application/json' }, signal)
    if (!response.ok) throw httpFailure(response)
  }

  private async json<T>(method: 'GET' | 'POST', path: string, body?: string, signal?: AbortSignal): Promise<T> {
    const response = await this.request(method, path, body, body === undefined ? {} : { 'content-type': 'application/json' }, signal)
    const parsed = await readJson<T>(response)
    if (!response.ok) throw httpFailure(response)
    if (parsed === undefined) throw new AiError('unavailable', `ComfyUI answered ${path} with something that is not JSON`)
    return parsed
  }

  private async request(method: 'GET' | 'POST', path: string, body: string | FormData | undefined, headers: Record<string, string>, caller?: AbortSignal): Promise<Response> {
    const connection = this.deps.connection()
    const provider = this.deps.credentials()
    const authorization = connection.apiKeyRef === '' || provider === undefined ? {} : await credentialHeaders(connection, () => provider.resolve(credentialRef(connection.apiKeyRef)))
    const timeout = AbortSignal.timeout(Math.max(1, this.deps.timeoutMs?.() ?? 60_000))
    const signal = caller === undefined ? timeout : AbortSignal.any([caller, timeout])
    try {
      return await this.send(`${connection.baseUrl}${path}`, { method, headers: { ...authorization, ...headers }, ...body === undefined ? {} : { body }, signal })
    } catch (error) {
      if (caller?.aborted === true) throw new AiError('cancelled', 'cancelled', { cause: error })
      if (timeout.aborted) throw new AiError('unavailable', `${connection.baseUrl}${path} did not answer in time`, { cause: error })
      throw new AiError('unavailable', `${connection.baseUrl} could not be reached: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
    }
  }
}
