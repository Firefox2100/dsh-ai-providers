import { Context, Service } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import { AiError, type TtsOptions, type TtsPcm, type TtsResult, type TtsVoice } from '@dsh-ai-providers/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as plugin from '../src/index.ts'
import type { DshSpeechProvider, DshSynthesisProvider } from '../src/index.ts'
import { FakeStt, FakeTts, providerOf, settle } from './support.ts'

/** Stands in for one of DSH's provider registries: it keeps what is registered and says when it is withdrawn. */
class FakeRegistry<Provider extends { info: { id: string } }> extends Service {
  readonly registered = new Map<string, Provider>()
  withdrawn: string[] = []
  constructor(ctx: Context, name: string) { super(ctx, name) }
  register(provider: Provider): () => Promise<void> {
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
    await expect(registries.speech.registered.get('fake')!.transcribe({ audio: new Uint8Array(), language: 'auto' }, new AbortController().signal)).rejects.toBeInstanceOf(HarnessError)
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
})
