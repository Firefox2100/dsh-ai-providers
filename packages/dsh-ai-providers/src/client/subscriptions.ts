import type { Context } from '@deepseek-ai/cordis'
// Type-only: declares `ctx.remote` on the Client Context.
import type {} from '@deepseek-ai/dsh-api-remotes'
import type { ApiRemoteForwardedEvent } from '@deepseek-ai/dsh-api-remotes/types'

/**
 * The forwarded host events these pages care about: a settings document changed (the plugin's own configuration), DSH's
 * model routes changed, or a stored credential changed. `satisfies` ties the list to DSH's forwarded allowlist, so an
 * event DSH renames or drops fails `typecheck` instead of silently never firing.
 */
const PAGE_EVENTS = [
  'settings/document-updated',
  'llm/adapters-updated',
  'llm/models-updated',
  'credentials/record-updated',
  'credentials/reference-updated',
] as const satisfies readonly ApiRemoteForwardedEvent[]
export type PageEvent = (typeof PAGE_EVENTS)[number]

/**
 * What this file needs of `ctx.remote`. `$on`'s own signature narrows the event name through the declaring packages'
 * Cordis event augmentations; depending on three more DSH packages just to type five names is not worth it here, and an
 * event that is not forwarded simply never fires.
 */
interface ForwardedEvents {
  $on(event: string, listener: () => void): () => void
}

/**
 * Runs a refresh when DSH reports that what the page shows has changed. Pages subscribe instead of polling, so an edit
 * made anywhere — this window, another one, the agent itself — reaches them without asking the host on a timer.
 * @param ctx - the client plugin context.
 * @param events - forwarded host events that concern this page.
 * @param refresh - called once per event.
 * @returns a disposer that stops listening; the caller owns it, so a page that unmounts leaves nothing behind.
 */
export function refreshOn(ctx: Context, events: readonly PageEvent[], refresh: () => void): () => void {
  const offs: (() => void)[] = []
  let stopped = false
  const stop = (): void => {
    stopped = true
    for (const off of offs.splice(0)) off()
  }
  ctx.inject(['remote'], (remoteCtx) => {
    if (stopped) return
    const remote = remoteCtx.remote as unknown as ForwardedEvents
    for (const event of events) offs.push(remote.$on(event, () => { refresh() }))
    remoteCtx.effect(() => () => { stop() }, 'dsh-ai-providers: page events')
  })
  return stop
}
