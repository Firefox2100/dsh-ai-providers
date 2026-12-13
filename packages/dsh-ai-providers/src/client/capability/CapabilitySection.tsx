import { Button, SettingsForm } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { providerSlotId, providerSlotName, type Capability, type ProbeResult } from '@dsh-ai-providers/core'
import type {} from '@dsh-ai-providers/core/slots'
import css from './CapabilitySection.module.css'
import { formLabels } from './locales.ts'
import type { CapabilityFace } from './controller.ts'
import type { CapabilityLocaleKey } from './locales.ts'

function probeMessage(t: (key: CapabilityLocaleKey, values?: Record<string, string | number>) => string, result: Extract<ProbeResult, { ok: false }>): string {
  if (result.messageKey === undefined) return result.message
  const key = {
    noProvider: 'probeNoProvider', oddRanking: 'probeOddRanking', emptyAudio: 'probeEmptyAudio', emptyImage: 'probeEmptyImage', emptyMusic: 'probeEmptyMusic', oddDecision: 'probeOddDecision',
  }[result.messageKey] as CapabilityLocaleKey
  return t(key, result.values)
}

/** Every capability tab uses the same structure and localized copy keys. */
export type CapabilitySectionProps =
  PropsRuntime<'settings.section'>
  & PropsLocale<'ai.embedding'>
  & PropsRenderSlots<'ai.provider.embedding' | 'ai.provider.rerank' | 'ai.provider.tts' | 'ai.provider.stt' | 'ai.provider.image' | 'ai.provider.decision' | 'ai.provider.music'>
  & InjectFace<CapabilityFace>

/** The tab of a capability, shown for the one it is registered for. */
export function capabilitySection(capability: Capability): (props: CapabilitySectionProps) => React.JSX.Element {
  return function CapabilitySection(props) {
    return <Section {...props} capability={capability} />
  }
}

function Section(props: CapabilitySectionProps & { capability: Capability }) {
  const { t, renderSlot, capability } = props
  const state = props.useCapability(snapshot => snapshot)
  const selected = state.selected.text
  const chosen = state.providers.find(provider => provider.id === selected)
  const testing = state.probe.status === 'running'
  const result = state.probe.result
  const canTest = !testing && !state.dirty && !state.saving && selected !== '' && chosen?.loaded === true

  return (
    <div className={css.section} data-testid={`ai-${capability}`}>
      <h2 className={css.title}>{t('title')}</h2>
      <p className={css.description}>{t('description')}</p>

      <SettingsForm labels={formLabels(t)} state={state} onSave={props.save} onDiscard={props.discard}>
        <fieldset className={css.group} disabled={!state.writable}>
          <legend className={css.label}>{t('provider')}</legend>
          <label className={css.option}>
            <input type="radio" name={`ai-${capability}-provider`} checked={selected === ''} onChange={() => { props.edit(capability, '') }} />
            {t('providerNone')}
          </label>
          {state.providers.map(provider => (
            <label key={provider.id} className={css.option}>
              <input type="radio" name={`ai-${capability}-provider`} checked={selected === provider.id} onChange={() => { props.edit(capability, provider.id) }} />
              {provider.label}
              {state.status === 'ready' && !provider.loaded && <span className={css.muted}>({t('providerNotLoaded')})</span>}
            </label>
          ))}
          {state.providers.length === 0 && <p className={css.muted}>{t('noProviders')}</p>}
        </fieldset>
      </SettingsForm>

      <div className={css.status}>
        <div className={css.row}>
          <span>{t('status')}</span>
          <span className={state.serviceAvailable ? css.ok : undefined} data-testid={`ai-${capability}-status`}>{state.serviceAvailable ? t('statusAvailable') : t('statusUnavailable')}</span>
        </div>
        <div className={css.row}>
          <Button variant="outline" size="sm" disabled={!canTest} onClick={props.runProbe}>{testing ? t('testing') : t('test')}</Button>
          {result !== undefined && (
            <span className={result.ok ? css.ok : css.error} role="status" data-testid={`ai-${capability}-probe`}>
              {result.ok
                ? t('testOk', { model: result.model, dimensions: result.dimensions ?? '', milliseconds: result.milliseconds })
                : t('testFailed', { code: result.code, message: probeMessage(t, result) })}
            </span>
          )}
        </div>
        {state.dirty && <p className={css.muted}>{t('testSaveFirst')}</p>}
        {state.status === 'failed' && <p className={css.error} role="alert">{t('loadFailed', { message: state.error ?? '' })}</p>}
      </div>

      <div className={css.panel}>
        {chosen === undefined
          ? <p className={css.muted}>{t('chooseProvider')}</p>
          : renderSlot(providerSlotName(capability), { capability }, { only: providerSlotId(capability, chosen.id) })}
      </div>
    </div>
  )
}
