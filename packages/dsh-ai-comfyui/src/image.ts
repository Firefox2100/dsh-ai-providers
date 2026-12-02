import { readFileSync, statSync } from 'node:fs'
import { AiError, ImageGenerationService, type GeneratedImage, type ImageCapabilities, type ImageGenerationOptions, type ImageGenerationResult } from '@dsh-ai-providers/core'
import { builtinWorkflow, resolveBuiltin, workflowForModel } from './builtin.ts'
import type { ComfyUiClient, RunImage } from './client.ts'
import type { Config } from './config.ts'
import { fillWorkflow, graphProblems, outputNodes, paramProblems, parseWorkflow, referencesOf, slotsOf, type ObjectInfo, type WorkflowDocument } from './workflow.ts'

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

const wait = (ms: number, signal?: AbortSignal): Promise<void> => new Promise((resolve, reject) => {
  const timer = setTimeout(resolve, ms)
  signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new AiError('cancelled', 'cancelled')) }, { once: true })
})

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
      references: referencesOf(document).length > 0 ? 'reference' : 'none', maxCount: 4, formats: ['image/png'],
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
    const document = brought === undefined ? this.configured() : parseWorkflow(brought)
    const info = await this.nodeInfo(client, signal)
    const builtin = brought === undefined && config.imageWorkflow.get() !== 'custom'
    const model = config.imageModel.get()
    const resolved = builtin ? resolveBuiltin(document, info, model) : {}
    const wanted: Record<string, unknown> = { ...(options.steps === undefined || !('steps' in document.params) ? {} : { steps: options.steps }), ...given }
    const configuredParams = Object.fromEntries(Object.entries(config.imageParams.get()).filter(([name]) => name in document.params))
    const values: Record<string, unknown> = { ...Object.fromEntries(Object.entries(document.params).flatMap(([name, param]) => (param.default === null ? [] : [[name, param.default]]))), ...resolved, ...configuredParams, ...wanted }
    for (const [name, value] of Object.entries(values)) if (value === undefined || value === null) delete values[name]
    const problems = paramProblems(document, values, info)
    if (problems.length > 0) throw new AiError('invalid-input', problems.join('; '))
    const [width, height] = this.sizeOf(options.size ?? config.imageSize.get())
    const slotsUsed = referencesOf(document)
    const uploaded = await Promise.all((options.references ?? []).slice(0, slotsUsed.length).map(async (reference, index) => ({ slot: `ref.${slotsUsed[index]!}`, name: await client.upload(reference.data, `dsh-reference-${crypto.randomUUID()}.png`, signal) })))
    const images: GeneratedImage[] = []
    for (let index = 0; index < count; index += 1) {
      const seed = options.seed !== undefined ? options.seed + index : Math.floor((this.deps.random ?? Math.random)() * 2 ** 32)
      const graph = fillWorkflow(document, { ...values, prompt, negative: options.negativePrompt ?? '', seed, width, height, ...Object.fromEntries(uploaded.map(reference => [reference.slot, reference.name])) })
      const wrong = graphProblems(graph, info)
      if (wrong.length > 0) throw new AiError('invalid-input', `workflow "${document.name}" does not fit this server: ${wrong.join('; ')}`)
      const chosen = await this.run(client, graph, info, signal)
      const data = await client.view(chosen, signal)
      images.push({ data, mediaType: data.type !== '' ? data.type : MEDIA_TYPES[chosen.filename.split('.').pop()?.toLowerCase() ?? ''] ?? 'image/png', seed })
    }
    if (config.freeAfter.get() === 'each') await client.free(signal)
    return { images, model: brought !== undefined || config.imageWorkflow.get() === 'custom' ? document.name : String(values['unet'] ?? values['checkpoint'] ?? document.name) }
  }

  private async run(client: ComfyUiClient, graph: ReturnType<typeof fillWorkflow>, info: ObjectInfo, signal?: AbortSignal): Promise<RunImage> {
    const { config } = this.deps
    const now = this.deps.now ?? Date.now
    const id = await client.enqueue(graph, signal)
    const began = now()
    try {
      for (;;) {
        if (signal?.aborted === true) throw new AiError('cancelled', 'cancelled')
        if (now() - began > config.timeoutMs.get()) throw new AiError('unavailable', `ComfyUI did not finish the picture within ${config.timeoutMs.get()} ms`)
        const entry = await client.history(id, signal)
        if (entry?.completed === true) {
          if (entry.failure !== undefined) throw new AiError('unavailable', `ComfyUI could not make the picture: ${entry.failure}`)
          const ends = new Set(outputNodes(graph, info))
          const found = entry.images.filter(image => ends.has(image.node))[0] ?? entry.images[0]
          if (found === undefined) throw new AiError('unavailable', 'ComfyUI finished without handing back a picture (the workflow needs an output node such as PreviewImage)')
          return found
        }
        await (this.deps.sleep ?? wait)(config.pollMs.get(), signal)
      }
    } catch (error) {
      await client.cancel(id)
      throw error
    }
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
