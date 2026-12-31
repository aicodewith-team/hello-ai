import { createTracker, SITE, type TrackingEvent } from './events'
import { createCampaign } from './campaign'
import { mountCampaignLinks } from './links'
import campaigns from './campaigns.json'
import type { PostHog } from 'posthog-js/dist/module.slim.no-external'

type Config = { projectKey: string; apiHost: string }
declare const __HELLO_ANALYTICS__: Config | null

function allowed() {
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean }
  return !nav.globalPrivacyControl && nav.doNotTrack !== '1' && nav.doNotTrack !== 'yes'
}

// VitePress installs its own window capture handler after importing the theme.
// In campaign builds place the existing click delegate ahead of that handler.
let campaignClick: ((event: MouseEvent) => void) | undefined
const campaignEnabled = import.meta.env.PROD && !import.meta.env.SSR &&
  import.meta.env.VITE_HELLO_CAMPAIGN_ENABLED === 'true' && location.origin === 'https://' + SITE && allowed()
if (campaignEnabled) window.addEventListener('click', event => campaignClick?.(event), true)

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
  if (!import.meta.env.PROD || location.origin !== 'https://' + SITE) return
  const config = typeof crypto.randomUUID === 'function' ? __HELLO_ANALYTICS__ : null
  const consent = allowed()
  const source = createCampaign(campaigns)
  const campaign = consent && campaignEnabled ? source : undefined
  if (!campaign) source.clear()
  if (!consent || (!config && !campaign)) return
  campaign?.restore()
  const links = campaign && mountCampaignLinks(campaign, import.meta.env.BASE_URL, permitted)

  let client: PostHog | undefined
  let pending: TrackingEvent[] | undefined = config ? [] : undefined
  let timeout: number | undefined
  function permitted() {
    if (allowed()) return true
    campaign?.clear()
    links?.sync()
    pending = undefined
    return false
  }
  function capture(event: TrackingEvent) {
    if (!permitted()) return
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
  if (config) {
    timeout = window.setTimeout(() => { pending = undefined }, 10000)
    loading ??= loadClient(config)
    loading.then(sdk => {
      if (!pending) return
      client = sdk
      pending.forEach(capture)
    }).catch(() => { /* Keep the tutorial usable if the SDK cannot load. */ })
      .finally(() => {
        clearTimeout(timeout)
        pending = undefined
        permitted()
      })
  }

  const tracker = config ? createTracker(capture, undefined, undefined, campaign) : undefined
  const listeners = new AbortController()
  const { signal } = listeners
  const visit = (path: string, search = location.search) => {
    if (!permitted()) return
    if (tracker) tracker.visit(path, !document.hidden, search)
    else campaign?.visit(search, false)
    links?.sync(true)
  }
  // Direct pushState/replaceState calls bypass VitePress. Observe only same-path
  // query changes here, leaving page transitions to the existing route watcher.
  const navigation = (window as Window & { navigation?: EventTarget }).navigation
  if (campaign) navigation?.addEventListener('currententrychange', event => {
    const from = (event as Event & { from?: { url?: string } }).from?.url
    if (!from || !permitted()) return
    const previous = new URL(from)
    if (previous.pathname === location.pathname && previous.search !== location.search) {
      campaign.visit(location.search, false)
      links?.sync()
    }
  }, { signal })
  const click = (event: MouseEvent) => {
    if (event.button !== (event.type === 'auxclick' ? 1 : 0) || !permitted()) return
    campaign?.touch()
    links?.activate(event)
    if (event.target instanceof Element) tracker?.click(event.target)
  }
  if (campaign) campaignClick = click
  else document.addEventListener('click', click, { capture: true, signal })
  document.addEventListener('auxclick', click, { capture: true, signal })
  document.addEventListener('visibilitychange', () => {
    if (!permitted()) return
    campaign?.visibility(document.hidden)
    links?.sync()
    tracker?.visibility(!document.hidden)
  }, { signal })
  window.addEventListener('pagehide', () => {
    if (permitted()) tracker?.leave()
  }, { signal })
  window.addEventListener('pageshow', event => {
    if (!event.persisted || !permitted()) return
    // A cached document may still show its original query after expiry or replacement.
    campaign?.restore()
    visit(location.pathname, '')
  }, { signal })
  window.addEventListener('scroll', () => {
    if (!permitted()) return
    if (!document.hidden) campaign?.touch(true)
    links?.sync()
    tracker?.scroll(window.scrollY, document.documentElement.scrollHeight - window.innerHeight)
  }, { signal, passive: true })

  return {
    visit, watchQuery: !!campaign && !navigation,
    dispose() {
      listeners.abort()
      if (campaignClick === click) campaignClick = undefined
      links?.dispose()
      tracker?.leave()
      clearTimeout(timeout)
      pending = undefined
    }
  }
}
