import type { CredentialProvider } from '@deepseek-ai/dsh-credentials'
import { AiError, ImageGenerationService, type GeneratedImage, type ImageCapabilities, type ImageGenerationOptions, type ImageGenerationResult, type RequestOption } from '@dsh-ai-providers/core'
import type { Config } from './config.ts'
import type { GoogleConnection } from './connection.ts'
import { createInteraction, decoded, outputBlocks } from './interaction.ts'

export interface GoogleImageOptions extends ImageGenerationOptions { aspectRatio?: string; imageSize?: string }
export const IMAGE_REQUEST_OPTIONS: readonly RequestOption[] = [
  { key:'size',type:'string',label:{en:'Image size',zh:'图像尺寸'},description:{en:'Pixel size as WIDTHxHEIGHT; its ratio selects the native aspect ratio.',zh:'以宽x高表示的像素尺寸；其比例会转换为原生宽高比。'} },
  { key:'aspectRatio',type:'string',label:{en:'Aspect ratio',zh:'宽高比'},description:{en:'Native ratio such as 1:1 or 16:9; overrides the ratio derived from size.',zh:'原生比例，例如 1:1 或 16:9；优先于从尺寸推导的比例。'} },
  { key:'imageSize',type:'string',label:{en:'Resolution',zh:'分辨率'},description:{en:'Native resolution such as 1K, 2K or 4K.',zh:'原生分辨率，例如 1K、2K 或 4K。'} },
]
type Settings = Pick<Config,'imageModel'|'imageAspectRatio'|'imageSize'|'mediaTimeoutMs'>
export interface GoogleImageDeps { config:Settings; provider:string; connection:()=>GoogleConnection; credentials:()=>Pick<CredentialProvider,'resolve'>|undefined; fetch?:typeof fetch }

/** The aspect ratios the API takes; any other ratio is refused, so a size is mapped to the nearest of them. */
const RATIOS=['1:1','2:3','3:2','3:4','4:3','4:5','5:4','9:16','16:9','21:9','1:8','8:1','1:4','4:1']
const valueOf=(ratio:string)=>{const [w,h]=ratio.split(':').map(Number);return Math.log(w!/h!)}
function ratioOf(size:string|undefined):string|undefined { if(size===undefined)return;const match=/^(\d+)x(\d+)$/i.exec(size.trim());if(match===null)return;const w=Number(match[1]),h=Number(match[2]);if(w===0||h===0)return;const wanted=Math.log(w/h);return RATIOS.reduce((best,ratio)=>Math.abs(valueOf(ratio)-wanted)<Math.abs(valueOf(best)-wanted)?ratio:best,RATIOS[0]!) }
const PNG=[0x89,0x50,0x4e,0x47],JPEG=[0xff,0xd8,0xff],WEBP=[0x52,0x49,0x46,0x46]
const startsWith=(bytes:Uint8Array,sign:readonly number[])=>sign.every((byte,index)=>bytes[index]===byte)
/** Output image blocks need not name their type, and the API's own default is JPEG, so the bytes decide. */
function mediaTypeOf(bytes:Uint8Array,declared:unknown):string{if(startsWith(bytes,PNG))return'image/png';if(startsWith(bytes,JPEG))return'image/jpeg';if(startsWith(bytes,WEBP))return'image/webp';return typeof declared==='string'?declared:'image/png'}

export class GoogleImageService extends ImageGenerationService<GoogleImageOptions>{
  private readonly send:typeof fetch
  constructor(private readonly deps:GoogleImageDeps){super();this.send=deps.fetch??fetch}
  get provider(){return this.deps.provider} get model(){return this.deps.config.imageModel.get()}
  override capabilities():ImageCapabilities{return{negativePrompt:false,seed:false,size:true,steps:false,references:'reference',maxCount:1,formats:['image/png','image/jpeg']}}
  async generate(prompt:string,options:GoogleImageOptions={}):Promise<ImageGenerationResult>{
    if(prompt.trim()==='')throw new AiError('invalid-input','the prompt is empty')
    if(options.signal?.aborted===true)throw new AiError('cancelled','cancelled')
    if((options.count??1)!==1)throw new AiError('invalid-input','Google image generation returns one image per request')
    const unknown=Object.keys(options.extra??{});if(unknown.length>0)throw new AiError('invalid-input',`the image service does not take: ${unknown.join(', ')}`)
    const model=this.model.trim();if(model==='')throw new AiError('not-configured','no image model is configured')
    const refs=options.references??[];if(refs.length>14)throw new AiError('invalid-input','Google image generation accepts at most 14 reference images')
    const input:Record<string,unknown>[]=[{type:'text',text:prompt}]
    for(const reference of refs)input.push({type:'image',data:Buffer.from(await reference.data.arrayBuffer()).toString('base64'),mime_type:reference.data.type||'image/png'})
    const answer=await createInteraction({fetch:this.send,connection:this.deps.connection(),credentials:this.deps.credentials,timeoutMs:this.deps.config.mediaTimeoutMs.get()},{model,input,response_format:{type:'image',aspect_ratio:options.aspectRatio??ratioOf(options.size)??this.deps.config.imageAspectRatio.get(),image_size:options.imageSize??this.deps.config.imageSize.get()},store:false},options.signal)
    const blocks=outputBlocks(answer);const image=blocks.find(block=>block.type==='image');if(image===undefined)throw new AiError('unavailable','the interaction answered without an image')
    const bytes=decoded(image.data,'image data'),mediaType=mediaTypeOf(bytes,image.mime_type);const revised=blocks.flatMap(block=>block.type==='text'&&typeof block.text==='string'?[block.text]:[]).join('\n').trim()
    const generated:GeneratedImage={data:new Blob([bytes],{type:mediaType}),mediaType,...revised===''?{}:{revisedPrompt:revised}}
    return{images:[generated],model}
  }
}
