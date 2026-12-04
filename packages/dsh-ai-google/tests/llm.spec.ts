import { describe, expect, it } from 'vitest'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { LlmCall } from '@dsh-ai-providers/core'
import { wireBody, wireConversation } from '../src/llm/serialize.ts'
import { translate } from '../src/llm/translate.ts'
import { GoogleLlmService } from '../src/llm/service.ts'
import { Config } from '../src/config.ts'

const options = (): GenerateOptions => ({ provider: 'google', model: 'gemini-test', system: 'Be brief.', messages: [
  { role: 'user', content: [{ type: 'text', text: 'Look' }], source: { kind: 'user' }, id: 'u' as never },
  { role: 'assistant', content: [{ type: 'text', text: 'Checking.' }, { type: 'tool-call', id: 'call-1' as never, name: 'inspect', arguments: '{"place":"door"}' }], source: { kind: 'model', provider: 'google', model: 'gemini-test' }, id: 'a' as never },
  { role: 'tool', content: [{ type: 'text', text: 'Locked' }], source: { kind: 'tool', callId: 'call-1' as never }, toolCallId: 'call-1' as never, id: 't' as never },
], tools: [{ name: 'inspect', description: 'Inspect', parameters: { type: 'object' } }] })
const call = (): LlmCall => ({ options: options(), route: { id: 'google', name: 'Google AI', models: [] }, model: { id: 'gemini-test', name: 'Gemini', maxTokens: 500 }, sampling: { toolChoice: 'required', temperature: .2 }, headers: { 'user-agent': 'dsh' } })
async function* events(...values: unknown[]) { for (const value of values) yield JSON.stringify(value) }
async function collect(source: AsyncIterable<StreamChunk>) { const out: StreamChunk[] = []; for await (const value of source) out.push(value); return out }

describe('Google request mapping', () => {
  it('maps the conversation, tools and controls to native interaction input', async () => {
    const conversation = await wireConversation(options())
    expect(conversation.system_instruction).toBe('Be brief.')
    expect(conversation.input).toContainEqual({ type: 'function_call', id: 'call-1', name: 'inspect', arguments: { place: 'door' } })
    expect(conversation.input).toContainEqual({ type: 'function_result', call_id: 'call-1', name: 'inspect', result: [{ type: 'text', text: 'Locked' }] })
    expect(await wireBody(call())).toMatchObject({ model: 'gemini-test', stream: true, store: false, generation_config: { max_output_tokens: 500, temperature: .2, tool_choice: 'any' }, tools: [{ type: 'function', name: 'inspect', parameters: { type: 'object' } }] })
  })
})

describe('Google stream mapping', () => {
  it('maps thought, function input, usage and finish', async () => {
    const chunks = await collect(translate(events(
      { event_type: 'step.start', index: 0, step: { type: 'thought' } },
      { event_type: 'step.delta', index: 0, delta: { type: 'thought_summary', text: 'plan' } },
      { event_type: 'step.stop', index: 0, step: { type: 'thought', signature: 'opaque-signature' } },
      { event_type: 'step.start', index: 1, step: { type: 'function_call', id: 'tool-1', name: 'inspect', arguments: {} } },
      { event_type: 'step.delta', index: 1, delta: { type: 'arguments_delta', arguments: '{"place":"door"}' } },
      { event_type: 'step.stop', index: 1 },
      { event_type: 'interaction.completed', interaction: { status: 'requires_action', usage: { total_input_tokens: 12, total_output_tokens: 8, total_cached_tokens: 3, total_thought_tokens: 2 } } },
    )))
    expect(chunks).toContainEqual({ type: 'reasoning-delta', index: 0, text: 'plan' })
    expect(chunks).toContainEqual({ type: 'block-end', index: 1, block: { type: 'tool-call', id: 'tool-1', name: 'inspect', arguments: '{"place":"door"}' } })
    expect(chunks).toContainEqual({ type: 'usage', usage: { inputTokens: 12, outputTokens: 8, cacheReadTokens: 3, reasoningTokens: 2 } })
    expect(chunks.at(-1)).toMatchObject({ type: 'finish', reason: { kind: 'tool-calls' }, replayState: { response: { kind: 'google-interactions', version: 1 }, blocks: [{ type: 'thought', signature: 'opaque-signature' }, { type: 'function_call', id: 'tool-1', name: 'inspect', arguments: { place: 'door' } }] } })
  })

  it('reads a thought as the API streams it: the summary in its content, the signature in a delta of its own', async () => {
    const chunks = await collect(translate(events(
      { event_type: 'step.start', index: 0, step: { type: 'thought', signature: '', summary: [] } },
      { event_type: 'step.delta', index: 0, delta: { type: 'thought_summary', content: { type: 'text', text: 'weigh it' } } },
      { event_type: 'step.delta', index: 0, delta: { type: 'thought_signature', signature: 'EpoG' } },
      { event_type: 'step.stop', index: 0 },
      { event_type: 'step.start', index: 1, step: { type: 'model_output' } },
      { event_type: 'step.delta', index: 1, delta: { type: 'text', text: 'Done.' } },
      { event_type: 'step.stop', index: 1 },
      { event_type: 'interaction.completed', interaction: { status: 'completed' } },
    )))
    expect(chunks).toContainEqual({ type: 'reasoning-delta', index: 0, text: 'weigh it' })
    expect(chunks.filter(chunk => chunk.type === 'reasoning-delta')).toHaveLength(1)
    expect(chunks.at(-1)).toMatchObject({ replayState: { blocks: [{ type: 'thought', signature: 'EpoG', summary: [{ type: 'text', text: 'weigh it' }] }, { type: 'model_output' }] } })
  })

  it('leaves out a thought it has no stored step for, since the API takes one back only with its signature', async () => {
    const plain = options()
    const assistant = plain.messages[1]!
    if (assistant.role !== 'assistant') throw new Error('test fixture is not an assistant message')
    plain.messages[1] = { ...assistant, content: [{ type: 'reasoning', text: 'private plan' }, ...assistant.content] } as never
    expect(JSON.stringify((await wireConversation(plain)).input)).not.toContain('private plan')
  })

  it('replays native steps, including thought signatures, without reconstruction', async () => {
    const replayOptions = options()
    const assistant = replayOptions.messages[1]!
    if (assistant.role !== 'assistant') throw new Error('test fixture is not an assistant message')
    replayOptions.messages[1] = { ...assistant, source: { kind: 'model' as const, provider: 'google', model: 'gemini-test', replayState: { response: { kind: 'google-interactions', version: 1 }, blocks: [
      { type: 'model_output', content: [{ type: 'text', text: 'Checking.' }], native_field: true },
      { type: 'function_call', id: 'call-1', name: 'inspect', arguments: { place: 'door' }, thought_signature: 'sig' },
    ] } } }
    expect((await wireConversation(replayOptions)).input.slice(1, 3)).toEqual([
      { type: 'model_output', content: [{ type: 'text', text: 'Checking.' }], native_field: true },
      { type: 'function_call', id: 'call-1', name: 'inspect', arguments: { place: 'door' }, thought_signature: 'sig' },
    ])
  })
})

describe('Google service', () => {
  it('uses the native endpoint and discovers generation models', async () => {
    const seen: { url: string; init: RequestInit }[] = []
    const frames = [
      { event_type: 'step.start', index: 0, step: { type: 'model_output' } },
      { event_type: 'step.delta', index: 0, delta: { type: 'text', text: 'Hi' } },
      { event_type: 'step.stop', index: 0 },
      { event_type: 'interaction.completed', interaction: { status: 'completed', usage: { total_output_tokens: 1 } } },
    ]
    const service = new GoogleLlmService({ config: { connections: { get: () => [{ id: 'c', name: 'C', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/', apiKeyRef: 'KEY' }] }, llmRoutes: { get: () => [{ id: 'google', name: 'Google AI', connection: 'c', models: [{ id: 'gemini-test', name: 'Gemini', badge: { text: 'Fast', tone: 'success' } }] }] }, llmIdleTimeoutMs: { get: () => 5000 } } as never, credentials: () => ({ resolve: () => Promise.resolve({ value: 'secret', source: 'file' }) }) as never, fetch: (async (url: string, init: RequestInit = {}) => {
      seen.push({ url, init })
      if (url.endsWith('/models')) return Response.json({ models: [{ name: 'models/gemini-a', displayName: 'Gemini A', inputTokenLimit: 1000, outputTokenLimit: 100, supportedGenerationMethods: ['generateContent'] }, { name: 'models/embed', supportedGenerationMethods: ['embedContent'] }] })
      return new Response(frames.map(value => `data: ${JSON.stringify(value)}\n\n`).join(''))
    }) as never })
    expect((await collect(service.stream(call()))).at(-1)).toMatchObject({ type: 'finish', reason: { kind: 'stop' }, replayState: { response: { kind: 'google-interactions', version: 1 } } })
    expect(seen[0]?.url).toBe('https://generativelanguage.googleapis.com/v1beta/interactions')
    expect(seen[0]?.init.headers).toMatchObject({ 'x-goog-api-key': 'secret' })
    expect(await service.discover('google')).toEqual([{ id: 'gemini-a', name: 'Gemini A', inputs: ['text', 'image'], contextWindow: 1000, maxTokens: 100 }])
    expect(await service.interrogate({ baseUrl: 'https://draft.test/v1beta', apiKey: 'draft-key' })).toHaveLength(1)
    expect(seen.at(-1)?.init.headers).toEqual({ 'x-goog-api-key': 'draft-key' })
    expect(service.routes()[0]).toMatchObject({ id: 'google', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', models: [{ badge: { text: 'Fast', tone: 'success' } }] })
  })
})

describe('Google route configuration', () => {
  it('does not manufacture a retry policy for an absent nested object', () => {
    const [bare, retried] = Config({ llmRoutes: [{ id: 'a', name: 'A', connection: 'c' }, { id: 'b', name: 'B', connection: 'c', retry: { mode: 'always' } }] }).llmRoutes.get()
    expect(bare!.models).toEqual([])
    expect(bare!.retry).toBeUndefined()
    expect(retried!.retry).toMatchObject({ mode: 'always' })
  })
})
