import { useEffect, useState } from 'react'
import { Button, SettingsForm, SettingsSecretField, SettingsValueField } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { GoogleLlmRouteConfig } from '../config.ts'
import type { Face, State } from './controller.ts'
import { formLabels } from './locales.ts'
import css from './Settings.module.css'

type P = PropsLocale<'ai.google'> & InjectFace<Face>
type Route = GoogleLlmRouteConfig

type ConnectionProps = P & PropsRuntime<'ai.provider.connection'>

export function Connections(props: ConnectionProps) {
  const state = props.useGoogle(value => value)
  return <div className={css.section} data-testid="ai-google-connections">
    <h3 className={css.providerTitle}>{props.t('connectionsTitle')}</h3>
    <p className={css.description}>{props.t('connectionsDescription')}</p>
    <SettingsForm labels={formLabels(props.t)} state={state} onSave={props.save} onDiscard={props.discard}>
      <div className={css.list}>
        {state.connections.map(connection => <Connection key={connection.id} {...props} connection={connection} />)}
        {state.connections.length === 0 && <p className={css.empty}>{props.t('empty')}</p>}
        <div><Button variant="outline" size="sm" disabled={!state.writable} onClick={props.addConnection}>{props.t('addConnection')}</Button></div>
      </div>
    </SettingsForm>
  </div>
}

function Connection(props: P & { connection: { id: string; name: string; baseUrl: string; apiKeyRef: string } }) {
  const state = props.useGoogle(value => value)
  const [key, setKey] = useState('')
  const [saving, setSaving] = useState(false)
  const connection = props.connection
  const disabled = !state.writable
  const input = (field: 'name' | 'baseUrl' | 'apiKeyRef', label: string, value: string) => <label className={css.field}>
    <span>{label}</span>
    <input value={value} disabled={disabled} onChange={event => { props.updateConnection(connection.id, field, event.target.value) }} />
  </label>
  const saveKey = async (): Promise<void> => {
    setSaving(true)
    try { if (await props.saveKey(connection.id, key)) setKey('') }
    finally { setSaving(false) }
  }
  return <section className={css.card}>
    {input('name', props.t('name'), connection.name)}
    {input('baseUrl', props.t('baseUrl'), connection.baseUrl)}
    {input('apiKeyRef', props.t('keyRef'), connection.apiKeyRef)}
    <SettingsSecretField id={`google-${connection.id}`} label={props.t('key')} hint={props.t('keyRef')} text={key}
      configured={state.status[connection.apiKeyRef]?.configured === true}
      stateLabel={state.status[connection.apiKeyRef]?.configured === true ? props.t('keySet') : props.t('keyUnset')}
      disabled={disabled || saving || connection.apiKeyRef.trim() === ''} onEdit={setKey} />
    <div className={css.actions}>
      <Button variant="outline" size="sm" disabled={disabled || saving || key.trim() === ''} onClick={() => { void saveKey() }}>{saving ? props.t('saving') : props.t('saveKey')}</Button>
      <Button variant="outline" size="sm" disabled={disabled} onClick={() => { props.removeConnection(connection.id) }}>{props.t('remove')}</Button>
    </div>
  </section>
}

function RouteCard({ route, state, props }: { route: Route; state: State; props: P }) {
  const [json, setJson] = useState(() => JSON.stringify(route, null, 2))
  const [invalid, setInvalid] = useState(false)
  useEffect(() => { setJson(JSON.stringify(route, null, 2)); setInvalid(false) }, [route])
  const update = (next: Route): void => { props.updateRoute(route.id, next) }
  return <section className={css.card}>
    <div className={css.grid}>
      <label className={css.field}><span>{props.t('name')}</span><input value={route.name} disabled={!state.writable} onChange={event => { update({ ...route, name: event.target.value }) }} /></label>
      <label className={css.field}><span>{props.t('routeId')}</span><input value={route.id} disabled={!state.writable} onChange={event => { update({ ...route, id: event.target.value }) }} /></label>
      <label className={css.field}><span>{props.t('connection')}</span><select value={route.connection} disabled={!state.writable} onChange={event => { update({ ...route, connection: event.target.value }) }}>{state.connections.map(connection => <option key={connection.id} value={connection.id}>{connection.name}</option>)}</select></label>
      <label className={css.field}><span>{props.t('models')}</span><input value={route.models.map(model => model.id).join(', ')} disabled={!state.writable} placeholder={props.t('modelsHint')} onChange={event => { const models = event.target.value.split(',').map(value => value.trim()).filter(Boolean).map(id => route.models.find(model => model.id === id) ?? { id, name: id, vision: true }); update({ ...route, models }) }} /></label>
    </div>
    <label className={css.field}>
      <span>{props.t('advanced')}</span>
      <textarea value={json} disabled={!state.writable} aria-invalid={invalid} aria-describedby={`google-route-${route.id}-hint`} onChange={event => { setJson(event.target.value); setInvalid(false) }} onBlur={() => { try { const value = JSON.parse(json) as Route; if (value.id !== route.id) throw new Error('route id changed'); setInvalid(false); update(value) } catch { setInvalid(true) } }} />
      <small id={`google-route-${route.id}-hint`}>{props.t('advancedHint')}</small>
      {invalid && <small className={css.error} role="alert">{props.t('invalidJson')}</small>}
    </label>
    <div className={css.actions}><Button variant="outline" size="sm" disabled={!state.writable} onClick={() => { props.removeRoute(route.id) }}>{props.t('remove')}</Button></div>
  </section>
}

export function LlmSettings(props: P & PropsRuntime<'ai.provider.llm'>) {
  const state = props.useGoogle(value => value)
  const common = { overriddenLabel: props.t('overridden'), resetLabel: props.t('reset'), invalidLabel: props.t('invalidNumber'), disabled: !state.writable }
  return <div className={css.section} data-testid="ai-google-llm">
    <h3 className={css.providerTitle}>{props.t('llmTitle')}</h3>
    <p className={css.providerDescription}>{props.t('llmDescription')}</p>
    <SettingsForm labels={formLabels(props.t)} state={state} onSave={props.save} onDiscard={props.discard}>
      <div className={css.list}>
        <SettingsValueField id="google-idle" numeric label={props.t('idle')} {...common} {...state.llmIdleTimeoutMs} onEdit={value => { props.edit('llmIdleTimeoutMs', value) }} onReset={() => { props.resetField('llmIdleTimeoutMs') }} />
        {state.routes.map(route => <RouteCard key={route.id} route={route} state={state} props={props} />)}
        {state.routes.length === 0 && <p className={css.empty}>{props.t('empty')}</p>}
        <div><Button variant="outline" size="sm" disabled={!state.writable} onClick={props.addRoute}>{props.t('addRoute')}</Button></div>
      </div>
    </SettingsForm>
  </div>
}

export function EmbeddingSettings(props: P & PropsRuntime<'ai.provider.embedding'>) {
  const state = props.useGoogle(value => value)
  const common = { overriddenLabel: props.t('overridden'), resetLabel: props.t('reset'), invalidLabel: props.t('invalidNumber'), disabled: !state.writable }
  const field = (id: string, name: 'embeddingModel' | 'embeddingDimensions' | 'embeddingConcurrency' | 'embeddingTimeoutMs', label: string, hint: string, numeric = false) => <SettingsValueField id={`google-${id}`} {...numeric ? { numeric: true } : {}} label={label} hint={hint} {...common} {...state[name]} onEdit={value => { props.edit(name, value) }} onReset={() => { props.resetField(name) }} />
  return <div className={css.section} data-testid="ai-google-embedding">
    <h3 className={css.providerTitle}>{props.t('embeddingTitle')}</h3>
    <p className={css.providerDescription}>{props.t('embeddingDescription')}</p>
    <SettingsForm labels={formLabels(props.t)} state={state} onSave={props.save} onDiscard={props.discard}>
      <div className={css.list}>
        <label className={css.field}><span>{props.t('embeddingConnection')}</span><select value={state.embeddingConnection.text} disabled={!state.writable} onChange={event => { props.edit('embeddingConnection', event.target.value) }}><option value="">{props.t('connectionNone')}</option>{state.connections.map(connection => <option key={connection.id} value={connection.id}>{connection.name}</option>)}</select><small>{props.t('embeddingConnectionHint')}</small></label>
        {field('embedding-model', 'embeddingModel', props.t('embeddingModel'), props.t('embeddingModelHint'))}
        {field('embedding-dimensions', 'embeddingDimensions', props.t('embeddingDimensions'), props.t('embeddingDimensionsHint'), true)}
        <label className={css.field}><span>{props.t('embeddingAutoTruncate')}</span><select value={state.embeddingAutoTruncate.text} disabled={!state.writable} onChange={event => { props.edit('embeddingAutoTruncate', event.target.value) }}><option value="false">{props.t('disabled')}</option><option value="true">{props.t('enabled')}</option></select><small>{props.t('embeddingAutoTruncateHint')}</small></label>
        {field('embedding-concurrency', 'embeddingConcurrency', props.t('embeddingConcurrency'), props.t('embeddingConcurrencyHint'), true)}
        {field('embedding-timeout', 'embeddingTimeoutMs', props.t('embeddingTimeout'), props.t('embeddingTimeoutHint'), true)}
      </div>
    </SettingsForm>
  </div>
}

type MediaField='imageModel'|'imageAspectRatio'|'imageSize'|'ttsModel'|'ttsVoice'|'ttsStyle'|'ttsFormat'|'ttsSampleRate'|'musicModel'|'sttModel'|'sttPrompt'|'mediaTimeoutMs'
function MediaCard({props,capability,title,description,connection,fields}:{props:P;capability:string;title:string;description:string;connection:'imageConnection'|'ttsConnection'|'musicConnection'|'sttConnection';fields:{name:MediaField;label:string;hint:string;numeric?:boolean}[]}){
  const state=props.useGoogle(value=>value),common={overriddenLabel:props.t('overridden'),resetLabel:props.t('reset'),invalidLabel:props.t('invalidNumber'),disabled:!state.writable}
  return <div className={css.section} data-testid={`ai-google-${capability}`}><h3 className={css.providerTitle}>{title}</h3><p className={css.providerDescription}>{description}</p><SettingsForm labels={formLabels(props.t)} state={state} onSave={props.save} onDiscard={props.discard}><div className={css.list}>
    <label className={css.field}><span>{props.t('connection')}</span><select value={state[connection].text} disabled={!state.writable} onChange={event=>{props.edit(connection,event.target.value)}}><option value="">{props.t('connectionNone')}</option>{state.connections.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
    {fields.map(field=><SettingsValueField key={field.name} id={`google-${field.name}`} {...field.numeric===true?{numeric:true}:{}} label={field.label} hint={field.hint} {...common} {...state[field.name]} onEdit={value=>{props.edit(field.name,value)}} onReset={()=>{props.resetField(field.name)}}/>)}
  </div></SettingsForm></div>
}
export function ImageSettings(props:P&PropsRuntime<'ai.provider.image'>){return <MediaCard props={props} capability="image" title={props.t('imageTitle')} description={props.t('imageDescription')} connection="imageConnection" fields={[{name:'imageModel',label:props.t('imageModel'),hint:props.t('imageModelHint')},{name:'imageAspectRatio',label:props.t('imageAspectRatio'),hint:props.t('imageAspectRatioHint')},{name:'imageSize',label:props.t('imageSize'),hint:props.t('imageSizeHint')},{name:'mediaTimeoutMs',label:props.t('mediaTimeout'),hint:props.t('mediaTimeoutHint'),numeric:true}]}/>}
export function TtsSettings(props:P&PropsRuntime<'ai.provider.tts'>){return <MediaCard props={props} capability="tts" title={props.t('ttsTitle')} description={props.t('ttsDescription')} connection="ttsConnection" fields={[{name:'ttsModel',label:props.t('ttsModel'),hint:props.t('ttsModelHint')},{name:'ttsVoice',label:props.t('ttsVoice'),hint:props.t('ttsVoiceHint')},{name:'ttsStyle',label:props.t('ttsStyle'),hint:props.t('ttsStyleHint')},{name:'ttsFormat',label:props.t('ttsFormat'),hint:props.t('ttsFormatHint')},{name:'ttsSampleRate',label:props.t('ttsSampleRate'),hint:props.t('ttsSampleRateHint'),numeric:true},{name:'mediaTimeoutMs',label:props.t('mediaTimeout'),hint:props.t('mediaTimeoutHint'),numeric:true}]}/>}
export function MusicSettings(props:P&PropsRuntime<'ai.provider.music'>){return <MediaCard props={props} capability="music" title={props.t('musicTitle')} description={props.t('musicDescription')} connection="musicConnection" fields={[{name:'musicModel',label:props.t('musicModel'),hint:props.t('musicModelHint')},{name:'mediaTimeoutMs',label:props.t('mediaTimeout'),hint:props.t('mediaTimeoutHint'),numeric:true}]}/>}
export function SttSettings(props:P&PropsRuntime<'ai.provider.stt'>){return <MediaCard props={props} capability="stt" title={props.t('sttTitle')} description={props.t('sttDescription')} connection="sttConnection" fields={[{name:'sttModel',label:props.t('sttModel'),hint:props.t('sttModelHint')},{name:'sttPrompt',label:props.t('sttPrompt'),hint:props.t('sttPromptHint')},{name:'mediaTimeoutMs',label:props.t('mediaTimeout'),hint:props.t('mediaTimeoutHint'),numeric:true}]}/>}
