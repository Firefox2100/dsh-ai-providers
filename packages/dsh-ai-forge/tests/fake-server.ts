import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')

export interface Call { method: string; path: string; body?: Record<string, unknown> }

export interface FakeForge {
  url: string
  calls: Call[]
  /** The next drawing request answers 422 with this detail. */
  refuse?: string
  /** How long a drawing request takes, in milliseconds. */
  delayMs: number
  close(): Promise<void>
}

const read = (request: IncomingMessage): Promise<Buffer> => new Promise((resolve, reject) => {
  const chunks: Buffer[] = []
  request.on('data', chunk => chunks.push(chunk as Buffer))
  request.on('end', () => { resolve(Buffer.concat(chunks)) })
  request.on('error', reject)
})

/** A server that answers the parts of the A1111 web API the provider uses, and keeps what it was asked. */
export async function fakeForge(): Promise<FakeForge> {
  const fake: FakeForge = { url: '', calls: [], delayMs: 0, close: () => Promise.resolve() }
  const server: Server = createServer((request, response) => {
    void (async () => {
      const path = request.url ?? ''
      const raw = await read(request)
      const body = raw.length > 0 ? JSON.parse(raw.toString('utf8')) as Record<string, unknown> : undefined
      fake.calls.push({ method: request.method ?? '', path, ...(body === undefined ? {} : { body }) })
      const json = (value: unknown, status = 200): void => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(value)) }
      if (path === '/sdapi/v1/sd-models') return json([{ title: 'realistic.safetensors [abc123]', model_name: 'realistic', filename: '/models/Stable-diffusion/realistic.safetensors' }, { title: 'anime.safetensors [def456]', model_name: 'anime', filename: '/models/Stable-diffusion/anime.safetensors' }])
      if (path === '/sdapi/v1/samplers') return json([{ name: 'Euler a' }, { name: 'DPM++ 2M' }])
      if (path.startsWith('/sdapi/v1/progress')) return json({ progress: 0, state: { job_count: fake.calls.filter(call => call.path.endsWith('2img')).length > 0 && fake.delayMs > 0 ? 1 : 0 } })
      if (path === '/sdapi/v1/memory') return json({ cuda: { system: { free: 10, total: 100, used: 90 } } })
      if (path === '/sdapi/v1/interrupt' || path === '/sdapi/v1/unload-checkpoint') return json({})
      if (path === '/sdapi/v1/txt2img' || path === '/sdapi/v1/img2img') {
        if (fake.refuse !== undefined) { const detail = fake.refuse; delete fake.refuse; return json({ detail }, 422) }
        if (fake.delayMs > 0) await new Promise(resolve => setTimeout(resolve, fake.delayMs))
        const count = Number(body?.['batch_size'] ?? 1)
        const seed = Number(body?.['seed'] ?? -1)
        const first = seed === -1 ? 4242 : seed
        return json({ images: Array.from({ length: count }, () => PNG.toString('base64')), info: JSON.stringify({ seed: first, all_seeds: Array.from({ length: count }, (_, index) => first + index) }) })
      }
      response.writeHead(404); response.end()
    })().catch((error: unknown) => { response.writeHead(500); response.end(String(error)) })
  })
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve) })
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  fake.close = () => new Promise(resolve => { server.close(() => { resolve() }); server.closeAllConnections() })
  return fake
}
