import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { campaigns, link, planVideo, reviewed } from '../../scripts/video/publication.mts'
import { createVideoCodes } from '../../scripts/video/short-codes.mts'
import { base, browser } from './analytics-browser.mjs'
import { build } from './site-fixture.mjs'
import contract from './short-codes.fixture.json' with { type: 'json' }
import { report, start } from './reports/offline.mjs'

const { A, B } = contract.videos
const main = 'https://aicodewith.ai/zh'
const models = main + '/models'
const guide = 'https://docs.aicodewith.ai/zh/docs/WorkBuddy-AI'
const lesson = 'courses/02/'
const temp = fs.mkdtempSync(join(tmpdir(), 'hello-cross-site-'))
/** @type {import('../../scripts/video/publication.mts').Registry} */
const empty = { version: 1, lessons: {}, bindings: [] }
let active
const approved = new Map()
after(() => fs.rmSync(temp, { force: true, recursive: true }))

before(async () => {
  assert.equal(base, '/', 'Run with EDGEONE=1')
  const rows = new Map(), calls = []
  const client = {
    async listByKeyword(code) {
      calls.push('list')
      return rows.has(code) ? [rows.get(code)] : []
    },
    async createCode(row) {
      assert.ok(!rows.has(row.code))
      calls.push('create')
      rows.set(row.code, { ...row, enabled: true })
      return { success: true, code: row.code }
    },
    async resolveCode(code, expected) {
      calls.push('resolve')
      const { enabled, notes, ...actual } = rows.get(code)
      assert.ok(enabled)
      assert.deepEqual(actual, expected)
      return { matched: true, normalized: code, attribution: expected }
    }
  }
  async function embed(registry, { bvid }) {
    const codes = createVideoCodes(client, { bindings: registry.bindings.map(reviewed), confirmedBvid: bvid })
    const { status, ...mapping } = await codes.ensureVideoCode(bvid)
    const next = planVideo(registry, '02', { bvid }, true).apply(mapping)
    return { next, status }
  }
  const first = await embed(empty, A)
  assert.deepEqual([rows.size, first.status, calls.splice(0)], [1, 'created', ['list', 'create', 'list', 'resolve']])
  const repeat = await embed(first.next, A)
  assert.deepEqual([rows.size, repeat.status, calls.splice(0)], [1, 'reused', ['list', 'resolve']])
  assert.deepEqual(repeat.next, first.next)
  const { next } = await embed(repeat.next, B)
  for (const { bvid, code, ...utm } of [A, B]) {
    assert.deepEqual(rows.get(code), { code, ...utm, enabled: true, notes: 'hello-ai/v1/' + bvid })
    approved.set(code, utm)
  }
  assert.deepEqual(campaigns(next), Object.fromEntries(approved))
  active = build(join(temp, 'active'), base, { registry: next })
})

const find = (b, url) => b.page.locator('a[href^="' + url + '"]').first()
async function enter(b, source) {
  const url = new URL(link('02', source).split(' ')[0])
  assert.equal(url.pathname, '/' + lesson)
  await b.open(lesson, url.search)
}
const direct = (b, source) => b.hop(find(b, models), models + '?s=' + source.code)

// Only the course and its outgoing request are real browser observations here.
// The other site is a fixed event fixture, with no login, API or payment client.
function sample(account, event, properties = {}) {
  return { event, distinct_id: account, uuid: crypto.randomUUID(),
    timestamp: start + (event === 'signup_completed' ? 100 : 200),
    properties: { site: 'main', environment: 'production', is_identified: true, ...properties } }
}
function signup(firstRequest, account, method = 'email', mappings = approved) {
  assert.equal(firstRequest.origin + firstRequest.pathname, models)
  const codes = firstRequest.searchParams.getAll('s')
  const mapped = codes.length === 1 && mappings.get(codes[0])
  const conflict = mapped && Object.entries(mapped).some(([field, value]) =>
    firstRequest.searchParams.has(field) && firstRequest.searchParams.get(field) !== value)
  return sample(account, 'signup_completed', { method, ...(mapped && !conflict ? mapped : {}) })
}
function courseEvents(b) {
  const origin = b.events('$pageview')[0].occurred_at
  return b.packets.map(({ event, distinct_id, occurred_at, ...properties }) => ({
    event, distinct_id, timestamp: start + occurred_at - origin, uuid: crypto.randomUUID(), properties
  }))
}

test('X01/X02 models exit to simulated email, Google and GitHub cohorts', async t => {
  const b = await browser(t, active)
  await enter(b, A)
  const view = await b.expectCount('$pageview', 1)
  assert.equal(view.utm_content, A.utm_content)
  assert.equal(await b.page.locator('.course-video iframe').count(), 2)
  const first = await direct(b, A)
  const click = await b.expectCount('ui_clicked', 1)
  assert.equal(click.page_view_id, view.page_view_id)
  assert.equal(click.element, 'open_models')
  assert.equal(click.utm_content, A.utm_content)
  const rows = [signup(first, 'one'), sample('one', 'api_key_created'), sample('one', 'first_api_success')]
  const [a] = report('acquisition', rows)
  assert.deepEqual([a.first_video, a.signups, a.key_users, a.callers], [A.utm_content, 1, 1, 1])
  for (const method of ['google', 'github']) {
    const other = signup(first, method, method)
    const [result] = report('acquisition', [other, other, sample('existing', 'login')])
    assert.deepEqual([result.signups, result.first_video], [1, a.first_video])
  }
  t.diagnostic('First isolated course view ' + new Date(view.occurred_at).toISOString())
})

test('X03/X05 same-page switch, distinct document hop and no evidence on second hop', async t => {
  const b = await browser(t, active)
  await enter(b, A)
  const first = await direct(b, A)
  await b.hop(find(b, guide), guide + '?s=' + A.code)
  await b.page.evaluate(code => history.pushState({}, '', '?s=' + code), B.code)
  await direct(b, B)
  await b.expectCount('ui_clicked', 3)
  assert.deepEqual(b.events('ui_clicked').map(e => e.utm_content), [A.utm_content, A.utm_content, B.utm_content])
  const course = report('actions', courseEvents(b))
  assert.deepEqual(course.map(r => [r.action, r.raw_clicks, r.action_pct]),
    [['open_models', 1, 100], ['open_setup_guide', 1, 100], ['open_models', 1, null]])
  const cohort = report('acquisition', [signup(first, 'one'), sample('no-evidence', 'signup_completed')])
  assert.deepEqual(cohort.map(r => [r.first_video, r.signups]), [[A.utm_content, 1]])
})

test('X04/X10 unverified signups, natural traffic, login and account switch', async t => {
  const b = await browser(t, active)
  await b.open(lesson, '?s=unknown&utm_source=bilibili&utm_medium=video&utm_campaign=hello_ai_novice&utm_content=' + A.utm_content)
  assert.equal((await b.expectCount('$pageview', 1)).utm_content, undefined)
  await b.hop(find(b, models), models)
  assert.equal(await b.stored(), null)
  const tagged = new URL(models + '?s=' + A.code)
  const rejected = [
    signup(new URL(models), 'natural'),
    signup(tagged, 'disabled', 'email', new Map()),
    signup(new URL(models + '?s=unknown'), 'unknown'),
    signup(new URL(models + '?' + new URLSearchParams(approved.get(A.code))), 'forged'),
    signup(new URL(tagged.href + '&utm_source=google'), 'conflict')
  ]
  const rows = [...rejected, sample('old', 'login'), sample('old', 'first_api_success')]
  assert.deepEqual(report('acquisition', rows), [])
  await enter(b, B)
  const signupB = signup(await direct(b, B), 'new')
  const [result] = report('acquisition', [...rows, signupB, sample('old', 'api_key_created')])
  assert.deepEqual([result.first_video, result.signups, result.key_users, result.callers], [B.utm_content, 1, 0, 0])
})

test('X06 two visitors, repeated clicks and a copied public link are not paired', async t => {
  const first = await browser(t, active), second = await browser(t, active)
  const events = []
  for (const b of [first, second]) {
    await enter(b, A)
    const request = await direct(b, A)
    if (b === first) await direct(b, A)
    await b.expectCount('ui_clicked', b === first ? 2 : 1)
    const copied = await find(b, models).getAttribute('href')
    assert.equal(copied, request.href)
    events.push(signup(new URL(copied), b === first ? 'one' : 'two'))
  }
  const rows = [...courseEvents(first), ...courseEvents(second)]
  const [modelsRow] = report('actions', rows)
  assert.deepEqual([modelsRow.raw_clicks, modelsRow.visitors, modelsRow.actors], [3, 2, 2])
  assert.equal(report('reading', rows)[0].visitors, 2)
  assert.equal(report('acquisition', events)[0].signups, 2)
})

test('all eight main-site exits carry one code, including first-hop-only destinations', async t => {
  const b = await browser(t, active)
  const tag = '?s=' + A.code
  const exits = [
    ['', '', 'open_home'], ['02', '/models', 'open_models'], ['02', '/contact', 'open_contact'],
    ['02', '/dashboard/api-keys', 'open_api_keys'], ['02', '/dashboard/usage-records', 'open_usage'],
    ['13', '/ai-image', 'open_image'], ['13', '/ai-video', 'open_video'],
    ['06', '/integrations/workbuddy', 'open_integration']
  ]
  for (const [i, [id, path, element]] of exits.entries()) {
    await b.open(id ? 'courses/' + id + '/' : '', tag)
    const url = main + path + tag
    await b.hop(b.page.locator('a[href="' + url + '"]').first(), url)
    const click = await b.expectCount('ui_clicked', i + 1)
    assert.deepEqual([click.lesson_id, click.element, click.utm_content], [id || undefined, element, A.utm_content])
  }
})

test('X09 SDK blocked, the original tagged destination still works', async t => {
  const b = await browser(t, active, { block: true })
  await enter(b, A)
  const request = await direct(b, A)
  assert.equal(b.packets.length, 0)
  assert.equal(report('acquisition', [signup(request, 'one')])[0].signups, 1)
})

test('independent static rollback clears old context and restores the original exit', async t => {
  const previous = build(join(temp, 'previous'), base, { registry: empty, campaign: false })
  const live = join(temp, 'live')
  fs.symlinkSync(active, live, 'dir')
  const b = await browser(t, live)
  await enter(b, A)
  const request = await direct(b, A)
  assert.equal((await b.expectCount('$pageview', 1)).utm_content, A.utm_content)
  assert.ok(await b.stored())
  fs.unlinkSync(live)
  fs.symlinkSync(previous, live, 'dir')
  await b.page.reload()
  assert.equal((await b.expectCount('$pageview', 2)).utm_content, undefined)
  assert.equal(await b.stored(), null)
  assert.equal(await b.page.locator('.course-video iframe').count(), 0)
  await b.hop(find(b, models), models)
  assert.equal(report('acquisition', [signup(request, 'prior')])[0].signups, 1)
})
