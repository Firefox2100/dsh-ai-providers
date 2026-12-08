import { credentialRef, type CredentialProvider } from '@deepseek-ai/dsh-credentials'
import { AiError, credentialHeaders, httpFailure, readJson, validateHttpConnection, type HttpConnection } from '@dsh-ai-providers/core'
import type { Config } from './config.ts'

export type ForgeConnection = HttpConnection

export function resolveConnection(config: Pick<Config, 'connections'>, selected: string): ForgeConnection {
  const connection = config.connections.get().find(item => item.id === selected)
  if (connection === undefined) throw new AiError('not-configured', selected === '' ? 'no connection is selected' : `the selected connection "${selected}" does not exist`)
  return validateHttpConnection(connection)
}

export interface ClientDeps {
  connection: () => ForgeConnection
  credentials: () => Pick<CredentialProvider, 'resolve'> | undefined
  fetch?: typeof fetch
  /** How long a request that draws may take; the others are short. */
  timeoutMs?: () => number
}

/** What the server answers a request that draws: the pictures, base64, and its own account of them. */
export interface DrawAnswer { images: string[]; seeds: number[] }

export interface Checkpoint { title: string; modelName: string; filename: string }

/** The A1111 web API that Stable Diffusion WebUI Forge serves under `/sdapi/v1`. */
export class ForgeClient {
  private readonly send: typeof fetch
  constructor(private readonly deps: ClientDeps) { this.send = deps.fetch ?? fetch }

  async checkpoints(signal?: AbortSignal): Promise<Checkpoint[]> {
    const body = await this.json<{ title?: string; model_name?: string; filename?: string }[]>('GET', '/sdapi/v1/sd-models', undefined, signal)
    return body.map(entry => ({ title: entry.title ?? '', modelName: entry.model_name ?? '', filename: entry.filename ?? '' }))
  }

  async samplers(signal?: AbortSignal): Promise<string[]> {
    return (await this.json<{ name?: string }[]>('GET', '/sdapi/v1/samplers', undefined, signal)).flatMap(entry => (entry.name === undefined ? [] : [entry.name]))
  }

  /** @returns the queue the server reports: how many jobs it has, and whether one is running now. */
  async progress(signal?: AbortSignal): Promise<{ jobs: number }> {
    const body = await this.json<{ state?: { job_count?: number } }>('GET', '/sdapi/v1/progress?skip_current_image=true', undefined, signal)
    return { jobs: body.state?.job_count ?? 0 }
  }

  /** The memory of the graphics card the server reports, in bytes. */
  async memoryUsed(signal?: AbortSignal): Promise<number> {
    const body = await this.json<{ cuda?: { system?: { used?: number } } }>('GET', '/sdapi/v1/memory', undefined, signal)
    return body.cuda?.system?.used ?? 0
  }

  async txt2img(body: Record<string, unknown>, signal?: AbortSignal): Promise<DrawAnswer> { return await this.draw('/sdapi/v1/txt2img', body, signal) }
  async img2img(body: Record<string, unknown>, signal?: AbortSignal): Promise<DrawAnswer> { return await this.draw('/sdapi/v1/img2img', body, signal) }

  /** Stops the picture the server is drawing now. */
  async interrupt(): Promise<void> {
    await this.request('POST', '/sdapi/v1/interrupt', '{}', AbortSignal.timeout(10_000)).catch(() => undefined)
  }

  /** Takes the checkpoint out of the graphics card's memory; the next picture loads it again. */
  async unload(signal?: AbortSignal): Promise<void> {
    const response = await this.request('POST', '/sdapi/v1/unload-checkpoint', '{}', this.short(signal))
    if (!response.ok) throw httpFailure(response)
  }

  private async draw(path: string, body: Record<string, unknown>, signal?: AbortSignal): Promise<DrawAnswer> {
    const timeout = AbortSignal.timeout(Math.max(1, this.deps.timeoutMs?.() ?? 600_000))
    const both = signal === undefined ? timeout : AbortSignal.any([signal, timeout])
    const stop = (): void => { void this.interrupt() }
    both.addEventListener('abort', stop, { once: true })
    try {
      const response = await this.request('POST', path, JSON.stringify(body), both, signal, timeout)
      const answer = await readJson<{ images?: string[]; info?: string; detail?: unknown; error?: string; errors?: string }>(response)
      if (response.status === 422) throw new AiError('invalid-input', `Forge refused the request: ${JSON.stringify(answer?.detail ?? answer?.errors ?? answer?.error ?? 'no reason given')}`)
      if (!response.ok) throw httpFailure(response, answer?.error ?? answer?.errors)
      if (!Array.isArray(answer?.images) || answer.images.length === 0) throw new AiError('unavailable', 'Forge answered without a picture')
      let seeds: number[] = []
      try {
        const info = JSON.parse(answer.info ?? '{}') as { all_seeds?: unknown; seed?: unknown }
        seeds = Array.isArray(info.all_seeds) ? info.all_seeds.filter((seed): seed is number => typeof seed === 'number') : typeof info.seed === 'number' ? [info.seed] : []
      } catch { seeds = [] }
      return { images: answer.images, seeds }
    } finally { both.removeEventListener('abort', stop) }
  }

  private short(signal?: AbortSignal): AbortSignal {
    const timeout = AbortSignal.timeout(60_000)
    return signal === undefined ? timeout : AbortSignal.any([signal, timeout])
  }

  private async json<T>(method: 'GET' | 'POST', path: string, body: string | undefined, signal?: AbortSignal): Promise<T> {
    const response = await this.request(method, path, body, this.short(signal), signal)
    const parsed = await readJson<T>(response)
    if (!response.ok) throw httpFailure(response)
    if (parsed === undefined) throw new AiError('unavailable', `Forge answered ${path} with something that is not JSON (is the server started with --api?)`)
    return parsed
  }

  private async request(method: 'GET' | 'POST', path: string, body: string | undefined, signal: AbortSignal, caller?: AbortSignal, timeout?: AbortSignal): Promise<Response> {
    const connection = this.deps.connection()
    const provider = this.deps.credentials()
    const authorization = connection.apiKeyRef === '' || provider === undefined ? {} : await credentialHeaders(connection, () => provider.resolve(credentialRef(connection.apiKeyRef)))
    try {
      return await this.send(`${connection.baseUrl}${path}`, { method, headers: { ...authorization, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { body }), signal })
    } catch (error) {
      if (caller?.aborted === true) throw new AiError('cancelled', 'cancelled', { cause: error })
      if (signal.aborted || timeout?.aborted === true) throw new AiError('unavailable', `${connection.baseUrl}${path} did not answer in time`, { cause: error })
      throw new AiError('unavailable', `${connection.baseUrl} could not be reached: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
    }
  }
}
