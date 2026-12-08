import { describe, expect, it } from 'vitest'
import { expectProviderContract } from '@dsh-ai-providers/testkit'
import * as plugin from '../src/index.ts'

describe('the provider', () => {
  it('registers one provider with the runtime, offering images and its own model control, and leaves with its fiber', async () => {
    await expectProviderContract({ plugin: plugin as never, id: 'forge', label: 'Forge', configEntryId: 'ai-forge', capabilities: ['image'], llm: false })
  })

  it('is configured by the settings entry it names, with defaults that point at a local server and change nothing until asked', () => {
    const config = plugin.Config({}) as unknown as Record<string, { get(): unknown }>
    expect(Object.fromEntries(['imageConnection', 'imageModel', 'freeAfter', 'imageSize'].map(key => [key, config[key]!.get()]))).toEqual({ imageConnection: 'forge', imageModel: '', freeAfter: 'never', imageSize: '1024x1024' })
  })

  it('declares the options a request may set, for the settings UI', () => {
    expect(plugin.IMAGE_REQUEST_OPTIONS.map(option => option.key)).toEqual(['size', 'steps', 'seed', 'sampler', 'scheduler', 'cfg_scale'])
  })
})
