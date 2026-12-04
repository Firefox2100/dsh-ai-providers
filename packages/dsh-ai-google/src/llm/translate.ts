import type { ContentBlock, StreamChunk, TokenUsage } from '@deepseek-ai/dsh-llm'
import { LlmRequestError } from '@dsh-ai-providers/core'
import { streamError } from './errors.ts'
import type { GoogleReplayStep } from './replay.ts'

interface OpenBlock { index: number; type: 'text' | 'reasoning' | 'tool-call'; text: string; id: string; name: string; native: Record<string, unknown> }
interface Usage { total_input_tokens?: number; total_output_tokens?: number; total_cached_tokens?: number; total_thought_tokens?: number }
interface Event {
  event_type?: string
  index?: number
  step?: Record<string, unknown> & { type?: string; id?: string; name?: string; arguments?: unknown; content?: unknown; summary?: unknown }
  delta?: { type?: string; text?: string; arguments?: string; summary?: string; signature?: string; content?: { type?: string; text?: string } }
  interaction?: { status?: string; usage?: Usage; error?: unknown }
  error?: unknown
}

const usageOf = (usage: Usage): TokenUsage => ({
  inputTokens: usage.total_input_tokens ?? 0,
  outputTokens: usage.total_output_tokens ?? 0,
  ...(usage.total_cached_tokens === undefined ? {} : { cacheReadTokens: usage.total_cached_tokens }),
  ...(usage.total_thought_tokens === undefined ? {} : { reasoningTokens: usage.total_thought_tokens }),
})

function blockType(type: string | undefined): OpenBlock['type'] | undefined {
  if (type === 'model_output') return 'text'
  if (type === 'thought') return 'reasoning'
  if (type === 'function_call') return 'tool-call'
  return undefined
}

/** Translates the Interactions API's typed step stream into DSH chunks. */
export async function* translate(events: AsyncIterable<string>): AsyncGenerator<StreamChunk> {
  const blocks = new Map<number, OpenBlock>()
  const replay = new Map<number, GoogleReplayStep>()
  let completed = false
  let status = ''
  for await (const data of events) {
    let event: Event
    try { event = JSON.parse(data) as Event } catch (error) { throw new LlmRequestError('TRANSPORT', 'the endpoint sent an event that is not JSON', {}, { cause: error }) }
    if (event.event_type === 'error' || event.error !== undefined || event.interaction?.error !== undefined) throw streamError(event.error ?? event.interaction?.error ?? event)
    if (event.event_type === 'step.start') {
      const type = blockType(event.step?.type)
      if (type === undefined) continue
      const index = event.index ?? blocks.size
      const initial = type === 'tool-call' && event.step?.arguments !== undefined ? JSON.stringify(event.step.arguments) : ''
      const block: OpenBlock = { index, type, text: initial === '{}' ? '' : initial, id: event.step?.id ?? `tool_${index}`, name: event.step?.name ?? '', native: { ...event.step } }
      blocks.set(index, block)
      yield { type: 'block-start', index, blockType: type }
      if (type === 'tool-call') yield { type: 'tool-call-delta', index, id: block.id as never, name: block.name, argumentsDelta: block.text }
    } else if (event.event_type === 'step.delta') {
      const block = blocks.get(event.index ?? -1)
      if (block === undefined) continue
      // a thought's signature must go back exactly as received when the conversation is replayed without stored state
      if (event.delta?.type === 'thought_signature') { if (typeof event.delta.signature === 'string') block.native['signature'] = event.delta.signature; continue }
      const value = event.delta?.type === 'arguments_delta' ? event.delta.arguments ?? '' : event.delta?.content?.text ?? event.delta?.text ?? event.delta?.summary ?? ''
      block.text += value
      if (block.type === 'tool-call') yield { type: 'tool-call-delta', index: block.index, id: block.id as never, argumentsDelta: value }
      else if (block.type === 'reasoning') yield { type: 'reasoning-delta', index: block.index, text: value }
      else yield { type: 'text-delta', index: block.index, text: value }
    } else if (event.event_type === 'step.stop') {
      const block = blocks.get(event.index ?? -1)
      if (block === undefined) continue
      const supplied = event.step ?? {}
      const value: ContentBlock = block.type === 'tool-call'
        ? { type: 'tool-call', id: block.id as never, name: block.name, arguments: block.text || '{}' }
        : { type: block.type, text: block.text }
      const native: GoogleReplayStep = block.type === 'tool-call'
        ? { ...block.native, ...supplied, type: 'function_call', id: block.id, name: block.name, arguments: argumentsValue(block.text) }
        : block.type === 'reasoning'
          ? { ...block.native, ...supplied, type: 'thought', summary: [{ type: 'text', text: block.text }] }
          : { ...block.native, ...supplied, type: 'model_output', content: [{ type: 'text', text: block.text }] }
      replay.set(block.index, native)
      yield { type: 'block-end', index: block.index, block: value }
    } else if (event.event_type === 'interaction.completed') {
      completed = true
      status = event.interaction?.status ?? 'completed'
      if (event.interaction?.usage !== undefined) yield { type: 'usage', usage: usageOf(event.interaction.usage) }
    }
  }
  if (!completed) throw new LlmRequestError('TRANSPORT', 'the stream ended before the endpoint completed the interaction')
  if (blocks.size === 0) throw new LlmRequestError('EMPTY_RESPONSE', 'the model answered with nothing')
  const blockReplay = [...blocks.keys()].map(index => replay.get(index))
  yield {
    type: 'finish',
    reason: { kind: status === 'requires_action' || [...blocks.values()].some(block => block.type === 'tool-call') ? 'tool-calls' : 'stop' },
    ...(blockReplay.every((step): step is GoogleReplayStep => step !== undefined) ? { replayState: { response: { kind: 'google-interactions', version: 1 }, blocks: blockReplay } } : {}),
  }
}

function argumentsValue(value: string): unknown {
  try { return JSON.parse(value || '{}') } catch { return value }
}
