import { refreshOn } from '../subscriptions.ts'
import type { Context } from '@deepseek-ai/cordis'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import { resolveSlotLabel } from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  SettingsFormModel,
  settingsTextField,
  type SettingsFieldState,
  type SettingsFormActions,
  type SettingsFormScope,
  type SettingsFormShell,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { AI_API_PREFIX, AI_API_ROUTES, parseProviderSlotId, providerSlotName, type CapabilitiesPayload, type Capability, type ProbeResult } from '@dsh-ai-providers/core'
import type {} from '@dsh-ai-providers/core/slots'

export interface ProviderEntry {
  id: string
  label: string
  /** Whether the provider's plugin is loaded on the host, so that it can be selected and used. */
  loaded: boolean
}

/** The settings form of the main plugin: the field of each capability holds the id of its selected provider. */
export type CapabilitySettings = Partial<Record<Capability, string>>

export interface CapabilityState extends SettingsFormShell {
  /** The staged id of the selected provider; empty for none. */
  selected: SettingsFieldState
  providers: readonly ProviderEntry[]
  /** Whether the service is on the host's context right now. */
  serviceAvailable: boolean
  status: 'loading' | 'ready' | 'failed'
  error?: string
  probe: { status: 'idle' | 'running' | 'done'; result?: ProbeResult }
}

export interface CapabilityFace extends SettingsFormActions {
  hooks: {
    /** Bound by the renderer as `useCapability`. */
    capability: SnapshotStore<CapabilityState>
  }
  runProbe: () => void
}

/** The tab of one capability: which provider supplies it, and whether it works. */
export class CapabilityController {
  private readonly form: SettingsFormModel<CapabilitySettings>
  private readonly store: SnapshotStore<CapabilityState>
  private abort = new AbortController()
  private entries: { id: string; label: string }[] = []
  private loaded = new Set<string>()
  private serviceAvailable = false
  private status: CapabilityState['status'] = 'loading'
  private error: string | undefined
  private probe: CapabilityState['probe'] = { status: 'idle' }
  private probeVersion = 0
  private unsubscribe = () => {}
  private timers: ReturnType<typeof setTimeout>[] = []
  /** Stops what the mounted page started; present only while the page is mounted. */
  private teardown: (() => void) | undefined

  constructor(private readonly ctx: Context, private readonly scope: SettingsFormScope<CapabilitySettings>, private readonly capability: Capability) {
    this.form = new SettingsFormModel(scope, [settingsTextField(capability)])
    this.store = this.form.bind(() => this.projection())
    this.syncEntries()
    ctx.effect(() => {
      const disposers = [ctx.slots.subscribe(providerSlotName(this.capability), () => { this.syncEntries() }), ctx.locale.subscribe(() => { this.syncEntries() })]
      return () => { for (const dispose of disposers) dispose() }
    }, 'dsh-ai-providers: provider list')
  }

  /** Reads the capability and follows the section's document, while the page is mounted. */
  start(): void {
    if (this.teardown) return
    const stopRefresh = refreshOn(this.ctx, ['settings/document-updated'], () => { void this.refresh() })
    this.unsubscribe = this.scope.subscribe(() => { this.refreshSoon() })
    this.teardown = () => {
      stopRefresh()
      this.unsubscribe()
      this.unsubscribe = () => {}
      for (const timer of this.timers) clearTimeout(timer)
      this.timers = []
      this.abort.abort()
      this.abort = new AbortController()
    }
    void this.refresh()
  }

  /** Drops the listeners and the pending reads of a page that is no longer on screen. */
  stop(): void {
    this.teardown?.()
    this.teardown = undefined
  }

  /**
   * A saved selection remounts the host's services a moment later, so the state read before it is stale: read again at once
   * and once more after the remount, or the page stays "unavailable" (and the test disabled) until it is reloaded.
   */
  private refreshSoon(): void {
    this.clearProbe()
    for (const timer of this.timers) clearTimeout(timer)
    this.timers = [300, 2000].map(delay => setTimeout(() => { void this.refresh() }, delay))
  }

  private projection(): CapabilityState {
    return {
      ...this.form.shell(),
      selected: this.form.field(this.capability),
      providers: this.entries.map(entry => ({ ...entry, loaded: this.loaded.has(entry.id) })),
      serviceAvailable: this.serviceAvailable,
      status: this.status,
      ...(this.error === undefined ? {} : { error: this.error }),
      probe: this.probe,
    }
  }

  private publish(): void {
    this.store.set(this.projection())
  }

  private clearProbe(): void {
    this.probeVersion += 1
    if (this.probe.status !== 'idle') {
      this.probe = { status: 'idle' }
      this.publish()
    }
  }

  /** The providers whose vendor plugins have put their configuration in the tab. */
  private syncEntries(): void {
    this.entries = this.ctx.slots.entriesOfSlot(providerSlotName(this.capability))
      .flatMap(({ options }) => {
        const parsed = parseProviderSlotId(options.id as string)
        return parsed?.capability === this.capability ? [{ id: parsed.providerId, order: options.order ?? 0, label: resolveSlotLabel(options.label) ?? parsed.providerId }] : []
      })
      .sort((a, b) => a.order - b.order)
      .map(({ id, label }) => ({ id, label }))
    this.publish()
  }

  /** Read what the host knows: which providers are loaded and whether the service is up. */
  async refresh(): Promise<void> {
    const { signal } = this.abort
    try {
      const response = await fetch(`${AI_API_PREFIX}${AI_API_ROUTES.capabilities}`, { credentials: 'same-origin', signal })
      if (!response.ok) throw new Error(`${response.status} ${response.statusText}`.trim())
      const payload = await response.json() as CapabilitiesPayload
      const state = payload.capabilities.find(entry => entry.capability === this.capability)
      this.loaded = new Set((state?.providers ?? []).map(provider => provider.id))
      this.serviceAvailable = state?.available ?? false
      this.status = 'ready'
      this.error = undefined
    } catch (error) {
      if (signal.aborted) return
      this.status = 'failed'
      this.error = error instanceof Error ? error.message : String(error)
    }
    this.publish()
  }

  /** Ask the host to try the selected provider with a small job of its kind, and show what came of it. */
  async runProbe(): Promise<void> {
    const { signal } = this.abort
    const version = ++this.probeVersion
    this.probe = { status: 'running' }
    this.publish()
    try {
      const response = await fetch(`${AI_API_PREFIX}${AI_API_ROUTES.probe}?capability=${this.capability}`, { method: 'POST', credentials: 'same-origin', signal })
      if (!response.ok) throw new Error(`${response.status} ${response.statusText}`.trim())
      const result = await response.json() as ProbeResult
      if (version !== this.probeVersion) return
      this.probe = { status: 'done', result }
    } catch (error) {
      if (signal.aborted) return
      if (version !== this.probeVersion) return
      this.probe = { status: 'done', result: { ok: false, code: 'internal', message: error instanceof Error ? error.message : String(error) } }
    }
    await this.refresh()
  }

  inject(): CapabilityFace {
    const actions = this.form.actions()
    return {
      hooks: { capability: this.store },
      ...actions,
      edit: (field, value) => { this.clearProbe(); actions.edit(field, value) },
      resetField: field => { this.clearProbe(); actions.resetField(field) },
      save: () => { this.clearProbe(); actions.save() },
      discard: () => { this.clearProbe(); actions.discard() },
      runProbe: () => { void this.runProbe() },
    }
  }

  dispose(): void {
    this.stop()
    this.form.dispose()
  }
}
