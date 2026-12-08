import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { readFileSync } from 'node:fs'

const INFO = readFileSync(new URL('./fixtures/object_info.json', import.meta.url), 'utf8')
const ACE = JSON.parse(readFileSync(new URL('./fixtures/ace_info.json', import.meta.url), 'utf8')) as Record<string, unknown>
const PULID = JSON.parse(readFileSync(new URL('./fixtures/pulid_info.json', import.meta.url), 'utf8')) as Record<string, unknown>
export const MP3 = Buffer.from('SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjU4Ljc2LjEwMAAAAAAAAAAAAAAA', 'base64')
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')

export interface Call { method: string; path: string; body?: unknown; form?: string }

export interface FakeComfyUi {
  url: string
  calls: Call[]
  /** The graphs queued so far. */
  graphs: Record<string, { class_type: string; inputs: Record<string, unknown> }>[]
  /** What the next `POST /prompt` does: accept it (default) or refuse it with these node errors. */
  refuse?: { message: string; node: string; class_type: string; detail: string }
  /** How many history polls answer "not yet" before the run is done. */
  slow: number
  /** Whether the node list includes the PuLID nodes. */
  pulid: boolean
  /** Whether the node list includes the ACE-Step music nodes and their model files. */
  music: boolean
  /** The run ends in an execution error with this text instead of a picture. */
  fail?: { node_type: string; exception_message: string }
  close(): Promise<void>
}

const read = (request: IncomingMessage): Promise<Buffer> => new Promise((resolve, reject) => {
  const chunks: Buffer[] = []
  request.on('data', chunk => chunks.push(chunk as Buffer))
  request.on('end', () => { resolve(Buffer.concat(chunks)) })
  request.on('error', reject)
})

/** A server that answers the parts of ComfyUI's API the provider uses, from the recorded node list, and keeps what it was asked. */
export async function fakeComfyUi(): Promise<FakeComfyUi> {
  const state = { polls: 0 }
  const fake: FakeComfyUi = { url: '', calls: [], graphs: [], slow: 0, pulid: false, music: false, close: () => Promise.resolve() }
  const server: Server = createServer((request, response) => {
    void (async () => {
      const path = request.url ?? ''
      const raw = await read(request)
      const isJson = (request.headers['content-type'] ?? '').includes('json')
      const body = isJson && raw.length > 0 ? JSON.parse(raw.toString('utf8')) as unknown : undefined
      fake.calls.push({ method: request.method ?? '', path, ...body === undefined ? {} : { body }, ...raw.length > 0 && !isJson ? { form: raw.toString('latin1').replace(/[^\x20-\x7e]+/g, ' ').slice(0, 400) } : {} })
      const json = (value: unknown, status = 200): void => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(value)) }
      if (path === '/object_info') {
        if (!fake.pulid && !fake.music) return response.end(INFO)
        const info = JSON.parse(INFO) as Record<string, { input: { required: Record<string, [string[]]> } }>
        if (fake.music) {
          info['UNETLoader']!.input.required['unet_name']![0].push('acestep_v1.5_turbo.safetensors')
          info['VAELoader']!.input.required['vae_name']![0].push('ace_1.5_vae.safetensors')
        }
        return response.end(JSON.stringify({ ...info, ...fake.pulid ? PULID : {}, ...fake.music ? ACE : {} }))
      }
      if (path === '/system_stats') return json({ devices: [{ name: 'cuda:0', vram_total: 100, vram_free: 40 }, { name: 'cuda:1', vram_total: 100, vram_free: 100 }] })
      if (path === '/queue' && request.method === 'GET') return json({ queue_running: state.polls > 0 ? [[1]] : [], queue_pending: [] })
      if (path === '/queue') return json({})
      if (path === '/interrupt' || path === '/free') return json({})
      if (path === '/upload/image') return json({ name: `uploaded-${fake.calls.filter(call => call.path === '/upload/image').length}.png`, subfolder: '', type: 'input' })
      if (path === '/prompt') {
        if (fake.refuse !== undefined) return json({ error: { type: 'prompt_outputs_failed_validation', message: fake.refuse.message }, node_errors: { [fake.refuse.node]: { class_type: fake.refuse.class_type, errors: [{ message: 'Value not in list', details: fake.refuse.detail }] } } }, 400)
        const graph = (body as { prompt: FakeComfyUi['graphs'][number] }).prompt
        fake.graphs.push(graph)
        state.polls = 0
        return json({ prompt_id: `run-${fake.graphs.length}`, number: fake.graphs.length, node_errors: {} })
      }
      if (path.startsWith('/history/')) {
        const id = decodeURIComponent(path.slice('/history/'.length))
        state.polls += 1
        if (state.polls <= fake.slow) return json({})
        const graph = fake.graphs[Number(id.slice('run-'.length)) - 1]!
        const output = Object.entries(graph).find(([, node]) => node.class_type === 'PreviewImage' || node.class_type === 'SaveImage')?.[0] ?? '9'
        if (fake.fail !== undefined) return json({ [id]: { outputs: {}, status: { status_str: 'error', completed: false, messages: [['execution_error', { node_type: fake.fail.node_type, exception_message: fake.fail.exception_message }]] } } })
        const sound = Object.entries(graph).find(([, node]) => node.class_type === 'SaveAudioMP3')?.[0]
        if (sound !== undefined) return json({ [id]: { outputs: { [sound]: { audio: [{ filename: `${id}.mp3`, subfolder: '', type: 'output' }] } }, status: { status_str: 'success', completed: true, messages: [] } } })
        return json({ [id]: { outputs: { [output]: { images: [{ filename: `${id}.png`, subfolder: '', type: 'temp' }] } }, status: { status_str: 'success', completed: true, messages: [] } } })
      }
      if (path.startsWith('/view') && path.includes('.mp3')) { response.writeHead(200, { 'content-type': 'audio/mpeg' }); return response.end(MP3) }
      if (path.startsWith('/view')) { response.writeHead(200, { 'content-type': 'image/png' }); return response.end(PNG) }
      response.writeHead(404); response.end()
    })().catch((error: unknown) => { response.writeHead(500); response.end(String(error)) })
  })
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve) })
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  fake.close = () => new Promise(resolve => { server.close(() => { resolve() }); server.closeAllConnections() })
  return fake
}
