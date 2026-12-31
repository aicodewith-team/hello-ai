const key = 'acw_hello_campaign_v1'
const lifetime = 30 * 60 * 1000
type Source = { code: string; lastActive: number }
type Manifest = Record<string, {
  utm_source: string; utm_medium: string; utm_campaign: string; utm_content: string
}>

// Only project the four public fields. Never spread a lookup result into an event.
function approved(manifest: Manifest, code: string) {
  if (!/^[a-z0-9_-]{2,32}$/.test(code) || !Object.hasOwn(manifest, code)) return
  const row = manifest[code]
  if (!row) return
  const { utm_source, utm_medium, utm_campaign, utm_content } = row
  if (utm_source !== 'bilibili' || utm_medium !== 'video' || utm_campaign !== 'hello_ai_novice' ||
      typeof utm_content !== 'string') return
  const digest = /^bili_([0-9a-f]{20})$/.exec(code)?.[1]
  if (digest ? utm_content !== 'novice_' + digest : !/^novice_[0-9]{3,6}$/.test(utm_content)) return
  return { utm_source, utm_medium, utm_campaign, utm_content }
}

export function createCampaign(manifest: Manifest, storage = () => sessionStorage, now = Date.now) {
  let active: Source | undefined
  let entry: Source | undefined
  let savedAt = 0

  function clear() {
    active = entry = undefined
    try { storage().removeItem(key) } catch { /* Storage may be denied. */ }
  }

  function valid(source: Source | undefined, time: number) {
    if (source && typeof source.code === 'string' && Number.isSafeInteger(source.lastActive) &&
        time >= source.lastActive && time - source.lastActive < lifetime) {
      return approved(manifest, source.code)
    }
  }

  function restore() {
    let raw
    try { raw = storage().getItem(key) } catch { return }
    if (raw === null) {
      active = entry = undefined
      return
    }
    try {
      const saved = JSON.parse(raw)
      if (valid(saved, now())) {
        active = { code: saved.code, lastActive: saved.lastActive }
        return
      }
    } catch { /* Discard malformed state. */ }
    clear()
  }

  function current() {
    if (active && !valid(active, now())) clear()
    return active?.code
  }

  function persist() {
    if (!active) return
    savedAt = active.lastActive
    try { storage().setItem(key, JSON.stringify(active)) } catch {
      // Avoid restoring an older code if a replacement failed (e.g. quota exceeded).
      try { storage().removeItem(key) } catch { /* Keep this page's in-memory source. */ }
    }
  }

  function touch(scrolling = false) {
    if (!current() || !active) return
    active.lastActive = now()
    // Keep exact activity in memory without writing synchronously on every scroll.
    if (!scrolling || active.lastActive - savedAt >= 1000) persist()
  }

  function visit(search: string, newPage: boolean) {
    const values = new URLSearchParams(search).getAll('s')
    if (values.length) {
      const code = values.length === 1 ? values[0].trim().toLowerCase() : ''
      if (!approved(manifest, code)) return clear()
      if (code !== current()) active = { code, lastActive: now() }
    }
    touch()
    // Same-page switches replace active without changing the original page's source.
    if (newPage) entry = active
  }

  return {
    visit, touch, current, clear, restore,
    remaining() {
      return active ? Math.max(0, active.lastActive + lifetime - now()) : 0
    },
    visibility(hidden: boolean) {
      if (current() && hidden && active?.lastActive !== savedAt) persist()
    },
    properties(leaving: boolean) {
      if (current()) return valid(leaving ? entry : active, now())
    }
  }
}

export type Campaign = ReturnType<typeof createCampaign>
