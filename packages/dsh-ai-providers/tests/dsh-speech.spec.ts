import { Context, Service } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import { AiError, type AiErrorCode, type TtsOptions, type TtsPcm, type TtsResult, type TtsVoice } from '@dsh-ai-providers/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as plugin from '../src/index.ts'
import type { DshSpeechProvider, DshSynthesisProvider } from '../src/index.ts'
import { asSpeechFailure, asSynthesisFailure, failureClass, speechFailureCode, synthesisFailureCode, type SpeechFailureCode, type SynthesisFailureCode } from '../src/host/dsh-speech.ts'
import { FakeStt, FakeTts, providerOf, settle } from './support.ts'

/** Stands in for one of DSH's provider registries: it keeps what is registered and says when it is withdrawn. */
class FakeRegistry<Provider extends { info: { id: string } }> extends Service {
  readonly registered = new Map<string, Provider>()
  readonly seen: Provider[] = []
  withdrawn: string[] = []
  constructor(ctx: Context, name: string) { super(ctx, name) }
  register(provider: Provider): () => Promise<void> {
    this.seen.push(provider)
    this.registered.set(provider.info.id, provider)
    return () => { this.registered.delete(provider.info.id); this.withdrawn.push(provider.info.id); return Promise.resolve() }
  }
}

class PcmTts extends FakeTts {
  options: TtsOptions[] = []
  voiceList: TtsVoice[] = []
  override synthesize(text: string, options: TtsOptions = {}): Promise<TtsResult> { this.options.push(options); return super.synthesize(text) }
  override voices(): Promise<TtsVoice[]> { return Promise.resolve(this.voiceList) }
  override pcm(): TtsPcm { return { options: { voice: 'ignored' }, location: 'host-local', sampleRate: 24000, maxCharacters: 4096 } }
}

class StreamTts extends PcmTts {
  stream: () => ReadableStream<Uint8Array> = () => new ReadableStream<Uint8Array>()
  override synthesize(_text: string, options: TtsOptions = {}): Promise<TtsResult> {
    this.options.push(options)
    return Promise.resolve({ audio: this.stream(), mediaType: 'audio/wav', model: this.model })
  }
}

class FlakyVoicesTts extends PcmTts {
  failVoices: unknown = undefined
  override voices(): Promise<TtsVoice[]> { return this.failVoices === undefined ? super.voices() : Promise.reject(this.failVoices) }
}

class ClassifiedError extends Error {
  constructor(readonly code: string, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'ClassifiedError'
  }
}

let ctx: Context
let selection: Record<string, string>
const trace = { traceEnabled: { get: () => false }, traceSink: { get: () => 'jsonl' }, traceCapture: { get: () => 'summary' }, traceSummaryChars: { get: () => 500 }, traceDirectory: { get: () => '' }, traceRedact: { get: () => [] } }
const config = () => {
  const field = (key: string) => ({ get: () => selection[key] ?? '' })
  return { embedding: field('embedding'), rerank: field('rerank'), tts: field('tts'), stt: field('stt'), image: field('image'), decision: field('decision'), music: field('music'), holdSeconds: { get: () => 300 }, limits: { get: () => [] }, maxWaitSeconds: { get: () => 0 }, maxHoldSeconds: { get: () => 0 }, ...trace }
}

beforeEach(() => { ctx = new Context(); selection = {} })
afterEach(async () => { await ctx.fiber.dispose() })

function mountRegistries(): { speech: FakeRegistry<DshSpeechProvider>; synthesis: FakeRegistry<DshSynthesisProvider> } {
  let speech!: FakeRegistry<DshSpeechProvider>, synthesis!: FakeRegistry<DshSynthesisProvider>
  ctx.plugin({ name: 'fake-speech', apply(inner: Context) { speech = new FakeRegistry<DshSpeechProvider>(inner, 'speechToText') } })
  ctx.plugin({ name: 'fake-synthesis', apply(inner: Context) { synthesis = new FakeRegistry<DshSynthesisProvider>(inner, 'textToSpeech') } })
  return { get speech() { return speech }, get synthesis() { return synthesis } }
}

describe('translating speech failures into DSH error classes', () => {
  it('maps every capability error code to the DSH code that localizes it', () => {
    const speech: Record<AiErrorCode, SpeechFailureCode> = {
      'not-configured': 'service-unavailable', unavailable: 'service-unavailable', cancelled: 'service-unavailable',
      rejected: 'service-error', 'invalid-input': 'invalid-audio', unsupported: 'invalid-audio',
    }
    for (const [code, expected] of Object.entries(speech)) expect(speechFailureCode(new AiError(code as AiErrorCode, 'failed'))).toBe(expected)
    const synthesis: Record<AiErrorCode, SynthesisFailureCode> = {
      'not-configured': 'service-unavailable', unavailable: 'service-unavailable', cancelled: 'service-unavailable',
      rejected: 'service-error', 'invalid-input': 'text-rejected', unsupported: 'text-rejected',
    }
    for (const [code, expected] of Object.entries(synthesis)) expect(synthesisFailureCode(new AiError(code as AiErrorCode, 'failed'))).toBe(expected)
  })

  it('wraps a provider failure in the installed failure class with its mapped code, message, and cause', () => {
    const speechCases: [AiError, SpeechFailureCode][] = [
      [new AiError('invalid-input', 'bad audio'), 'invalid-audio'], [new AiError('unsupported', 'bad format'), 'invalid-audio'],
      [new AiError('rejected', 'denied'), 'service-error'], [new AiError('unavailable', 'down'), 'service-unavailable'],
    ]
    for (const [error, code] of speechCases) {
      const wrapped = asSpeechFailure(error, ClassifiedError)
      expect(wrapped).toBeInstanceOf(ClassifiedError)
      expect(wrapped).toMatchObject({ code, message: error.message, cause: error })
    }
    const synthesisCases: [AiError, SynthesisFailureCode][] = [
      [new AiError('invalid-input', 'empty text'), 'text-rejected'], [new AiError('unsupported', 'too long'), 'text-rejected'],
      [new AiError('rejected', 'denied'), 'service-error'], [new AiError('not-configured', 'none'), 'service-unavailable'],
    ]
    for (const [error, code] of synthesisCases) {
      const wrapped = asSynthesisFailure(error, ClassifiedError)
      expect(wrapped).toBeInstanceOf(ClassifiedError)
      expect(wrapped).toMatchObject({ code, message: error.message, cause: error })
    }
  })

  it('leaves cancellations and failures that are not AiErrors to the existing translation', () => {
    const unknown = new Error('socket reset')
    expect(asSynthesisFailure(unknown, ClassifiedError)).toBe(unknown)
    expect(asSpeechFailure(unknown, ClassifiedError)).toBe(unknown)
    const cancelled = new AiError('cancelled', 'stopped')
    expect(asSynthesisFailure(cancelled, ClassifiedError)).toBe(cancelled)
    expect(asSpeechFailure(cancelled, ClassifiedError)).toMatchObject({ message: 'stopped', code: 'cancelled', cause: cancelled })
    const rejected = new AiError('rejected', 'denied')
    expect(asSynthesisFailure(rejected, undefined)).toBe(rejected)
    const fallback = asSpeechFailure(rejected, undefined)
    expect(fallback).toBeInstanceOf(HarnessError)
    expect(fallback).toMatchObject({ code: 'rejected', cause: rejected })
  })

  it('loads a failure class only when the optional package exports a constructor', async () => {
    expect(await failureClass<SpeechFailureCode>('node:path', 'join')).toBeTypeOf('function')
    expect(await failureClass<SpeechFailureCode>('node:path', 'sep')).toBeUndefined()
    expect(await failureClass<SpeechFailureCode>('@deepseek-ai/dsh-not-installed-in-this-test', 'SpeechTranscriptionError')).toBeUndefined()
  })
})

describe('contributing to DSH speech recognition', () => {
  it('registers the selected provider, with the language hint DSH requires, and withdraws it with the selection', async () => {
    const registries = mountRegistries()
    selection['stt'] = 'fake'
    plugin.apply(ctx as never, config() as never)
    const stt = new FakeStt()
    ;(stt.info as { languages: string[] }).languages = ['en']
    ctx.aiProviders.register(providerOf('fake', undefined, undefined, undefined, stt))
    await settle()
    const provider = registries.speech.registered.get('fake')
    expect(provider?.info.languages).toEqual(['auto', 'en'])
    expect((await provider!.transcribe({ audio: new Uint8Array(32_000), language: 'en' }, new AbortController().signal)).text).toBe('heard')
    selection['stt'] = ''
    ;(ctx as unknown as { emit(name: string): void }).emit('loader/volatile-update')
    await settle()
    expect(registries.speech.registered.size).toBe(0)
  })

  it('hands DSH a failure it can classify as a harness error when its own failure class is not installed', async () => {
    const registries = mountRegistries()
    selection['stt'] = 'fake'
    plugin.apply(ctx as never, config() as never)
    const stt = new FakeStt()
    stt.failWith = new AiError('rejected', 'no')
    ctx.aiProviders.register(providerOf('fake', undefined, undefined, undefined, stt))
    await settle()
    const failure = await registries.speech.registered.get('fake')!.transcribe({ audio: new Uint8Array(32_000), language: 'auto' }, new AbortController().signal).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(HarnessError)
    expect(failure).toMatchObject({ code: 'rejected' })
  })

  it('keeps a non-AiError failure as it was and still wraps a cancellation as a harness error', async () => {
    const registries = mountRegistries()
    selection['stt'] = 'fake'
    plugin.apply(ctx as never, config() as never)
    const stt = new FakeStt()
    ctx.aiProviders.register(providerOf('fake', undefined, undefined, undefined, stt))
    await settle()
    const provider = registries.speech.registered.get('fake')!
    const boom = new Error('boom')
    stt.failWith = boom
    await expect(provider.transcribe({ audio: new Uint8Array(32_000), language: 'auto' }, new AbortController().signal)).rejects.toBe(boom)
    const cancelled = new AiError('cancelled', 'stopped')
    stt.failWith = cancelled
    await expect(provider.transcribe({ audio: new Uint8Array(32_000), language: 'auto' }, new AbortController().signal)).rejects.toMatchObject({ code: 'cancelled', cause: cancelled })
  })

  it('refuses the provider id DSH reserves for automatic choice and says why', async () => {
    const warn = vi.spyOn(ctx.logger, 'warn').mockImplementation(() => {})
    const registries = mountRegistries()
    selection['stt'] = 'auto'
    plugin.apply(ctx as never, config() as never)
    const stt = new FakeStt()
    stt.info.id = 'auto'
    ctx.aiProviders.register(providerOf('auto', undefined, undefined, undefined, stt))
    await settle()
    expect(registries.speech.registered.size).toBe(0)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('a speech provider cannot be named "auto"'))
  })
})

describe('contributing to DSH speech synthesis', () => {
  it('offers a provider that can answer in PCM, with its facts, and streams the audio', async () => {
    const registries = mountRegistries()
    selection['tts'] = 'fake'
    plugin.apply(ctx as never, config() as never)
    const tts = new PcmTts()
    tts.voiceList = [{ id: 'alloy' }, { id: 'verse' }]
    ctx.aiProviders.register(providerOf('fake', undefined, undefined, tts))
    await settle()
    const provider = registries.synthesis.registered.get('fake')!
    expect(provider.info).toEqual({ id: 'fake', name: 'FAKE', location: 'host-local', audio: { encoding: 'pcm-s16le', sampleRate: 24000 }, maxCharacters: 4096, voices: ['alloy', 'verse'] })
    const chunks: Uint8Array[] = []
    for await (const chunk of provider.synthesize({ text: 'hello', voice: 'verse' }, new AbortController().signal)) chunks.push(chunk)
    expect(new TextDecoder().decode(chunks[0])).toBe('hello')
    expect(tts.options[0]).toMatchObject({ voice: 'verse' })
  })

  it('names one default voice for a provider that cannot list its own, and leaves the choice to its configuration', async () => {
    const registries = mountRegistries()
    selection['tts'] = 'fake'
    plugin.apply(ctx as never, config() as never)
    const tts = new PcmTts()
    ctx.aiProviders.register(providerOf('fake', undefined, undefined, tts))
    await settle()
    const provider = registries.synthesis.registered.get('fake')!
    expect(provider.info.voices).toEqual(['default'])
    for await (const _chunk of provider.synthesize({ text: 'hi', voice: 'default' }, new AbortController().signal)) { /* drain */ }
    expect(tts.options[0]).not.toHaveProperty('voice', 'default')
  })

  it('offers nothing for a provider that cannot answer in PCM, and keeps serving it on its own service', async () => {
    const registries = mountRegistries()
    selection['tts'] = 'fake'
    plugin.apply(ctx as never, config() as never)
    ctx.aiProviders.register(providerOf('fake', undefined, undefined, new FakeTts()))
    await settle()
    expect(registries.synthesis.registered.size).toBe(0)
    expect(await new Response((await ctx.apiTextToSpeech.synthesize('x')).audio).text()).toBe('x')
  })

  it('withdraws the provider when it leaves', async () => {
    const registries = mountRegistries()
    selection['tts'] = 'fake'
    plugin.apply(ctx as never, config() as never)
    const remove = ctx.aiProviders.register(providerOf('fake', undefined, undefined, new PcmTts()))
    await settle()
    expect(registries.synthesis.registered.size).toBe(1)
    remove()
    await settle()
    expect(registries.synthesis.registered.size).toBe(0)
  })

  it('refuses the provider id DSH reserves for automatic choice while keeping the service available', async () => {
    const warn = vi.spyOn(ctx.logger, 'warn').mockImplementation(() => {})
    const registries = mountRegistries()
    selection['tts'] = 'auto'
    plugin.apply(ctx as never, config() as never)
    const tts = new PcmTts()
    ctx.aiProviders.register(providerOf('auto', undefined, undefined, tts))
    await settle()
    expect(registries.synthesis.registered.size).toBe(0)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('a speech provider cannot be named "auto"'))
    expect(await new Response((await ctx.apiTextToSpeech.synthesize('x')).audio).text()).toBe('x')
  })

  it('reports a non-Error voice listing failure and offers the provider once voices become available', async () => {
    const warn = vi.spyOn(ctx.logger, 'warn').mockImplementation(() => {})
    const registries = mountRegistries()
    selection['tts'] = 'fake'
    plugin.apply(ctx as never, config() as never)
    const tts = new FlakyVoicesTts()
    tts.failVoices = 'voice lookup failed'
    ctx.aiProviders.register(providerOf('fake', undefined, undefined, tts))
    await settle()
    expect(registries.synthesis.registered.size).toBe(0)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('dsh-ai-providers: DSH speech synthesis provider: voice lookup failed'))
    tts.failVoices = undefined
    tts.voiceList = [{ id: 'alloy' }]
    ;(ctx as unknown as { emit(name: string): void }).emit('loader/volatile-update')
    await settle()
    expect(registries.synthesis.registered.get('fake')?.info.voices).toEqual(['alloy'])
  })

  it('falls back to the provider id when it leaves while its voices are being listed', async () => {
    const registries = mountRegistries()
    selection['tts'] = 'fake'
    plugin.apply(ctx as never, config() as never)
    let voicesStarted!: () => void
    const started = new Promise<void>((resolve) => { voicesStarted = resolve })
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    class SlowVoicesTts extends PcmTts {
      override async voices(): Promise<TtsVoice[]> { voicesStarted(); await gate; return [{ id: 'alloy' }] }
    }
    const remove = ctx.aiProviders.register(providerOf('fake', undefined, undefined, new SlowVoicesTts()))
    await started
    remove()
    release()
    await settle()
    expect(registries.synthesis.seen[0]?.info).toMatchObject({ id: 'fake', name: 'fake', voices: ['alloy'] })
    expect(registries.synthesis.registered.size).toBe(0)
    expect(registries.synthesis.withdrawn).toContain('fake')
  })

  it('stops reading and ignores a failing cancel when the consumer leaves early', async () => {
    const registries = mountRegistries()
    selection['tts'] = 'fake'
    plugin.apply(ctx as never, config() as never)
    let cancelled = false
    const tts = new StreamTts()
    tts.voiceList = [{ id: 'alloy' }]
    tts.stream = () => new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new TextEncoder().encode('first')) },
      cancel() { cancelled = true; return Promise.reject(new Error('cancel failed')) },
    })
    ctx.aiProviders.register(providerOf('fake', undefined, undefined, tts))
    await settle()
    const provider = registries.synthesis.registered.get('fake')!
    const parts: Uint8Array[] = []
    for await (const part of provider.synthesize({ text: 'hello', voice: 'alloy' }, new AbortController().signal)) { parts.push(part); break }
    expect(parts).toHaveLength(1)
    expect(new TextDecoder().decode(parts[0])).toBe('first')
    expect(cancelled).toBe(true)
  })

  it('propagates a synthesis failure that occurs before a stream exists', async () => {
    const registries = mountRegistries()
    selection['tts'] = 'fake'
    plugin.apply(ctx as never, config() as never)
    const tts = new PcmTts()
    const failure = new AiError('unavailable', 'offline')
    tts.failWith = failure
    ctx.aiProviders.register(providerOf('fake', undefined, undefined, tts))
    await settle()
    const provider = registries.synthesis.registered.get('fake')!
    const drain = async () => { for await (const _chunk of provider.synthesize({ text: 'hello', voice: 'default' }, new AbortController().signal)) { /* drain */ } }
    await expect(drain()).rejects.toBe(failure)
  })

  it('hands a mid-stream failure to the caller after reading what was sent', async () => {
    const registries = mountRegistries()
    selection['tts'] = 'fake'
    plugin.apply(ctx as never, config() as never)
    const failure = new Error('stream broke')
    const tts = new StreamTts()
    tts.voiceList = [{ id: 'alloy' }]
    let sent = false
    tts.stream = () => new ReadableStream<Uint8Array>({
      pull(controller) {
        if (!sent) { sent = true; controller.enqueue(new TextEncoder().encode('first')); return }
        controller.error(failure)
      },
      cancel() { return Promise.reject(new Error('cancel failed')) },
    })
    ctx.aiProviders.register(providerOf('fake', undefined, undefined, tts))
    await settle()
    const provider = registries.synthesis.registered.get('fake')!
    const parts: Uint8Array[] = []
    const drain = async () => { for await (const part of provider.synthesize({ text: 'hello', voice: 'alloy' }, new AbortController().signal)) parts.push(part) }
    await expect(drain()).rejects.toBe(failure)
    expect(parts).toHaveLength(1)
  })
})
