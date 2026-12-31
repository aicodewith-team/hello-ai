import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { createTracker, linkAction, pageInfo } from '../docs/.vitepress/analytics/events.ts'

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
