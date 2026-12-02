import { describe, expect, it } from 'vitest'
import { expectProviderContract } from '@dsh-ai-providers/testkit'
import * as plugin from '../src/index.ts'

describe('the provider', () => {
  it('registers one provider with the runtime, offering images and its own model control, and leaves with its fiber', async () => {
    await expectProviderContract({ plugin: plugin as never, id: 'comfyui', label: 'ComfyUI', configEntryId: 'ai-comfyui', capabilities: ['image'], llm: false })
  })

  it('is configured by the settings entry it names, with defaults that point at a local server and change nothing until asked', () => {
    expect(plugin.Config).toBeTypeOf('function')
    const config = plugin.Config({}) as unknown as Record<string, { get(): unknown }>
    expect(Object.fromEntries(['imageConnection', 'imageWorkflow', 'freeAfter', 'imageSize'].map(key => [key, config[key]!.get()]))).toEqual({ imageConnection: 'comfyui', imageWorkflow: 'auto', freeAfter: 'never', imageSize: '1024x1024' })
  })

  it('declares the options every workflow has, for the settings UI', () => {
    expect(plugin.IMAGE_REQUEST_OPTIONS.map(option => option.key)).toEqual(['size', 'steps', 'seed'])
  })
})
