import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ComfyUiClient, resolveConnection } from '../src/client.ts'
import { ComfyUiImageService } from '../src/image.ts'
import { ComfyUiMusicService } from '../src/music.ts'

/**
 * Against a real server, once, by hand:
 *   COMFYUI_URL=http://127.0.0.1:8188 COMFYUI_MODELS='anima/anima-turbo-v10.safetensors,Z-Image/Z-Image-Turbo.safetensors' COMFYUI_OUT=/tmp/pictures npx vitest run tests/live.spec.ts
 * Each model file is drawn with the built-in workflow it belongs to and the picture is kept in COMFYUI_OUT.
 */
const url = process.env['COMFYUI_URL']
const models = (process.env['COMFYUI_MODELS'] ?? '').split(',').map(model => model.trim()).filter(model => model !== '')
const out = process.env['COMFYUI_OUT']
const field = <T>(value: T) => ({ get: () => value })

describe.skipIf(url === undefined || models.length === 0)('a real ComfyUI server', () => {
  for (const model of models) {
    it(`draws with ${model}`, async () => {
      const config = {
        connections: field([{ id: 'c', name: 'ComfyUI', baseUrl: url!, apiKeyRef: '' }]), imageConnection: field('c'), imageModel: field(model), imageWorkflow: field('auto'), imageWorkflowFile: field(''),
        imageSize: field('768x768'), imageParams: field({}), freeAfter: field('never'), timeoutMs: field(600_000), pollMs: field(500),
      } as never
      const client = new ComfyUiClient({ connection: () => resolveConnection(config, 'c'), credentials: () => undefined, timeoutMs: () => 600_000 })
      const service = new ComfyUiImageService({ config, client: () => client })
      const began = Date.now()
      const result = await service.generate('A slight woman with long black hair and grey eyes, in a rain-wet harbor at dusk, a brass lantern in her hand, detailed illustration', { negativePrompt: 'blurry, extra fingers', seed: 7 })
      const seconds = Math.round((Date.now() - began) / 1000)
      expect(result.images[0]?.data.size).toBeGreaterThan(1000)
      expect(result.images[0]?.seed).toBe(7)
      if (out !== undefined) { mkdirSync(out, { recursive: true }); writeFileSync(join(out, `${model.replace(/[^a-z0-9]+/gi, '_')}.png`), Buffer.from(await result.images[0]!.data.arrayBuffer())) }
      console.log(`${model}: ${seconds}s, ${result.images[0]!.data.size} bytes, workflow ${service.configured().name}`)
    }, 900_000)
  }
})

/** The same, for music: COMFYUI_URL and COMFYUI_MUSIC=1 draw one piece with the built-in ACE-Step workflow and keep it in COMFYUI_OUT. */
describe.skipIf(url === undefined || process.env['COMFYUI_MUSIC'] === undefined)('a real ComfyUI server, music', () => {
  it('makes a piece of music', async () => {
    const config = {
      connections: field([{ id: 'c', name: 'ComfyUI', baseUrl: url!, apiKeyRef: '' }]), musicConnection: field('c'), musicModel: field(''), musicWorkflow: field('ace-step'), musicWorkflowFile: field(''),
      musicParams: field({}), freeAfter: field('each'), timeoutMs: field(600_000), pollMs: field(500),
    } as never
    const client = new ComfyUiClient({ connection: () => resolveConnection(config, 'c'), credentials: () => undefined, timeoutMs: () => 600_000 })
    const service = new ComfyUiMusicService({ config, client: () => client, baseUrl: () => url! })
    const began = Date.now()
    const result = await service.generate('warm acoustic folk, soft lute and fiddle, cozy tavern, slow', { seconds: 20, seed: 7, bpm: 70, key: 'D major' })
    const seconds = Math.round((Date.now() - began) / 1000)
    expect(result.track.data.size).toBeGreaterThan(10_000)
    expect(result.track.mediaType).toBe('audio/mpeg')
    if (out !== undefined) { mkdirSync(out, { recursive: true }); writeFileSync(join(out, 'music.mp3'), Buffer.from(await result.track.data.arrayBuffer())) }
    console.log(`music: ${seconds}s, ${result.track.data.size} bytes, model ${result.model}`)
  }, 900_000)
})
