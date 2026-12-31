import { test } from 'node:test'
import assert from 'node:assert/strict'
import contract from './short-codes.fixture.json' with { type: 'json' }
import { report, start } from './reports/offline.mjs'

const { A, B } = contract.videos
const day = 86_400_000
const video = ({ utm_source, utm_medium, utm_campaign, utm_content }) =>
  ({ utm_source, utm_medium, utm_campaign, utm_content })
const main = { site: 'main', environment: 'production', is_identified: true }
const signup = 'signup_completed', call = 'first_api_success', paid = 'payment_completed'
const cny = { business_type: 'balance_recharge', currency: 'CNY', amount: 100 }
const usd = { business_type: 'balance_recharge_usd', currency: 'USD', amount: 10 }
function event(account, event, offset, properties = {}) {
  return { event, distinct_id: account, uuid: crypto.randomUUID(), timestamp: start + offset,
    properties: { ...main, ...properties } }
}

test('X07/X08 U1–U5: independent steps, retries, packages, currency and existing customers', () => {
  const order = event('U1', paid, 10, cny)
  const rows = [
    event('U1', signup, 0, video(A)), order, { ...order, timestamp: start + 11 },
    event('U1', paid, 20, { ...cny, amount: 50 }), event('U1', call, 30),
    event('U2', signup, 0, video(A)), event('U2', paid, 10, usd),
    event('U3', signup, 0, video(A)), event('U3', call, 10),
    event('U3', paid, 20, { ...cny, business_type: 'experience_package_purchase' }),
    event('U4', signup, 0, video(B)),
    event('U5', signup, 0, { utm_source: 'google' }), event('U5', 'login', 10, video(B)),
    event('U5', paid, 20, cny)
  ]
  const [a, b] = report('acquisition', rows.reverse())
  assert.deepEqual(a, { first_video: A.utm_content, signups: 3, key_users: 0, callers: 2, payers: 2,
    key_pct: 0, call_pct: 66.67, paid_pct: 66.67, payment_events: 3, event_cny: 150, event_usd: 10,
    maturity: '已满窗口' })
  assert.deepEqual(b, { first_video: B.utm_content, signups: 1, key_users: 0, callers: 0, payers: 0,
    key_pct: 0, call_pct: 0, paid_pct: 0, payment_events: 0, event_cny: 0, event_usd: 0,
    maturity: '已满窗口' })
  const pair = report('acquisition', rows.filter(e => ['U1', 'U2'].includes(e.distinct_id)))[0]
  assert.deepEqual([pair.signups, pair.payers, pair.callers], [2, 2, 1])
})

test('distinct equal payments survive, zero grants and conflicting replays are excluded', () => {
  const disputed = event('one', paid, 3, cny)
  const rows = [event('one', signup, 0, video(A)), event('one', paid, 1, cny), event('one', paid, 2, cny),
    disputed, { ...disputed, properties: { ...main, ...usd } }, event('one', paid, 4, { ...cny, amount: 0 })]
  const [a] = report('acquisition', rows)
  assert.deepEqual([a.payers, a.payment_events, a.event_cny, a.event_usd], [1, 2, 200, 0])
})

test('cohort boundaries, follow-up beyond cohort, observation, exclusions at every step', () => {
  const rows = [event('new', signup, 6 * day, video(A)), event('new', paid, 6 * day - 1, cny),
    event('new', paid, 13 * day, usd), event('new', call, 13 * day - 1),
    event('early', signup, -1, video(B)), event('late', signup, 7 * day, video(B)),
    event('ambiguous', signup, 1, video(A)), event('ambiguous', signup, 2, video(B)),
    event('partial', signup, 0, { ...video(A), utm_medium: null }),
    event('unapproved', signup, 0, { ...video(A), utm_content: 'novice_999' })]
  for (const bad of [{ qa_run: null }, { qa_run: '' }, { qa_run: 'test' }, { is_test: true }, { environment: 'dev' },
    { site: 'hello_ai' }, { is_identified: false }]) {
    rows.push(event('excluded', signup, 1, { ...video(B), ...bad }), event('new', paid, 6 * day + 1, { ...cny, ...bad }))
  }
  const [only, other] = report('acquisition', rows)
  assert.equal(other, undefined)
  assert.deepEqual([only.signups, only.callers, only.payers, only.payment_events], [1, 1, 0, 0])
  const [early] = report('acquisition', rows, start + 8 * day)
  assert.deepEqual([early.callers, early.maturity], [0, '观察中'])
})

test('lesson denominators, distinct visitors, maximum scroll, missing leave and unmatched clicks', () => {
  const course = { site: 'hello_ai', environment: 'production', $host: 'hello.aicodewith.ai',
    lesson_id: '02', $session_id: 'session', page_view_id: 'view', ...video(A) }
  const row = (name, p, offset = 2) => event('visitor', name, offset, { ...course, ...p })
  const click = p => row('ui_clicked', { element: 'open_models', ...p })
  const rows = [row('$pageview', {}, 1), row('$pageview', { page_view_id: 'second' }),
    row('page_left', { active_ms: 3500 }), ...[25, 50, 75].map(percent => row('scroll_depth', { percent })),
    click({}), click({}), click(video(B)), click({ lesson_id: '03' }),
    click({ element: 'open_setup_guide', $session_id: 'other' }),
    row('ui_clicked', { element: 'open_setup_guide' }, 0)]
  for (const bad of [{ qa_run: null }, { qa_run: '' }, { qa_run: 'test' }, { is_test: true }, { site: 'main' }, { environment: 'test' },
    { $host: 'preview.invalid' }, { utm_source: 'other' }]) {
    rows.push(row('$pageview', { ...bad, page_view_id: 'excluded' }), click(bad))
  }
  assert.deepEqual(report('reading', rows), [{ video: A.utm_content, lesson: '02', visitors: 1,
    pageviews: 2, leaves: 1, median_seconds: 3.5, scrolled: 1, max25: 0, max50: 0, max75: 1, max100: 0 }])
  const actions = report('actions', rows)
  assert.deepEqual(actions.map(r => [r.video, r.action, r.raw_clicks, r.visitors, r.actors, r.action_pct]), [
    [A.utm_content, 'open_models', 2, 1, 1, 100],
    [A.utm_content, 'open_setup_guide', 2, 1, 0, 0],
    [B.utm_content, 'open_models', 1, 0, 0, null]
  ])
})

test('qa_run presence excludes JSON null, empty and nonempty tags from all three reports', () => {
  const events = []
  const cases = { normal: {}, explicitNull: { qa_run: null }, empty: { qa_run: '' }, tagged: { qa_run: 'offline' } }
  for (const [id, tag] of Object.entries(cases)) {
    const source = { ...video(A), ...tag }
    const lesson = { ...source, site: 'hello_ai', $host: 'hello.aicodewith.ai',
      lesson_id: '02', $session_id: id, page_view_id: id }
    events.push(event(id, signup, 1, source), event(id, '$pageview', 1, lesson),
      event(id, 'ui_clicked', 2, { ...lesson, element: 'open_models' }))
  }
  assert.equal(report('reading', events)[0].visitors, 1)
  const [actions] = report('actions', events)
  assert.deepEqual([actions.visitors, actions.actors, actions.raw_clicks], [1, 1, 1])
  assert.equal(report('acquisition', events)[0].signups, 1)
})
