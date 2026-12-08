import { AiError } from '@dsh-ai-providers/core'
import type { GraphNode, ObjectInfo, WorkflowDocument } from './workflow.ts'

type Link = [string, number]
const isLink = (value: unknown): value is Link => Array.isArray(value) && value.length === 2 && typeof value[0] === 'string' && typeof value[1] === 'number'

/** How far an edit moves from the picture when the request does not say. */
export const DEFAULT_EDIT_STRENGTH = 0.6

interface EditPoints { sampler: string; latent: string; vae: Link }

/** Where a picture can be put into the graph instead of an empty one: the one sampler, the empty picture it starts from, and the VAE that decodes its result. */
function editPoints(document: WorkflowDocument): EditPoints | undefined {
  const graph = document.graph
  const samplers = Object.entries(graph).filter(([, node]) => /sampler/i.test(node.class_type) && isLink(node.inputs['latent_image']))
  if (samplers.length !== 1) return undefined
  const [sampler, node] = samplers[0]!
  if (!('denoise' in node.inputs)) return undefined
  const latent = (node.inputs['latent_image'] as Link)[0]
  if (!/^Empty.*Latent/.test(graph[latent]?.class_type ?? '')) return undefined
  const decoders = Object.values(graph).filter(found => found.class_type === 'VAEDecode' && isLink(found.inputs['vae']))
  if (decoders.length !== 1) return undefined
  return { sampler, latent, vae: decoders[0]!.inputs['vae'] as Link }
}

/** Why the workflow cannot change a picture on this server, or nothing when it can. */
export function editProblem(document: WorkflowDocument, info: ObjectInfo, masked: boolean): string | undefined {
  if (editPoints(document) === undefined) return `workflow "${document.name}" cannot change a picture: it needs one sampler with a denoise input that starts from an empty picture, and one VAE decoder`
  const missing = ['LoadImage', 'VAEEncode', ...(masked ? ['LoadImageMask', 'SetLatentNoiseMask'] : [])].filter(name => info[name] === undefined)
  return missing.length === 0 ? undefined : `the server lacks ${missing.join(', ')}`
}

/** Whether the workflow can change a picture at all, without asking the server. */
export const canEdit = (document: WorkflowDocument): boolean => editPoints(document) !== undefined

/**
 * The workflow drawing over a picture instead of an empty one: the picture (`${edit.image}`) is encoded with the workflow's own VAE and sampled from at the
 * strength `${edit.strength}`; with a mask (`${edit.mask}`, white = repaint) only the white part is drawn again.
 * @throws {AiError} `invalid-input` when the workflow has no place to put a picture.
 */
export function withEdit(document: WorkflowDocument, masked: boolean): WorkflowDocument {
  const points = editPoints(document)
  if (points === undefined) throw new AiError('invalid-input', `workflow "${document.name}" cannot change a picture: it needs one sampler with a denoise input that starts from an empty picture, and one VAE decoder`)
  const graph: Record<string, GraphNode> = structuredClone(document.graph)
  let next = Math.max(0, ...Object.keys(graph).map(Number).filter(Number.isFinite)) + 1
  const id = (): string => String(next++)
  const load = id(); graph[load] = { class_type: 'LoadImage', inputs: { image: '${edit.image}' } }
  const encode = id(); graph[encode] = { class_type: 'VAEEncode', inputs: { pixels: [load, 0], vae: [...points.vae] } }
  let latent: Link = [encode, 0]
  if (masked) {
    const mask = id(); graph[mask] = { class_type: 'LoadImageMask', inputs: { image: '${edit.mask}', channel: 'red' } }
    const noise = id(); graph[noise] = { class_type: 'SetLatentNoiseMask', inputs: { samples: latent, mask: [mask, 0] } }
    latent = [noise, 0]
  }
  const sampler = graph[points.sampler]!
  sampler.inputs['latent_image'] = latent
  sampler.inputs['denoise'] = '${edit.strength}'
  const stillUsed = Object.values(graph).some(node => Object.values(node.inputs).some(value => isLink(value) && value[0] === points.latent))
  if (!stillUsed) delete graph[points.latent]
  return { ...document, graph }
}
