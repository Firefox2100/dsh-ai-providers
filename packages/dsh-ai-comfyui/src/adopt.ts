import { choicesOf, WORKFLOW_FORMAT, type GraphNode, type ObjectInfo, type WorkflowDocument, type WorkflowParam } from './workflow.ts'

type Link = [string, number]
const isLink = (value: unknown): value is Link => Array.isArray(value) && value.length === 2 && typeof value[0] === 'string' && typeof value[1] === 'number'
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Whether a value is a graph as ComfyUI's "Export (API)" writes it: nodes by id, each with a class and its inputs. */
export function isApiExport(value: unknown): value is Record<string, GraphNode> {
  if (!isObject(value) || 'format' in value || Object.keys(value).length === 0) return false
  return Object.values(value).every(node => isObject(node) && typeof node['class_type'] === 'string' && isObject(node['inputs']))
}

/** Input names that loaders use for the file they load, and the parameter name each becomes. */
const MODEL_INPUTS: Record<string, string> = { ckpt_name: 'checkpoint', unet_name: 'unet', vae_name: 'vae', clip_name: 'clip', lora_name: 'lora', control_net_name: 'controlnet', model_name: 'upscaler' }
/** The sampler inputs a person may want to change, and their bounds. */
const SAMPLER_INPUTS: Record<string, Pick<WorkflowParam, 'type' | 'min' | 'max' | 'label'>> = {
  steps: { type: 'integer', min: 1, max: 150, label: 'Sampling steps' }, cfg: { type: 'number', min: 0, max: 30, label: 'Guidance' },
  sampler_name: { type: 'string', label: 'Sampler' }, scheduler: { type: 'string', label: 'Scheduler' },
}
const STRENGTH_INPUTS = ['strength_model', 'strength_clip']

/**
 * A workflow document made from an export of ComfyUI's own editor: the text of the sampler's positive and negative prompt becomes `${prompt}` and `${negative}`,
 * its seed `${seed}`, the size of its empty picture `${width}` and `${height}`, and the loaders' files, LoRA strengths and the sampler's settings become
 * parameters whose defaults are what the export had. What was bound and what could not be is said in `notes` and `problems`.
 */
export function adoptExport(graph: Record<string, GraphNode>, name: string, info: ObjectInfo): { document: WorkflowDocument; notes: string[]; problems: string[] } {
  const nodes = structuredClone(graph)
  const notes: string[] = []
  const problems: string[] = []
  const params: Record<string, WorkflowParam> = {}
  const samplers = Object.entries(nodes).filter(([, node]) => /sampler/i.test(node.class_type) && isLink(node.inputs['positive']))
  if (samplers.length !== 1) problems.push(samplers.length === 0 ? 'the export has no sampler with a positive prompt' : `the export has ${samplers.length} samplers; only a workflow with one can be bound to a request (bind the slots by hand)`)
  const [samplerId, sampler] = samplers[0] ?? []
  if (sampler !== undefined && samplerId !== undefined) {
    const text = (input: 'positive' | 'negative', slot: string): void => {
      const link = sampler.inputs[input]
      const from = isLink(link) ? link[0] : undefined
      const encoder = from === undefined ? undefined : nodes[from]
      if (encoder === undefined || typeof encoder.inputs['text'] !== 'string') { if (input === 'positive') problems.push('the sampler\'s positive prompt is not a text encoder with text, so the request\'s prompt has nowhere to go'); return }
      encoder.inputs['text'] = `\${${slot}}`
      notes.push(`node ${from} (${encoder.class_type}) takes the ${slot === 'prompt' ? 'prompt' : 'negative prompt'}`)
    }
    text('positive', 'prompt')
    text('negative', 'negative')
    for (const seed of ['seed', 'noise_seed']) if (seed in sampler.inputs && !isLink(sampler.inputs[seed])) { sampler.inputs[seed] = '${seed}'; notes.push(`node ${samplerId} takes the seed`) }
    const latent = sampler.inputs['latent_image']
    const start = isLink(latent) ? latent[0] : undefined
    const empty = start === undefined ? undefined : nodes[start]
    if (empty !== undefined && typeof empty.inputs['width'] === 'number' && typeof empty.inputs['height'] === 'number') {
      empty.inputs['width'] = '${width}'
      empty.inputs['height'] = '${height}'
      notes.push(`node ${start} (${empty.class_type}) takes the size`)
    } else notes.push('the picture\'s size comes from the export, not from the request (its sampler does not start from an empty picture)')
    for (const [input, spec] of Object.entries(SAMPLER_INPUTS)) {
      const value = sampler.inputs[input]
      if (value === undefined || isLink(value)) continue
      params[input === 'sampler_name' ? 'sampler' : input] = { ...spec, default: value as string | number }
      sampler.inputs[input] = `\${${input === 'sampler_name' ? 'sampler' : input}}`
    }
  }
  const taken = new Set(Object.keys(params))
  const named = (base: string, id: string): string => (taken.has(base) ? `${base}_${id}` : base)
  for (const [id, node] of Object.entries(nodes)) {
    for (const [input, value] of Object.entries(node.inputs)) {
      if (typeof value !== 'string' || value.includes('${')) continue
      const base = MODEL_INPUTS[input]
      if (base === undefined || choicesOf(info, node.class_type, input) === undefined) continue
      const param = named(base, id)
      taken.add(param)
      params[param] = { type: 'choice', default: value, label: `${node._meta?.title ?? node.class_type}: ${input}`, options: { node: node.class_type, input } }
      node.inputs[input] = `\${${param}}`
    }
    if (/lora/i.test(node.class_type)) for (const input of STRENGTH_INPUTS) {
      const value = node.inputs[input]
      if (typeof value !== 'number') continue
      const param = named(input.replace('strength_', 'lora_strength_'), id)
      taken.add(param)
      params[param] = { type: 'number', default: value, min: -10, max: 10, label: `${node._meta?.title ?? node.class_type}: ${input}` }
      node.inputs[input] = `\${${param}}`
    }
  }
  return { document: { format: WORKFLOW_FORMAT, name, params, graph: nodes }, notes, problems }
}
