import type {Context} from '@deepseek-ai/cordis'
import type {} from '@dsh-ai-providers/core'
import type {} from '@deepseek-ai/dsh-credentials'
import {Config} from './config.ts'
import {GoogleLlmService} from './llm/service.ts'
import {ENTRY_ID, PROVIDER_ID} from './ids.ts'

export {Config} from './config.ts'
export type {GoogleConnectionConfig, GoogleLlmModelConfig, GoogleLlmRouteConfig, GoogleSampling} from './config.ts'
export {connectionHeaders, validateConnection, type GoogleConnection} from './connection.ts'
export {GoogleLlmService} from './llm/service.ts'
export {wireBody, wireConversation} from './llm/serialize.ts'
export {translate} from './llm/translate.ts'
export {ENTRY_ID, PROVIDER_ID} from './ids.ts'
export const name = '@dsh-ai-providers/google'
export const inject = ['aiProviders']

export function apply(ctx: Context, config: Config): void {
  ctx.effect(() => ctx.aiProviders.register({id: PROVIDER_ID, label: 'Google AI', configEntryId: ENTRY_ID, capabilities: {}, llm: () => new GoogleLlmService({config, credentials: () => ctx.get('credentials'), attachments: () => ctx.get('attachments') as never})}), 'dsh-ai-google: provider')
}
