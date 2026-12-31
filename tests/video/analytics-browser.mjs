import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { gunzipSync } from 'node:zlib'
import { chromium } from 'playwright-core'

export const site = 'https://hello.aicodewith.ai'
const storageKey = 'acw_hello_campaign_v1'
export const base = process.env.EDGEONE === '1' ? '/' : '/hello-ai/'

function decode(buffer) {
  if (buffer[0] === 31) return JSON.parse(gunzipSync(buffer).toString())
  const text = buffer.toString()
  if (!text.startsWith('data=')) return JSON.parse(text)
  const data = new URLSearchParams(text).get('data')
  assert.ok(data)
  return JSON.parse(data.startsWith('{') ? data : Buffer.from(data, 'base64').toString())
}

// Inspect the final SDK request, after before_send. Never print raw payloads.
const unsafe = /tutorial_hop_id|acw_hop|bili_[\da-f]{20}|[?&]s=|@example|private-marker|forged|source-01\.pptx|hello-ai\/v1\/|sk[_-]acw[_-]/i
const fields = new Set([
  'site', 'environment', 'locale', 'event_version', 'lesson_id', 'page_path', 'page_view_id', 'occurred_at',
  'surface', 'element', 'location', 'target_lesson_id', 'active_ms', 'percent',
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', '$host', '$pathname', '$current_url',
  'token', 'distinct_id', '$device_id', '$session_id', '$window_id', '$lib', '$lib_version',
  '$process_person_profile', '$is_identified'
])
function receive(request, packets) {
  const data = decode(request.postDataBuffer())
  assert.ok(!unsafe.test(JSON.stringify(data) + request.url()))
  for (const { event, properties: p } of Array.isArray(data) ? data : data.batch ?? [data]) {
    assert.ok(['$pageview', 'page_left', 'scroll_depth', 'ui_clicked'].includes(event))
    assert.ok(Object.keys(p).every(k => fields.has(k)))
    assert.ok(p.site === 'hello_ai' && p.environment === 'production' && p.locale === 'zh-CN')
    assert.ok(p.$host === new URL(site).host && p.$current_url === site + p.page_path)
    assert.ok(p.$pathname === p.page_path && p.page_view_id && Number.isInteger(p.occurred_at))
    packets.push({ event, ...p })
  }
}

export async function browser(t, dist, options = {}) {
  const origin = options.preview ? 'https://course.test' : site
  const profile = fs.mkdtempSync(join(tmpdir(), 'hello-analytics-'))
  let context
  const errors = [], packets = [], hops = []
  const stats = { sdk: 0, players: 0 }
  t.after(async () => {
    try { await context?.close() } finally { fs.rmSync(profile, { recursive: true, force: true }) }
    assert.deepEqual(errors, [])
    assert.equal(hops.length, 0, 'unaccounted navigation')
  })
  context = await chromium.launchPersistentContext(profile, {
    headless: true, serviceWorkers: 'block', viewport: { width: 1440, height: 900 },
    // The SDK ignores bots. Use a regular browser profile for this offline simulation.
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36',
    args: ['--use-mock-keychain', '--host-resolver-rules=MAP * ~NOTFOUND'],
    env: { PATH: process.env.PATH, HOME: profile, TMPDIR: profile }
  })
  context.setDefaultTimeout(8000)
  const page = context.pages()[0]
  page.on('pageerror', e => errors.push(e.name))
  await page.addInitScript(({ privacy, denied, key, seed }) => {
    Object.defineProperty(navigator, 'webdriver', { value: false })
    Object.defineProperty(navigator, 'userAgentData', { value: undefined })
    if (seed) sessionStorage.setItem(key, JSON.stringify({ code: seed, lastActive: Date.now() }))
    if (privacy) {
      Object.defineProperty(navigator, privacy, { value: privacy === 'doNotTrack' ? '1' : true })
    }
    if (denied) Object.defineProperty(window, 'sessionStorage', { get() { throw Error('denied') } })
    Object.defineProperty(navigator, 'clipboard', {
      value: { async writeText(text) { Reflect.set(window, 'copiedMarker', text.includes('private-marker')) } }
    })
  }, { privacy: options.privacy, denied: options.denied, key: storageKey, seed: options.seed })

  // No route continues to the network. Even target tabs stop on their first request.
  await context.route('**/*', route => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin === 'https://us.i.posthog.com') {
      if (req.method() === 'POST') {
        try { receive(req, packets) } catch { errors.push('unsafe or malformed analytics') }
      } else if (req.method() !== 'OPTIONS') errors.push('unexpected ingestion method')
      if (options.offline) return route.abort()
      return route.fulfill({
        status: options.status ?? 200, json: { status: 1 },
        headers: { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true',
          'access-control-allow-headers': '*' }
      })
    }
    if (url.origin === origin && url.pathname.startsWith(base)) {
      if (url.pathname.includes('/module.slim.no-external.')) {
        stats.sdk++
        if (options.block) return route.abort()
      }
      const file = join(dist, decodeURIComponent(url.pathname.slice(base.length)),
        url.pathname.endsWith('/') ? 'index.html' : '')
      if (file.startsWith(dist + '/') && fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
        return route.fulfill({ path: file })
      }
    }
    if (url.origin === 'https://player.bilibili.com') {
      stats.players++
      if (req.headers().referer || req.headers().cookie || req.headers().authorization ||
          [...url.searchParams.keys()].some(k => !['bvid', 'autoplay', 'page', 'cid'].includes(k))) {
        errors.push('player parameters')
      }
      return route.fulfill({ status: 403, body: '' })
    }
    if (req.isNavigationRequest() && req.method() === 'GET' &&
        ['https://aicodewith.ai', 'https://docs.aicodewith.ai', 'https://www.workbuddy.cn'].includes(url.origin)) {
      hops.push(url.href)
      return route.fulfill({ contentType: 'text/html', body: '<title>First hop</title>' })
    }
    errors.push('unexpected ' + req.resourceType())
    return route.abort()
  })

  const events = name => packets.filter(p => p.event === name)
  async function expectCount(name, n) {
    for (let i = 0; i < 160 && events(name).length < n && !errors.length; i++) await delay(25)
    assert.equal(events(name).length, n, name + ' count')
    return events(name).at(-1)
  }
  async function open(path, search = '') {
    await page.goto(origin + base + path + search)
    await page.waitForFunction(() => !!Reflect.get(document.querySelector('#app') ?? {}, '__vue_app__'))
    assert.ok(await page.locator(path ? '.vp-doc h1' : '.acw-learn-button').first().isVisible(), path)
  }
  async function hop(locator, expected) {
    const [tab] = await Promise.all([context.waitForEvent('page'), locator.click()])
    await tab.waitForLoadState('domcontentloaded')
    assert.ok(tab.url() === expected, 'first hop URL including fragment')
    const request = hops.shift()
    assert.ok(!hops.length && request === expected.split('#')[0], 'one exact first request')
    await tab.close()
    return new URL(request)
  }
  return { page, open, events, expectCount, stats, packets, hop,
    stored: () => page.evaluate(k => sessionStorage.getItem(k), storageKey) }
}
