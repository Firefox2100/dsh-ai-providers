import { credentialRef, type CredentialProvider } from '@deepseek-ai/dsh-credentials'
import { credentialHeaders, validateHttpConnection, type HttpConnection } from '@dsh-ai-providers/core'
import type { GoogleConnectionConfig } from './config.ts'

export type GoogleConnection = HttpConnection

export function validateConnection(connection: GoogleConnectionConfig): GoogleConnection {
  return validateHttpConnection(connection)
}

/** The Gemini Developer API reads its key from `x-goog-api-key`. */
export function connectionHeaders(connection: GoogleConnection, credentials: () => Pick<CredentialProvider, 'resolve'> | undefined): Promise<Record<string, string>> {
  const provider = credentials()
  return credentialHeaders(connection, provider === undefined ? undefined : () => provider.resolve(credentialRef(connection.apiKeyRef)), { name: 'x-goog-api-key', format: value => value })
}
