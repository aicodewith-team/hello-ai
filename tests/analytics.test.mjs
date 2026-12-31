import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { createTracker, linkAction, pageInfo } from '../docs/.vitepress/analytics/events.ts'
import { createCampaign } from '../docs/.vitepress/analytics/campaign.ts'
import { campaignLink } from '../docs/.vitepress/analytics/links.ts'
import contract from './video/short-codes.fixture.json' with { type: 'json' }

function session() {
  const events = []
  let id = 0, clock = 0
  const tracker = createTracker(event => events.push(event), () => clock, () => String(++id))
  return { tracker, events, advance(ms) { clock += ms } }
}

test('home, catalog and each of the 48 existing lessons have canonical paths', () => {
  assert.equal(pageInfo('/').surface, 'hello_home')
  assert.equal(pageInfo('/courses/index.html').surface, 'hello_catalog')
  for (let i = 1; i <= 48; i++) {
    const id = String(i).padStart(2, '0')
    assert.ok(existsSync('docs/courses/' + id + '/index.md'))
    assert.equal(pageInfo('/courses/' + id + '/index.html').lesson_id, id)
  }
  for (const path of ['/courses/00/', '/courses/49/', '/courses/02/private', '/404.html', '/hello-ai/']) {
    assert.equal(pageInfo(path), undefined)
  }
})

test('old lesson retains its ID and visible duration on navigation and repeated exit', () => {
  const { tracker: t, events, advance } = session()
  t.visit('/courses/02/', true)
  advance(5000)
  t.visit('/courses/02/index.html', true)
  t.visibility(false)
  advance(10000)
  t.visibility(true)
  advance(3000)
  t.visit('/courses/03/', true)
  t.leave()
  t.leave()
  assert.deepEqual(events.map(e => [e.name, e.properties.lesson_id, e.properties.page_view_id]), [
    ['$pageview', '02', '1'], ['page_left', '02', '1'],
    ['$pageview', '03', '2'], ['page_left', '03', '2']
  ])
  assert.equal(events[1].properties.active_ms, 8000)
  assert.equal(events[1].properties.$current_url, 'https://hello.aicodewith.ai/courses/02/')
})

test('hidden time, back/forward cache and unknown pages', () => {
  const { tracker: t, events, advance } = session()
  t.visit('/', false)
  advance(300)
  t.visit('/404.html', true)
  t.scroll(90, 100)
  t.leave()
  t.visit('/', true)
  assert.equal(events[1].properties.active_ms, 0)
  assert.deepEqual(events.map(e => e.name), ['$pageview', 'page_left', '$pageview'])
  assert.notEqual(events[0].properties.page_view_id, events[2].properties.page_view_id)
})

test('scroll reports only the highest new step, resets per page', () => {
  const { tracker: t, events } = session()
  t.visit('/', true)
  for (const y of [0, 25, 26, 80, 60, 100, 103]) t.scroll(y, 100)
  t.visit('/courses/', true)
  t.scroll(0, 0)
  t.scroll(50, 100)
  assert.deepEqual(events.filter(e => e.name === 'scroll_depth').map(e => e.properties.percent), [25,75,100,50])
})

test('only known actions, without URLs, text, file names, or business conversions', () => {
  for (const [path, element] of [
    ['aicodewith.ai/zh/dashboard/api-keys', 'open_api_keys'],
    ['aicodewith.ai/zh/dashboard/usage-records', 'open_usage'],
    ['aicodewith.ai/zh/models', 'open_models'],
    ['aicodewith.ai/zh/contact', 'open_contact'],
    ['docs.aicodewith.ai/zh/docs/WorkBuddy-AI', 'open_setup_guide'],
    ['hello.aicodewith.ai/course-assets/02/private.pptx', 'download_asset'],
    ['www.bilibili.com/video/BV1362yz2E9B/', 'open_bilibili']
  ]) {
    assert.deepEqual(linkAction(new URL('https://' + path + '?s=private#secret'), false), { element })
  }
  for (const url of ['https://aicodewith.ai.invalid/zh', 'https://example.org/', 'mailto:test@example.org',
    'https://aicodewith.ai/zh/unknown', 'https://example.org@aicodewith.ai/zh']) {
    assert.equal(linkAction(new URL(url), false), undefined)
  }
  assert.deepEqual(linkAction(new URL('https://hello.aicodewith.ai/courses/01/'), true),
    { element: 'start_learning', target_lesson_id: '01' })
})

test('in-page headings and same-course links do not count as opening a lesson', () => {
  const base = 'https://hello.aicodewith.ai/courses/02/'
  for (const href of ['#VPContent', '#第一部分', '?q=x#section', '/courses/02/index.html', '']) {
    assert.equal(linkAction(new URL(href, base), false, '/courses/02/'), undefined)
  }
  assert.equal(linkAction(new URL('/courses/#group', base), false, '/courses/'), undefined)
  assert.deepEqual(linkAction(new URL('/courses/03/#section', base), false, '/courses/02/'),
    { element: 'open_lesson', target_lesson_id: '03' })
})

const { A, B, legacy } = contract.videos
const key = 'acw_hello_campaign_v1'
const ttl = 30 * 60 * 1000
const lesson = '/courses/02/'
const query = '?s=%20' + A.code.toUpperCase() + '+&utm_source=forged&email=private'
const utm = row => Object.fromEntries(Object.entries(row).filter(([k]) => k.startsWith('utm_')))
const copy = {
  closest: selector => selector.includes('button.copy') ? copy : null,
  matches: selector => selector === 'button.copy'
}

function campaignSession() {
  const manifest = { [A.code]: utm(A), [B.code]: utm(B), 'old-001': utm(legacy) }
  const store = new Map()
  const storage = {
    getItem: k => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
    removeItem: k => store.delete(k)
  }
  let time = 1000, id = 0
  const events = []
  function mount(getStorage = () => storage) {
    const source = createCampaign(manifest, getStorage, () => time)
    source.restore()
    const tracker = createTracker(e => events.push(e), () => time, () => String(++id), source)
    return { source, tracker }
  }
  return { mount, manifest, storage, store, events, advance(ms) { time += ms } }
}

test('only approved complete mappings supply four fields, never URL, video or row metadata', () => {
  const { mount, manifest, store, events } = campaignSession()
  Object.assign(manifest[A.code], { notes: 'private', code: A.code, bvid: A.bvid })
  const { tracker, source } = mount()
  tracker.visit(lesson, true, '?bvid=' + A.bvid + '&utm_source=bilibili&utm_medium=video')
  assert.deepEqual(utm(events[0].properties), {})
  assert.equal(store.size, 0)
  tracker.visit(lesson, true, query)
  assert.equal(source.current(), A.code)
  assert.deepEqual([...store], [[key, JSON.stringify({ code: A.code, lastActive: 1000 })]])
  tracker.click(copy)
  tracker.visit(lesson, true, '?s=old-001')
  tracker.scroll(50, 100)
  tracker.leave()
  assert.deepEqual(events.map(e => utm(e.properties)), [{}, utm(A), utm(legacy), {}])
  assert.doesNotMatch(JSON.stringify(events), /bili_|private|forged|notes|bvid|\?s=/)
})

test('02 → 03, reload and a new code preserve page IDs and settle the previous page first', () => {
  const { mount, advance, events } = campaignSession()
  const { tracker } = mount()
  tracker.visit(lesson, true, query)
  advance(3000)
  tracker.visit('/courses/03/', true)
  tracker.leave()
  const next = mount()
  next.tracker.visit('/courses/03/', true)
  next.tracker.visit(lesson, true, '?s=' + B.code)
  assert.deepEqual(events.map(e => [e.name, e.properties.lesson_id, e.properties.page_view_id]), [
    ['$pageview', '02', '1'], ['page_left', '02', '1'],
    ['$pageview', '03', '2'], ['page_left', '03', '2'],
    ['$pageview', '03', '3'], ['page_left', '03', '3'], ['$pageview', '02', '4']
  ])
  assert.equal(events[1].properties.active_ms, 3000)
  assert.deepEqual(events.map(e => utm(e.properties)), [...Array(6).fill(utm(A)), utm(B)])
})

test('buffered events keep their own fields across same-page changes and query removal', () => {
  const { mount, advance, events, manifest } = campaignSession()
  const { tracker, source } = mount()
  tracker.visit(lesson, true, query)
  tracker.scroll(25, 100)
  advance(1000)
  tracker.visit(lesson, true, '?s=' + B.code)
  tracker.visit(lesson + 'index.html', true, '')
  tracker.click(copy)
  tracker.scroll(75, 100)
  advance(2000)
  tracker.leave()
  assert.equal(source.current(), B.code)
  source.clear()
  delete manifest[A.code]
  assert.deepEqual(events.map(e => e.name), ['$pageview', 'scroll_depth', 'ui_clicked', 'scroll_depth', 'page_left'])
  assert.ok(events.every(e => e.properties.page_view_id === '1'))
  assert.deepEqual(events.map(e => utm(e.properties)), [utm(A), utm(A), utm(B), utm(B), utm(A)])
  assert.equal(events[2].properties.element, 'copy_code')
  assert.equal(events[2].properties.surface, 'hello_course')
  assert.equal(events[2].properties.location, 'body')
  assert.equal(events[4].properties.active_ms, 3000)
})

test('invalid, repeated, unknown, withdrawn or mismatched codes clear active and stored state', () => {
  const { mount, store, manifest } = campaignSession()
  const { source } = mount()
  for (const bad of ['', '+', 'x', 'bad%2Fvalue', 'x'.repeat(33), 'unknown', 'constructor', '__proto__',
    A.code + '&s=' + A.code, A.code + '&%73=' + B.code]) {
    source.visit(query, true)
    source.visit('?s=' + bad, false)
    assert.equal(source.current(), undefined)
    assert.equal(store.size, 0)
  }
  for (const field of Object.keys(utm(A))) {
    manifest[A.code] = utm(A)
    source.visit(query, true)
    delete manifest[A.code][field]
    assert.equal(source.properties(true), undefined)
    assert.equal(store.size, 0)
  }
  manifest[A.code] = utm(B)
  source.visit(query, true)
  assert.equal(source.current(), undefined)
  source.visit('?s=' + B.code, true)
  delete manifest[B.code]
  assert.equal(mount().source.current(), undefined)
  assert.equal(store.size, 0)
})

test('inactivity expires at 30 minutes, including the entry snapshot and restored sessions', () => {
  const { mount, advance, store, events } = campaignSession()
  const { source, tracker } = mount()
  tracker.visit(lesson, true, query)
  advance(ttl - 1)
  source.touch()
  advance(ttl - 1)
  assert.equal(source.current(), A.code)
  advance(1)
  source.touch()
  tracker.click(copy)
  tracker.leave()
  assert.equal(store.size, 0)
  assert.deepEqual(events.map(e => utm(e.properties)), [utm(A), {}, {}])
  source.visit(query, true)
  advance(ttl)
  assert.equal(mount().source.current(), undefined)
  for (const raw of ['{', 'null', '{}', JSON.stringify({ code: A.code, lastActive: Number.MAX_SAFE_INTEGER })]) {
    store.set(key, raw)
    assert.equal(mount().source.current(), undefined)
    assert.equal(store.size, 0)
  }
})

test('denied or full storage falls back to memory without restoring stale codes', () => {
  const { mount, storage, events } = campaignSession()
  const denied = () => { throw new Error('denied') }
  const { tracker, source } = mount(denied)
  tracker.visit(lesson, true, query)
  tracker.click(copy)
  assert.deepEqual(events.map(e => utm(e.properties)), [utm(A), utm(A)])
  source.clear()
  assert.equal(source.current(), undefined)
  const full = mount().source
  full.visit(query, true)
  storage.setItem = denied
  full.visit('?s=' + B.code, false)
  assert.equal(full.current(), B.code)
  assert.equal(mount().source.current(), undefined)
})

test('hiding flushes scroll activity, restoring a tab checks expiry without extending it', () => {
  const { mount, advance, store } = campaignSession()
  const { source } = mount()
  source.visit(query, true)
  advance(500)
  source.touch(true)
  source.visibility(true)
  assert.equal(JSON.parse(store.get(key)).lastActive, 1500)
  advance(ttl - 1)
  source.visibility(false)
  assert.equal(source.current(), A.code)
  advance(1)
  source.visibility(false)
  assert.equal(store.size, 0)
  assert.equal(source.properties(true), undefined)
})

test('new activity cannot extend the previous entry after a switch or revive it after clearing', () => {
  const { mount, advance } = campaignSession()
  const { source } = mount()
  source.visit(query, true)
  advance(ttl - 1)
  source.visit('?s=' + B.code, false)
  advance(1)
  assert.equal(source.properties(true), undefined)
  assert.deepEqual(source.properties(false), utm(B))
  source.clear()
  source.restore()
  source.visit('', true)
  assert.equal(source.current(), undefined)
})

test('both deployment bases allow only home, catalog and known lessons, without copying entry data', () => {
  for (const base of ['/', '/hello-ai/']) {
    const origin = 'https://hello.aicodewith.ai'
    const from = origin + base + 'courses/02/' + query
    const paths = ['', 'courses/', ...Array.from({ length: 48 }, (_, i) =>
      'courses/' + String(i + 1).padStart(2, '0') + '/')]
    for (const path of [...paths.map(p => base + p), '../01/', './index.html', origin + base + 'courses/']) {
      const result = campaignLink(path, from, base, A.code)
      assert.equal(result.internal, true)
      assert.equal(result.href, path + '?s=' + A.code)
    }
    for (const path of ['#title', ' #VPContent', '', '../00/', '../49/', '../02index.html', '../02/private',
      base + 'course-assets/02/source-01.pptx', base + 'logo.png', base + 'redirect', base + 'index.html/']) {
      assert.equal(campaignLink(path, from, base, A.code), undefined, path)
    }
    const outside = base === '/' ? '/hello-ai/courses/02/' : '/courses/02/'
    assert.equal(campaignLink(outside, from, base, A.code), undefined)
  }
})

test('only audited HTTPS destinations get a code and author query bytes and fragments survive', () => {
  const from = 'https://hello.aicodewith.ai/' + query
  const main = 'https://aicodewith.ai/zh'
  const docs = 'https://docs.aicodewith.ai/zh/docs'
  for (const path of [
    ...['', '/models', '/contact', '/dashboard/api-keys', '/dashboard/usage-records', '/ai-image',
      '/ai-video', '/integrations/workbuddy'].map(p => main + p),
    ...['', '/WorkBuddy-AI', '/cc-switch', '/claude-app', '/claude-code-cli', '/codex-app',
      '/deepseekharness', '/developer-chat-completions', '/gemini-cli', '/mcp', '/trae'].map(p => docs + p)
  ]) {
    const business = '?tab=all&x=a%20b~&x=two?'
    const hash = '#price?x=#part'
    assert.equal(campaignLink(path + business + hash, from, '/', A.code).href,
      path + business + '&s=' + A.code + hash)
    assert.equal(campaignLink(path + '?#', from, '/', B.code).href, path + '?s=' + B.code + '#')
  }
  for (const path of [main, docs, '/courses/01/']) {
    for (const conflict of ['s=', 's=author&s=other', '%73=other', 'utm_source=x', 'utm_custom',
      'q=x&UTM_id=y', 'u%74m_medium=']) {
      assert.equal(campaignLink(path + '?' + conflict + '#price', from, '/', A.code), undefined)
    }
  }
  for (const href of [
    'http://aicodewith.ai/zh', 'https://aicodewith.ai:444/zh', 'https://aicodewith.ai.example.org/zh',
    'https://example.org@aicodewith.ai/zh', 'https://a:b@aicodewith.ai/zh', 'https://@aicodewith.ai/zh',
    'https://aicodewith.ai@outside.invalid/zh', 'https://aicodewith.com/zh', 'https://www.workbuddy.cn/',
    'https://www.bilibili.com/video/' + B.bvid + '/?p=11', 'https://aicodewith.ai/en/models',
    main + '/models/', main + '/models%2fother', main + '/login', main + '/redirect?to=x',
    docs + '/WorkBuddy-AI/redirect', docs + '/workbuddy-ai', docs + '/unknown', docs + '/setup.pdf',
    'https://[bad', 'mailto:item@example.invalid', 'javascript:void(0)', 'data:text/plain,value'
  ]) assert.equal(campaignLink(href, from, '/', A.code), undefined, href)
})
