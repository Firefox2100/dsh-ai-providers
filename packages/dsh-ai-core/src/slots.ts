import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Capability } from './capabilities.ts'

/**
 * The slot a vendor's client plugin fills to put its configuration into the main plugin's settings
 * tab of a capability. Import this file type-only (`import type {} from '@dsh-ai-providers/core/slots'`).
 *
 * A vendor registers one entry per capability it offers, in the slot of that capability (`providerSlotName(capability)`), with `id` set to
 * `providerSlotId(capability, providerId)`, `order` and `label` (what the provider is called in the
 * list), and its component. The tab lists the entries of its capability, lets the user pick one,
 * and renders the picked entry's component.
 */
declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    /** A provider's reusable endpoint and credential configuration, shown in the shared Providers tab. */
    'ai.provider.connection': { kind: 'list'; scope: 'root'; owner: AiConnectionOwnerProps }
    'ai.provider.embedding': { kind: 'list'; scope: 'root'; owner: AiProviderOwnerProps }
    'ai.provider.rerank': { kind: 'list'; scope: 'root'; owner: AiProviderOwnerProps }
    'ai.provider.tts': { kind: 'list'; scope: 'root'; owner: AiProviderOwnerProps }
    'ai.provider.stt': { kind: 'list'; scope: 'root'; owner: AiProviderOwnerProps }
    'ai.provider.image': { kind: 'list'; scope: 'root'; owner: AiProviderOwnerProps }
    'ai.provider.decision': { kind: 'list'; scope: 'root'; owner: AiProviderOwnerProps }
    'ai.provider.music': { kind: 'list'; scope: 'root'; owner: AiProviderOwnerProps }
    /** A provider's editor of its language model routes, shown in the Language models tab. */
    'ai.provider.llm': { kind: 'list'; scope: 'root'; owner: AiLlmOwnerProps }
  }
}

/** What the Providers tab passes to each provider's connection editor. */
export interface AiConnectionOwnerProps {
  children?: never
}


/** What the Language models tab passes to the editor of a provider. */
export interface AiLlmOwnerProps {
  children?: never
}

/** What the tab passes to the component of the provider it shows. */
export interface AiProviderOwnerProps {
  capability: Capability
  children?: never
}
