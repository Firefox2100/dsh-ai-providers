import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ComfyUiClient, resolveConnection } from '../src/client.ts'
import { ComfyUiModelControl } from '../src/control.ts'
import { ComfyUiImageService, type ComfyUiImageDeps } from '../src/image.ts'
import { WORKFLOW_FORMAT } from '../src/workflow.ts'
import { fakeComfyUi, type FakeComfyUi } from './fake-server.ts'

let fake: FakeComfyUi
beforeEach(async () => { fake = await fakeComfyUi() })
afterEach(async () => { await fake.close() })

const field = <T>(value: T) => ({ get: () => value })
const setup = (overrides: Record<string, unknown> = {}, deps: Partial<ComfyUiImageDeps> = {}) => {
  const config = {
    connections: field([{ id: 'comfyui', name: 'ComfyUI', baseUrl: fake.url, apiKeyRef: '' }]), imageConnection: field('comfyui'), imageModel: field('anima/anima-turbo-v10.safetensors'),
    imageWorkflow: field('auto'), imageWorkflowFile: field(''), imageSize: field('768x512'), imageParams: field({}), freeAfter: field('never'), timeoutMs: field(5000), pollMs: field(1), ...overrides,
  } as never
  const client = new ComfyUiClient({ connection: () => resolveConnection(config, 'comfyui'), credentials: () => undefined })
  return { service: new ComfyUiImageService({ config, client: () => client, ...deps }), client }
}
const KSAMPLER = (graph: Record<string, { class_type: string; inputs: Record<string, unknown> }>) => Object.values(graph).find(node => node.class_type === 'KSampler')!.inputs

describe('ComfyUI image generation', () => {
  it('fills the built-in workflow its model file belongs to with the request and hands back the picture with the seed it used', async () => {
    const { service } = setup()
    const result = await service.generate('a lighthouse in fog', { negativePrompt: 'blurry', seed: 41, size: '640x384' })
    expect(result.images).toHaveLength(1)
    expect(result.images[0]).toMatchObject({ mediaType: 'image/png', seed: 41 })
    expect(result.model).toBe('anima/anima-turbo-v10.safetensors')
    const graph = fake.graphs[0]!
    expect(KSAMPLER(graph)).toMatchObject({ seed: 41, steps: 8, cfg: 1, sampler_name: 'euler', scheduler: 'simple' })
    expect(Object.values(graph).find(node => node.class_type === 'EmptyLatentImage')!.inputs).toMatchObject({ width: 640, height: 384 })
    expect(Object.values(graph).filter(node => node.class_type === 'CLIPTextEncode').map(node => node.inputs['text'])).toEqual(['a lighthouse in fog', 'blurry'])
  })

  it('chooses the seed itself when none is given, and reports it, one for each picture of several', async () => {
    const { service } = setup({}, { random: (() => { let n = 0; return () => (n += 1) / 10 })() })
    const result = await service.generate('a fox', { count: 2 })
    expect(result.images.map(image => image.seed)).toEqual([Math.floor(0.1 * 2 ** 32), Math.floor(0.2 * 2 ** 32)])
    expect(fake.graphs).toHaveLength(2)
  })

  it('takes the parameters of the workflow from the profile, then from the request, and refuses ones it does not have', async () => {
    const { service } = setup({ imageParams: field({ sampler: 'dpmpp_2m', steps: 12 }) })
    await service.generate('a fox', { extra: { steps: 6, scheduler: 'karras' } })
    expect(KSAMPLER(fake.graphs[0]!)).toMatchObject({ steps: 6, sampler_name: 'dpmpp_2m', scheduler: 'karras' })
    await expect(service.generate('a fox', { extra: { lora: 'x' } })).rejects.toMatchObject({ code: 'invalid-input', message: expect.stringContaining('"lora" is not a parameter') })
    await expect(service.generate('a fox', { extra: { cfg: 99 } })).rejects.toMatchObject({ code: 'invalid-input' })
    expect(fake.graphs).toHaveLength(1)
  })

  it('says what it does with the options, by the workflow in use', () => {
    expect(setup().service.capabilities()).toEqual({ negativePrompt: true, seed: true, size: true, steps: true, references: 'none', maxCount: 4, formats: ['image/png'] })
    expect(setup({ imageModel: field('Z-Image/SwarmUI_Z-Image-Turbo-FP8Mix.safetensors') }).service.capabilities().negativePrompt).toBe(false)
  })

  it('runs a workflow the request brings, uploads the references it asks for, and refuses what the server cannot run', async () => {
    const { service } = setup()
    const workflow = { format: WORKFLOW_FORMAT, name: 'edit', params: {}, graph: {
      1: { class_type: 'LoadImage', inputs: { image: '${ref.0}' } },
      2: { class_type: 'PreviewImage', inputs: { images: ['1', 0] } },
    } }
    expect(setup().service.capabilities().references).toBe('none')
    const result = await service.generate('make it night', { references: [{ data: new Blob([new Uint8Array([1, 2, 3])]) }, { data: new Blob([new Uint8Array([4])]) }], extra: { workflow } })
    expect(result.model).toBe('edit')
    expect(fake.calls.filter(call => call.path === '/upload/image')).toHaveLength(1)
    expect(fake.graphs[0]!['1']!.inputs['image']).toBe('uploaded-1.png')
    const broken = { ...workflow, graph: { 1: { class_type: 'NoSuchNode', inputs: {} }, 2: workflow.graph[2] } }
    await expect(service.generate('x', { extra: { workflow: broken } })).rejects.toMatchObject({ code: 'invalid-input', message: expect.stringContaining('no node class "NoSuchNode"') })
  })

  it('reads a custom workflow from the file the profile names, again when the file changes', async () => {
    let version = '1'
    let name = 'first'
    const read = () => ({ text: JSON.stringify({ format: WORKFLOW_FORMAT, name, params: {}, graph: { 1: { class_type: 'LoadImage', inputs: { image: 'x.png' } }, 2: { class_type: 'PreviewImage', inputs: { images: ['1', 0] } } } }), version })
    const { service } = setup({ imageWorkflow: field('custom'), imageWorkflowFile: field('/flows/mine.json') }, { read })
    expect((await service.generate('x')).model).toBe('first')
    name = 'second'
    expect((await service.generate('x')).model).toBe('first')
    version = '2'
    expect((await service.generate('x')).model).toBe('second')
    expect(() => setup({ imageWorkflow: field('custom'), imageWorkflowFile: field('') }).service.configured()).toThrow(/no workflow file is set/)
  })

  it('carries the server\'s own reasons when it refuses the graph or the run fails', async () => {
    const { service } = setup()
    fake.refuse = { message: 'Prompt outputs failed validation', node: '7', class_type: 'KSampler', detail: 'sampler_name: nope not in list' }
    await expect(service.generate('x')).rejects.toMatchObject({ code: 'invalid-input', message: expect.stringMatching(/Prompt outputs failed validation; node 7 \(KSampler\): Value not in list: sampler_name: nope not in list/) })
    delete fake.refuse
    fake.fail = { node_type: 'KSampler', exception_message: 'CUDA out of memory' }
    await expect(service.generate('x')).rejects.toMatchObject({ code: 'unavailable', message: expect.stringContaining('KSampler failed: CUDA out of memory') })
  })

  it('waits for a run that is not done yet, and takes the run out of the queue when it is cancelled or runs out of time', async () => {
    fake.slow = 3
    const { service } = setup()
    expect((await service.generate('x')).images).toHaveLength(1)
    fake.slow = 1000
    const controller = new AbortController()
    const pending = service.generate('x', { signal: controller.signal })
    await new Promise(resolve => setTimeout(resolve, 30))
    controller.abort()
    await expect(pending).rejects.toMatchObject({ code: 'cancelled' })
    expect(fake.calls.some(call => call.path === '/interrupt')).toBe(true)
    let clock = 0
    const late = setup({ timeoutMs: field(100) }, { now: () => (clock += 60) })
    await expect(late.service.generate('x')).rejects.toMatchObject({ code: 'unavailable', message: expect.stringContaining('within 100 ms') })
  })

  it('asks the server to free its models after each picture when the profile says so', async () => {
    await setup({ freeAfter: field('each') }).service.generate('x')
    expect(fake.calls.filter(call => call.path === '/free').map(call => call.body)).toEqual([{ unload_models: true, free_memory: true }])
  })

  it('refuses an empty prompt, an odd size and a count the service does not make', async () => {
    const { service } = setup()
    await expect(service.generate(' ')).rejects.toMatchObject({ code: 'invalid-input' })
    await expect(service.generate('x', { size: 'big' })).rejects.toMatchObject({ code: 'invalid-input' })
    await expect(service.generate('x', { count: 5 })).rejects.toMatchObject({ code: 'invalid-input' })
  })
})

describe('the model control', () => {
  it('reports whether the server is working and how much memory it holds, and frees it on request', async () => {
    const { client } = setup()
    const control = new ComfyUiModelControl(() => client)
    expect(control.operations).toEqual(['status', 'unload'])
    expect(await control.status('comfyui', 'any')).toEqual({ state: 'ready', memoryBytes: 60 })
    await control.unload('comfyui', 'any')
    expect(fake.calls.at(-1)).toMatchObject({ path: '/free', body: { unload_models: true, free_memory: true } })
  })

  it('says the server is unreachable instead of ready', async () => {
    const { client } = setup({ connections: field([{ id: 'comfyui', name: 'ComfyUI', baseUrl: 'http://127.0.0.1:1', apiKeyRef: '' }]) })
    await expect(new ComfyUiModelControl(() => client).status('comfyui', 'any')).rejects.toMatchObject({ code: 'unavailable' })
  })
})
