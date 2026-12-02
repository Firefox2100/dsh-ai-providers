import type { CredentialProvider } from '@deepseek-ai/dsh-credentials'
import { AiError, requestJson, TtsService, type RequestOption, type TtsOptions, type TtsResult, type TtsVoice } from '@dsh-ai-providers/core'
import type { Config } from './config.ts'
import { connectionHeaders, type GoogleConnection } from './connection.ts'
import { createInteraction, decoded, outputBlocks } from './interaction.ts'

export interface GoogleTtsOptions extends TtsOptions { style?:string; format?:'audio/wav'|'audio/l16'|'audio/mulaw'|'audio/alaw'; sampleRate?:number }
export const TTS_REQUEST_OPTIONS:readonly RequestOption[]=[
  {key:'voice',type:'string',label:{en:'Voice',zh:'声音'},description:{en:'A prebuilt or custom Google voice id; leave empty to use the provider setting.',zh:'Google 预置或自定义声音标识；留空则使用提供方设置。'}},
  {key:'style',type:'string',label:{en:'Speaking style',zh:'朗读风格'},description:{en:'Natural-language direction for style, accent, pace and tone.',zh:'以自然语言说明风格、口音、速度和语气。'}},
  {key:'format',type:'string',label:{en:'Audio format',zh:'音频格式'},description:{en:'audio/wav, audio/l16, audio/mulaw or audio/alaw.',zh:'audio/wav、audio/l16、audio/mulaw 或 audio/alaw。'}},
  {key:'sampleRate',type:'integer',label:{en:'Sample rate',zh:'采样率'},description:{en:'Output sample rate in Hz.',zh:'输出采样率（Hz）。'},min:8000},
]
type Settings=Pick<Config,'ttsModel'|'ttsVoice'|'ttsStyle'|'ttsFormat'|'ttsSampleRate'|'mediaTimeoutMs'>
export interface GoogleTtsDeps{config:Settings;provider:string;connection:()=>GoogleConnection;credentials:()=>Pick<CredentialProvider,'resolve'>|undefined;fetch?:typeof fetch}

const streamOf=(data:Uint8Array)=>new ReadableStream<Uint8Array>({start(controller){controller.enqueue(data);controller.close()}})

export class GoogleTtsService extends TtsService<GoogleTtsOptions>{
  private readonly send:typeof fetch
  constructor(private readonly deps:GoogleTtsDeps){super();this.send=deps.fetch??fetch}
  get provider(){return this.deps.provider}get model(){return this.deps.config.ttsModel.get()}
  async synthesize(text:string,options:GoogleTtsOptions={}):Promise<TtsResult>{
    if(text.trim()==='')throw new AiError('invalid-input','the text is empty');if(options.signal?.aborted===true)throw new AiError('cancelled','cancelled')
    const model=this.model.trim(),voice=(options.voice??this.deps.config.ttsVoice.get()).trim();if(model==='')throw new AiError('not-configured','no text-to-speech model is configured');if(voice==='')throw new AiError('not-configured','no text-to-speech voice is configured')
    const style=options.style??this.deps.config.ttsStyle.get(),format=options.format??this.deps.config.ttsFormat.get(),sampleRate=options.sampleRate??this.deps.config.ttsSampleRate.get()
    const content={type:'text',text,...style.trim()===''?{}:{annotations:[{type:'speech_metadata',style}]}}
    const answer=await createInteraction({fetch:this.send,connection:this.deps.connection(),credentials:this.deps.credentials,timeoutMs:this.deps.config.mediaTimeoutMs.get()},{model,input:[{type:'user_input',content:[content]}],response_format:{type:'audio',mime_type:format,...sampleRate>0?{sample_rate:sampleRate}:{}},generation_config:{speech_config:[{voice}]},store:false},options.signal)
    const audio=outputBlocks(answer).find(block=>block.type==='audio');if(audio===undefined)throw new AiError('unavailable','the interaction answered without audio')
    const mediaType=typeof audio.mime_type==='string'?audio.mime_type:format;return{audio:streamOf(decoded(audio.data,'audio data')),mediaType,model}
  }
  override async voices(options:{signal?:AbortSignal}={}):Promise<TtsVoice[]>{
    const connection=this.deps.connection();const answer=await requestJson<{voices?:unknown;error?:{message?:unknown}}>(this.send,`${connection.baseUrl}/voices`,{headers:await connectionHeaders(connection,this.deps.credentials)},this.deps.config.mediaTimeoutMs.get(),body=>typeof(body as {error?:{message?:unknown}})?.error?.message==='string'?String((body as {error:{message:string}}).error.message):'',options.signal)
    return Array.isArray(answer.voices)?answer.voices.flatMap(value=>{if(typeof value!=='object'||value===null)return[];const row=value as Record<string,unknown>,id=typeof row['id']==='string'?row['id']:'';return id===''?[]:[{id,...typeof row['display_name']==='string'?{name:row['display_name']}: {},...typeof row['description']==='string'?{description:row['description']}: {}}]}):[]
  }
}
