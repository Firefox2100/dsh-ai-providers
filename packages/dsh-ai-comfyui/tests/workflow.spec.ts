import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { builtinWorkflow, BUILTIN_WORKFLOWS, resolveBuiltin, workflowForModel } from '../src/builtin.ts'
import { fillWorkflow, graphProblems, outputNodes, paramProblems, parseWorkflow, referencesOf, slotsOf, WORKFLOW_FORMAT, type ObjectInfo } from '../src/workflow.ts'

const info = JSON.parse(readFileSync(new URL('./fixtures/object_info.json', import.meta.url), 'utf8')) as ObjectInfo
const document = (graph: object, params: object = {}) => ({ format: WORKFLOW_FORMAT, name: 'mine', params, graph })

describe('reading a workflow document', () => {
  it('accepts a graph with parameters and reads the slots in the order they first appear', () => {
    const parsed = parseWorkflow(document({ 1: { class_type: 'CLIPTextEncode', inputs: { text: 'a ${prompt} by ${artist}', clip: ['2', 0] } }, 2: { class_type: 'LoadImage', inputs: { image: '${ref.0}' } } }, { artist: { type: 'string', default: 'someone' } }))
    expect(slotsOf(parsed)).toEqual(['prompt', 'artist', 'ref.0'])
    expect(referencesOf(parsed)).toEqual([0])
  })

  it('names every problem, not the first', () => {
    expect(() => parseWorkflow({ format: 'x', name: ' ', graph: {}, params: { prompt: { type: 'string', default: '' }, steps: { type: 'weird' } } })).toThrow(/format must be.*name must be text.*graph must hold at least one node.*"prompt" is not a name.*"steps" needs a type/)
    expect(() => parseWorkflow(document({ 1: { class_type: 'X' } }))).toThrow(/graph node 1 needs a class_type and inputs/)
    expect(() => parseWorkflow(document({ 1: { class_type: 'X', inputs: {} } }, { model: { type: 'choice', default: null } }))).toThrow(/is a choice and needs options/)
  })
})

describe('filling a workflow', () => {
  const parsed = parseWorkflow(document({ 1: { class_type: 'KSampler', inputs: { seed: '${seed}', note: 'seed ${seed}, ${prompt}', model: ['9', 0] } } }))

  it('gives a placeholder that stands alone the value as it is, and writes it out when it is among text', () => {
    const graph = fillWorkflow(parsed, { seed: 7, prompt: 'a fox' })
    expect(graph['1']!.inputs).toEqual({ seed: 7, note: 'seed 7, a fox', model: ['9', 0] })
  })

  it('refuses a slot that has no value, so a request never reaches the server half filled', () => {
    expect(() => fillWorkflow(parsed, { seed: 7 })).toThrow(/no value for: prompt/)
  })
})

describe('checking a graph against what the server has', () => {
  const ok = { 1: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'SD1.5/DreamShaper-8.safetensors' } }, 2: { class_type: 'CLIPTextEncode', inputs: { clip: ['1', 1], text: 'x' } } }

  it('finds nothing wrong with a graph the server can run', () => {
    expect(graphProblems(ok, info)).toEqual([])
  })

  it('says what is wrong with the installed names: a class that is not there, a missing input, a model that is not installed, a link to nothing', () => {
    expect(graphProblems({ 1: { class_type: 'NoSuchNode', inputs: {} } }, info)[0]).toMatch(/no node class "NoSuchNode"/)
    expect(graphProblems({ 2: { class_type: 'CLIPTextEncode', inputs: { text: 'x' } } }, info)[0]).toMatch(/required input "clip" is missing/)
    expect(graphProblems({ 1: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'nope.safetensors' } } }, info)[0]).toMatch(/ckpt_name "nope.safetensors" is not installed.*SD1.5\/ChilloutMix/)
    expect(graphProblems({ 2: { class_type: 'CLIPTextEncode', inputs: { clip: ['7', 0], text: 'x' } } }, info)[0]).toMatch(/links to node 7, which is not in the graph/)
    expect(graphProblems({ 1: ok[1], 2: { class_type: 'CLIPTextEncode', inputs: { clip: ['1', 5], text: 'x' } } }, info)[0]).toMatch(/links to output 5 of node 1, which has 3/)
  })

  it('does not hold an uploaded picture to the list of files already in the input folder', () => {
    expect(graphProblems({ 1: { class_type: 'LoadImage', inputs: { image: 'just-uploaded.png' } } }, info)).toEqual([])
  })

  it('knows the nodes that end the graph', () => {
    expect(outputNodes({ 1: { class_type: 'PreviewImage', inputs: {} }, 2: { class_type: 'KSampler', inputs: {} }, 10: { class_type: 'SaveImage', inputs: {} } }, info)).toEqual(['1', '10'])
  })
})

describe('the values a request may set', () => {
  const parsed = parseWorkflow(document({ 1: { class_type: 'KSampler', inputs: {} } }, { steps: { type: 'integer', default: 8, min: 1, max: 50 }, unet: { type: 'choice', default: null, options: { node: 'UNETLoader', input: 'unet_name' } } }))

  it('refuses a name the workflow does not declare, a wrong type, a value out of bounds and a model that is not installed', () => {
    expect(paramProblems(parsed, { steps: 20 }, info)).toEqual([])
    expect(paramProblems(parsed, { nope: 1 })[0]).toMatch(/"nope" is not a parameter of workflow "mine" \(it has: steps, unet\)/)
    expect(paramProblems(parsed, { steps: 'many' })[0]).toMatch(/"steps" must be a whole number/)
    expect(paramProblems(parsed, { steps: 99 })[0]).toMatch(/"steps" must be 1 to 50/)
    expect(paramProblems(parsed, { unet: 'missing.safetensors' }, info)[0]).toMatch(/"unet": "missing.safetensors" is not installed on the server/)
  })
})

describe('the built-in workflows', () => {
  for (const name of BUILTIN_WORKFLOWS) {
    it(`${name} fills and runs on the recorded server without a problem`, () => {
      const document_ = builtinWorkflow(name)
      const values: Record<string, unknown> = { ...Object.fromEntries(Object.entries(document_.params).flatMap(([key, param]) => (param.default === null ? [] : [[key, param.default]]))), ...resolveBuiltin(document_, info, ''), prompt: 'a lighthouse', negative: 'blurry', seed: 1, width: 512, height: 512 }
      expect(paramProblems(document_, Object.fromEntries(Object.entries(values).filter(([key]) => key in document_.params)), info)).toEqual([])
      expect(graphProblems(fillWorkflow(document_, values), info)).toEqual([])
    })
  }

  it('tell their family from the model file name, and pick what is installed for the rest', () => {
    expect(workflowForModel('Z-Image/SwarmUI_Z-Image-Turbo-FP8Mix.safetensors')).toBe('z-image')
    expect(workflowForModel('anima/anima-turbo-v10.safetensors')).toBe('anima')
    expect(workflowForModel('SD1.5/DreamShaper-8.safetensors', info)).toBe('checkpoint')
    expect(resolveBuiltin(builtinWorkflow('anima'), info, 'anima/anima-turbo-v10.safetensors')).toMatchObject({ unet: 'anima/anima-turbo-v10.safetensors', clip: 'anima_baseV10_txt.safetensors', vae: 'anima/qwen_image_vae.safetensors', steps: 8, cfg: 1 })
    expect(resolveBuiltin(builtinWorkflow('anima'), info, 'anima/anima-base-v10.safetensors')).toMatchObject({ steps: 30, cfg: 4 })
    expect(resolveBuiltin(builtinWorkflow('z-image'), info, '')).toMatchObject({ unet: 'Z-Image/SwarmUI_Z-Image-Turbo-FP8Mix.safetensors', clip: 'qwen_3_4b.safetensors', vae: 'Flux/ae.safetensors' })
    expect(() => builtinWorkflow('nope')).toThrow(/no built-in workflow/)
  })
})
