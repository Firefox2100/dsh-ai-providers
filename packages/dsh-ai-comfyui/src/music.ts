import { readFileSync, statSync } from 'node:fs'
import { AiError, MusicGenerationService, type MusicCapabilities, type MusicGenerationOptions, type MusicGenerationResult } from '@dsh-ai-providers/core'
import { builtinMusicWorkflow, resolveMusic } from './builtin.ts'
import type { ComfyUiClient } from './client.ts'
import type { Config } from './config.ts'
import { runGraph } from './run.ts'
import { fillWorkflow, graphProblems, paramProblems, parseWorkflow, slotsOf, type ObjectInfo, type WorkflowDocument } from './workflow.ts'

export interface ComfyUiMusicDeps {
  config: Config
  client: () => ComfyUiClient
  /** The server's address, to tell a machine of the network from a cloud service. */
  baseUrl: () => string
  read?: (path: string) => { text: string; version: string }
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  random?: () => number
  now?: () => number
}

const INFO_TTL_MS = 60_000
const SECONDS = { min: 10, max: 240 } as const
const DEFAULT_SECONDS = 60
const DEFAULT_BPM = 90
const DEFAULT_KEY = 'C major'
const INSTRUMENTAL = '[Instrumental]'
const MEDIA_TYPES: Record<string, string> = { mp3: 'audio/mpeg', flac: 'audio/flac', ogg: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav' }
const AUDIO_ENDS = ['SaveAudioMP3', 'SaveAudio', 'SaveAudioOpus', 'PreviewAudio']

/** Whether a server address is on this machine or its own network, so that making music there competes with what runs here. */
export function isLocalAddress(baseUrl: string): boolean {
  let host: string
  try { host = new URL(baseUrl).hostname.toLowerCase() } catch { return false }
  if (host === 'localhost' || host === '[::1]' || host.endsWith('.local') || host.endsWith('.localhost') || host.endsWith('.ts.net')) return true
  const parts = host.split('.').map(Number)
  if (parts.length !== 4 || parts.some(part => !Number.isInteger(part))) return false
  const [a, b] = parts as [number, number, number, number]
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 100 && b >= 64 && b <= 127)
}

function readFile(path: string): { text: string; version: string } {
  return { text: readFileSync(path, 'utf8'), version: String(statSync(path).mtimeMs) }
}

/** Music from a ComfyUI server, by filling a workflow with the request (the style as the prompt, the length, the words to sing) and queueing it. */
export class ComfyUiMusicService extends MusicGenerationService {
  readonly provider = 'comfyui'
  private info: { value: ObjectInfo; at: number } | undefined
  private custom: { path: string; version: string; document: WorkflowDocument } | undefined

  constructor(private readonly deps: ComfyUiMusicDeps) { super() }

  get model(): string { return this.deps.config.musicModel.get() }

  override capabilities(): MusicCapabilities {
    const slots = slotsOf(this.configured())
    return { seconds: SECONDS, lyrics: slots.includes('lyrics'), seed: slots.includes('seed'), tempo: slots.includes('bpm'), key: slots.includes('keyscale'), formats: ['audio/mpeg'], remote: !isLocalAddress(this.deps.baseUrl()) }
  }

  /** The workflow the profile selects, without asking the server. */
  configured(): WorkflowDocument {
    const { config } = this.deps
    return config.musicWorkflow.get() === 'custom' ? this.customDocument(config.musicWorkflowFile.get()) : builtinMusicWorkflow()
  }

  async generate(prompt: string, options: MusicGenerationOptions = {}): Promise<MusicGenerationResult> {
    if (prompt.trim() === '') throw new AiError('invalid-input', 'the music prompt is empty')
    const { signal } = options
    if (signal?.aborted === true) throw new AiError('cancelled', 'cancelled')
    const { config } = this.deps
    const client = this.deps.client()
    const document = this.configured()
    const slots = slotsOf(document)
    const seconds = Math.round(options.seconds ?? DEFAULT_SECONDS)
    if (seconds < SECONDS.min || seconds > SECONDS.max) throw new AiError('invalid-input', `seconds must be ${SECONDS.min} to ${SECONDS.max}`)
    const lyrics = options.lyrics?.trim() ?? ''
    if (lyrics !== '' && !slots.includes('lyrics')) throw new AiError('invalid-input', 'the music workflow takes no lyrics')
    if (options.bpm !== undefined && (!Number.isInteger(options.bpm) || options.bpm < 30 || options.bpm > 300)) throw new AiError('invalid-input', 'bpm must be a whole number from 30 to 300')
    const info = await this.nodeInfo(client, signal)
    const resolved = config.musicWorkflow.get() === 'custom' ? {} : resolveMusic(info, config.musicModel.get())
    const configured = Object.fromEntries(Object.entries(config.musicParams.get()).filter(([name]) => name in document.params))
    const values: Record<string, unknown> = { ...Object.fromEntries(Object.entries(document.params).flatMap(([name, param]) => (param.default === null ? [] : [[name, param.default]]))), ...resolved, ...configured, ...options.extra }
    for (const [name, value] of Object.entries(values)) if (value === undefined || value === null) delete values[name]
    const problems = paramProblems(document, values, info)
    if (problems.length > 0) throw new AiError('invalid-input', problems.join('; '))
    const seed = options.seed ?? Math.floor((this.deps.random ?? Math.random)() * 2 ** 32)
    const graph = fillWorkflow(document, { ...values, prompt, lyrics: lyrics === '' ? INSTRUMENTAL : lyrics, seed, seconds, bpm: options.bpm ?? DEFAULT_BPM, keyscale: options.key ?? DEFAULT_KEY })
    const wrong = graphProblems(graph, info)
    if (wrong.length > 0) throw new AiError('invalid-input', `workflow "${document.name}" does not fit this server: ${wrong.join('; ')}`)
    const ends = new Set(Object.entries(graph).filter(([, node]) => info[node.class_type]?.output_node === true || AUDIO_ENDS.includes(node.class_type)).map(([id]) => id))
    const chosen = await runGraph(client, graph, { timeoutMs: config.timeoutMs.get(), pollMs: config.pollMs.get(), ...this.deps.now === undefined ? {} : { now: this.deps.now }, ...this.deps.sleep === undefined ? {} : { sleep: this.deps.sleep } },
      entry => entry.audio.filter(sound => ends.has(sound.node))[0] ?? entry.audio[0], 'ComfyUI finished without handing back sound (the workflow needs an output node such as SaveAudioMP3)', 'music', signal)
    const data = await client.view(chosen, signal)
    if (config.freeAfter.get() === 'each') await client.free(signal)
    const mediaType = data.type.startsWith('audio/') ? data.type : MEDIA_TYPES[chosen.filename.split('.').pop()?.toLowerCase() ?? ''] ?? 'audio/mpeg'
    return { track: { data, mediaType, seconds, seed }, model: String(values['unet'] ?? document.name) }
  }

  private async nodeInfo(client: ComfyUiClient, signal?: AbortSignal): Promise<ObjectInfo> {
    const now = (this.deps.now ?? Date.now)()
    if (this.info !== undefined && now - this.info.at < INFO_TTL_MS) return this.info.value
    const value = await client.objectInfo(signal)
    this.info = { value, at: now }
    return value
  }

  private customDocument(path: string): WorkflowDocument {
    if (path.trim() === '') throw new AiError('not-configured', 'the music workflow is "custom" but no workflow file is set')
    const read = (this.deps.read ?? readFile)(path)
    if (this.custom?.path === path && this.custom.version === read.version) return this.custom.document
    let parsed: unknown
    try { parsed = JSON.parse(read.text) } catch (error) { throw new AiError('invalid-input', `the workflow file ${path} is not JSON`, { cause: error }) }
    const document = parseWorkflow(parsed)
    this.custom = { path, version: read.version, document }
    return document
  }
}
