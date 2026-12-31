import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import https from 'node:https'
import { Readable } from 'node:stream'
import { EventEmitter } from 'node:events'
import { inspect } from 'node:util'
import { createUtmClient, UtmError } from '../../scripts/video/utm-client.mts'

const root = 'https://admin.cods.cc/api/integrations/utm-short-codes'
const key = 'sk_acw_' + randomUUID()
const email = randomUUID() + '@example.invalid'
const code = 'bili_49b1f38127127cf98e76'
const utm = {
  utm_source: 'bilibili', utm_medium: 'video',
  utm_campaign: 'hello_ai_novice', utm_content: 'novice_49b1f38127127cf98e76'
}
const record = { code, ...utm, notes: 'hello-ai/v1/BV1362yz2E9B' }
const resolved = { matched: true, normalized: code, attribution: utm }
const created = { success: true, code }
const ok = () => Response.json({ items: [] })
const fail = (status, retry) => new Response(key + email, {
  status, headers: retry ? { 'Retry-After': retry } : {}
})

function mock(reply = ok, token = key) {
  const calls = [], waits = []
  let now = 0, active = 0, peak = 0
  const clock = {
    now: () => now,
    sleep: async ms => { waits.push(ms); now += ms }
  }
  const client = createUtmClient(token, {
    clock,
    async transport(url, init) {
      calls.push({
        url, at: now, method: init.method,
        auth: init.headers.Authorization === 'Bearer ' + token,
        headers: Object.keys(init.headers), json: init.headers['Content-Type'],
        body: init.body && JSON.parse(init.body)
      })
      peak = Math.max(peak, ++active)
      try {
        return await reply(calls.length, init.signal, url)
      } finally {
        active--
      }
    }
  })
  return { client, calls, waits, peak: () => peak }
}

function safeError(pattern, status) {
  return error => {
    const text = inspect(error, { depth: null, maxStringLength: null })
    assert.ok(!text.includes(key) && !text.includes(email) && !text.includes('Authorization'))
    assert.ok(error instanceof UtmError && !error.cause)
    assert.equal(error.status, status)
    assert.match(error.message, pattern)
    return true
  }
}

test('only fixed HTTPS endpoints and exact JSON bodies, both Bearer prefixes, no extra response fields', async () => {
  for (const token of [key, 'sk-acw-' + randomUUID()]) {
    const { client, calls } = mock(i => Response.json([
      { items: [{ code: code + 'x' }, { ...record, enabled: true, email }, { code: 'different' }] },
      { ...created, email }, { ...resolved, rawInput: email }
    ][i - 1]), token)
    assert.deepEqual(Object.keys(client), ['listByKeyword', 'createCode', 'resolveCode'])
    assert.deepEqual(await client.listByKeyword(code), [{ ...record, enabled: true }])
    assert.deepEqual(await client.createCode(record), created)
    assert.deepEqual(await client.resolveCode(code, utm), resolved)
    const get = {
      url: root + '?keyword=' + code, at: 0, method: 'GET', auth: true,
      headers: ['Authorization'], json: undefined, body: undefined
    }
    const post = {
      ...get, url: root, method: 'POST', headers: ['Authorization', 'Content-Type'],
      json: 'application/json', body: record
    }
    assert.deepEqual(calls, [get, post, { ...post, url: root + '/resolve', body: { code } }])
  }
})

test('invalid destinations, method overrides, custom headers and extra fields rejected before I/O', async () => {
  const { client, calls } = mock()
  for (const options of [{ url: 'https://example.invalid' }, { headers: {} }, { method: 'PATCH' }]) {
    assert.throws(() => createUtmClient(key, options), /禁止/)
  }
  for (const value of ['', code + '\n', 'x&url=abc', '../batch', 'https://example.invalid', 'x'.repeat(33)]) {
    await assert.rejects(client.listByKeyword(value), /短码/)
    await assert.rejects(client.createCode({ ...record, code: value }), /短码/)
    await assert.rejects(client.resolveCode(value, utm), /短码/)
  }
  for (const extra of [{ enabled: true }, { url: root }, { notes: '' }, { headers: {} }, { utm_medium: null }]) {
    await assert.rejects(client.createCode({ ...record, ...extra }), /字段|UTM/)
  }
  assert.equal(calls.length, 0)
})

test('no redirects, even when a transport returns a substituted response URL', async () => {
  for (const status of [301, 302, 303, 307, 308, 200]) {
    const { client, calls } = mock(() => status !== 200
      ? Response.redirect('https://example.invalid', status)
      : Object.defineProperty(ok(), 'url', { value: 'https://example.invalid' }))
    await assert.rejects(client.listByKeyword(code), safeError(/重定向/, status))
    assert.ok(calls.length === 1 && calls[0].url.startsWith(root))
  }
})

test('native HTTPS adapter uses one verified connection and cannot replay a POST on HTTP 421', async t => {
  const calls = []
  let status = 200
  t.mock.method(https, 'request', (url, options, receive) => {
    const req = new EventEmitter()
    let length
    req.setHeader = (name, value) => { if (name === 'Content-Length') length = value }
    req.end = body => {
      calls.push({
        url, method: options.method, tls: options.rejectUnauthorized, agent: options.agent,
        auth: options.headers.Authorization === 'Bearer ' + key,
        validBody: body === JSON.stringify(record) && length === Buffer.byteLength(body)
      })
      const res = Readable.from([Buffer.from(JSON.stringify(created))])
      res.statusCode = status
      res.headers = { 'content-type': 'application/json', location: 'https://example.invalid' }
      receive(res)
    }
    return req
  })
  const client = createUtmClient(key)
  assert.deepEqual(await client.createCode(record), created)
  status = 421
  await assert.rejects(client.createCode(record), safeError(/勿重发/, status))
  status = 307
  await assert.rejects(client.createCode(record), safeError(/重定向/, status))
  assert.deepEqual(calls, Array(3).fill({
    url: root, method: 'POST', tls: true, agent: false, auth: true, validBody: true
  }))
})

test('never collapse a malformed exact row to absence, retain duplicate, disabled and nullable rows', async () => {
  const row = { ...record, enabled: false, notes: null, utm_medium: null }
  const { client } = mock(() => Response.json({ items: [row, row] }))
  assert.deepEqual(await client.listByKeyword(code), [row, row])
  for (const item of [{}, { code }, { ...row, enabled: 1 }, { ...row, utm_medium: 0 }]) {
    const { client } = mock(() => Response.json({ items: [item] }))
    await assert.rejects(client.listByKeyword(code), safeError(/结构无效/, 200))
  }
})

test('creation requires success true and matching code, resolution verifies all four UTM values', async () => {
  for (const json of [{ success: 1, code }, { success: true }, { ...created, code: 'other' }]) {
    const { client, calls } = mock(() => Response.json(json))
    await assert.rejects(client.createCode(record), safeError(/待核对/, 200))
    assert.equal(calls.length, 1)
  }
  for (const change of [
    { matched: false }, { matched: 1 }, { normalized: 'other' }, { attribution: null },
    { attribution: { ...utm, utm_medium: 'unmapped_code' } },
    ...Object.keys(utm).map(k => ({ attribution: { ...utm, [k]: 'wrong' } }))
  ]) {
    const { client } = mock(() => Response.json({ ...resolved, ...change }))
    await assert.rejects(client.resolveCode(code, utm), safeError(/解析/, 200))
  }
})

test('HTTP errors provide safe advice; failed reads are not empty and writes never replay', async () => {
  for (const [status, hint] of [
    [400, /字段/], [401, /更换/], [403, /角色/], [404, /路径/],
    [409, /回查/], [500, /稍后|待核对/], [502, /稍后|待核对/], [201, /失败|待核对/]
  ]) {
    for (const write of [true, false]) {
      const { client, calls } = mock(() => fail(status))
      await assert.rejects(write ? client.createCode(record) : client.listByKeyword(code), safeError(hint, status))
      if ([400, 401, 403, 404].includes(status)) {
        await assert.rejects(client.createCode(record), safeError(hint, status))
      }
      assert.equal(calls.length, 1)
    }
  }
})

test('reject oversized declared and streamed bodies, invalid JSON, and interrupted writes without raw details', async () => {
  const headers = { 'Content-Type': 'application/json' }
  for (const [reply, hint, status] of [
    [() => new Response('{}', { headers: { ...headers, 'Content-Length': '262145' } }), /过大/, 200],
    [() => new Response(new ReadableStream({
      start(c) { for (let i = 0; i < 5; i++) c.enqueue(new Uint8Array(65536)) }
    }), { headers }), /过大/, 200],
    [() => new Response(key + email, { headers }), /待核对/, 200],
    [() => new Response(new ReadableStream({ start(c) { c.error(Error(key)) } }), { headers }), /中断/],
    [() => { throw Object.assign(Error(email), { config: { Authorization: key } }) }, /中断/]
  ]) {
    const { client, calls } = mock(reply)
    await assert.rejects(client.createCode(record), safeError(hint, status))
    assert.equal(calls.length, 1)
  }
})

test('deadline covers stalled headers and body and aborts even a non-cooperative transport', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const stall of [
    () => new Promise(() => {}),
    () => new Response(new ReadableStream(), { headers: { 'Content-Type': 'application/json' } })
  ]) {
    let signal
    const { client, calls } = mock((_, s) => { signal = s; return stall() })
    const check = assert.rejects(client.createCode(record), safeError(/超时.*回查/))
    await new Promise(resolve => setImmediate(resolve))
    assert.ok(!signal.aborted)
    t.mock.timers.tick(10000)
    await check
    assert.ok(signal.aborted)
    assert.equal(calls.length, 1)
  }
})

test('one serial queue, independent rolling windows, resolve counts as read', async () => {
  const { client, calls, waits, peak } = mock((_, signal, url) =>
    url.endsWith('/resolve') ? Response.json(resolved) : url === root ? Response.json(created) : ok())
  await Promise.all([
    ...Array.from({ length: 59 }, () => client.listByKeyword(code)),
    client.resolveCode(code, utm),
    ...Array.from({ length: 20 }, () => client.createCode(record)),
    client.listByKeyword(code),
    ...Array.from({ length: 21 }, () => client.createCode(record))
  ])
  assert.equal(peak(), 1)
  assert.deepEqual(waits, [60000, 60000])
  assert.deepEqual(calls.map(c => c.at), [...Array(80).fill(0), ...Array(21).fill(60000), 120000])
})

test('429 honors seconds, HTTP date or 60s fallback and permits only one read retry', async () => {
  for (const [retry, delay] of [['4', 4000], [new Date(9000).toUTCString(), 9000], [null, 60000], ['bad', 60000]]) {
    const { client, waits, calls } = mock(i => i === 1 ? fail(429, retry) : ok())
    assert.deepEqual(await client.listByKeyword(code), [])
    assert.deepEqual(waits, [delay])
    assert.equal(calls.length, 2)
  }
  const { client, waits, calls } = mock(() => fail(429))
  await assert.rejects(client.resolveCode(code, utm), safeError(/60 秒/, 429))
  assert.deepEqual(waits, [60000])
  assert.equal(calls.length, 2)
})

test('a long Retry-After stops promptly and reports the full wait, even for queued work', async () => {
  const { client, calls, waits } = mock(() => fail(429, '120'))
  await Promise.all([
    assert.rejects(client.listByKeyword(code), safeError(/120 秒/, 429)),
    assert.rejects(client.createCode(record), safeError(/120 秒/, 429))
  ])
  assert.equal(calls.length, 1)
  assert.deepEqual(waits, [])
})

test('write 429 stops, requires a GET after cooldown, never replays automatically', async () => {
  const { client, calls, waits } = mock(i => i === 1 ? fail(429, '5') : ok())
  await assert.rejects(client.createCode(record), safeError(/5 秒.*GET/, 429))
  assert.equal(calls.length, 1)
  await assert.rejects(client.createCode(record), /GET/)
  await client.listByKeyword('other')
  await assert.rejects(client.createCode(record), /GET/)
  assert.deepEqual(await client.listByKeyword(code), [])
  assert.deepEqual(waits, [5000])
  assert.deepEqual(calls.map(c => [c.method, c.at]), [['POST', 0], ['GET', 5000], ['GET', 5000]])
})
