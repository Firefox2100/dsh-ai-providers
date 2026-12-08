import { readFileSync, statSync } from 'node:fs'
import { AiError, ImageGenerationService, type GeneratedImage, type ImageCapabilities, type ImageGenerationOptions, type ImageGenerationResult, type WorkflowCheck, type WorkflowParamInfo } from '@dsh-ai-providers/core'
import { builtinWorkflow, resolveBuiltin, workflowForModel } from './builtin.ts'
import type { ComfyUiClient, RunImage } from './client.ts'
import type { Config } from './config.ts'
import { adoptExport, isApiExport } from './adopt.ts'
import { canEdit, DEFAULT_EDIT_STRENGTH, editProblem, withEdit } from './edit.ts'
import { identityProblem, layoutValues, MAX_REGIONS, promptNode, regionProblems, withFaces, withRegions } from './layout.ts'
import { runGraph } from './run.ts'
import { choicesOf, fillWorkflow, graphProblems, outputNodes, paramProblems, parseWorkflow, referencesOf, slotsOf, WORKFLOW_FORMAT, type ObjectInfo, type WorkflowDocument } from './workflow.ts'

export interface ComfyUiImageDeps {
  config: Config
  client: () => ComfyUiClient
  /** Reads a custom workflow document; the file system by default. */
  read?: (path: string) => { text: string; version: string }
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  random?: () => number
  now?: () => number
}

/** How long the server's node list is trusted before it is asked for again. */
const INFO_TTL_MS = 60_000

const MEDIA_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' }

function readFile(path: string): { text: string; version: string } {
  return { text: readFileSync(path, 'utf8'), version: String(statSync(path).mtimeMs) }
}

/**
 * Pictures from a ComfyUI server, by filling a workflow with the request and queueing it. The workflow is one of three built in (named for the model file it
 * fits), the document a profile names, or one a request brings; the request's own inputs ride in `extra`, under the names the workflow declares.
 */
export class ComfyUiImageService extends ImageGenerationService {
  readonly provider = 'comfyui'
  private info: { value: ObjectInfo; at: number } | undefined
  private custom: { path: string; version: string; document: WorkflowDocument } | undefined

  constructor(private readonly deps: ComfyUiImageDeps) { super() }

  get model(): string { return this.deps.config.imageModel.get() }

  override capabilities(): ImageCapabilities {
    const document = this.configured()
    const slots = slotsOf(document)
    return {
      negativePrompt: slots.includes('negative'), seed: slots.includes('seed'), size: slots.includes('width') && slots.includes('height'), steps: 'steps' in document.params,
      references: referencesOf(document).length > 0 || this.deps.config.identity.get() === 'pulid' ? 'reference' : 'none', maxCount: 4, formats: ['image/png'],
      ...(promptNode(document) === undefined ? {} : { regions: MAX_REGIONS }),
      ...(this.deps.config.identity.get() === 'pulid' ? { identity: true } : {}),
      workflows: { format: WORKFLOW_FORMAT },
      ...(canEdit(document) ? { edit: 'inpaint' as const } : {}),
    }
  }

  /** The workflow the profile selects, without asking the server. */
  configured(): WorkflowDocument {
    const { config } = this.deps
    const selected = config.imageWorkflow.get()
    if (selected === 'custom') return this.customDocument(config.imageWorkflowFile.get())
    return builtinWorkflow(selected === 'auto' ? workflowForModel(config.imageModel.get()) : selected)
  }

  async generate(prompt: string, options: ImageGenerationOptions = {}): Promise<ImageGenerationResult> {
    if (prompt.trim() === '') throw new AiError('invalid-input', 'the image prompt is empty')
    const { signal } = options
    if (signal?.aborted === true) throw new AiError('cancelled', 'cancelled')
    const count = options.count ?? 1
    if (!Number.isInteger(count) || count < 1 || count > 4) throw new AiError('invalid-input', 'count must be a whole number from 1 to 4')
    const { config } = this.deps
    const client = this.deps.client()
    const { workflow: brought, ...given } = options.extra ?? {}
    const regions = options.regions ?? []
    const wrongParts = regionProblems(regions, options.references?.length ?? 0)
    if (wrongParts.length > 0) throw new AiError('invalid-input', wrongParts.join('; '))
    const plain = brought === undefined ? this.configured() : parseWorkflow(brought)
    const info = await this.nodeInfo(client, signal)
    const faces = this.facesOf(plain, regions, options.references?.length ?? 0, info)
    const { edit } = options
    if (edit !== undefined) {
      const problem = editProblem(plain, info, edit.mask !== undefined)
      if (problem !== undefined) throw new AiError('invalid-input', problem)
      if (edit.strength !== undefined && !(Number.isFinite(edit.strength) && edit.strength > 0 && edit.strength <= 1)) throw new AiError('invalid-input', 'the strength of an edit must be above 0 and at most 1')
    }
    const document = withFaces(withRegions(edit === undefined ? plain : withEdit(plain, edit.mask !== undefined), regions.length), faces, { pulidFile: choicesOf(info, 'PulidModelLoader', 'pulid_file')?.[0] ?? '', weight: config.identityWeight.get(), method: config.identityMethod.get(), device: config.identityDevice.get() })
    const builtin = brought === undefined && config.imageWorkflow.get() !== 'custom'
    const model = config.imageModel.get()
    const resolved = builtin ? resolveBuiltin(document, info, model) : installedChoices(document, info, model)
    const wanted: Record<string, unknown> = { ...(options.steps === undefined || !('steps' in document.params) ? {} : { steps: options.steps }), ...given }
    const configuredParams = Object.fromEntries(Object.entries(config.imageParams.get()).filter(([name]) => name in document.params))
    const values: Record<string, unknown> = { ...Object.fromEntries(Object.entries(document.params).flatMap(([name, param]) => (param.default === null ? [] : [[name, param.default]]))), ...resolved, ...configuredParams, ...wanted }
    for (const [name, value] of Object.entries(values)) if (value === undefined || value === null) delete values[name]
    const problems = paramProblems(document, values, info)
    if (problems.length > 0) throw new AiError('invalid-input', problems.join('; '))
    const [width, height] = this.sizeOf(options.size ?? config.imageSize.get())
    const references = options.references ?? []
    // a workflow's own reference slots take the references in order; the faces name theirs by number
    const slotsUsed = faces.length > 0 ? [...new Set(faces.map(face => face.reference))] : referencesOf(document)
    const uploaded = await Promise.all(slotsUsed.flatMap((slot, index) => {
      const reference = references[faces.length > 0 ? slot : index]
      return reference === undefined ? [] : [(async () => ({ slot: `ref.${slot}`, name: await client.upload(reference.data, `dsh-reference-${crypto.randomUUID()}.png`, signal) }))()]
    }))
    const edited = edit === undefined ? {} : {
      'edit.image': await client.upload(edit.image, `dsh-edit-${crypto.randomUUID()}.png`, signal),
      ...(edit.mask === undefined ? {} : { 'edit.mask': await client.upload(edit.mask, `dsh-mask-${crypto.randomUUID()}.png`, signal) }),
      'edit.strength': edit.strength ?? DEFAULT_EDIT_STRENGTH,
    }
    const layout = { ...layoutValues(regions, faces, width, height), ...edited }
    const images: GeneratedImage[] = []
    for (let index = 0; index < count; index += 1) {
      const seed = options.seed !== undefined ? options.seed + index : Math.floor((this.deps.random ?? Math.random)() * 2 ** 32)
      const graph = fillWorkflow(document, { ...values, ...layout, prompt, negative: options.negativePrompt ?? '', seed, width, height, ...Object.fromEntries(uploaded.map(reference => [reference.slot, reference.name])) })
      const wrong = graphProblems(graph, info)
      if (wrong.length > 0) throw new AiError('invalid-input', `workflow "${document.name}" does not fit this server: ${wrong.join('; ')}`)
      const chosen = await this.run(client, graph, info, signal)
      const data = await client.view(chosen, signal)
      images.push({ data, mediaType: data.type !== '' ? data.type : MEDIA_TYPES[chosen.filename.split('.').pop()?.toLowerCase() ?? ''] ?? 'image/png', seed })
    }
    if (config.freeAfter.get() === 'each') await client.free(signal)
    return { images, model: brought !== undefined || config.imageWorkflow.get() === 'custom' ? document.name : String(values['unet'] ?? values['checkpoint'] ?? document.name) }
  }

  /**
   * What this server makes of a workflow document and values for it: the document's parameters with the choices installed here, what is wrong with the values,
   * and what is wrong with the graph once it is filled. An export of ComfyUI's own editor ("Export (API)") is made into a document first (`adoptExport`).
   */
  override async checkWorkflow(given: unknown, values: Readonly<Record<string, unknown>> = {}, signal?: AbortSignal): Promise<WorkflowCheck> {
    const info = await this.nodeInfo(this.deps.client(), signal)
    let document: WorkflowDocument
    const notes: string[] = []
    const problems: string[] = []
    if (isApiExport(given)) {
      const adopted = adoptExport(given, typeof values['name'] === 'string' ? values['name'] : 'imported', info)
      document = adopted.document
      notes.push(...adopted.notes)
      problems.push(...adopted.problems)
    } else {
      try { document = parseWorkflow(given) } catch (error) { return { params: [], problems: [error instanceof Error ? error.message : String(error)], notes } }
    }
    const { name: _name, ...asked } = values
    const params: WorkflowParamInfo[] = Object.entries(document.params).map(([name, param]) => {
      const choices = param.type === 'choice' && param.options !== undefined ? choicesOf(info, param.options.node, param.options.input) : undefined
      return { name, type: param.type, default: param.default, ...(param.label === undefined ? {} : { label: param.label }), ...(param.min === undefined ? {} : { min: param.min }), ...(param.max === undefined ? {} : { max: param.max }), ...(choices === undefined ? {} : { choices }) }
    })
    problems.push(...paramProblems(document, asked, info))
    if (!slotsOf(document).includes('prompt')) problems.push(`workflow "${document.name}" has no \${prompt} slot, so the request's prompt would not be drawn`)
    if (problems.length === 0) {
      const filled: Record<string, unknown> = { ...Object.fromEntries(Object.entries(document.params).flatMap(([name, param]) => (param.default === null ? [] : [[name, param.default]]))), ...installedChoices(document, info, this.deps.config.imageModel.get()), ...asked }
      const sample = { ...filled, prompt: 'a', negative: '', seed: 1, width: 1024, height: 1024, ...Object.fromEntries(referencesOf(document).map(slot => [`ref.${slot}`, 'reference.png'])) }
      try { problems.push(...graphProblems(fillWorkflow(document, sample), info)) } catch (error) { problems.push(error instanceof Error ? error.message : String(error)) }
      if (outputNodes(document.graph, info).length === 0) problems.push(`workflow "${document.name}" has no node that hands a picture back (such as PreviewImage or SaveImage)`)
    }
    return { document: document as unknown as Record<string, unknown>, name: document.name, params, problems, notes }
  }

  /** The faces to keep: with identity on, the first reference of each part, or every reference when the picture has no parts. */
  private facesOf(document: WorkflowDocument, regions: readonly { references?: readonly number[] }[], references: number, info: ObjectInfo): { reference: number; region: number | undefined; masked: boolean }[] {
    if (this.deps.config.identity.get() !== 'pulid' || references === 0) return []
    const problem = identityProblem(document, info)
    if (problem !== undefined) throw new AiError('not-configured', problem)
    if (regions.length === 0) return Array.from({ length: references }, (_, reference) => ({ reference, region: undefined, masked: false }))
    return regions.flatMap((region, index) => {
      const first = region.references?.[0]
      return first === undefined ? [] : [{ reference: first, region: index, masked: true }]
    })
  }

  private async run(client: ComfyUiClient, graph: ReturnType<typeof fillWorkflow>, info: ObjectInfo, signal?: AbortSignal): Promise<RunImage> {
    const { config } = this.deps
    const ends = new Set(outputNodes(graph, info))
    return await runGraph(client, graph, { timeoutMs: config.timeoutMs.get(), pollMs: config.pollMs.get(), ...this.deps.now === undefined ? {} : { now: this.deps.now }, ...this.deps.sleep === undefined ? {} : { sleep: this.deps.sleep } },
      entry => entry.images.filter(image => ends.has(image.node))[0] ?? entry.images[0], 'ComfyUI finished without handing back a picture (the workflow needs an output node such as PreviewImage)', 'picture', signal)
  }

  private async nodeInfo(client: ComfyUiClient, signal?: AbortSignal): Promise<ObjectInfo> {
    const now = (this.deps.now ?? Date.now)()
    if (this.info !== undefined && now - this.info.at < INFO_TTL_MS) return this.info.value
    const value = await client.objectInfo(signal)
    this.info = { value, at: now }
    return value
  }

  private customDocument(path: string): WorkflowDocument {
    if (path.trim() === '') throw new AiError('not-configured', 'the workflow is "custom" but no workflow file is set')
    const read = (this.deps.read ?? readFile)(path)
    if (this.custom?.path === path && this.custom.version === read.version) return this.custom.document
    let parsed: unknown
    try { parsed = JSON.parse(read.text) } catch (error) { throw new AiError('invalid-input', `the workflow file ${path} is not JSON`, { cause: error }) }
    const document = parseWorkflow(parsed)
    this.custom = { path, version: read.version, document }
    return document
  }

  private sizeOf(size: string): [number, number] {
    const match = /^(\d{2,5})x(\d{2,5})$/i.exec(size.trim())
    if (match === null) throw new AiError('invalid-input', `the image size "${size}" must be WIDTHxHEIGHT, such as 1024x1024`)
    return [Number(match[1]), Number(match[2])]
  }
}

/** For a workflow that is not built in: each choice left to the server takes the profile's model file when it is one of its options, else the first installed. */
function installedChoices(document: WorkflowDocument, info: ObjectInfo, model: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(document.params).flatMap(([name, param]) => {
    if (param.type !== 'choice' || param.default !== null || param.options === undefined) return []
    const options = choicesOf(info, param.options.node, param.options.input)
    const chosen = options?.includes(model) === true ? model : options?.[0]
    return chosen === undefined ? [] : [[name, chosen]]
  }))
}
