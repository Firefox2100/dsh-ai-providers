import { describe, expect, it } from 'vitest'
import { GoogleImageService } from '../src/image.ts'
import { GoogleTtsService } from '../src/tts.ts'
import { GoogleSttService } from '../src/stt.ts'

const field=<T>(value:T)=>({get:()=>value})
const connection=()=>({baseUrl:'https://generativelanguage.googleapis.com/v1beta',apiKeyRef:'KEY'})
const credentials=()=>({resolve:async()=>({value:'secret',source:'file'})}) as never
const answer=(content:unknown[])=>Response.json({status:'completed',steps:[{type:'model_output',content}]})

describe('Google image generation',()=>{
  it('sends references and native image format controls',async()=>{let body:any
    const service=new GoogleImageService({provider:'google',config:{imageModel:field('gemini-nano-banana-2.1'),imageAspectRatio:field('1:1'),imageSize:field('1K'),mediaTimeoutMs:field(1000)},connection,credentials,fetch:(async(_url:string,init:RequestInit)=>{body=JSON.parse(String(init.body));return answer([{type:'text',text:'refined prompt'},{type:'image',data:Buffer.from('png').toString('base64'),mime_type:'image/png'}])}) as never})
    const result=await service.generate('draw',{size:'1600x900',imageSize:'2K',references:[{data:new Blob(['ref'],{type:'image/jpeg'})}]})
    expect(body).toMatchObject({model:'gemini-nano-banana-2.1',response_format:{type:'image',aspect_ratio:'16:9',image_size:'2K'},store:false,input:[{type:'text',text:'draw'},{type:'image',mime_type:'image/jpeg'}]})
    expect(result.images[0]).toMatchObject({mediaType:'image/png',revisedPrompt:'refined prompt'})
    expect(await result.images[0]!.data.text()).toBe('png')
  })
})

describe('Google speech synthesis',()=>{
  it('maps voice, style and audio format to Interactions',async()=>{let body:any
    const service=new GoogleTtsService({provider:'google',config:{ttsModel:field('gemini-3.8-flash-tts'),ttsVoice:field('Kore'),ttsStyle:field('warm'),ttsFormat:field('audio/wav' as const),ttsSampleRate:field(24000),mediaTimeoutMs:field(1000)},connection,credentials,fetch:(async(_url:string,init:RequestInit)=>{body=JSON.parse(String(init.body));return answer([{type:'audio',data:Buffer.from('wav').toString('base64'),mime_type:'audio/wav'}])}) as never})
    const result=await service.synthesize('hello',{voice:'Puck',style:'bright'})
    expect(body).toMatchObject({model:'gemini-3.8-flash-tts',input:[{type:'user_input',content:[{type:'text',text:'hello',annotations:[{type:'speech_metadata',style:'bright'}]}]}],response_format:{type:'audio',mime_type:'audio/wav',sample_rate:24000},generation_config:{speech_config:[{voice:'Puck'}]}})
    const reader=result.audio.getReader();expect(Buffer.from((await reader.read()).value!).toString()).toBe('wav')
  })
  it('lists native voices',async()=>{const service=new GoogleTtsService({provider:'google',config:{ttsModel:field('m'),ttsVoice:field('Kore'),ttsStyle:field(''),ttsFormat:field('audio/wav' as const),ttsSampleRate:field(24000),mediaTimeoutMs:field(1000)},connection,credentials,fetch:(async()=>Response.json({voices:[{id:'Kore',display_name:'Kore',description:'Firm'}]})) as never});await expect(service.voices()).resolves.toEqual([{id:'Kore',name:'Kore',description:'Firm'}])})
})

describe('Google transcription',()=>{
  it('sends canonical WAV audio and a language hint',async()=>{let body:any
    const service=new GoogleSttService({provider:'google',config:{sttModel:field('gemini-3.5-transcribe'),sttPrompt:field('Return only the transcript.'),mediaTimeoutMs:field(1000)},connection,credentials,fetch:(async(_url:string,init:RequestInit)=>{body=JSON.parse(String(init.body));return answer([{type:'text',text:'hello world'}])}) as never})
    const audio=new Uint8Array(44);const transcript=await service.transcribe({audio,language:'en-US'},new AbortController().signal)
    expect(body).toMatchObject({model:'gemini-3.5-transcribe',input:[{type:'text',text:'Return only the transcript.'},{type:'audio',mime_type:'audio/wav'}],generation_config:{transcription_config:{mode:'verbatim',language_codes:['en-US']}},store:false})
    expect(transcript).toMatchObject({text:'hello world',audioSeconds:0})
  })
})
