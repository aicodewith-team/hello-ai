import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { base, browser, site } from './analytics-browser.mjs'
import { build } from './site-fixture.mjs'
import contract from './short-codes.fixture.json' with { type: 'json' }
import registry from '../../content/videos.json' with { type: 'json' }

const { A, B } = contract.videos
const keys = 'https://aicodewith.ai/zh/dashboard/api-keys'
const guide = 'https://docs.aicodewith.ai/zh/docs/WorkBuddy-AI'
const lesson = 'courses/02/'
const tag = '?s=' + A.code
const api = page => page.locator('a[href^="' + keys + '"]')
const change = (page, search) => page.evaluate(q => history.pushState({}, '', q), search)
const utm = row => Object.fromEntries(Object.entries(row).filter(([k]) => k.startsWith('utm_')))
const temp = fs.mkdtempSync(join(tmpdir(), 'hello-analytics-sites-'))
after(() => fs.rmSync(temp, { recursive: true, force: true }))

function fixture(options = {}) {
  return build(fs.mkdtempSync(join(temp, 'site-')), base, { instrument: true, collect: true, ...options })
}

function checkSource(packet, source = {}) {
  assert.deepEqual(utm(packet), utm(source))
}

const ids = Array.from({ length: 48 }, (_, i) => String(i + 1).padStart(2, '0'))
const lessons = ids.map(id => 'courses/' + id + '/')
async function traverse(t, dist, mock) {
  const { open, page, events, expectCount, stats } = await browser(t, dist)
  const collect = mock || base === '/'
  const paths = ['', 'courses/', ...lessons]
  for (const [i, path] of paths.entries()) {
    const id = ids[i - 2]
    const html = fs.readFileSync(join(dist, path, 'index.html'), 'utf8')
    assert.ok(html.includes('href="' + base + 'assets/'), 'wrong dist base, rebuild before testing')
    await open(path, mock ? tag : '')
    assert.equal(new URL(page.url()).pathname, base + path)
    const players = mock ? Number(id === '02') : registry.lessons[id]?.length ?? 0
    assert.equal(await page.locator('.course-video').count(), players, path)
    if (path === 'courses/') {
      const links = await page.locator('.vp-doc table a').evaluateAll(nodes => nodes.map(a => a.pathname))
      assert.deepEqual(links.sort(), lessons.map(p => base + p))
    }
    if (collect) {
      const view = await expectCount('$pageview', i + 1)
      assert.equal(view.page_path, '/' + path)
      assert.equal(view.lesson_id, id)
      checkSource(view, mock ? A : undefined)
    }
  }
  assert.equal(events('$pageview').length, collect ? 50 : 0)
  assert.equal(new Set(events('$pageview').map(v => v.page_view_id)).size, collect ? 50 : 0)
  assert.equal(stats.sdk, collect ? 50 : 0)
  t.diagnostic(base + ' 50 pages, ' + events('$pageview').length + ' pageviews')
}

test('T09 original dist, home + catalog + 48 lessons, Pages stays silent', t =>
  traverse(t, resolve('docs/.vitepress/dist'), false))

let active
function campaignSite() {
  return active ??= fixture()
}

test('T09 mock collection, one view per real entry with distinct IDs', t =>
  traverse(t, campaignSite(), true))

test('T01 natural traffic with embedded player', async t => {
  const { page, open, expectCount, stored, stats } = await browser(t, campaignSite())
  await open(lesson)
  checkSource(await expectCount('$pageview', 1))
  assert.equal(await stored(), null)
  assert.equal(stats.players, 1)
  assert.equal(await api(page).getAttribute('href'), keys)
})

test('T02/T03 two direct clicks and one guide, no pairing or extra events', async t => {
  const { page, open, events, expectCount, hop } = await browser(t, campaignSite())
  await open(lesson, '?s=%20' + A.code.toUpperCase() + '+&utm_campaign=forged')
  const view = await expectCount('$pageview', 1)
  checkSource(view, A)
  await hop(api(page), keys + tag)
  await hop(api(page), keys + tag)
  await hop(page.locator('a[href^="' + guide + '"]'), guide + tag)
  await expectCount('ui_clicked', 3)
  assert.deepEqual(events('ui_clicked').map(e => e.element), ['open_api_keys', 'open_api_keys', 'open_setup_guide'])
  for (const click of events('ui_clicked')) {
    checkSource(click, A)
    assert.equal(click.page_view_id, view.page_view_id)
    assert.deepEqual([click.lesson_id, click.surface, click.location], ['02', 'hello_course', 'body'])
  }
  assert.equal(events('$pageview').length, 1)
  assert.equal(events('page_left').length, 0)
})

const nextLesson = page => page.locator('.VPSidebar a[href*="/courses/03/"]').click()

test('T04 course navigation, reload and back keep A and separate views', async t => {
  const { page, open, events, expectCount, packets } = await browser(t, campaignSite())
  await open(lesson, tag)
  const first = await expectCount('$pageview', 1)
  await nextLesson(page)
  await expectCount('$pageview', 2)
  const left = await expectCount('page_left', 1)
  assert.equal(left.page_view_id, first.page_view_id)
  assert.equal(new URL(page.url()).search, '')
  await page.reload()
  await expectCount('$pageview', 3)
  await page.goBack()
  await expectCount('$pageview', 4)
  const views = events('$pageview')
  assert.deepEqual(views.map(e => e.lesson_id), ['02', '03', '03', '02'])
  assert.equal(new Set(views.map(e => e.page_view_id)).size, 4)
  for (const event of packets) {
    checkSource(event, A)
    assert.equal(views.find(v => v.page_view_id === event.page_view_id)?.lesson_id, event.lesson_id)
  }
  assert.equal(await api(page).getAttribute('href'), keys + tag)
})

test('T05 same-page switch, author campaign and anchor take precedence', async t => {
  const { page, open, events, expectCount, hop } = await browser(t, campaignSite())
  await open(lesson, tag)
  const view = await expectCount('$pageview', 1)
  const original = 'https://aicodewith.ai/zh/models?s=author#price'
  await page.evaluate(href => {
    const link = document.createElement('a')
    Object.assign(link, { id: 'author', href, target: '_blank', textContent: 'Models' })
    document.querySelector('.vp-doc').append(link)
  }, original)
  await change(page, '?s=' + B.code)
  await hop(api(page), keys + '?s=' + B.code)
  await hop(page.locator('#author'), original)
  await expectCount('ui_clicked', 2)
  for (const e of events('ui_clicked')) {
    assert.equal(e.page_view_id, view.page_view_id)
    checkSource(e, B)
  }
  await nextLesson(page)
  checkSource(await expectCount('page_left', 1), A)
  checkSource(await expectCount('$pageview', 2), B)
})

test('T06 repeated, invalid, unknown and expired sources restore natural navigation', async t => {
  const { page, open, stored, expectCount, hop, events } = await browser(t, campaignSite())
  await page.clock.install()
  await open(lesson)
  await expectCount('$pageview', 1)
  let clicks = 0
  for (const bad of [tag + '&s=' + B.code, '?s=bad%2Fvalue', '?s=private-marker', null]) {
    await change(page, tag)
    assert.equal(await api(page).getAttribute('href'), keys + tag)
    if (bad) await change(page, bad)
    else await page.clock.fastForward(30 * 60 * 1000)
    assert.equal(await stored(), null)
    await hop(api(page), keys)
    checkSource(await expectCount('ui_clicked', ++clicks))
  }
  assert.equal(events('$pageview').length, 1)
})

test('T07 local PPTX, isolated copy, external tool and private entry parameters', async t => {
  const { page, open, expectCount, hop, events } = await browser(t, campaignSite())
  await open(lesson, tag + '&email=private-marker%40example.invalid&key=private-marker&utm_source=forged')
  checkSource(await expectCount('$pageview', 1), A)
  const file = page.locator('.vp-doc a[download][href*=".pptx"]')
  // Chromium's native download manager bypasses route interception. Observe
  // the real click and fetch its exact destination through our offline route.
  await file.evaluate(a => a.addEventListener('click', event => {
    if (event.defaultPrevented) return
    event.preventDefault()
    window.attachment = fetch(a.href).then(async response => ({
      url: response.url, bytes: (await response.arrayBuffer()).byteLength
    }))
  }, { once: true }))
  await file.click()
  assert.equal(await file.getAttribute('download'), '')
  const asset = 'course-assets/02/source-01.pptx'
  assert.deepEqual(await page.evaluate(() => window.attachment), {
    url: site + base + asset, bytes: fs.statSync(join('docs/public', asset)).size
  })
  const copy = page.locator('.vp-doc button.copy').first()
  await copy.evaluate(button => button.parentElement.querySelector('code').append('private-marker'))
  await copy.click()
  assert.equal(await page.evaluate(() => window.copiedMarker), true)
  const external = 'https://www.workbuddy.cn/'
  await hop(page.locator('a[href^="' + external + '"]').first(), external)
  await hop(api(page), keys + tag)
  const actions = ['copy_code', 'open_tool_site', 'open_api_keys']
  // Only the root build classifies /course-assets/ downloads.
  if (base === '/') actions.unshift('download_asset')
  await expectCount('ui_clicked', actions.length)
  assert.deepEqual(events('ui_clicked').map(e => e.element), actions)
})

for (const [name, options, forward] of [
  ['DNT', { privacy: 'doNotTrack', seed: A.code }, false],
  ['GPC', { privacy: 'globalPrivacyControl', seed: A.code }, false],
  ['preview host', { preview: true }, false],
  ['blocked SDK', { block: true }, true],
  ['denied session storage', { denied: true }, true],
  ['403', { status: 403 }, true],
  ['offline transport', { offline: true }, true]
]) test('T08 ' + name, async t => {
  const { page, open, hop, stored, packets, stats, expectCount } = await browser(t, campaignSite(), options)
  await open(lesson, tag)
  await hop(api(page), forward ? keys + tag : keys)
  if (forward && !options.block) {
    checkSource(await expectCount('$pageview', 1), A)
    checkSource(await expectCount('ui_clicked', 1), A)
  } else {
    assert.equal(stats.sdk, Number(!!options.block))
    assert.equal(packets.length, 0)
  }
  if (!forward) assert.equal(await stored(), null)
})

test('T08 revoking consent mid-page clears state and restores author URLs', async t => {
  const { page, open, hop, stored, packets, expectCount } = await browser(t, campaignSite())
  await open(lesson, tag)
  checkSource(await expectCount('$pageview', 1), A)
  assert.equal(JSON.parse(await stored()).code, A.code)
  await page.evaluate(() => Object.defineProperty(navigator, 'globalPrivacyControl', { value: true }))
  await hop(api(page), keys)
  assert.equal(await stored(), null)
  assert.deepEqual(packets.map(e => e.event), ['$pageview'])
})

test('T08 collection off keeps permitted short codes', async t => {
  const { page, open, hop, stats, packets } = await browser(t, fixture({ collect: false }))
  await open(lesson, tag)
  await hop(api(page), keys + tag)
  assert.equal(stats.sdk, 0)
  assert.equal(packets.length, 0)
})

test('T08 campaign off keeps only original analytics and author destinations', async t => {
  const { page, open, hop, stored, packets, expectCount } = await browser(t, fixture({ campaign: false }), { seed: B.code })
  await open(lesson, tag)
  await hop(api(page), keys)
  await expectCount('$pageview', 1)
  await expectCount('ui_clicked', 1)
  assert.equal(await stored(), null)
  for (const e of packets) checkSource(e)
})

test('T08 dispose then mount, heading anchor does not open a lesson', async t => {
  const { page, open, events, hop, expectCount, stats } = await browser(t, campaignSite())
  await open(lesson, tag)
  const original = await expectCount('$pageview', 1)
  await page.evaluate(() => window.remountAnalytics())
  const view = await expectCount('$pageview', 2)
  assert.notEqual(view.page_view_id, original.page_view_id)
  assert.equal((await expectCount('page_left', 1)).page_view_id, original.page_view_id)
  await page.locator('.vp-doc h2 .header-anchor').first().click()
  assert.ok(new URL(page.url()).hash)
  await hop(api(page), keys + tag)
  const click = await expectCount('ui_clicked', 1)
  assert.equal(click.page_view_id, view.page_view_id)
  assert.equal(click.element, 'open_api_keys')
  assert.equal(events('$pageview').length, 2)
  assert.equal(stats.sdk, 1)
})

test('T10 real scroll buckets, click and visible time belong to the same view', async t => {
  const { page, open, expectCount, hop, events } = await browser(t, campaignSite())
  await open(lesson, tag)
  const first = await expectCount('$pageview', 1)
  for (const [i, percent] of [25, 50, 75, 100].entries()) {
    await page.evaluate(p => {
      const range = document.documentElement.scrollHeight - innerHeight
      scrollTo({ top: Math.ceil(range * p / 100), behavior: 'instant' })
    }, percent)
    assert.equal((await expectCount('scroll_depth', i + 1)).percent, percent)
  }
  await hop(api(page), keys + tag)
  const click = await expectCount('ui_clicked', 1)
  assert.equal(click.element, 'open_api_keys')
  await nextLesson(page)
  const left = await expectCount('page_left', 1)
  assert.ok(left.active_ms > 0 && left.active_ms <= left.occurred_at - first.occurred_at + 10)
  const scrolls = events('scroll_depth').filter(e => e.lesson_id === '02')
  assert.deepEqual(scrolls.map(e => e.percent), [25, 50, 75, 100])
  for (const e of [first, ...scrolls, click, left]) {
    assert.equal(e.page_view_id, first.page_view_id)
    assert.equal(e.lesson_id, '02')
    checkSource(e, A)
  }
  t.diagnostic('02 → 03, 25/50/75/100, open_api_keys, active_ms=' + left.active_ms)
})
