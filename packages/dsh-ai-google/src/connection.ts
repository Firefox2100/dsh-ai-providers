import { credentialRef, type CredentialProvider } from '@deepseek-ai/dsh-credentials'
import { credentialHeaders, validateHttpConnection, type HttpConnection } from '@dsh-ai-providers/core'
import type { GoogleConnectionConfig } from './config.ts'
import { AiError } from '@dsh-ai-providers/core'

export type GoogleConnection = HttpConnection

export function validateConnection(connection: GoogleConnectionConfig): GoogleConnection {
  return validateHttpConnection(connection)
}

export function resolveConnection(connections: readonly GoogleConnectionConfig[], id: string, purpose: string): GoogleConnection {
  const connection = connections.find(candidate => candidate.id === id)
  if (connection === undefined) throw new AiError('not-configured', id === '' ? `no ${purpose} connection is selected` : `the ${purpose} connection "${id}" does not exist`)
  return validateConnection(connection)
}

/** The Gemini Developer API reads its key from `x-goog-api-key`. */
export function connectionHeaders(connection: GoogleConnection, credentials: () => Pick<CredentialProvider, 'resolve'> | undefined): Promise<Record<string, string>> {
  const provider = credentials()
  return credentialHeaders(connection, provider === undefined ? undefined : () => provider.resolve(credentialRef(connection.apiKeyRef)), { name: 'x-goog-api-key', format: value => value })
}
