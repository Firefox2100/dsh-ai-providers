import { describe, expect, it, vi } from 'vitest'
import { AiError } from '@dsh-ai-providers/core'
import { GoogleEmbeddingService } from '../src/embedding.ts'

const field = <T>(value: T) => ({ get: () => value })

describe('Google embeddings', () => {
  it('uses native embedContent and preserves vector order', async () => {
    const seen: { url: string; body: Record<string, unknown> }[] = []
    const service = new GoogleEmbeddingService({
      provider: 'google',
      config: { embeddingModel: field('gemini-embedding-001'), embeddingDimensions: field(256), embeddingAutoTruncate: field(true), embeddingConcurrency: field(2), embeddingTimeoutMs: field(1000) },
      connection: () => ({ baseUrl: 'https://generativelanguage.googleapis.com/v1beta', apiKeyRef: 'KEY' }),
      credentials: () => ({ resolve: async () => ({ value: 'secret', source: 'file' }) }) as never,
      fetch: (async (url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as { content: { parts: { text: string }[] } }
        seen.push({ url, body: body as unknown as Record<string, unknown> })
        const n = body.content.parts[0]!.text === 'first' ? 1 : 2
        return Response.json({ embedding: { values: [n, n + 0.5] }, usageMetadata: { promptTokenCount: n } })
      }) as never,
    })
    const result = await service.embed(['first', 'second'], { inputType: 'query' })
    expect(result).toMatchObject({ model: 'gemini-embedding-001', dimensions: 2, tokens: 3 })
    for (const vector of result.vectors) expect(Math.hypot(...vector)).toBeCloseTo(1)
    expect(seen[0]).toMatchObject({ url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:embedContent', body: { model: 'models/gemini-embedding-001', task_type: 'RETRIEVAL_QUERY', output_dimensionality: 256, auto_truncate: true } })
  })

  it('formats query and document roles for Embedding 2 instead of sending taskType', async () => {
    const texts: string[] = []
    const service = new GoogleEmbeddingService({
      provider: 'google',
      config: { embeddingModel: field('gemini-embedding-2'), embeddingDimensions: field(0), embeddingAutoTruncate: field(false), embeddingConcurrency: field(1), embeddingTimeoutMs: field(1000) },
      connection: () => ({ baseUrl: 'https://example.test/v1beta', apiKeyRef: '' }), credentials: () => undefined,
      fetch: (async (_url: string, init: RequestInit) => { const body = JSON.parse(String(init.body)); texts.push(body.content.parts[0].text); expect(body.task_type).toBeUndefined(); return Response.json({ embedding: { values: [1] } }) }) as never,
    })
    await service.embed(['where'], { inputType: 'query' })
    await service.embed(['passage'], { inputType: 'document' })
    expect(texts).toEqual(['task: search result | query: where', 'title: none | text: passage'])
  })

  it('rejects empty input and malformed answers as AiError', async () => {
    const service = new GoogleEmbeddingService({ provider: 'google', config: { embeddingModel: field('gemini-embedding-001'), embeddingDimensions: field(0), embeddingAutoTruncate: field(false), embeddingConcurrency: field(1), embeddingTimeoutMs: field(1000) }, connection: () => ({ baseUrl: 'https://example.test', apiKeyRef: '' }), credentials: () => undefined, fetch: (async () => Response.json({ embedding: {} })) as never })
    await expect(service.embed([' '])).rejects.toMatchObject({ name: 'AiError', code: 'invalid-input' })
    await expect(service.embed(['text'])).rejects.toBeInstanceOf(AiError)
  })

  it('rejects cancelled and unconfigured requests before contacting Google', async () => {
    const fetch = vi.fn()
    const service = new GoogleEmbeddingService({ provider: 'google', config: { embeddingModel: field(' '), embeddingDimensions: field(0), embeddingAutoTruncate: field(false), embeddingConcurrency: field(0), embeddingTimeoutMs: field(1000) }, connection: () => ({ baseUrl: 'https://example.test', apiKeyRef: '' }), credentials: () => undefined, fetch: fetch as never })
    const controller = new AbortController()
    controller.abort()
    await expect(service.embed(['text'], { signal: controller.signal })).rejects.toMatchObject({ code: 'cancelled' })
    await expect(service.embed(['text'])).rejects.toMatchObject({ code: 'not-configured' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('accepts snake-case usage and keeps zero vectors unchanged', async () => {
    const service = new GoogleEmbeddingService({ provider: 'google', config: { embeddingModel: field('models/gemini-embedding-001'), embeddingDimensions: field(16), embeddingAutoTruncate: field(false), embeddingConcurrency: field(0), embeddingTimeoutMs: field(1000) }, connection: () => ({ baseUrl: 'https://example.test', apiKeyRef: '' }), credentials: () => undefined, fetch: (async () => Response.json({ embedding: { values: [0, 0] }, usage_metadata: { prompt_token_count: 4 } })) as never })
    await expect(service.embed(['text'])).resolves.toEqual({ vectors: [[0, 0]], model: 'gemini-embedding-001', dimensions: 2, tokens: 4 })
  })
})
