import { AiError } from '@dsh-ai-providers/core'

/** The format a workflow document declares, so that a later one can be told from this one. */
export const WORKFLOW_FORMAT = 'dsh-comfyui-workflow/v1'

/** The slots every request fills: the prompt, what to avoid, the seed and the size; `ref.<n>` names the n-th reference image once it is uploaded. */
export const REQUEST_SLOTS = ['prompt', 'negative', 'seed', 'width', 'height', 'seconds', 'lyrics', 'bpm', 'keyscale'] as const

export type ParamType = 'integer' | 'number' | 'string' | 'boolean' | 'choice'

export interface WorkflowParam {
  type: ParamType
  /** `null` leaves the value to what the workflow's own resolver picks from what is installed (a model file, the steps a distilled model needs). */
  default: string | number | boolean | null
  label?: string
  min?: number
  max?: number
  /** For a choice: the node input whose installed options are the choices. */
  options?: { node: string; input: string }
}

export interface GraphNode {
  class_type: string
  inputs: Record<string, unknown>
  _meta?: { title?: string }
}

/** A graph in ComfyUI's API format, with `${slot}` placeholders in its text inputs and a declaration of the values that may be set from outside. */
export interface WorkflowDocument {
  format: typeof WORKFLOW_FORMAT
  name: string
  params: Record<string, WorkflowParam>
  graph: Record<string, GraphNode>
}

/** How a server describes the inputs of one node class: the first element is the type, or the list of installed options for a choice. */
export type InputSpec = readonly [string | readonly string[], Record<string, unknown>?]
export interface NodeInfo {
  input?: { required?: Record<string, InputSpec>; optional?: Record<string, InputSpec> }
  output?: readonly string[]
  /** Whether the node ends a graph by handing something back (a picture to keep or to look at). */
  output_node?: boolean
}
export type ObjectInfo = Readonly<Record<string, NodeInfo>>

const PLACEHOLDER = /\$\{([a-zA-Z_][a-zA-Z0-9_.]*)\}/g
const WHOLE = /^\$\{([a-zA-Z_][a-zA-Z0-9_.]*)\}$/
const PARAM_TYPES: readonly ParamType[] = ['integer', 'number', 'string', 'boolean', 'choice']

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * Reads a workflow document, refusing it with every problem found, not the first.
 * @throws {AiError} `invalid-input`
 */
export function parseWorkflow(value: unknown): WorkflowDocument {
  const problems: string[] = []
  if (!isObject(value)) throw new AiError('invalid-input', 'a workflow document must be an object')
  if (value['format'] !== WORKFLOW_FORMAT) problems.push(`format must be "${WORKFLOW_FORMAT}"`)
  if (typeof value['name'] !== 'string' || value['name'].trim() === '') problems.push('name must be text')
  const graph = value['graph']
  if (!isObject(graph) || Object.keys(graph).length === 0) problems.push('graph must hold at least one node')
  else for (const [id, node] of Object.entries(graph)) {
    if (!isObject(node) || typeof node['class_type'] !== 'string' || !isObject(node['inputs'])) problems.push(`graph node ${id} needs a class_type and inputs`)
  }
  const params = value['params'] ?? {}
  if (!isObject(params)) problems.push('params must be an object')
  else for (const [name, param] of Object.entries(params)) {
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name) || (REQUEST_SLOTS as readonly string[]).includes(name)) problems.push(`param "${name}" is not a name a parameter may have`)
    else if (!isObject(param) || !PARAM_TYPES.includes(param['type'] as ParamType) || !('default' in param)) problems.push(`param "${name}" needs a type (${PARAM_TYPES.join(', ')}) and a default`)
    else if (param['type'] === 'choice' && !(isObject(param['options']) && typeof param['options']['node'] === 'string' && typeof param['options']['input'] === 'string')) problems.push(`param "${name}" is a choice and needs options: { node, input }`)
  }
  if (problems.length > 0) throw new AiError('invalid-input', `the workflow is not acceptable: ${problems.join('; ')}`)
  return { format: WORKFLOW_FORMAT, name: (value['name'] as string).trim(), params: params as Record<string, WorkflowParam>, graph: graph as Record<string, GraphNode> }
}

/** The slots the graph asks for, in the order they first appear. */
export function slotsOf(document: WorkflowDocument): string[] {
  const found = new Set<string>()
  const walk = (value: unknown): void => {
    if (typeof value === 'string') for (const match of value.matchAll(PLACEHOLDER)) found.add(match[1]!)
    else if (Array.isArray(value)) value.forEach(walk)
    else if (isObject(value)) Object.values(value).forEach(walk)
  }
  walk(document.graph)
  return [...found]
}

/** The references the graph takes, by number. */
export const referencesOf = (document: WorkflowDocument): number[] => slotsOf(document).flatMap(slot => (/^ref\.\d+$/.test(slot) ? [Number(slot.slice(4))] : [])).sort((a, b) => a - b)

/**
 * The values a request may set from outside, checked against the declaration: unknown names, a value of the wrong type or outside its bounds, and a choice that is
 * not installed (when the server's node list is known).
 */
export function paramProblems(document: WorkflowDocument, values: Readonly<Record<string, unknown>>, info?: ObjectInfo): string[] {
  const problems: string[] = []
  for (const [name, value] of Object.entries(values)) {
    const param = document.params[name]
    if (param === undefined) { problems.push(`"${name}" is not a parameter of workflow "${document.name}" (it has: ${Object.keys(document.params).join(', ') || 'none'})`); continue }
    if (value === null) continue
    const ok = param.type === 'integer' ? Number.isInteger(value) : param.type === 'number' ? typeof value === 'number' && Number.isFinite(value) : param.type === 'boolean' ? typeof value === 'boolean' : typeof value === 'string'
    if (!ok) { problems.push(`"${name}" must be ${param.type === 'choice' ? 'text' : param.type === 'integer' ? 'a whole number' : param.type}`); continue }
    if (typeof value === 'number' && ((param.min !== undefined && value < param.min) || (param.max !== undefined && value > param.max))) problems.push(`"${name}" must be ${param.min ?? '-∞'} to ${param.max ?? '∞'}`)
    if (param.type === 'choice' && param.options !== undefined && info !== undefined) {
      const installed = choicesOf(info, param.options.node, param.options.input)
      if (installed !== undefined && value !== '' && !installed.includes(value as string)) problems.push(`"${name}": "${String(value)}" is not installed on the server (installed: ${installed.slice(0, 12).join(', ')}${installed.length > 12 ? ', …' : ''})`)
    }
  }
  return problems
}

/** The installed options of one input of one node class, or nothing when the server does not describe it as a choice. */
export function choicesOf(info: ObjectInfo, node: string, input: string): readonly string[] | undefined {
  const spec = info[node]?.input?.required?.[input] ?? info[node]?.input?.optional?.[input]
  const first = spec?.[0]
  return Array.isArray(first) ? first as readonly string[] : undefined
}

/**
 * The graph with every `${slot}` replaced. A string that is one placeholder takes the value as it is (a number stays a number); a string that holds placeholders among
 * other text takes the value written out. A placeholder with no value is an error, so a request never reaches the server half filled.
 * @throws {AiError} `invalid-input` for a slot with no value.
 */
export function fillWorkflow(document: WorkflowDocument, values: Readonly<Record<string, unknown>>): Record<string, GraphNode> {
  const missing = new Set<string>()
  const fill = (value: unknown): unknown => {
    if (typeof value === 'string') {
      const whole = WHOLE.exec(value)
      if (whole !== null) { if (!(whole[1]! in values)) missing.add(whole[1]!); return values[whole[1]!] }
      return value.replace(PLACEHOLDER, (_match, name: string) => { if (!(name in values)) missing.add(name); return String(values[name]) })
    }
    if (Array.isArray(value)) return value.map(fill)
    if (isObject(value)) return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, fill(inner)]))
    return value
  }
  const graph = fill(document.graph) as Record<string, GraphNode>
  if (missing.size > 0) throw new AiError('invalid-input', `workflow "${document.name}" has no value for: ${[...missing].join(', ')}`)
  return graph
}

/**
 * What is wrong with a filled graph before the server is asked: a class the server does not have, a required input left out, a link to a node or an output that is not
 * there, and a choice whose value is not installed. The server's own validation still runs; this is what can be said cheaply and with the installed names.
 */
export function graphProblems(graph: Readonly<Record<string, GraphNode>>, info: ObjectInfo): string[] {
  const problems: string[] = []
  for (const [id, node] of Object.entries(graph)) {
    const described = info[node.class_type]
    if (described === undefined) { problems.push(`node ${id}: the server has no node class "${node.class_type}" (a custom node that is not installed?)`); continue }
    for (const [input, spec] of Object.entries(described.input?.required ?? {})) {
      if (!(input in node.inputs)) problems.push(`node ${id} (${node.class_type}): required input "${input}" is missing`)
      const first = spec[0]
      const value = node.inputs[input]
      // an upload input lists the files already in the server's input folder; a picture uploaded for this request is not among them yet
      const uploads = spec[1]?.['image_upload'] === true || spec[1]?.['video_upload'] === true || spec[1]?.['audio_upload'] === true
      if (Array.isArray(first) && !uploads && typeof value === 'string' && !first.includes(value)) problems.push(`node ${id} (${node.class_type}): ${input} "${value}" is not installed on the server (installed: ${first.slice(0, 12).join(', ')}${first.length > 12 ? ', …' : ''})`)
    }
    for (const [input, value] of Object.entries(node.inputs)) {
      if (!Array.isArray(value) || value.length !== 2 || typeof value[0] !== 'string') continue
      const target = graph[value[0]]
      if (target === undefined) problems.push(`node ${id} (${node.class_type}): ${input} links to node ${value[0]}, which is not in the graph`)
      else if (typeof value[1] === 'number') {
        const outputs = info[target.class_type]?.output
        if (outputs !== undefined && value[1] >= outputs.length) problems.push(`node ${id} (${node.class_type}): ${input} links to output ${value[1]} of node ${value[0]}, which has ${outputs.length}`)
      }
    }
  }
  return problems
}

/** The nodes that end the graph by handing pictures back, in the order of their ids: the ones the server marks as outputs, or by their usual names when it does not say. */
export function outputNodes(graph: Readonly<Record<string, GraphNode>>, info: ObjectInfo = {}): string[] {
  const usual = ['PreviewImage', 'SaveImage']
  return Object.entries(graph).filter(([, node]) => info[node.class_type]?.output_node === true || usual.includes(node.class_type)).map(([id]) => id).sort((a, b) => Number(a) - Number(b))
}
