# @dsh-ai-providers/comfyui

[ComfyUI](https://github.com/comfyanonymous/ComfyUI) image generation for DeepSeek Harness.

The plugin plugs a ComfyUI server you run into the shared runtime as the image provider. ComfyUI has no fixed request, so the provider fills a workflow template with the request (three are built in; custom ones are JSON documents), checks it against the node list and model files the server reports, queues it and returns the picture with the seed it used. It also registers a model control, so a residency manager can ask whether the server is working and have it free its memory.

Installing it alone does not add an assistant or invoke ComfyUI; a consumer plugin must use its image service.

## Install

Install [`@dsh-ai-providers/all`](https://www.npmjs.com/package/@dsh-ai-providers/all) for the complete project-maintained bundle, or add this package alongside the runtime in a custom deployment:

```bash
dsh plugin --profile <profile> add @dsh-ai-providers/runtime
dsh plugin --profile <profile> add @dsh-ai-providers/comfyui
```

The runtime command activates the shared registry and settings surface. Installing this package also downloads the runtime as a package dependency, but DSH activates bundle layers explicitly, so both commands are needed.

[Provider documentation](https://firefox2100.github.io/dsh-ai-providers/docs/official-providers/comfyui)

Licensed under GPL-3.0-only.
