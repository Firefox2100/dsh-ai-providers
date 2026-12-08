import type {Context} from '@deepseek-ai/cordis'
import type {} from '@dsh-ai-providers/core'
import type {} from '@deepseek-ai/dsh-credentials'
import {Config} from './config.ts'
import {GoogleLlmService} from './llm/service.ts'
import {EMBEDDING_REQUEST_OPTIONS, GoogleEmbeddingService, googleEmbeddingConnection} from './embedding.ts'
import {GoogleImageService,IMAGE_REQUEST_OPTIONS} from './image.ts'
import {GoogleTtsService,TTS_REQUEST_OPTIONS} from './tts.ts'
import {GoogleMusicService,MUSIC_REQUEST_OPTIONS} from './music.ts'
import {GoogleSttService,STT_REQUEST_OPTIONS} from './stt.ts'
import {resolveConnection} from './connection.ts'
import {ENTRY_ID, PROVIDER_ID} from './ids.ts'

export {Config} from './config.ts'
export type {GoogleConnectionConfig, GoogleLlmModelConfig, GoogleLlmRouteConfig, GoogleSampling} from './config.ts'
export {connectionHeaders, resolveConnection, validateConnection, type GoogleConnection} from './connection.ts'
export {GoogleLlmService} from './llm/service.ts'
export {wireBody, wireConversation} from './llm/serialize.ts'
export {translate} from './llm/translate.ts'
export {EMBEDDING_REQUEST_OPTIONS, GoogleEmbeddingService, googleEmbeddingConnection, type GoogleEmbedOptions} from './embedding.ts'
export {GoogleImageService,IMAGE_REQUEST_OPTIONS,type GoogleImageOptions} from './image.ts'
export {GoogleTtsService,TTS_REQUEST_OPTIONS,type GoogleTtsOptions} from './tts.ts'
export {GoogleMusicService,MUSIC_REQUEST_OPTIONS,musicPrompt,type GoogleMusicOptions} from './music.ts'
export {GoogleSttService,STT_REQUEST_OPTIONS} from './stt.ts'
export {ENTRY_ID, PROVIDER_ID} from './ids.ts'
export const name = '@dsh-ai-providers/google'
export const inject = ['aiProviders']

export function apply(ctx: Context, config: Config): void {
  const connection=(id:{get():string},purpose:string)=>resolveConnection(config.connections.get(),id.get(),purpose)
  ctx.effect(() => ctx.aiProviders.register({id: PROVIDER_ID, label: 'Google AI', configEntryId: ENTRY_ID, capabilities: {
    embedding: () => new GoogleEmbeddingService({config, provider: PROVIDER_ID, connection: () => googleEmbeddingConnection(config), credentials: () => ctx.get('credentials')}),
    image:()=>new GoogleImageService({config,provider:PROVIDER_ID,connection:()=>connection(config.imageConnection,'image'),credentials:()=>ctx.get('credentials')}),
    tts:()=>new GoogleTtsService({config,provider:PROVIDER_ID,connection:()=>connection(config.ttsConnection,'text-to-speech'),credentials:()=>ctx.get('credentials')}),
    music:()=>new GoogleMusicService({config,provider:PROVIDER_ID,connection:()=>connection(config.musicConnection,'music'),credentials:()=>ctx.get('credentials')}),
    stt:()=>new GoogleSttService({config,provider:PROVIDER_ID,connection:()=>connection(config.sttConnection,'speech-to-text'),credentials:()=>ctx.get('credentials')}),
  }, llm: () => new GoogleLlmService({config, credentials: () => ctx.get('credentials'), attachments: () => ctx.get('attachments') as never}), requestOptions: {embedding: EMBEDDING_REQUEST_OPTIONS,image:IMAGE_REQUEST_OPTIONS,tts:TTS_REQUEST_OPTIONS,music:MUSIC_REQUEST_OPTIONS,stt:STT_REQUEST_OPTIONS}}), 'dsh-ai-google: provider')
}
