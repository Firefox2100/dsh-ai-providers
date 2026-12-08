# @dsh-ai-providers/forge

[Stable Diffusion WebUI Forge](https://github.com/lllyasviel/stable-diffusion-webui-forge) image generation for DeepSeek Harness.

The plugin plugs a Forge server you run (started with `--api`) into the shared runtime as the image provider. It draws from a prompt with a negative prompt, size, steps, seed, sampler, scheduler and CFG scale, can render a second larger pass when a request asks for more detail, and can change a picture: all of it, or only where a mask is white. The checkpoint is the one the profile names, checked against the server's list. It also registers a model control, so a residency manager can ask whether the server is drawing and have it unload its checkpoint. Any server of the same web API (AUTOMATIC1111's WebUI) works the same way.

Forge has no workflow graphs: a consumer that chooses workflows sees that it takes none.

Installing it alone does not add an assistant or invoke Forge; a consumer plugin must use its image service.

## Install

Install [`@dsh-ai-providers/all`](https://www.npmjs.com/package/@dsh-ai-providers/all) for the complete project-maintained bundle, or add this package alongside the runtime in a custom deployment:

```bash
dsh plugin --profile <profile> add @dsh-ai-providers/runtime
dsh plugin --profile <profile> add @dsh-ai-providers/forge
```

The runtime command activates the shared registry and settings surface. Installing this package also downloads the runtime as a package dependency, but DSH activates bundle layers explicitly, so both commands are needed.

[Provider documentation](https://firefox2100.github.io/dsh-ai-providers/docs/official-providers/forge)

Licensed under GPL-3.0-only.
