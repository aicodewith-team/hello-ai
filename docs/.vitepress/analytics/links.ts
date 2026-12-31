import type { Campaign } from './campaign'
import { pageInfo, SITE } from './events.ts'

// Keep forwarding narrower than click classification, especially for docs.
const main = new Set([
  '/zh', '/zh/models', '/zh/contact', '/zh/dashboard/api-keys', '/zh/dashboard/usage-records',
  '/zh/ai-image', '/zh/ai-video', '/zh/integrations/workbuddy'
])
const guides = new Set([
  '/zh/docs', '/zh/docs/WorkBuddy-AI', '/zh/docs/cc-switch', '/zh/docs/claude-app',
  '/zh/docs/claude-code-cli', '/zh/docs/codex-app', '/zh/docs/deepseekharness',
  '/zh/docs/developer-chat-completions', '/zh/docs/gemini-cli', '/zh/docs/mcp', '/zh/docs/trae'
])

export function campaignLink(original: string, baseURI: string, base: string, code: string) {
  const href = original.trim()
  if (!href || /^[#?]/.test(href) || /[\\\x00-\x1f]/.test(href) || /^(?:https:)?\/\/[^/?#]*@/i.test(href)) return
  let url
  try { url = new URL(href, baseURI) } catch { return }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return
  const internal = url.host === SITE
  if (internal) {
    if (!url.pathname.startsWith(base)) return
    const path = '/' + url.pathname.slice(base.length)
    if (!pageInfo(path) || /[^/]index\.html$/.test(path)) return
  } else if (url.host === 'aicodewith.ai') {
    if (!main.has(url.pathname)) return
  } else if (url.host !== 'docs.aicodewith.ai' || !guides.has(url.pathname)) return

  for (const key of url.searchParams.keys()) {
    if (/^(s$|utm_)/i.test(key)) return
  }
  // Don't reserialize the author's query, relative path or fragment.
  const hash = href.indexOf('#')
  const path = hash === -1 ? href : href.slice(0, hash)
  const suffix = hash === -1 ? '' : href.slice(hash)
  const separator = !path.includes('?') ? '?' : url.search && !path.endsWith('&') ? '&' : ''
  return { original, internal, href: path + separator + 's=' + encodeURIComponent(code) + suffix }
}

export function mountCampaignLinks(campaign: Campaign, base: string, permitted: () => boolean) {
  const changed = new Map<HTMLAnchorElement, NonNullable<ReturnType<typeof campaignLink>>>()
  let code: string | undefined
  let expiry: number | undefined
  const observer = typeof MutationObserver === 'undefined' ? undefined : new MutationObserver(records => {
    if (!permitted()) return
    for (const record of records) {
      if (record.target instanceof Element && record.target.closest('a')) return sync(true)
      for (const node of [...record.addedNodes, ...record.removedNodes]) {
        if (node instanceof Element && (node.matches('a') || node.querySelector('a'))) return sync(true)
      }
    }
  })

  function restore(link: HTMLAnchorElement) {
    const saved = changed.get(link)
    if (saved && link.getAttribute('href') === saved.href) link.setAttribute('href', saved.original)
    changed.delete(link)
  }

  function update(link: HTMLAnchorElement) {
    const href = link.getAttribute('href')
    const saved = changed.get(link)
    // Vue can reuse an element for a new author-supplied destination.
    const original = saved && saved.href === href ? saved.original : href
    if (!code || !original || link.closest('code, pre, a[download]') || link.querySelector('img:not(.logo)')) {
      return restore(link)
    }
    const next = campaignLink(original, link.baseURI, base, code)
    if (!next) return restore(link)
    changed.set(link, next)
    if (href !== next.href) link.setAttribute('href', next.href)
  }

  function checkExpiry() {
    if (!permitted()) return
    sync()
    if (code) expiry = window.setTimeout(checkExpiry, campaign.remaining())
  }

  function sync(force = false) {
    const active = campaign.current()
    if (active === code && (!active || !force)) return
    observer?.disconnect()
    if (active !== code) {
      clearTimeout(expiry)
      if (active) expiry = window.setTimeout(checkExpiry, campaign.remaining())
      code = active
    }
    for (const link of changed.keys()) {
      if (!code || !link.isConnected || !link.hasAttribute('href')) restore(link)
    }
    if (!code) return
    for (const link of document.querySelectorAll('a[href]')) {
      if (link instanceof HTMLAnchorElement) update(link)
    }
    // Observe only after our own writes, including restorations.
    observer?.observe(document.body, {
      subtree: true, childList: true, attributes: true, attributeFilter: ['href', 'download']
    })
  }

  return {
    sync,
    activate(event: MouseEvent) {
      sync()
      const link = event.target instanceof Element && event.target.closest('a[href]')
      if (!code || !(link instanceof HTMLAnchorElement)) return
      update(link)
      if (changed.get(link)?.internal && !link.target && event.button === 0 &&
          !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
        // VitePress reads the href during capture. Let normal SPA navigation use
        // the session and keep the tagged href for copy, middle-click and new tabs.
        restore(link)
        // Consume this write before the next capture handler, then also pick
        // up any changes batched with it once the browser has taken the URL.
        observer?.takeRecords()
        window.setTimeout(() => { if (code && permitted()) sync(true) }, 0)
      }
    },
    dispose() {
      observer?.disconnect()
      clearTimeout(expiry)
      code = undefined
      for (const link of changed.keys()) restore(link)
    }
  }
}
