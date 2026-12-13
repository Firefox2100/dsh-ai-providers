import { describe, expect, it } from 'vitest'
import type { StreamChunk } from '@deepseek-ai/dsh-llm'
import { AI_ERROR_CODES, BASIC_IMAGE_CAPABILITIES, BASIC_MUSIC_CAPABILITIES, MusicGenerationService, type MusicGenerationResult, ImageGenerationService, AiError, CAPABILITIES, DecisionService, EmbeddingService, LlmRequestError, RerankService, SERVICE_NAMES, SttService, TtsService, configuredLlmModel, configuredLlmRoute, cosineSimilarity, credentialHeaders, describeLlmErrorBody, httpFailure, llmTransportFailure, ndjsonLines, requestIdOf, retryAfterMsOf, validateDecisionRequest, validateHttpConnection, requestJson, sseData, streamLlmHttp, localized, parseProviderSlotId, providerSlotId, type DecisionQuestions, type DecisionResult, type DecisionState, type EmbedOptions, type EmbeddingResult, type RerankOptions, type RerankResult, type SpeechInput, type Transcript, type TtsResult } from '../src/index.ts'

class Fake extends EmbeddingService {
  readonly provider = 'fake'
  readonly model = 'fake-1'
  calls: (readonly string[])[] = []
  constructor(private readonly vectors: number[][]) { super() }

  embed(texts: readonly string[]): Promise<EmbeddingResult> {
    this.calls.push(texts)
    return Promise.resolve({ vectors: this.vectors, model: this.model, dimensions: this.vectors[0]?.length ?? 0 })
  }
}

describe('the capabilities', () => {
  it('each have a service name on the context', () => {
    expect(CAPABILITIES).toEqual(['embedding', 'rerank', 'tts', 'stt', 'image', 'decision', 'music'])
    expect(SERVICE_NAMES.embedding).toBe('embeddings')
  })
})

describe('EmbeddingService', () => {
  it('is a service of its capability, which names its provider and model', () => {
    const service = new Fake([[1, 0]])
    expect(service.capability).toBe('embedding')
    expect([service.provider, service.model]).toEqual(['fake', 'fake-1'])
  })

  it('embeds one text through embed', async () => {
    const service = new Fake([[0.5, 0.5]])
    expect(await service.embedOne('hello')).toEqual([0.5, 0.5])
    expect(service.calls).toEqual([['hello']])
  })

  it('says so when the provider returns no vector', async () => {
    await expect(new Fake([]).embedOne('hello')).rejects.toMatchObject({ code: 'unavailable' })
  })
})

describe('AiError', () => {
  it('carries a code that says what to do, whatever the vendor', () => {
    const error = new AiError('rejected', 'bad key', { cause: new Error('401') })
    expect(error).toBeInstanceOf(Error)
    expect([error.name, error.code, error.message, (error.cause as Error).message]).toEqual(['AiError', 'rejected', 'bad key', '401'])
    expect(AI_ERROR_CODES).toContain('not-configured')
  })
})

describe('bounded JSON requests', () => {
  const messageOf = (body: unknown) => (body as { message?: string } | undefined)?.message ?? ''

  it('chooses the method, serializes a body and returns JSON', async () => {
    let seen: RequestInit | undefined
    const send = (async (_url: string, init: RequestInit) => { seen = init; return Response.json({ ok: true }) }) as typeof fetch
    expect(await requestJson<{ ok: boolean }>(send, 'https://api.test/x', { headers: { authorization: 'x' }, body: { a: 1 } }, 1000, messageOf)).toEqual({ ok: true })
    expect(seen).toMatchObject({ method: 'POST', body: '{"a":1}', redirect: 'error' })
    expect(new Headers(seen?.headers).get('content-type')).toBe('application/json')
  })

  it('keeps vendor error text and distinguishes cancellation, transport and invalid JSON', async () => {
    await expect(requestJson((async () => Response.json({ message: 'bad key' }, { status: 401 })) as typeof fetch, 'https://api.test/x', { headers: {} }, 1000, messageOf)).rejects.toMatchObject({ code: 'rejected', message: expect.stringContaining('bad key') })
    await expect(requestJson((async () => new Response('not json')) as typeof fetch, 'https://api.test/x', { headers: {} }, 1000, messageOf)).rejects.toMatchObject({ code: 'unavailable' })
    await expect(requestJson((async () => { throw new Error('offline') }) as typeof fetch, 'https://api.test/x', { headers: {} }, 1000, messageOf)).rejects.toMatchObject({ code: 'unavailable', message: expect.stringContaining('offline') })
    const controller = new AbortController()
    controller.abort()
    await expect(requestJson((async () => { throw new Error('aborted') }) as typeof fetch, 'https://api.test/x', { headers: {} }, 1000, messageOf, controller.signal)).rejects.toMatchObject({ code: 'cancelled' })
  })
})

describe('shared HTTP connections', () => {
  it('normalizes HTTP endpoints and validates their boundary', () => {
    expect(validateHttpConnection({ name: 'primary', baseUrl: ' https://api.test/v1/// ', apiKeyRef: ' key ' })).toEqual({ baseUrl: 'https://api.test/v1', apiKeyRef: 'key' })
    for (const baseUrl of ['', 'not a URL', 'file:///tmp/socket']) {
      expect(() => validateHttpConnection({ name: 'primary', baseUrl, apiKeyRef: '' })).toThrowError(AiError)
    }
  })

  it('reads and formats credentials only when configured and available', async () => {
    await expect(credentialHeaders({ apiKeyRef: '' }, undefined)).resolves.toEqual({})
    await expect(credentialHeaders({ apiKeyRef: 'missing' }, async () => undefined)).resolves.toEqual({})
    await expect(credentialHeaders({ apiKeyRef: 'token' }, async () => ({ value: 'secret' }))).resolves.toEqual({ authorization: 'Bearer secret' })
    await expect(credentialHeaders({ apiKeyRef: 'token' }, async () => ({ value: 'secret' }), { name: 'x-key', format: value => `Key ${value}` })).resolves.toEqual({ 'x-key': 'Key secret' })
    await expect(credentialHeaders({ apiKeyRef: 'broken' }, async () => { throw new Error('invalid reference') })).rejects.toMatchObject({ code: 'not-configured' })
  })

  it('classifies every HTTP status family and preserves server detail', () => {
    expect(httpFailure({ status: 401, statusText: 'Unauthorized' }, 'bad key')).toMatchObject({ code: 'rejected', message: expect.stringContaining('bad key') })
    expect(httpFailure({ status: 403, statusText: 'Forbidden' })).toMatchObject({ code: 'rejected' })
    expect(httpFailure({ status: 429, statusText: 'Too Many Requests' })).toMatchObject({ code: 'unavailable' })
    expect(httpFailure({ status: 503, statusText: 'Unavailable' })).toMatchObject({ code: 'unavailable' })
    expect(httpFailure({ status: 400, statusText: 'Bad Request' })).toMatchObject({ code: 'rejected' })
  })
})

describe('shared language-model failure metadata', () => {
  it('reads the vendor error shapes used by compatible APIs', () => {
    const page = '<!DOCTYPE html><html><head><title>524: A timeout occurred</title><style>body{x:1}</style></head><body><h1>Error 524</h1><p>The origin web server timed out.</p></body></html>'
    expect(describeLlmErrorBody(page).message).toBe('524: A timeout occurred: Error 524')
    expect(describeLlmErrorBody('<html><body><p>Bad&nbsp;gateway</p></body></html>').message).toBe('Bad gateway')
    expect(describeLlmErrorBody('x'.repeat(1000)).message).toHaveLength(301)
    expect(describeLlmErrorBody('plain failure')).toEqual({ message: 'plain failure', detail: 'plain failure', type: '', code: '' })
    expect(describeLlmErrorBody({ error: { message: 'nested', type: 'request', code: 'bad' } })).toEqual({ message: 'nested', detail: 'request bad nested', type: 'request', code: 'bad' })
    expect(describeLlmErrorBody({ error: 'wrapped' }).message).toBe('wrapped')
    expect(describeLlmErrorBody({ message: 'top', code: 'E' })).toMatchObject({ message: 'top', code: 'E' })
    expect(describeLlmErrorBody({ detail: 'detail only' }).message).toBe('detail only')
    expect(describeLlmErrorBody(null)).toEqual({ message: '', detail: '', type: '', code: '' })
  })

  it('reads a page of broken markup in one pass', () => {
    // A page cut off mid-tag is what a proxy timeout leaves behind: `<html><body>` followed by a run of bare `<` and
    // no `>` anywhere after them. Excluding only `>` makes every one of those positions scan to the end of the body, so
    // the only thing that tells a linear scan from a quadratic one is how long the call takes.
    const broken = `<html><body>${'<'.repeat(200_000)}`
    const started = performance.now()
    const message = describeLlmErrorBody(broken).message
    expect(performance.now() - started).toBeLessThan(1000)
    expect(message.length).toBeLessThanOrEqual(301)
  })

  it('reads retry delays and request ids in their supported order', () => {
    expect(retryAfterMsOf(new Headers({ 'retry-after-ms': '125.4', 'retry-after': '9' }))).toBe(125)
    expect(retryAfterMsOf(new Headers({ 'retry-after': '1.5' }))).toBe(1500)
    expect(retryAfterMsOf(new Headers({ 'retry-after': new Date(Date.now() + 60_000).toUTCString() }))).toBeGreaterThan(50_000)
    expect(retryAfterMsOf(new Headers())).toBeUndefined()
    expect(retryAfterMsOf(new Headers({ 'retry-after': 'invalid' }))).toBeUndefined()
    expect(requestIdOf(new Headers({ 'request-id': 'header-id' }), { request_id: 'body-id' })).toBe('header-id')
    expect(requestIdOf(new Headers({ 'x-request-id': 'alternate-id' }))).toBe('alternate-id')
    expect(requestIdOf(new Headers(), { request_id: 'body-id' })).toBe('body-id')
    expect(requestIdOf(new Headers(), { request_id: 1 })).toBeUndefined()
  })
})

describe('shared language-model configuration', () => {
  it('keeps optional model capabilities only when configured', () => {
    expect(configuredLlmModel({ id: 'plain', name: 'Plain' })).toEqual({ id: 'plain', name: 'Plain', inputs: ['text'] })
    expect(configuredLlmModel({ id: 'rich', name: 'Rich', vision: true, contextWindow: 8192, maxTokens: 512, reasoningLevels: [{ id: 'on', name: 'On', body: { think: true } }], defaultReasoning: 'on', sampling: { temperature: 0.2 }, badge: { text: 'Fast', tone: 'success' } })).toEqual({
      id: 'rich', name: 'Rich', inputs: ['text', 'image'], contextWindow: 8192, maxTokens: 512,
      reasoning: { levels: [{ id: 'on', name: 'On', body: { think: true } }], default: 'on' }, sampling: { temperature: 0.2 }, badge: { text: 'Fast', tone: 'success' },
    })
    expect(configuredLlmModel({ id: 'empty', name: 'Empty', badge: { text: '  ', tone: 'neutral' } })).not.toHaveProperty('badge')
  })

  it('converts the shared configured route shape', () => {
    expect(configuredLlmRoute({ id: 'route', name: 'Route', models: [{ id: 'm', name: 'Model' }], sampling: { temperature: 0.2 }, retry: { mode: 'always' } }, 'https://example.test')).toEqual({
      id: 'route', name: 'Route', models: [{ id: 'm', name: 'Model', inputs: ['text'] }], sampling: { temperature: 0.2 }, retry: { mode: 'always' }, baseUrl: 'https://example.test',
    })
    expect(configuredLlmRoute({ id: 'plain', name: 'Plain', models: [] })).toEqual({ id: 'plain', name: 'Plain', models: [] })
  })

  it('classifies shared streaming transport failures', () => {
    const existing = new LlmRequestError('SERVER', 'failed')
    expect(llmTransportFailure(existing, undefined, false, 1000, 'http://x')).toBe(existing)
    const controller = new AbortController()
    controller.abort()
    expect(llmTransportFailure(new Error('x'), controller.signal, false, 1000, 'http://x')).toMatchObject({ failure: 'ABORTED' })
    expect(llmTransportFailure(new Error('x'), undefined, true, 1500, 'http://x')).toMatchObject({ failure: 'TIMEOUT', message: expect.stringContaining('2 seconds') })
    expect(llmTransportFailure(new Error('x'), undefined, false, 1000, 'http://x')).toMatchObject({ failure: 'TRANSPORT' })
  })

  it('runs a streaming HTTP response and maps each failure boundary', async () => {
    const body = new Uint8Array([1])
    const translated = async function* (): AsyncGenerator<StreamChunk> { yield { type: 'finish', reason: { kind: 'stop' } } }
    const collect = async (request: () => Promise<Response>, translate = translated) => {
      const chunks: StreamChunk[] = []
      for await (const chunk of streamLlmHttp({
        idleMs: 1000,
        url: 'https://example.test',
        request,
        responseError: async response => new LlmRequestError('SERVER', `status ${response.status}`),
        translate: () => translate(),
      })) chunks.push(chunk)
      return chunks
    }
    expect(await collect(async () => new Response(body))).toEqual([{ type: 'finish', reason: { kind: 'stop' } }])
    await expect(collect(async () => new Response('', { status: 500 }))).rejects.toMatchObject({ failure: 'SERVER' })
    await expect(collect(async () => new Response(null))).rejects.toMatchObject({ failure: 'EMPTY_RESPONSE' })
    await expect(collect(async () => { throw new Error('offline') })).rejects.toMatchObject({ failure: 'TRANSPORT' })
    const broken = async function* (): AsyncGenerator<StreamChunk> { throw new Error('dropped') }
    await expect(collect(async () => new Response(body), broken)).rejects.toMatchObject({ failure: 'TRANSPORT' })
  })
})

describe('cosineSimilarity', () => {
  it('is 1 for the same direction, 0 for orthogonal, -1 for opposite, and 0 for a zero vector', () => {
    expect(cosineSimilarity([1, 2], [2, 4])).toBeCloseTo(1)
    expect(cosineSimilarity([1, 0], [0, 1])).toBe(0)
    expect(cosineSimilarity([1, 0], [-1, 0])).toBeCloseTo(-1)
    expect(cosineSimilarity([0, 0], [1, 1])).toBe(0)
  })

  it('refuses vectors of different models', () => {
    expect(() => cosineSimilarity([1], [1, 2])).toThrow(RangeError)
  })
})

describe('what a consumer can rely on', () => {
  it('gets vectors that are ready when embed settles, and a prefetch that is a harmless hint by default', async () => {
    const service = new Fake([[1, 0]])
    service.prefetch(['a'])
    expect(service.calls).toEqual([])
    expect((await service.embed(['a'])).vectors).toEqual([[1, 0]])
  })

  it('lets a provider extend the options of a request without the consumer knowing', async () => {
    interface WithDimensions extends EmbedOptions { dimensions?: number }
    class Shortened extends EmbeddingService<WithDimensions> {
      readonly provider = 'short'
      readonly model = 's'
      seen: WithDimensions[] = []
      embed(_texts: readonly string[], options: WithDimensions = {}): Promise<EmbeddingResult> {
        this.seen.push(options)
        return Promise.resolve({ vectors: [[1]], model: 's', dimensions: options.dimensions ?? 1 })
      }
    }
    const own = new Shortened()
    const asBase: EmbeddingService = own
    await asBase.embed(['x'])
    await own.embed(['x'], { dimensions: 256 })
    expect(own.seen).toEqual([{}, { dimensions: 256 }])
  })
})

describe('reranking', () => {
  class Reverse extends RerankService {
    readonly provider = 'rev'
    readonly model = 'r'
    rerank(_query: string, documents: readonly string[], options: RerankOptions = {}): Promise<RerankResult> {
      const all = documents.map((_document, index) => ({ index, score: 1 - index / documents.length })).reverse()
      return Promise.resolve({ results: all.slice(0, options.topN ?? all.length), model: 'r' })
    }
  }

  it('is a capability with its own service name, scored best first with positions into the list given', async () => {
    expect(CAPABILITIES).toEqual(['embedding', 'rerank', 'tts', 'stt', 'image', 'decision', 'music'])
    expect(SERVICE_NAMES.rerank).toBe('rerankers')
    const service = new Reverse()
    expect(service.capability).toBe('rerank')
    expect((await service.rerank('q', ['a', 'b', 'c'], { topN: 2 })).results.map(entry => entry.index)).toEqual([2, 1])
  })

  it('has a provider entry id in the settings UI like any other capability', () => {
    expect(providerSlotId('rerank', 'jina-cohere')).toBe('rerank:jina-cohere')
    expect(parseProviderSlotId('rerank:jina-cohere')).toEqual({ capability: 'rerank', providerId: 'jina-cohere' })
  })
})

describe('decisions', () => {
  class Fixed extends DecisionService {
    readonly provider = 'fixed'
    readonly model = 'fixed-1'
    decide<Questions extends DecisionQuestions>(_state: DecisionState, questions: Questions): Promise<DecisionResult<Questions>> {
      const answers = Object.fromEntries(Object.entries(questions).map(([name, question]) => [name, question.type === 'noul' ? { type: 'noul', probability: 0.9 } : question.type === 'choice' ? { type: 'choice', choice: Object.keys(question.criteria)[0], confidence: 1, probabilities: { [Object.keys(question.criteria)[0]!]: 1 } } : { type: 'score', score: 0, confidence: 1, probabilities: [1] }]))
      return Promise.resolve({ answers: answers as never, model: this.model })
    }
  }

  it('is a capability with its own service name and provider entry', async () => {
    expect(SERVICE_NAMES.decision).toBe('decisions')
    const service = new Fixed()
    expect(service.capability).toBe('decision')
    const { answers } = await service.decide('I was charged twice.', { angry: { type: 'noul', instructions: 'Is the customer angry?' }, topic: { type: 'choice', instructions: 'What is it about?', criteria: { billing: 'money', bug: 'a fault' } } } as const)
    expect([answers.angry.probability, answers.topic.choice]).toEqual([0.9, 'billing'])
    expect(providerSlotId('decision', 'typesafe')).toBe('decision:typesafe')
    expect(parseProviderSlotId('decision:typesafe')).toEqual({ capability: 'decision', providerId: 'typesafe' })
  })

  it('refuses a malformed request the same way for every provider', () => {
    const noul = { type: 'noul', instructions: 'Is it urgent?' } as const
    expect(() => { validateDecisionRequest('text', { urgent: noul }) }).not.toThrow()
    expect(() => { validateDecisionRequest({ any: ['json'] }, { urgent: noul }) }).not.toThrow()
    const refused = (state: DecisionState, questions: DecisionQuestions): unknown => { try { validateDecisionRequest(state, questions) } catch (error) { return error } return undefined }
    for (const [state, questions] of [
      ['  ', { urgent: noul }],
      ['text', {}],
      ['text', { urgent: { type: 'noul', instructions: ' ' } }],
      ['text', { '': noul }],
      ['text', { pick: { type: 'choice', instructions: 'Which?', criteria: { only: 'one option' } } }],
      ['text', { pick: { type: 'choice', instructions: 'Which?', criteria: { a: 'first', b: ' ' } } }],
      ['text', { level: { type: 'score', instructions: 'How much?', criteria: ['one'] } }],
      ['text', { level: { type: 'score', instructions: 'How much?', criteria: Array.from({ length: 11 }, (_, index) => `level ${index}`) } }],
      ['text', { odd: { type: 'ranking', instructions: 'Rank' } }],
    ] as [DecisionState, DecisionQuestions][]) expect(refused(state, questions), JSON.stringify(questions)).toMatchObject({ name: 'AiError', code: 'invalid-input' })
  })
})

describe('text to speech', () => {
  class Speech extends TtsService {
    readonly provider = 'voice'
    readonly model = 'voice-1'
    synthesize(text: string): Promise<TtsResult> {
      return Promise.resolve({ audio: new Blob([text]).stream(), mediaType: 'audio/mpeg', model: this.model })
    }
  }

  it('is a streaming capability with its own context service name', async () => {
    const service = new Speech()
    expect(SERVICE_NAMES.tts).toBe('apiTextToSpeech')
    expect(service.pcm()).toBeUndefined()
    expect(service.capability).toBe('tts')
    expect(await new Response((await service.synthesize('hello')).audio).text()).toBe('hello')
    expect(providerSlotId('tts', 'openai')).toBe('tts:openai')
  })
})

describe('speech to text', () => {
  class Transcriber extends SttService {
    readonly provider = 'ears'
    readonly model = 'listen-1'
    readonly info = { id: 'ears', name: 'Ears', location: 'host-local' as const, languages: ['auto'] }
    transcribe(_input: SpeechInput, _signal: AbortSignal): Promise<Transcript> { return Promise.resolve({ text: 'hello', audioSeconds: 1, inferenceSeconds: 0.1 }) }
  }
  it('supports completed audio and names the live context service', async () => {
    const service = new Transcriber()
    expect(service.capability).toBe('stt')
    expect(SERVICE_NAMES.stt).toBe('apiSpeechToText')
    expect(await service.transcribe({ audio: new Uint8Array([1]), language: 'auto' }, new AbortController().signal)).toEqual({ text: 'hello', audioSeconds: 1, inferenceSeconds: 0.1 })
  })
})

describe('the ids of provider entries in the settings UI', () => {
  it('name the capability and the provider, and refuse an id that is not one', () => {
    expect(providerSlotId('embedding', 'openai')).toBe('embedding:openai')
    expect(parseProviderSlotId('embedding:openai')).toEqual({ capability: 'embedding', providerId: 'openai' })
    expect(parseProviderSlotId('embedding:a:b')).toEqual({ capability: 'embedding', providerId: 'a:b' })
    expect(parseProviderSlotId('nothing')).toBeUndefined()
    expect(parseProviderSlotId('speech:x')).toBeUndefined()
    expect(parseProviderSlotId('tts:openai')).toEqual({ capability: 'tts', providerId: 'openai' })
  })
})

describe('localized text', () => {
  it('is the text for the locale, else English, else any', () => {
    expect(localized('plain', 'zh')).toBe('plain')
    expect(localized({ en: 'Dimensions', zh: '维度' }, 'zh')).toBe('维度')
    expect(localized({ en: 'Dimensions', zh: '维度' }, 'fr')).toBe('Dimensions')
    expect(localized({ de: 'Dimensionen' }, 'fr')).toBe('Dimensionen')
    expect(localized({}, 'en')).toBe('')
  })
})

describe('stream readers', () => {
  const body = (...parts: string[]) => new ReadableStream<Uint8Array>({ start(controller) { for (const part of parts) controller.enqueue(new TextEncoder().encode(part)); controller.close() } })
  const collect = async (source: AsyncIterable<string>) => { const out: string[] = []; for await (const item of source) out.push(item); return out }

  it('reads server-sent events however the bytes are cut, including an unterminated last event', async () => {
    expect(await collect(sseData(body('data: {"a":', '1}\n\ndata: [DO', 'NE]\r\n\r\n', 'data: tail')))).toEqual(['{"a":1}', '[DONE]', 'tail'])
  })

  it('reads newline-delimited values however the bytes are cut, skipping blank lines', async () => {
    expect(await collect(ndjsonLines(body('{"a":', '1}\n\n{"b"', ':2}\r\n{"c":3}')))).toEqual(['{"a":1}', '{"b":2}', '{"c":3}'])
  })

  it('reports activity for every part and ends on a signal even when the read never settles', async () => {
    const parts: number[] = []
    const never = new ReadableStream<Uint8Array>({ pull: () => new Promise(() => undefined) })
    const controller = new AbortController()
    const reading = collect(ndjsonLines(never, () => parts.push(1), controller.signal))
    controller.abort(new Error('stop'))
    await expect(reading).rejects.toThrow('stop')
    let count = 0
    await collect(ndjsonLines(body('1\n', '2\n'), () => count++))
    expect(count).toBe(2)
  })
})

describe('ImageGenerationService', () => {
  class Plain extends ImageGenerationService {
    readonly provider = 'plain'
    readonly model = 'plain-1'
    generate() { return Promise.resolve({ images: [], model: 'plain-1' }) }
  }

  it('offers only a prompt and one picture back until a provider says more', () => {
    expect(new Plain().capabilities()).toEqual(BASIC_IMAGE_CAPABILITIES)
    expect(BASIC_IMAGE_CAPABILITIES).toMatchObject({ negativePrompt: false, seed: false, size: false, steps: false, references: 'none', maxCount: 1 })
  })

  it('lets a provider report what it does', () => {
    class Rich extends Plain { override capabilities() { return { ...BASIC_IMAGE_CAPABILITIES, negativePrompt: true, seed: true, references: 'reference' as const } } }
    expect(new Rich().capabilities()).toMatchObject({ negativePrompt: true, seed: true, references: 'reference' })
  })
})

describe('MusicGenerationService', () => {
  class Tone extends MusicGenerationService {
    readonly provider = 'fake'
    readonly model = 'tone'
    generate(): Promise<MusicGenerationResult> { return Promise.resolve({ track: { data: new Blob(['x']), mediaType: 'audio/mpeg' }, model: this.model }) }
  }
  it('is a capability with its own service name; a provider that says nothing is taken to make short instrumental pieces on this machine', async () => {
    expect(SERVICE_NAMES.music).toBe('musicGeneration')
    const service = new Tone()
    expect(service.capability).toBe('music')
    expect(service.capabilities()).toEqual(BASIC_MUSIC_CAPABILITIES)
    expect(BASIC_MUSIC_CAPABILITIES).toMatchObject({ lyrics: false, remote: false })
    expect((await service.generate()).track.mediaType).toBe('audio/mpeg')
  })
})
