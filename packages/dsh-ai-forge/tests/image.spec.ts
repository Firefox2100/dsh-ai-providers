import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AiError } from '@dsh-ai-providers/core'
import { Config, ForgeClient, ForgeImageService, ForgeModelControl, resolveConnection } from '../src/index.ts'
import { fakeForge, PNG, type FakeForge } from './fake-server.ts'

let server: FakeForge
beforeEach(async () => { server = await fakeForge() })
afterEach(async () => { await server.close() })

function setup(overrides: Record<string, unknown> = {}) {
  const config = Config({ connections: [{ id: 'forge', name: 'Forge', baseUrl: server.url, apiKeyRef: '' }], ...overrides }) as unknown as Config
  const client = new ForgeClient({ connection: () => resolveConnection(config, config.imageConnection.get()), credentials: () => undefined, timeoutMs: () => config.timeoutMs.get() })
  return { config, client, service: new ForgeImageService({ config, client: () => client }) }
}
const drawn = () => server.calls.filter(call => call.path.endsWith('2img'))

describe('pictures from Forge', () => {
  it('says what it takes: a negative prompt, size, steps, seed, four pictures and changes with a mask, and no workflows', async () => {
    const { service } = setup()
    expect(service.capabilities()).toMatchObject({ negativePrompt: true, seed: true, size: true, steps: true, references: 'none', maxCount: 4, edit: 'inpaint' })
    expect(service.capabilities().workflows).toBeUndefined()
    expect((await service.checkWorkflow({})).problems[0]).toMatch(/does not take workflows/)
  })

  it('draws from text with the request\'s inputs, the profile\'s checkpoint as the server titles it, and the seeds it used', async () => {
    const { service } = setup({ imageModel: 'realistic', sampler: 'Euler a', cfgScale: 5 })
    const result = await service.generate('a lighthouse at dusk', { negativePrompt: 'text', size: '832x1216', steps: 20, seed: 7, count: 2, extra: { scheduler: 'Karras' } })
    expect(drawn()[0]).toMatchObject({ path: '/sdapi/v1/txt2img', body: { prompt: 'a lighthouse at dusk', negative_prompt: 'text', width: 832, height: 1216, steps: 20, seed: 7, batch_size: 2, sampler_name: 'Euler a', scheduler: 'Karras', cfg_scale: 5, override_settings: { sd_model_checkpoint: 'realistic.safetensors [abc123]' } } })
    expect(result.images.map(image => image.seed)).toEqual([7, 8])
    expect(Buffer.from(await result.images[0]!.data.arrayBuffer())).toEqual(PNG)
    expect(result.model).toBe('realistic.safetensors [abc123]')
  })

  it('keeps the server\'s own checkpoint when the profile names none, and refuses one the server does not have', async () => {
    await setup().service.generate('a cat')
    expect(drawn()[0]?.body).not.toHaveProperty('override_settings')
    await expect(setup({ imageModel: 'missing' }).service.generate('a cat')).rejects.toThrow(/no checkpoint "missing".*realistic\.safetensors/)
  })

  it('renders a second, larger pass when asked for more detail', async () => {
    await setup({ hiresScale: 2, hiresDenoise: 0.3 }).service.generate('a cat', { highRes: true })
    expect(drawn()[0]?.body).toMatchObject({ enable_hr: true, hr_scale: 2, denoising_strength: 0.3 })
  })

  it('changes a picture over itself, whole or where the mask is white, at the strength asked', async () => {
    const { service } = setup()
    const image = new Blob([PNG], { type: 'image/png' })
    await service.generate('the same room, at night', { edit: { image, strength: 0.4 } })
    expect(drawn()[0]).toMatchObject({ path: '/sdapi/v1/img2img', body: { init_images: [PNG.toString('base64')], denoising_strength: 0.4 } })
    expect(drawn()[0]?.body).not.toHaveProperty('mask')
    await service.generate('a red door', { edit: { image, mask: image } })
    expect(drawn()[1]?.body).toMatchObject({ mask: PNG.toString('base64'), denoising_strength: 0.6, inpainting_fill: 1 })
  })

  it('refuses what it cannot do, before asking the server', async () => {
    const { service } = setup()
    await expect(service.generate('a cat', { extra: { workflow: {} } })).rejects.toThrow(/draws without workflows/)
    await expect(service.generate('a cat', { extra: { cfg_scale: 99 } })).rejects.toThrow(/cfg_scale/)
    await expect(service.generate('a cat', { regions: [{ prompt: 'x', x: 0, y: 0, width: 1, height: 1 }] })).rejects.toThrow(/parts of a picture/)
    await expect(service.generate('a cat', { size: 'big' })).rejects.toThrow(/WIDTHxHEIGHT/)
    await expect(service.generate('a cat', { count: 5 })).rejects.toThrow(/count/)
    await expect(service.generate(' ')).rejects.toThrow(/empty/)
    await expect(service.generate('a cat', { edit: { image: new Blob([PNG]), strength: 0 } })).rejects.toThrow(/strength/)
    expect(drawn()).toEqual([])
  })

  it('passes on the server\'s reason for a refusal, and unloads after each picture when told to', async () => {
    server.refuse = 'sampler not found'
    await expect(setup().service.generate('a cat')).rejects.toMatchObject({ code: 'invalid-input', message: expect.stringMatching(/sampler not found/) })
    await setup({ freeAfter: 'each' }).service.generate('a cat')
    expect(server.calls.at(-1)?.path).toBe('/sdapi/v1/unload-checkpoint')
  })

  it('stops the server\'s drawing when the caller gives up', async () => {
    server.delayMs = 300
    const abort = new AbortController()
    const waiting = setup().service.generate('a cat', { signal: abort.signal })
    setTimeout(() => { abort.abort() }, 50)
    await expect(waiting).rejects.toBeInstanceOf(AiError)
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(server.calls.some(call => call.path === '/sdapi/v1/interrupt')).toBe(true)
  })
})

describe('the model control', () => {
  it('reports the memory in use and unloads the checkpoint', async () => {
    const { client } = setup()
    const control = new ForgeModelControl(() => client)
    expect(await control.status('forge', 'x')).toEqual({ state: 'ready', memoryBytes: 90 })
    await control.unload('forge', 'x')
    expect(server.calls.at(-1)?.path).toBe('/sdapi/v1/unload-checkpoint')
  })
})
