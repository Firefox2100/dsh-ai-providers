# DSH AI Providers

[![Quality gate status](https://sonarcloud.io/api/project_badges/measure?project=Firefox2100_dsh-ai-providers&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=Firefox2100_dsh-ai-providers) [![Security Rating](https://sonarcloud.io/api/project_badges/measure?project=Firefox2100_dsh-ai-providers&metric=security_rating)](https://sonarcloud.io/summary/new_code?id=Firefox2100_dsh-ai-providers) [![Reliability Rating](https://sonarcloud.io/api/project_badges/measure?project=Firefox2100_dsh-ai-providers&metric=reliability_rating)](https://sonarcloud.io/summary/new_code?id=Firefox2100_dsh-ai-providers)

Reusable, provider-neutral AI services for [DeepSeek Harness](https://github.com/DeepSeek-AI/DeepSeek-Harness).

English | [简体中文](./README.zh-CN.md)

DSH AI Providers is infrastructure for plugins that need AI capabilities beyond a single model backend. Users register a vendor connection and credential once, then reuse it for every capability that vendor supplies. Consumer plugins call stable services instead of implementing credentials, provider selection, concurrency control, and vendor APIs themselves.

It currently covers:

- language models;
- embeddings and reranking;
- typed, probability-backed decisions;
- text-to-speech and speech-to-text;
- image generation.

The project is primarily useful to plugin developers and to users of plugins built on it. Installing it alone does not add an assistant or start making AI requests: configure the providers you need, then install or build a plugin that consumes the services.

## Why use it

- Configure a connection and DSH-managed credential once instead of repeating secrets in every feature or plugin.
- Let users choose or change providers without coupling consumer plugins to vendor-specific APIs.
- Share capability contracts, live configuration, concurrency limits, and optional tracing across plugins.
- Retain vendor-specific controls where a common interface would otherwise hide useful behavior.

The provider-neutral contracts are the foundation. A provider can be added behind those contracts without requiring each consumer plugin to add another vendor transport.

## How it fits together

```text
consumer plugin
      |
      v
@dsh-ai-providers/core contracts
      |
      v
@dsh-ai-providers/runtime
      |
      +-- OpenAI-compatible
      +-- LocalAI
      +-- Anthropic
      +-- Ollama
      +-- Cohere
      +-- DashScope
      +-- Jina
      +-- TypeSafe
```

Consumer plugins depend on the contracts, not a particular vendor package. The runtime exposes the provider selected in the profile and applies shared concurrency controls. Provider packages keep ownership of their connections, request defaults, and vendor-specific settings.

## Documentation

- [Documentation](https://firefox2100.github.io/dsh-ai-providers/docs/intro)
- [简体中文文档](https://firefox2100.github.io/dsh-ai-providers/zh-Hans/docs/intro)
- [Installation](https://firefox2100.github.io/dsh-ai-providers/docs/getting-started/installation)
- [Configuration](https://firefox2100.github.io/dsh-ai-providers/docs/getting-started/configuration)
- [Using services from another plugin](https://firefox2100.github.io/dsh-ai-providers/docs/consumers/using-services)
- [Core contract reference](https://firefox2100.github.io/dsh-ai-providers/docs/reference/core-contracts)
- [Creating a provider package](https://firefox2100.github.io/dsh-ai-providers/docs/providers/creating-provider)

## Packages

| Package | Purpose |
| --- | --- |
| `@dsh-ai-providers/core` | Provider-neutral service contracts, errors, and shared types |
| `@dsh-ai-providers/openai-compatible` | Reusable OpenAI-compatible wire transports; not a plugin |
| `@dsh-ai-providers/runtime` | Provider registry, service selection, concurrency control, optional tracing, API routes, and settings UI |
| `@dsh-ai-providers/openai` | OpenAI-compatible language models, embeddings, decisions, TTS, file and live STT, and image generation |
| `@dsh-ai-providers/localai` | LocalAI language models, embeddings, reranking, decisions, TTS, file and live STT, and image generation |
| `@dsh-ai-providers/anthropic` | Language models through Anthropic's native Messages API |
| `@dsh-ai-providers/ollama` | Language models and embeddings through Ollama's native API |
| `@dsh-ai-providers/cohere` | Language models, embeddings, and reranking through Cohere's native API |
| `@dsh-ai-providers/dashscope` | Language models, embeddings, reranking, speech, and images through Alibaba Cloud DashScope's native API (Qwen) |
| `@dsh-ai-providers/comfyui` | Image generation on a ComfyUI server by filling workflow templates, with a model control that frees its memory |
| `@dsh-ai-providers/forge` | Image generation and changing pictures on a Stable Diffusion WebUI Forge server, with a model control that unloads its checkpoint |
| `@dsh-ai-providers/google` | Language models, embeddings, image generation, music generation, speech synthesis, and transcription through Google's native Gemini APIs |
| `@dsh-ai-providers/jina` | Reranking and embeddings through Jina's API |
| `@dsh-ai-providers/typesafe` | Decisions from TypeSafe's hosted Jev model |
| `@dsh-ai-providers/jina-cohere` | Reusable Jina- and Cohere-style rerank and embedding transports; not a plugin |
| `@dsh-ai-providers/systemone` | Reusable System One decision transport; not a plugin |
| `@dsh-ai-providers/all` | Metadata-only DSH bundle containing the runtime and every provider maintained by this project |

See the individual provider guides for configuration and supported features:

- [OpenAI-compatible](https://firefox2100.github.io/dsh-ai-providers/docs/official-providers/openai)
- [LocalAI](https://firefox2100.github.io/dsh-ai-providers/docs/official-providers/localai)
- [Anthropic](https://firefox2100.github.io/dsh-ai-providers/docs/official-providers/anthropic)
- [Ollama](https://firefox2100.github.io/dsh-ai-providers/docs/official-providers/ollama)
- [Cohere](https://firefox2100.github.io/dsh-ai-providers/docs/official-providers/cohere)
- [DashScope](https://firefox2100.github.io/dsh-ai-providers/docs/official-providers/dashscope)
- [ComfyUI](https://firefox2100.github.io/dsh-ai-providers/docs/official-providers/comfyui)
- [Forge](https://firefox2100.github.io/dsh-ai-providers/docs/official-providers/forge)
- [Google AI](https://firefox2100.github.io/dsh-ai-providers/docs/official-providers/google)
- [Jina](https://firefox2100.github.io/dsh-ai-providers/docs/official-providers/jina)
- [TypeSafe](https://firefox2100.github.io/dsh-ai-providers/docs/official-providers/typesafe)

## Installation

DSH AI Providers requires Node.js `^24.22.3 || >=26.13.1` and currently targets DSH `>=0.3.0-rc.1 <0.3.1`.

Install the bundle into a DSH profile:

```bash
dsh plugin --profile <profile> add @dsh-ai-providers/all
```

The bundle installs the runtime and all provider packages maintained by this project. Restart the profile, configure reusable endpoints and credentials under **Settings > Providers**, then choose models and parameters in each service page. Individual packages may also be installed separately for a custom deployment.

To use these language-model routes in place of DSH's stock routes, disable `@deepseek-ai/dsh-llm-pi-ai` and the stock `ui-settings-models` settings page in that profile. Keep DSH's core `llm` service enabled. For DSH Voice Input, keep its speech-to-text registry enabled but select the API-backed provider instead of the built-in SenseVoice provider.

This is an independent project maintained by Firefox2100. It is not an official DeepSeek Harness project and is not maintained or endorsed by the DSH maintainers.

## For plugin developers

Consumer plugins normally add `@dsh-ai-providers/core` as a dependency and request the services they use from the Cordis context. Provider authors implement the same contracts and register their capabilities with the runtime.

Start with [Using services](https://firefox2100.github.io/dsh-ai-providers/docs/consumers/using-services) for a consumer integration, or [Creating a provider](https://firefox2100.github.io/dsh-ai-providers/docs/providers/creating-provider) for a new backend. The [core contract reference](https://firefox2100.github.io/dsh-ai-providers/docs/reference/core-contracts) documents lifecycle rules, errors, and request types.

## Development

Requires Node.js `^24.22.3 || >=26.13.1` and pnpm.

```bash
pnpm install
pnpm run typecheck
pnpm run test
pnpm run build
pnpm run release:check
```

See [Contributing](./CONTRIBUTING.md) for branch and release policy.

## License

[GPL-3.0-only](./LICENSE)
