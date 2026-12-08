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
    imageWorkflow: field('auto'), imageWorkflowFile: field(''), imageSize: field('768x512'), imageParams: field({}), freeAfter: field('never'), timeoutMs: field(5000), pollMs: field(1),
    identity: field('off'), identityWeight: field(0.8), identityMethod: field('fidelity'), identityDevice: field('CUDA'), ...overrides,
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
    expect(setup().service.capabilities()).toEqual({ negativePrompt: true, seed: true, size: true, steps: true, references: 'none', maxCount: 4, formats: ['image/png'], regions: 4, workflows: { format: WORKFLOW_FORMAT }, edit: 'inpaint' })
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

describe('parts of a picture and kept faces', () => {
  const nodes = (graph: Record<string, { class_type: string; inputs: Record<string, unknown> }>, type: string) => Object.entries(graph).filter(([, node]) => node.class_type === type)
  const PARTS = [{ prompt: '1girl, red hair', x: 0, y: 0, width: 0.55, height: 1, references: [1] }, { prompt: '1boy, grey beard', x: 0.45, y: 0, width: 0.55, height: 1, references: [0] }]

  it('gives each part its own prompt, held to its box and joined to the whole picture\'s prompt that the sampler takes', async () => {
    const { service } = setup({ imageModel: field('SDXL/Hassaku-XL-Illustrious.safetensors'), imageWorkflow: field('checkpoint') })
    await service.generate('2people, tavern', { regions: PARTS.map(({ references: _, ...part }) => part), size: '1000x500' })
    const graph = fake.graphs[0]!
    expect(nodes(graph, 'CLIPTextEncode').map(([, node]) => node.inputs['text'])).toEqual(['2people, tavern', '', '1girl, red hair', '1boy, grey beard'])
    expect(nodes(graph, 'ConditioningSetAreaPercentage').map(([, node]) => [node.inputs['x'], node.inputs['width']])).toEqual([[0, 0.55], [0.45, 0.55]])
    const [last] = nodes(graph, 'ConditioningCombine').slice(-1)
    expect(KSAMPLER(graph)['positive']).toEqual([last![0], 0])
    expect(nodes(graph, 'ApplyPulid')).toHaveLength(0)
  })

  it('refuses parts it cannot draw', async () => {
    const { service } = setup()
    await expect(service.generate('x', { regions: [{ prompt: '', x: 0, y: 0, width: 2, height: 1 }] })).rejects.toMatchObject({ code: 'invalid-input', message: expect.stringContaining('no prompt') })
    await expect(service.generate('x', { regions: [{ prompt: 'a', x: 0, y: 0, width: 1, height: 1, references: [3] }] })).rejects.toMatchObject({ message: expect.stringContaining('reference 3') })
  })

  it('keeps each part\'s face from its reference, masked to its part, when identity is on', async () => {
    fake.pulid = true
    const { service } = setup({ imageModel: field('SDXL/Hassaku-XL-Illustrious.safetensors'), imageWorkflow: field('checkpoint'), identity: field('pulid'), identityWeight: field(0.7), identityMethod: field('fidelity'), identityDevice: field('CUDA') })
    expect(service.capabilities()).toMatchObject({ references: 'reference', identity: true, regions: 4 })
    const references = [{ data: new Blob([new Uint8Array([1])]) }, { data: new Blob([new Uint8Array([2])]) }]
    await service.generate('2people', { regions: PARTS, references, size: '1000x500' })
    const graph = fake.graphs[0]!
    const applied = nodes(graph, 'ApplyPulid')
    expect(applied).toHaveLength(2)
    expect(KSAMPLER(graph)['model']).toEqual([applied[1]![0], 0])
    expect(applied.map(([, node]) => node.inputs['weight'])).toEqual([0.7, 0.7])
    const loads = applied.map(([, node]) => graph[(node.inputs['image'] as [string, number])[0]]!.inputs['image'])
    const uploads = fake.calls.filter(call => call.path === '/upload/image').map(call => call.form ?? '')
    expect(new Set(loads).size).toBe(2)
    expect(uploads).toHaveLength(2)
    const parts = nodes(graph, 'MaskComposite').map(([, node]) => [node.inputs['x'], graph[(node.inputs['source'] as [string, number])[0]]!.inputs['width']])
    expect(parts).toEqual([[0, 550], [450, 550]])
  })

  it('says so when identity is on but the server lacks what it needs', async () => {
    const { service } = setup({ imageModel: field('SDXL/Hassaku-XL-Illustrious.safetensors'), imageWorkflow: field('checkpoint'), identity: field('pulid'), identityWeight: field(0.7), identityMethod: field('fidelity'), identityDevice: field('CUDA') })
    await expect(service.generate('x', { references: [{ data: new Blob([new Uint8Array([1])]) }] })).rejects.toMatchObject({ code: 'not-configured', message: expect.stringContaining('PuLID') })
  })
})

const EXPORT = {
  3: { class_type: 'KSampler', inputs: { model: ['4', 0], positive: ['6', 0], negative: ['7', 0], latent_image: ['5', 0], seed: 123, steps: 30, cfg: 6.5, sampler_name: 'euler', scheduler: 'karras', denoise: 1 } },
  4: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'SDXL/sd_xl_base_1.0.safetensors' } },
  10: { class_type: 'LoraLoader', inputs: { model: ['4', 0], clip: ['4', 1], lora_name: 'film-grain.safetensors', strength_model: 0.7, strength_clip: 0.7 } },
  5: { class_type: 'EmptyLatentImage', inputs: { width: 832, height: 1216, batch_size: 1 } },
  6: { class_type: 'CLIPTextEncode', inputs: { clip: ['10', 1], text: 'a castle at dusk' } },
  7: { class_type: 'CLIPTextEncode', inputs: { clip: ['10', 1], text: 'blurry' } },
  8: { class_type: 'VAEDecode', inputs: { samples: ['3', 0], vae: ['4', 2] } },
  9: { class_type: 'SaveImage', inputs: { images: ['8', 0], filename_prefix: 'out' } },
}

describe('workflows brought by a consumer', () => {
  it('makes an export of ComfyUI\'s editor into a document: the prompts, seed and size become slots, the files and sampler settings parameters', async () => {
    const { service } = setup()
    const check = await service.checkWorkflow(EXPORT, { name: 'castle' })
    expect(check.problems).toEqual([])
    expect(check.name).toBe('castle')
    const graph = (check.document as { graph: typeof EXPORT }).graph
    expect(graph[6].inputs.text).toBe('${prompt}')
    expect(graph[7].inputs.text).toBe('${negative}')
    expect(graph[3].inputs).toMatchObject({ seed: '${seed}', steps: '${steps}', cfg: '${cfg}', sampler_name: '${sampler}' })
    expect(graph[5].inputs).toMatchObject({ width: '${width}', height: '${height}' })
    const byName = Object.fromEntries(check.params.map(param => [param.name, param]))
    expect(byName['checkpoint']).toMatchObject({ type: 'choice', default: 'SDXL/sd_xl_base_1.0.safetensors' })
    expect(byName['checkpoint']!.choices).toContain('SDXL/sd_xl_base_1.0.safetensors')
    expect(byName['lora']).toMatchObject({ type: 'choice', default: 'film-grain.safetensors', choices: ['detail-tweaker.safetensors', 'film-grain.safetensors'] })
    expect(byName['lora_strength_model']).toMatchObject({ type: 'number', default: 0.7 })
    expect(byName['steps']).toMatchObject({ type: 'integer', default: 30 })
    expect(check.notes.join(' ')).toContain('takes the prompt')
  })

  it('refuses an export it cannot bind, a value that is not installed and a document that is not one', async () => {
    const { service } = setup()
    const twoSamplers = { ...EXPORT, 11: { ...EXPORT[3], inputs: { ...EXPORT[3].inputs } } }
    expect((await service.checkWorkflow(twoSamplers)).problems.join(' ')).toContain('2 samplers')
    expect((await service.checkWorkflow(EXPORT, { lora: 'missing.safetensors' })).problems.join(' ')).toContain('"missing.safetensors" is not installed')
    expect((await service.checkWorkflow({ format: 'other' })).problems[0]).toContain('not acceptable')
  })

  it('draws with a brought document whose model is left to the server: the profile\'s model file when it is installed there', async () => {
    const { service } = setup({ imageModel: field('SDXL/sd_xl_base_1.0.safetensors') })
    const { document } = await service.checkWorkflow(EXPORT)
    const loose = structuredClone(document) as { params: Record<string, { default: unknown }> }
    loose.params['checkpoint']!.default = null
    await service.generate('a fox', { extra: { workflow: loose, lora: 'detail-tweaker.safetensors' } })
    const graph = fake.graphs[0]!
    expect(Object.values(graph).find(node => node.class_type === 'CheckpointLoaderSimple')!.inputs['ckpt_name']).toBe('SDXL/sd_xl_base_1.0.safetensors')
    expect(Object.values(graph).find(node => node.class_type === 'LoraLoader')!.inputs).toMatchObject({ lora_name: 'detail-tweaker.safetensors', strength_model: 0.7 })
  })
})

describe('changing a picture', () => {
  const picture = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' })

  it('draws over the picture at the strength asked, from the workflow\'s own VAE, instead of an empty picture', async () => {
    const { service } = setup({ imageModel: field('SDXL/sd_xl_base_1.0.safetensors') })
    await service.generate('the same room at night', { edit: { image: picture, strength: 0.45 } })
    const graph = fake.graphs[0]!
    const sampler = KSAMPLER(graph)
    expect(sampler['denoise']).toBe(0.45)
    const encode = graph[(sampler['latent_image'] as [string, number])[0]]!
    expect(encode.class_type).toBe('VAEEncode')
    expect(graph[(encode.inputs['pixels'] as [string, number])[0]]!.inputs['image']).toBe('uploaded-1.png')
    expect(Object.values(graph).some(node => node.class_type === 'EmptyLatentImage')).toBe(false)
  })

  it('repaints only the white part of a mask, and takes its default strength when none is given', async () => {
    const { service } = setup({ imageModel: field('SDXL/sd_xl_base_1.0.safetensors') })
    await service.generate('a red scarf', { edit: { image: picture, mask: picture } })
    const graph = fake.graphs[0]!
    const sampler = KSAMPLER(graph)
    expect(sampler['denoise']).toBe(0.6)
    const noise = graph[(sampler['latent_image'] as [string, number])[0]]!
    expect(noise.class_type).toBe('SetLatentNoiseMask')
    expect(graph[(noise.inputs['mask'] as [string, number])[0]]!.inputs).toMatchObject({ image: 'uploaded-2.png', channel: 'red' })
  })

  it('refuses a strength out of range and a workflow with nowhere to put a picture', async () => {
    const { service } = setup({ imageModel: field('SDXL/sd_xl_base_1.0.safetensors') })
    await expect(service.generate('x', { edit: { image: picture, strength: 1.5 } })).rejects.toMatchObject({ code: 'invalid-input' })
    const noLatent = { format: WORKFLOW_FORMAT, name: 'fixed', params: {}, graph: { 1: { class_type: 'LoadImage', inputs: { image: 'example.png' } }, 2: { class_type: 'PreviewImage', inputs: { images: ['1', 0], prompt: '${prompt}' } } } }
    await expect(service.generate('x', { edit: { image: picture }, extra: { workflow: noLatent } })).rejects.toThrow('cannot change a picture')
    expect(fake.graphs).toHaveLength(0)
  })
})

