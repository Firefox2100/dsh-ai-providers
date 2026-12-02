import type { ReplayEnvelope } from '@deepseek-ai/dsh-llm'

export interface GoogleReplayResponse {
  kind: 'google-interactions'
  version: 1
}

export type GoogleReplayStep = Record<string, unknown> & {
  type: 'thought' | 'model_output' | 'function_call'
}

export function googleReplaySteps(value: unknown, blockCount: number): GoogleReplayStep[] | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const envelope = value as Partial<ReplayEnvelope>
  const response = envelope.response as Partial<GoogleReplayResponse> | undefined
  if (response?.kind !== 'google-interactions' || response.version !== 1 || !Array.isArray(envelope.blocks) || envelope.blocks.length !== blockCount) return undefined
  if (!envelope.blocks.every(step => typeof step === 'object' && step !== null && ['thought', 'model_output', 'function_call'].includes(String((step as { type?: unknown }).type)))) return undefined
  return envelope.blocks as GoogleReplayStep[]
}
