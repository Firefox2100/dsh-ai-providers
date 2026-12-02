import type { ContentBlock, GenerateOptions, RequestMessage } from '@deepseek-ai/dsh-llm'
import type { LlmCall, LlmReasoningLevel } from '@dsh-ai-providers/core'
import type { GoogleSampling } from '../config.ts'
import { googleReplaySteps, type GoogleReplayStep } from './replay.ts'

type InputContent = { type: 'text'; text: string } | { type: 'image'; data: string; mime_type: string }
export type InteractionInput =
  | { type: 'user_input'; content: InputContent[] }
  | { type: 'model_output'; content: { type: 'text'; text: string }[] }
  | { type: 'function_call'; id: string; name: string; arguments: unknown }
  | { type: 'function_result'; call_id: string; name: string; result: { type: 'text'; text: string }[]; is_error?: boolean }
  | GoogleReplayStep

export type ImageLoader = (attachment: Extract<ContentBlock, { type: 'image' }>['attachment']) => Promise<{ data: Uint8Array; mediaType: string }>
const FILE_NOTE = '[a file is available through the provided tools]'
const IMAGE_NOTE = '[an image is attached but unavailable to this request]'

function textOf(blocks: readonly ContentBlock[]): string {
  return blocks.flatMap(block => block.type === 'text' ? [block.text] : block.type === 'file' ? [FILE_NOTE] : []).join('\n\n')
}

async function userContent(blocks: readonly ContentBlock[], loadImage?: ImageLoader): Promise<InputContent[]> {
  const out: InputContent[] = []
  for (const block of blocks) {
    if (block.type === 'text') out.push({ type: 'text', text: block.text })
    else if (block.type === 'file') out.push({ type: 'text', text: FILE_NOTE })
    else if (block.type === 'image') {
      if (block.offloaded === true || loadImage === undefined) out.push({ type: 'text', text: IMAGE_NOTE })
      else {
        const image = await loadImage(block.attachment)
        out.push({ type: 'image', data: Buffer.from(image.data).toString('base64'), mime_type: image.mediaType })
      }
    }
  }
  return out
}

function argumentsOf(value: string): unknown {
  try { return JSON.parse(value) } catch { return value }
}

/** A complete DSH conversation represented as stateless Interactions API input. */
export async function wireConversation(options: GenerateOptions, loadImage?: ImageLoader): Promise<{ system_instruction?: string; input: InteractionInput[] }> {
  const instructions = options.system ? [options.system] : []
  const input: InteractionInput[] = []
  const toolNames = new Map<string, string>()
  for (const message of options.messages as readonly RequestMessage[]) {
    if (message.role === 'system' || message.role === 'developer') {
      const value = textOf(message.content)
      if (value !== '') instructions.push(value)
    } else if (message.role === 'assistant') {
      const replay = googleReplaySteps(message.source.replayState, message.content.length)
      if (replay !== undefined) input.push(...replay)
      else for (const block of message.content) {
        if (block.type === 'text' && block.text !== '') input.push({ type: 'model_output', content: [{ type: 'text', text: block.text }] })
        else if (block.type === 'reasoning' && block.text !== '') input.push({ type: 'thought', summary: [{ type: 'text', text: block.text }] })
        else if (block.type === 'tool-call') input.push({ type: 'function_call', id: String(block.id), name: block.name, arguments: argumentsOf(block.arguments) })
      }
      for (const block of message.content) if (block.type === 'tool-call') toolNames.set(String(block.id), block.name)
    } else if (message.role === 'tool') {
      const callId = String(message.toolCallId)
      input.push({ type: 'function_result', call_id: callId, name: toolNames.get(callId) ?? '', result: [{ type: 'text', text: textOf(message.content) }], ...(message.isError === true ? { is_error: true } : {}) })
    } else input.push({ type: 'user_input', content: await userContent(message.content, loadImage) })
  }
  return { input, ...(instructions.length === 0 ? {} : { system_instruction: instructions.join('\n\n') }) }
}

function toolChoice(choice: GoogleSampling['toolChoice']): unknown {
  if (choice === undefined || choice === 'auto') return undefined
  if (choice === 'required') return 'any'
  if (choice === 'none') return 'none'
  return { allowed_tools: { mode: 'any', tools: [choice.name] } }
}

export async function wireBody(call: LlmCall, loadImage?: ImageLoader): Promise<Record<string, unknown>> {
  const sampling = call.sampling as GoogleSampling
  const level: LlmReasoningLevel | undefined = call.options.reasoningEffort === undefined ? undefined : call.model?.reasoning?.levels.find(candidate => candidate.id === String(call.options.reasoningEffort))
  const tools = sampling.toolChoice === 'none' ? [] : call.options.tools ?? []
  const generationConfig = Object.fromEntries(Object.entries({
    temperature: sampling.temperature,
    top_p: sampling.topP,
    top_k: sampling.topK,
    stop_sequences: sampling.stop === undefined || sampling.stop.length === 0 ? undefined : sampling.stop,
    max_output_tokens: sampling.maxTokens ?? call.model?.maxTokens,
    seed: sampling.seed,
    thinking_level: sampling.thinkingLevel,
    thinking_summaries: sampling.thinkingSummaries,
    tool_choice: toolChoice(sampling.toolChoice),
  }).filter(([, value]) => value !== undefined))
  return {
    model: call.options.model,
    ...await wireConversation(call.options, loadImage),
    stream: true,
    store: false,
    ...Object.keys(generationConfig).length === 0 ? {} : { generation_config: generationConfig },
    ...(sampling.responseFormat === undefined ? {} : { response_format: sampling.responseFormat }),
    ...tools.length === 0 ? {} : { tools: tools.map(tool => ({ type: 'function', name: tool.name, description: tool.description, parameters: tool.parameters })) },
    ...level?.body,
    ...sampling.body,
  }
}
