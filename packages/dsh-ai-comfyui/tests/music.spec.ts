import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ComfyUiClient, resolveConnection } from '../src/client.ts'
import { isLocalAddress, ComfyUiMusicService } from '../src/music.ts'
import { WORKFLOW_FORMAT } from '../src/workflow.ts'
import { fakeComfyUi, type FakeComfyUi } from './fake-server.ts'

let fake: FakeComfyUi
beforeEach(async () => { fake = await fakeComfyUi(); fake.music = true })
afterEach(async () => { await fake.close() })

const field = <T>(value: T) => ({ get: () => value })
const setup = (overrides: Record<string, unknown> = {}, baseUrl?: string) => {
  const config = {
    connections: field([{ id: 'comfyui', name: 'ComfyUI', baseUrl: fake.url, apiKeyRef: '' }]), musicConnection: field('comfyui'), musicModel: field(''), musicWorkflow: field('ace-step'), musicWorkflowFile: field(''),
    musicParams: field({}), freeAfter: field('never'), timeoutMs: field(5000), pollMs: field(1), ...overrides,
  } as never
  const client = new ComfyUiClient({ connection: () => resolveConnection(config, 'comfyui'), credentials: () => undefined })
  return new ComfyUiMusicService({ config, client: () => client, baseUrl: () => baseUrl ?? fake.url })
}
const node = (name: string) => Object.values(fake.graphs[0]!).find(entry => entry.class_type === name)!.inputs

describe('ComfyUI music generation', () => {
  it('fills the built-in workflow with the style, the length and an instrumental marker, and hands back the audio with its seed', async () => {
    const result = await setup().generate('warm acoustic folk, lute, slow', { seconds: 45, seed: 7, bpm: 70, key: 'D major' })
    expect(result.track).toMatchObject({ mediaType: 'audio/mpeg', seconds: 45, seed: 7 })
    expect(result.track.data.size).toBeGreaterThan(0)
    expect(result.model).toBe('acestep_v1.5_turbo.safetensors')
    expect(node('TextEncodeAceStepAudio1.5')).toMatchObject({ tags: 'warm acoustic folk, lute, slow', lyrics: '[Instrumental]', seed: 7, bpm: 70, keyscale: 'D major', duration: 45, generate_audio_codes: true })
    expect(node('EmptyAceStep1.5LatentAudio')).toMatchObject({ seconds: 45 })
    expect(node('DualCLIPLoader')).toMatchObject({ clip_name1: 'qwen_0.6b_ace15.safetensors', clip_name2: 'qwen_4b_ace15.safetensors', type: 'ace' })
    expect(node('VAELoader')).toMatchObject({ vae_name: 'ace_1.5_vae.safetensors' })
  })

  it('takes the lyrics it is given, and the language stage can be switched off by a parameter', async () => {
    await setup({ musicParams: field({ audioCodes: false }) }).generate('pop ballad', { lyrics: 'la la la' })
    expect(node('TextEncodeAceStepAudio1.5')).toMatchObject({ lyrics: 'la la la', generate_audio_codes: false })
  })

  it('refuses a length outside what the model makes and a tempo that is not one, before asking the server', async () => {
    const service = setup()
    await expect(service.generate('x', { seconds: 5 })).rejects.toThrow(/seconds must be 10 to 240/)
    await expect(service.generate('x', { bpm: 3 })).rejects.toThrow(/bpm must be/)
    await expect(service.generate('  ')).rejects.toThrow(/empty/)
    expect(fake.graphs).toHaveLength(0)
  })

  it('says what it is told about the server in its capabilities: a machine of the network is not remote, a cloud address is', () => {
    expect(setup().capabilities()).toMatchObject({ lyrics: true, seed: true, tempo: true, key: true, remote: false, seconds: { min: 10, max: 240 } })
    expect(setup({}, 'https://comfy.example.com').capabilities().remote).toBe(true)
    expect(['http://localhost:8188', 'http://127.0.0.1:1', 'http://192.168.1.9', 'http://172.20.0.3', 'http://10.0.0.2', 'http://100.86.189.45:9', 'http://box.local'].every(isLocalAddress)).toBe(true)
    expect(isLocalAddress('https://api.example.com')).toBe(false)
  })

  it('reports the server\'s own failure and a missing model file, and takes a failed run out of the queue', async () => {
    fake.fail = { node_type: 'TextEncodeAceStepAudio1.5', exception_message: 'out of memory' }
    await expect(setup().generate('x')).rejects.toThrow(/could not make the music: TextEncodeAceStepAudio1.5 failed: out of memory/)
    expect(fake.calls.some(call => call.path === '/queue' && call.method === 'POST')).toBe(true)
    delete fake.fail
    await expect(setup({ musicModel: field('nope.safetensors') }).generate('x')).rejects.toThrow(/not installed/)
  })

  it('stops at its timeout and when it is cancelled', async () => {
    fake.slow = 1_000_000
    await expect(setup({ timeoutMs: field(30) }).generate('x')).rejects.toThrow(/did not finish the music within 30 ms/)
    const controller = new AbortController()
    const pending = setup().generate('x', { signal: controller.signal })
    setTimeout(() => { controller.abort() }, 20)
    await expect(pending).rejects.toMatchObject({ code: 'cancelled' })
  })

  it('frees the server\'s memory after the piece when asked to', async () => {
    await setup({ freeAfter: field('each') }).generate('x')
    expect(fake.calls.some(call => call.path === '/free')).toBe(true)
  })

  it('runs a custom workflow document that has the slots it needs', async () => {
    const document = { format: WORKFLOW_FORMAT, name: 'mine', params: {}, graph: { 1: { class_type: 'TextEncodeAceStepAudio1.5', inputs: { tags: '${prompt}', lyrics: '${lyrics}', seed: '${seed}', bpm: '${bpm}', keyscale: '${keyscale}', duration: '${seconds}', timesignature: '4', language: 'en', generate_audio_codes: false, cfg_scale: 2, temperature: 0.8, top_p: 0.9, top_k: 0, min_p: 0 } }, 2: { class_type: 'SaveAudioMP3', inputs: { audio: ['1', 0], filename_prefix: 'x', quality: 'V0' } } } }
    const service = setup({ musicWorkflow: field('custom'), musicWorkflowFile: field('mine.json') })
    ;(service as unknown as { deps: { read: unknown } }).deps.read = () => ({ text: JSON.stringify(document), version: '1' })
    expect(service.capabilities()).toMatchObject({ lyrics: true, tempo: true })
    await expect(service.generate('x')).rejects.toThrow(/required input "clip" is missing/)
  })
})
