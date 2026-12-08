import { describe, expect, it, vi } from 'vitest'
import { AiError } from '@dsh-ai-providers/core'
import { GoogleImageService } from '../src/image.ts'
import { GoogleTtsService } from '../src/tts.ts'
import { GoogleSttService } from '../src/stt.ts'
import { GoogleMusicService } from '../src/music.ts'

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
  it('leaves out what it cannot use, maps any size to a ratio the API takes and reads the type from the bytes',async()=>{let body:any
    const jpeg=Buffer.from([0xff,0xd8,0xff,0xe0,1,2])
    const service=new GoogleImageService({provider:'google',config:{imageModel:field('model'),imageAspectRatio:field('1:1'),imageSize:field('1K'),mediaTimeoutMs:field(1000)},connection,credentials,fetch:(async(_url:string,init:RequestInit)=>{body=JSON.parse(String(init.body));return answer([{type:'image',data:jpeg.toString('base64')}])}) as never})
    const result=await service.generate('draw',{size:'832x1216',negativePrompt:'blur',seed:7,steps:20})
    expect(body.response_format.aspect_ratio).toBe('2:3')
    expect(JSON.stringify(body)).not.toMatch(/blur|seed|steps/)
    expect(result.images[0]!.mediaType).toBe('image/jpeg')
    await service.generate('draw',{size:'1216x832'});expect(body.response_format.aspect_ratio).toBe('3:2')
    await service.generate('draw',{size:'2048x1024'});expect(body.response_format.aspect_ratio).toBe('16:9')
  })
  it('rejects invalid requests before contacting Google',async()=>{const fetch=vi.fn();const config={imageModel:field('model'),imageAspectRatio:field('1:1'),imageSize:field('1K'),mediaTimeoutMs:field(1000)}
    const service=new GoogleImageService({provider:'google',config,connection,credentials,fetch:fetch as never})
    await expect(service.generate(' ')).rejects.toMatchObject({code:'invalid-input'})
    await expect(service.generate('draw',{count:2})).rejects.toMatchObject({code:'invalid-input'})
    await expect(service.generate('draw',{seed:1,extra:{vendor:true}})).rejects.toThrow(/take: vendor$/)
    await expect(service.generate('draw',{references:Array.from({length:15},()=>({data:new Blob(['x'])}))})).rejects.toMatchObject({code:'invalid-input'})
    const controller=new AbortController();controller.abort();await expect(service.generate('draw',{signal:controller.signal})).rejects.toMatchObject({code:'cancelled'})
    expect(fetch).not.toHaveBeenCalled()
  })
  it('requires a model and a valid image answer',async()=>{const base={provider:'google',connection,credentials}
    const blank=new GoogleImageService({...base,config:{imageModel:field(' '),imageAspectRatio:field('1:1'),imageSize:field('1K'),mediaTimeoutMs:field(1000)},fetch:vi.fn() as never})
    await expect(blank.generate('draw')).rejects.toMatchObject({code:'not-configured'})
    const missing=new GoogleImageService({...base,config:{imageModel:field('model'),imageAspectRatio:field('1:1'),imageSize:field('1K'),mediaTimeoutMs:field(1000)},fetch:(async()=>answer([{type:'text',text:'nothing'}])) as never})
    await expect(missing.generate('draw')).rejects.toMatchObject({code:'unavailable'})
    for(const data of ['%%%','   ']){const invalid=new GoogleImageService({...base,config:{imageModel:field('model'),imageAspectRatio:field('1:1'),imageSize:field('1K'),mediaTimeoutMs:field(1000)},fetch:(async()=>answer([{type:'image',data}])) as never})
      await expect(invalid.generate('draw')).rejects.toBeInstanceOf(AiError)
    }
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
  it('rejects empty, cancelled and unconfigured synthesis',async()=>{const fetch=vi.fn();const service=new GoogleTtsService({provider:'google',config:{ttsModel:field(' '),ttsVoice:field(' '),ttsStyle:field(''),ttsFormat:field('audio/wav' as const),ttsSampleRate:field(0),mediaTimeoutMs:field(1000)},connection,credentials,fetch:fetch as never})
    await expect(service.synthesize(' ')).rejects.toMatchObject({code:'invalid-input'})
    const controller=new AbortController();controller.abort();await expect(service.synthesize('hello',{signal:controller.signal})).rejects.toMatchObject({code:'cancelled'})
    await expect(service.synthesize('hello')).rejects.toMatchObject({code:'not-configured'})
    expect(fetch).not.toHaveBeenCalled()
  })
  it('filters malformed voice rows',async()=>{const service=new GoogleTtsService({provider:'google',config:{ttsModel:field('m'),ttsVoice:field('Kore'),ttsStyle:field(''),ttsFormat:field('audio/wav' as const),ttsSampleRate:field(0),mediaTimeoutMs:field(1000)},connection,credentials,fetch:(async()=>Response.json({voices:[null,'voice',{id:''},{id:'Puck'}]})) as never});await expect(service.voices()).resolves.toEqual([{id:'Puck'}])})
})

describe('Google transcription',()=>{
  it('sends canonical WAV audio and a language hint',async()=>{let body:any
    const service=new GoogleSttService({provider:'google',config:{sttModel:field('gemini-3.5-transcribe'),sttPrompt:field('Return only the transcript.'),mediaTimeoutMs:field(1000)},connection,credentials,fetch:(async(_url:string,init:RequestInit)=>{body=JSON.parse(String(init.body));return answer([{type:'text',text:'hello world'}])}) as never})
    const audio=new Uint8Array(44);const transcript=await service.transcribe({audio,language:'en-US'},new AbortController().signal)
    expect(body).toMatchObject({model:'gemini-3.5-transcribe',input:[{type:'text',text:'Return only the transcript.'},{type:'audio',mime_type:'audio/wav'}],generation_config:{transcription_config:{mode:'verbatim',language_codes:['en-US']}},store:false})
    expect(transcript).toMatchObject({text:'hello world',audioSeconds:0})
  })
  it('rejects empty, cancelled, unconfigured and empty-answer transcription',async()=>{const fetch=vi.fn();const blank=new GoogleSttService({provider:'google',config:{sttModel:field(' '),sttPrompt:field(''),mediaTimeoutMs:field(1000)},connection,credentials,fetch:fetch as never})
    await expect(blank.transcribe({audio:new Uint8Array(),language:'auto'},new AbortController().signal)).rejects.toMatchObject({code:'invalid-input'})
    const controller=new AbortController();controller.abort();await expect(blank.transcribe({audio:new Uint8Array([1]),language:'auto'},controller.signal)).rejects.toMatchObject({code:'cancelled'})
    await expect(blank.transcribe({audio:new Uint8Array([1]),language:'auto'},new AbortController().signal)).rejects.toMatchObject({code:'not-configured'})
    const missing=new GoogleSttService({provider:'google',config:{sttModel:field('model'),sttPrompt:field(''),mediaTimeoutMs:field(1000)},connection,credentials,fetch:(async()=>answer([])) as never})
    await expect(missing.transcribe({audio:new Uint8Array([1]),language:'auto'},new AbortController().signal)).rejects.toMatchObject({code:'unavailable'})
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('Google music generation',()=>{
  const settings=(model:string)=>({musicModel:field(model),mediaTimeoutMs:field(1000)})
  const mp3=Buffer.from([0x49,0x44,0x33,4,0,0]).toString('base64')
  const make=(model:string,onBody:(body:any)=>void=()=>{},content:unknown[]=[{type:'audio',data:mp3}])=>new GoogleMusicService({provider:'google',config:settings(model),connection,credentials,fetch:(async(_url:string,init:RequestInit)=>{onBody(JSON.parse(String(init.body)));return answer(content)}) as never})
  it('asks for an instrumental piece and reads the audio type from its bytes',async()=>{let body:any
    const result=await make('lyria-3.5',value=>{body=value}).generate('slow strings',{seconds:60,bpm:70,key:'D minor'})
    expect(body).toMatchObject({model:'lyria-3.5',store:false})
    expect(body.input).toContain('slow strings');expect(body.input).toContain('about 60 seconds');expect(body.input).toContain('70 BPM');expect(body.input).toContain('D minor');expect(body.input).toContain('Instrumental only, no vocals.')
    expect(result.track.mediaType).toBe('audio/mpeg');expect(result.model).toBe('lyria-3.5');expect(result.track.seconds).toBeUndefined()
  })
  it('makes a clip of thirty seconds and says so, without asking for a length',async()=>{let body:any
    const service=make('lyria-3-clip-preview',value=>{body=value})
    const result=await service.generate('a theme',{seconds:90})
    expect(body.input).not.toMatch(/seconds long/);expect(result.track.seconds).toBe(30)
    expect(service.capabilities()).toMatchObject({seconds:{min:30,max:30},remote:true,lyrics:true,seed:false})
    expect(make('lyria-3.5').capabilities().seconds.max).toBeGreaterThan(30)
  })
  it('passes lyrics instead of the instrumental line and keeps a WAV answer as WAV',async()=>{let body:any
    const wav=Buffer.from('RIFFxxxxWAVE').toString('base64')
    const result=await make('lyria-3.5',value=>{body=value},[{type:'audio',data:wav,mime_type:'audio/wav'}]).generate('a ballad',{lyrics:'[Verse] hello'})
    expect(body.input).toContain('[Verse] hello');expect(body.input).not.toContain('Instrumental only')
    expect(result.track.mediaType).toBe('audio/wav')
  })
  it('rejects bad requests before contacting Google and bad answers after',async()=>{const fetch=vi.fn()
    const service=new GoogleMusicService({provider:'google',config:settings('lyria-3.5'),connection,credentials,fetch:fetch as never})
    await expect(service.generate(' ')).rejects.toMatchObject({code:'invalid-input'})
    await expect(service.generate('x',{extra:{vendor:1}})).rejects.toThrow(/take: vendor$/)
    const controller=new AbortController();controller.abort();await expect(service.generate('x',{signal:controller.signal})).rejects.toMatchObject({code:'cancelled'})
    expect(fetch).not.toHaveBeenCalled()
    await expect(new GoogleMusicService({provider:'google',config:settings(' '),connection,credentials,fetch:fetch as never}).generate('x')).rejects.toMatchObject({code:'not-configured'})
    await expect(make('lyria-3.5',()=>{},[{type:'text',text:'no audio'}]).generate('x')).rejects.toMatchObject({code:'unavailable'})
    await expect(make('lyria-3.5',()=>{},[{type:'audio',data:'%%%'}]).generate('x')).rejects.toBeInstanceOf(AiError)
  })
})
