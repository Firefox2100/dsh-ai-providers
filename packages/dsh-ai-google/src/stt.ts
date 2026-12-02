import type { CredentialProvider } from '@deepseek-ai/dsh-credentials'
import { AiError, SttService, type RequestOption, type SpeechInput, type SpeechProviderInfo, type Transcript } from '@dsh-ai-providers/core'
import type { Config } from './config.ts'
import type { GoogleConnection } from './connection.ts'
import { createInteraction, outputBlocks } from './interaction.ts'

export const STT_REQUEST_OPTIONS:readonly RequestOption[]=[{key:'language',type:'string',label:{en:'Language',zh:'语言'},description:{en:'BCP-47 language hint such as en-US; leave empty or use auto for detection.',zh:'BCP-47 语言提示，例如 en-US；留空或使用 auto 则自动检测。'}}]
type Settings=Pick<Config,'sttModel'|'sttPrompt'|'mediaTimeoutMs'>
export interface GoogleSttDeps{config:Settings;provider:string;connection:()=>GoogleConnection;credentials:()=>Pick<CredentialProvider,'resolve'>|undefined;fetch?:typeof fetch}
function waveSeconds(audio:Uint8Array):number{if(audio.byteLength<44)return 0;const view=new DataView(audio.buffer,audio.byteOffset,audio.byteLength),rate=view.getUint32(28,true);return rate===0?0:view.getUint32(40,true)/rate}

export class GoogleSttService extends SttService{
  private readonly send:typeof fetch
  constructor(private readonly deps:GoogleSttDeps){super();this.send=deps.fetch??fetch}
  get provider(){return this.deps.provider}get model(){return this.deps.config.sttModel.get()}
  readonly info:SpeechProviderInfo={id:'google',name:'Google AI',location:'cloud',languages:['auto']}
  async transcribe(input:SpeechInput,signal:AbortSignal):Promise<Transcript>{
    if(input.audio.byteLength===0)throw new AiError('invalid-input','the audio recording is empty');if(signal.aborted)throw new AiError('cancelled','cancelled')
    const model=this.model.trim();if(model==='')throw new AiError('not-configured','no speech-to-text model is configured');const started=performance.now(),prompt=this.deps.config.sttPrompt.get().trim()
    const answer=await createInteraction({fetch:this.send,connection:this.deps.connection(),credentials:this.deps.credentials,timeoutMs:this.deps.config.mediaTimeoutMs.get()},{model,input:[...(prompt===''?[]:[{type:'text',text:prompt}]),{type:'audio',data:Buffer.from(input.audio).toString('base64'),mime_type:'audio/wav'}],response_format:{type:'text'},generation_config:{transcription_config:{mode:'verbatim',...input.language===''||input.language==='auto'?{}:{language_codes:[input.language]}}},store:false},signal)
    const text=outputBlocks(answer).flatMap(block=>block.type==='text'&&typeof block.text==='string'?[block.text]:[]).join('').trim();if(text==='')throw new AiError('unavailable','the interaction answered without a transcript')
    return{text,audioSeconds:waveSeconds(input.audio),inferenceSeconds:(performance.now()-started)/1000}
  }
}
