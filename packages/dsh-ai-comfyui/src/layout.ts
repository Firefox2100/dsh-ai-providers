import { AiError, type ImageRegion } from '@dsh-ai-providers/core'
import type { GraphNode, ObjectInfo, WorkflowDocument } from './workflow.ts'

/** The most parts one picture is split into; more makes each too narrow to draw a person in. */
export const MAX_REGIONS = 4

type Link = [string, number]
const isLink = (value: unknown): value is Link => Array.isArray(value) && value.length === 2 && typeof value[0] === 'string' && typeof value[1] === 'number'
const sameLink = (value: unknown, link: Link): boolean => isLink(value) && value[0] === link[0] && value[1] === link[1]

/** The one node that encodes the request's prompt, or nothing when the graph has none or several (a workflow this cannot change safely). */
export function promptNode(document: WorkflowDocument): string | undefined {
  const found = Object.entries(document.graph).filter(([, node]) => Object.values(node.inputs).some(value => value === '${prompt}'))
  return found.length === 1 ? found[0]![0] : undefined
}

/** The one sampler input that takes the model, for a workflow where the model can be changed before it samples. */
function modelInput(document: WorkflowDocument): { node: string; link: Link } | undefined {
  const found = Object.entries(document.graph).filter(([, node]) => /sampler/i.test(node.class_type) && isLink(node.inputs['model']))
  return found.length === 1 ? { node: found[0]![0], link: found[0]![1].inputs['model'] as Link } : undefined
}

function nextIds(graph: Record<string, GraphNode>): () => string {
  let next = Math.max(0, ...Object.keys(graph).map(Number).filter(Number.isFinite)) + 1
  return () => String(next++)
}

/** Every input in the graph that takes `from` takes `to` instead, but in the nodes named in `except`. */
function rewire(graph: Record<string, GraphNode>, from: Link, to: Link, except: ReadonlySet<string>): void {
  for (const [id, node] of Object.entries(graph)) {
    if (except.has(id)) continue
    for (const [input, value] of Object.entries(node.inputs)) if (sameLink(value, from)) node.inputs[input] = [...to]
  }
}

/**
 * The workflow with one more prompt for each part of the picture, each held to its part (`ConditioningSetAreaPercentage`, joined to the whole picture's prompt with
 * `ConditioningCombine`), so that what one person looks like stays with that person. The parts' texts and boxes are slots `region.<n>.<field>`.
 * @throws {AiError} `invalid-input` when the workflow has no single prompt to add to.
 */
export function withRegions(document: WorkflowDocument, count: number): WorkflowDocument {
  if (count === 0) return document
  const prompt = promptNode(document)
  if (prompt === undefined) throw new AiError('invalid-input', `workflow "${document.name}" cannot draw parts of a picture apart: it needs exactly one node that takes the prompt`)
  const graph = structuredClone(document.graph)
  const id = nextIds(graph)
  const base = graph[prompt]!
  const added = new Set<string>()
  let joined: Link = [prompt, 0]
  for (let index = 0; index < count; index += 1) {
    const encode = id()
    graph[encode] = { class_type: base.class_type, inputs: Object.fromEntries(Object.entries(base.inputs).map(([input, value]) => [input, value === '${prompt}' ? `\${region.${index}.prompt}` : structuredClone(value)])) }
    const area = id()
    graph[area] = { class_type: 'ConditioningSetAreaPercentage', inputs: { conditioning: [encode, 0], x: `\${region.${index}.x}`, y: `\${region.${index}.y}`, width: `\${region.${index}.width}`, height: `\${region.${index}.height}`, strength: 1 } }
    const combine = id()
    graph[combine] = { class_type: 'ConditioningCombine', inputs: { conditioning_1: joined, conditioning_2: [area, 0] } }
    added.add(encode).add(area).add(combine)
    joined = [combine, 0]
  }
  rewire(graph, [prompt, 0], joined, added)
  return { ...document, graph }
}

/** Whether the server has what keeping a face needs (the PuLID nodes) and the workflow has a model to give it to. */
export function identityProblem(document: WorkflowDocument, info: ObjectInfo): string | undefined {
  const missing = ['PulidModelLoader', 'PulidEvaClipLoader', 'PulidInsightFaceLoader', 'ApplyPulid'].filter(name => info[name] === undefined)
  if (missing.length > 0) return `the server lacks the PuLID nodes (${missing.join(', ')}); install PuLID_ComfyUI or set identity to off`
  if (modelInput(document) === undefined) return `workflow "${document.name}" has no single sampler whose model a face can be given to`
  return undefined
}

/**
 * The workflow with each person's face kept from a reference (PuLID, one `ApplyPulid` per face on the model before it samples), held to that person's part of the
 * picture by a mask when the parts are known. The reference pictures are the request's `ref.<n>` uploads; mask sizes and places are slots `face.<n>.<field>`.
 */
export function withFaces(document: WorkflowDocument, faces: readonly { reference: number; masked: boolean }[], settings: { pulidFile: string; weight: number; method: string; device: string }): WorkflowDocument {
  if (faces.length === 0) return document
  const target = modelInput(document)
  if (target === undefined) throw new AiError('invalid-input', `workflow "${document.name}" has no single sampler whose model a face can be given to`)
  const graph = structuredClone(document.graph)
  const id = nextIds(graph)
  const pulid = id(); graph[pulid] = { class_type: 'PulidModelLoader', inputs: { pulid_file: settings.pulidFile } }
  const eva = id(); graph[eva] = { class_type: 'PulidEvaClipLoader', inputs: {} }
  const analysis = id(); graph[analysis] = { class_type: 'PulidInsightFaceLoader', inputs: { provider: settings.device } }
  let model: Link = target.link
  faces.forEach((face, index) => {
    const image = id(); graph[image] = { class_type: 'LoadImage', inputs: { image: `\${ref.${face.reference}}` } }
    const inputs: Record<string, unknown> = { model, pulid: [pulid, 0], eva_clip: [eva, 0], face_analysis: [analysis, 0], image: [image, 0], method: settings.method, weight: settings.weight, start_at: 0, end_at: 1 }
    if (face.masked) {
      const empty = id(); graph[empty] = { class_type: 'SolidMask', inputs: { value: 0, width: '${width}', height: '${height}' } }
      const part = id(); graph[part] = { class_type: 'SolidMask', inputs: { value: 1, width: `\${face.${index}.width}`, height: `\${face.${index}.height}` } }
      const mask = id(); graph[mask] = { class_type: 'MaskComposite', inputs: { destination: [empty, 0], source: [part, 0], x: `\${face.${index}.x}`, y: `\${face.${index}.y}`, operation: 'add' } }
      inputs['attn_mask'] = [mask, 0]
    }
    const apply = id(); graph[apply] = { class_type: 'ApplyPulid', inputs }
    model = [apply, 0]
  })
  graph[target.node]!.inputs['model'] = model
  return { ...document, graph }
}

/** The values of the parts' and faces' slots for one request. */
export function layoutValues(regions: readonly ImageRegion[], faces: readonly { region: number | undefined }[], width: number, height: number): Record<string, unknown> {
  const values: Record<string, unknown> = {}
  const fraction = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 100) / 100
  regions.forEach((region, index) => {
    values[`region.${index}.prompt`] = region.prompt
    values[`region.${index}.x`] = fraction(region.x)
    values[`region.${index}.y`] = fraction(region.y)
    values[`region.${index}.width`] = fraction(region.width)
    values[`region.${index}.height`] = fraction(region.height)
  })
  faces.forEach((face, index) => {
    const region = face.region === undefined ? undefined : regions[face.region]
    if (region === undefined) return
    const x = Math.round(Math.min(1, Math.max(0, region.x)) * width)
    const y = Math.round(Math.min(1, Math.max(0, region.y)) * height)
    values[`face.${index}.x`] = x
    values[`face.${index}.y`] = y
    values[`face.${index}.width`] = Math.max(1, Math.min(width - x, Math.round(region.width * width)))
    values[`face.${index}.height`] = Math.max(1, Math.min(height - y, Math.round(region.height * height)))
  })
  return values
}

/** What is wrong with the parts a request brings. */
export function regionProblems(regions: readonly ImageRegion[], references: number): string[] {
  const problems: string[] = []
  if (regions.length > MAX_REGIONS) problems.push(`at most ${MAX_REGIONS} parts of a picture, not ${regions.length}`)
  regions.forEach((region, index) => {
    if (typeof region.prompt !== 'string' || region.prompt.trim() === '') problems.push(`part ${index + 1} has no prompt`)
    for (const key of ['x', 'y', 'width', 'height'] as const) if (typeof region[key] !== 'number' || !Number.isFinite(region[key]) || region[key] < 0 || region[key] > 1) problems.push(`part ${index + 1}: ${key} must be a fraction from 0 to 1`)
    if (region.width === 0 || region.height === 0) problems.push(`part ${index + 1} is empty`)
    for (const reference of region.references ?? []) if (!Number.isInteger(reference) || reference < 0 || reference >= references) problems.push(`part ${index + 1} names reference ${reference}, which the request does not have`)
  })
  return problems
}
