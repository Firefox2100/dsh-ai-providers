import { describe, expect, it } from 'vitest'
import { BASIC_IMAGE_CAPABILITIES, ImageGenerationService, type ImageCapabilities, type ImageGenerationResult } from '@dsh-ai-providers/core'
import { ConfiguredImageGeneration } from '../src/index.ts'

class Capable extends ImageGenerationService {
  readonly provider = 'capable'
  readonly model = 'paint'
  override capabilities(): ImageCapabilities { return { negativePrompt: true, seed: true, size: true, steps: true, references: 'repaint', maxCount: 4, formats: ['image/png'] } }
  generate(): Promise<ImageGenerationResult> { return Promise.resolve({ model: this.model, images: [] }) }
}

const configured = (selected: () => string, service: ImageGenerationService) => new ConfiguredImageGeneration({ selected, registry: { get: (id: string) => (id === 'capable' ? { capabilities: { image: () => service } } : undefined) as never } })

describe('the configured image service', () => {
  it('answers with the capabilities of the selected provider, and the basic ones while none is selected', () => {
    let selected = 'capable'
    const service = configured(() => selected, new Capable())
    expect(service.capabilities()).toMatchObject({ negativePrompt: true, size: true, references: 'repaint', maxCount: 4 })
    selected = ''
    expect(service.capabilities()).toEqual(BASIC_IMAGE_CAPABILITIES)
  })

  it('asks the selected provider about a workflow, says a provider without workflows cannot take one, and refuses while none is selected', async () => {
    let selected = 'capable'
    const service = configured(() => selected, new Capable())
    expect((await service.checkWorkflow({ graph: {} })).problems).toEqual(['the image service of capable does not take workflows'])
    selected = ''
    await expect(service.checkWorkflow({})).rejects.toThrow('no image generation provider is selected')
  })
})
