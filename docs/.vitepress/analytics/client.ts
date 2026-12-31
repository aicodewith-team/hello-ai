import { createTracker, SITE, type TrackingEvent } from './events'
import type { PostHog } from 'posthog-js/dist/module.slim.no-external'

type Config = { projectKey: string; apiHost: string }
declare const __HELLO_ANALYTICS__: Config | null

function allowed() {
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean }
  return !nav.globalPrivacyControl && nav.doNotTrack !== '1' && nav.doNotTrack !== 'yes'
}

// Only events built by our tracker can pass before_send. The SDK enriches events
// with page and person data, so reconstruct the payload instead of filtering URLs.
const metadata = [
  'token', 'distinct_id', '$device_id', '$session_id', '$window_id',
  '$lib', '$lib_version', '$process_person_profile', '$is_identified'
]
let current: TrackingEvent | undefined
let loading: Promise<PostHog> | undefined

async function loadClient(config: Config) {
  const { default: sdk } = await import('posthog-js/dist/module.slim.no-external')
  if (!allowed()) throw new Error('Analytics disabled')
  sdk.init(config.projectKey, {
    api_host: config.apiHost,
    ui_host: 'https://us.posthog.com',
    persistence: 'localStorage',
    persistence_name: 'hello_ai',
    cross_subdomain_cookie: false,
    respect_dnt: true,
    ip: false,
    person_profiles: 'identified_only',
    capture_pageview: false,
    capture_pageleave: false,
    autocapture: false,
    capture_performance: false,
    capture_exceptions: false,
    capture_heatmaps: false,
    capture_dead_clicks: false,
    rageclick: false,
    save_campaign_params: false,
    save_referrer: false,
    disable_capture_url_hashes: true,
    disable_scroll_properties: true,
    disable_session_recording: true,
    disable_surveys: true,
    disable_external_dependency_loading: true,
    advanced_disable_flags: true,
    get_current_url: () => location.origin + location.pathname,
    before_send(event) {
      if (!current || current.name !== event.event || !allowed()) return null
      const properties: Record<string, unknown> = { ...current.properties }
      for (const key of metadata) {
        if (event.properties[key] !== undefined) properties[key] = event.properties[key]
      }
      return { event: event.event, uuid: event.uuid, timestamp: event.timestamp, properties }
    }
  })
  return sdk
}

export function mountAnalytics() {
  const config = __HELLO_ANALYTICS__
  if (!import.meta.env.PROD || !config || location.origin !== 'https://' + SITE ||
      !allowed() || !crypto.randomUUID) return

  let client: PostHog | undefined
  let pending: TrackingEvent[] | undefined = []
  const timeout = window.setTimeout(() => { pending = undefined }, 10000)
  function capture(event: TrackingEvent) {
    if (!allowed()) {
      pending = undefined
      return
    }
    if (!client) {
      if (pending && pending.length < 20) pending.push(event)
      return
    }
    try {
      current = event
      client.capture(event.name, event.properties, {
        timestamp: new Date(event.properties.occurred_at),
        send_instantly: true
      })
    } catch {
      // A blocked analytics request must never prevent navigation.
    } finally {
      current = undefined
    }
  }
  loading ??= loadClient(config)
  loading.then(sdk => {
    if (!pending) return
    client = sdk
    pending.forEach(capture)
  }).catch(() => { /* Keep the tutorial usable if the SDK cannot load. */ })
    .finally(() => {
      clearTimeout(timeout)
      pending = undefined
    })

  const tracker = createTracker(capture)
  const listeners = new AbortController()
  const { signal } = listeners
  const visit = (path: string) => tracker.visit(path, !document.hidden)
  const click = (event: MouseEvent) => {
    if (event.button !== (event.type === 'auxclick' ? 1 : 0)) return
    if (event.target instanceof Element) tracker.click(event.target)
  }
  document.addEventListener('click', click, { capture: true, signal })
  document.addEventListener('auxclick', click, { capture: true, signal })
  document.addEventListener('visibilitychange', () => tracker.visibility(!document.hidden), { signal })
  window.addEventListener('pagehide', tracker.leave, { signal })
  window.addEventListener('pageshow', event => {
    if (event.persisted) visit(location.pathname)
  }, { signal })
  window.addEventListener('scroll', () => {
    tracker.scroll(window.scrollY, document.documentElement.scrollHeight - window.innerHeight)
  }, { signal, passive: true })

  return {
    visit,
    dispose() {
      listeners.abort()
      tracker.leave()
      clearTimeout(timeout)
      pending = undefined
    }
  }
}
