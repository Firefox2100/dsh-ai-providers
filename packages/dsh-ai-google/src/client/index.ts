import type {Context} from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@dsh-ai-providers/core/slots'
import {providerSlotId,providerSlotName} from '@dsh-ai-providers/core'
import {ENTRY_ID,PROVIDER_ID} from '../ids.ts'
import {Controller} from './controller.ts'
import {Connections,EmbeddingSettings,ImageSettings,LlmSettings,MusicSettings,SttSettings,TtsSettings} from './Settings.tsx'
import {dictionaries,type Key} from './locales.ts'
declare module '@deepseek-ai/dsh-client-ui-slots/client'{interface LocaleNamespaceMap{'ai.google':Key}}
export const inject=['slots','locale','configForms'];const N='ai.google'
export function apply(ctx:Context){const t=ctx.locale.bind(N);ctx.effect(()=>ctx.locale.register(N,dictionaries),'dsh-ai-google: dictionaries');const controller=new Controller(ctx.configForms.get(ENTRY_ID));controller.start();ctx.effect(()=>()=>controller.dispose(),'dsh-ai-google: form');const card=(capability:'embedding'|'image'|'tts'|'music'|'stt',component:unknown)=>ctx.configForms.whileServed([ENTRY_ID],()=>ctx.slots.inject(providerSlotName(capability),()=>ctx.slots.register({name:providerSlotName(capability),id:providerSlotId(capability,PROVIDER_ID),order:1,label:()=>t('label'),locale:N,inject:()=>controller.inject()},component as never)));ctx.effect(()=>ctx.configForms.whileServed([ENTRY_ID],()=>ctx.slots.inject('ai.provider.connection',()=>ctx.slots.register({name:'ai.provider.connection',id:`connection:${PROVIDER_ID}`,order:1,label:()=>t('label'),locale:N,inject:()=>controller.inject()},Connections as never))),'dsh-ai-google: provider connection entry');ctx.effect(()=>ctx.configForms.whileServed([ENTRY_ID],()=>ctx.slots.inject('ai.provider.llm',()=>ctx.slots.register({name:'ai.provider.llm',id:`llm:${PROVIDER_ID}`,order:1,label:()=>t('label'),locale:N,inject:()=>controller.inject()},LlmSettings as never))),'dsh-ai-google: llm');ctx.effect(()=>card('embedding',EmbeddingSettings),'dsh-ai-google: embedding');ctx.effect(()=>card('image',ImageSettings),'dsh-ai-google: image');ctx.effect(()=>card('tts',TtsSettings),'dsh-ai-google: tts');ctx.effect(()=>card('music',MusicSettings),'dsh-ai-google: music');ctx.effect(()=>card('stt',SttSettings),'dsh-ai-google: stt')}
