/**
 * Compile-time proof that what this plugin hands to DSH's speech registries is what those registries take. The runtime
 * keeps its own copy of the shapes (DSH's speech packages are experimental and optional), so a change in DSH's types
 * fails `pnpm typecheck` here instead of a registration at run time.
 */
import type { SpeechFailureCode as DshSpeechFailureCode, SpeechProvider } from '@deepseek-ai/dsh-experimental-speech-to-text/types'
import type { SynthesisFailureCode as DshSynthesisFailureCode, SynthesisProvider } from '@deepseek-ai/dsh-text-to-speech'
import type { DshSpeechProvider, DshSynthesisProvider, SpeechFailureCode, SynthesisFailureCode } from '../../dsh-ai-providers/src/host/dsh-speech.ts'

/** DSH brands its provider ids; the plugin brands them at the registration call and checks the rest. */
type Unbranded<T extends { info: { id: unknown } }> = Omit<T, 'info'> & { info: Omit<T['info'], 'id'> & { id: string } }
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
type Expect<T extends true> = T

export type DshSpeechContract = [
  Expect<DshSpeechProvider extends Unbranded<SpeechProvider> ? true : false>,
  Expect<DshSynthesisProvider extends Unbranded<SynthesisProvider> ? true : false>,
  Expect<Same<SpeechFailureCode, DshSpeechFailureCode>>,
  Expect<Same<SynthesisFailureCode, DshSynthesisFailureCode>>,
]
