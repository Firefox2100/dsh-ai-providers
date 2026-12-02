import type { CredentialProvider } from '@deepseek-ai/dsh-credentials'
import { AiError, requestJson } from '@dsh-ai-providers/core'
import { connectionHeaders, type GoogleConnection } from './connection.ts'

export interface InteractionContent { type?: unknown; text?: unknown; data?: unknown; mime_type?: unknown }
export interface InteractionAnswer {
  status?: unknown
  steps?: { type?: unknown; content?: InteractionContent[] }[]
  error?: { message?: unknown }
}

const messageOf = (body: unknown): string => {
  const message = (body as InteractionAnswer | undefined)?.error?.message
  return typeof message === 'string' ? message : ''
}

export async function createInteraction(deps: { fetch: typeof fetch; connection: GoogleConnection; credentials: () => Pick<CredentialProvider, 'resolve'> | undefined; timeoutMs: number }, body: Record<string, unknown>, signal?: AbortSignal): Promise<InteractionAnswer> {
  const answer = await requestJson<InteractionAnswer>(deps.fetch, `${deps.connection.baseUrl}/interactions`, { headers: await connectionHeaders(deps.connection, deps.credentials), body }, deps.timeoutMs, messageOf, signal)
  if (answer.status === 'failed' || answer.error !== undefined) throw new AiError('unavailable', messageOf(answer) || 'the interaction failed')
  return answer
}

export function outputBlocks(answer: InteractionAnswer): InteractionContent[] {
  return (answer.steps ?? []).flatMap(step => step.type === 'model_output' && Array.isArray(step.content) ? step.content : [])
}

export function decoded(value: unknown, what: string): Uint8Array {
  if (typeof value !== 'string' || value === '') throw new AiError('unavailable', `the interaction answered without ${what}`)
  const encoded = value.trim()
  if (encoded === '' || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded) || encoded.length % 4 === 1) throw new AiError('unavailable', `the interaction answered with invalid ${what}`)
  try { return Buffer.from(encoded, 'base64') } catch (error) { throw new AiError('unavailable', `the interaction answered with invalid ${what}`, { cause: error }) }
}
