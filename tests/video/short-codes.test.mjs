import { after, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmdirSync } from 'node:fs'
import os from 'node:os'
import { join } from 'node:path'
import { inspect } from 'node:util'
import { parseLessonVideo } from '../../scripts/video/parse.mjs'
import { createUtmClient, UtmError } from '../../scripts/video/utm-client.mts'
import { createVideoCodes, readVideoBindings, videoCodeCandidate } from '../../scripts/video/short-codes.mts'
import fixture from './short-codes.fixture.json' with { type: 'json' }

const { A, B, legacy } = fixture.videos
const { bvid, code, ...utm } = A
const record = { code, ...utm, notes: 'hello-ai/v1/' + bvid }
const row = { ...record, enabled: true }
const empty = { items: [] }
const listed = { items: [row] }
const created = { success: true, code }
const resolved = { matched: true, normalized: code, attribution: utm }
const root = 'https://admin.cods.cc/api/integrations/utm-short-codes'
const secret = randomUUID()
const key = 'sk_acw_' + randomUUID()
const fail = (status, retry) => new Response(secret, {
  status, headers: retry ? { 'Retry-After': retry } : {}
})
const offline = () => { throw new Error(secret + key) }

// Keep even the lock directories separate from any real CLI run.
const local = mkdtempSync(join(os.tmpdir(), 'video-codes-'))
const remote = mkdtempSync(join(os.tmpdir(), 'video-codes-'))
const temp = mock.method(os, 'tmpdir', () => local)
after(() => {
  temp.mock.restore()
  rmdirSync(local)
  rmdirSync(remote)
})

function simulation(responses, options = { confirmedBvid: bvid }) {
  const calls = [], waits = []
  let now = 0
  const client = createUtmClient(key, {
    clock: {
      now: () => now,
      sleep: async ms => { waits.push(ms); now += ms }
    },
    async transport(url, init) {
      const method = url === root + '/resolve' ? 'resolve' : init.method
      const body = init.body && JSON.parse(init.body)
      calls.push({ method, url, body })
      const step = Array.isArray(responses) ? responses[calls.length - 1] : responses
      const value = typeof step === 'function' ? await step(method, body, init.signal) : step
      return value instanceof Response ? value : Response.json(value)
    }
  })
  const { ensureVideoCode } = createVideoCodes(client, { bindings: [], ...options })
  return { ensureVideoCode, calls, waits, methods: () => calls.map(c => c.method) }
}

function safe(pattern) {
  return error => {
    const text = inspect(error, { depth: null, maxStringLength: null })
    assert.ok(![secret, key, 'Authorization', 'hello-ai/v1/', 'https://'].some(s => text.includes(s)))
    assert.ok(!error.cause && !error.code && !error.attribution && !error.url)
    assert.match(error.message, pattern)
    return true
  }
}

test('candidate uses only the original case-sensitive BV from the parser', async () => {
  for (const [lesson, input] of [
    ['02', bvid], ['03', 'https://www.bilibili.com/video/' + bvid + '/?p=4&vd_source=x'],
    ['48', '<iframe src="//player.bilibili.com/player.html?bvid=' + bvid + '&amp;page=2&amp;cid=5"></iframe>']
  ]) {
    assert.deepEqual(videoCodeCandidate(parseLessonVideo(lesson, input).bvid), { code, ...utm })
  }
  assert.equal(videoCodeCandidate('BV1362yz2e9b').code, 'bili_4d5a14447b548389a4a0')
  assert.equal(videoCodeCandidate(B.bvid).code, B.code)
  const run = simulation([])
  for (const value of [null, 1, {}, [bvid], bvid.toLowerCase(), bvid + ' ', bvid + '?p=2']) {
    await assert.rejects(run.ensureVideoCode(value), /BV/)
  }
  assert.deepEqual(run.calls, [])
})

test('frozen contract: expand each item over its public mapping, verify only the expected video', async () => {
  assert.equal(fixture.version, 1)
  for (const sample of fixture.cases) {
    const { bvid, code, ...utm } = fixture.videos[sample.video]
    const items = sample.items.map(item => ({ code, ...utm, ...item }))
    const run = simulation([
      { items, attribution: sample.attribution, email: secret },
      { matched: true, normalized: code, attribution: utm, rawInput: secret }
    ], { bindings: fixture.bindings })
    const result = run.ensureVideoCode(bvid)
    if (sample.expected) {
      const { bvid: id, ...mapping } = fixture.videos[sample.expected]
      assert.equal(id, bvid)
      assert.deepEqual(await result, { ...mapping, status: 'reused' }, sample.name)
      assert.deepEqual(run.methods(), ['GET', 'resolve'])
    } else {
      await assert.rejects(result, safe(/冲突|不唯一|停用|BV|未确认|查不到/), sample.name)
      assert.deepEqual(run.methods(), ['GET'])
    }
    assert.equal(run.calls[0].url, root + '?keyword=' + code)
  }
})

test('only complete reviewed bindings with one primary per BV and unique codes are accepted', () => {
  const [alias, primary] = fixture.bindings
  const group = readVideoBindings(fixture.bindings).get(legacy.bvid)
  assert.equal(group.primary.code, primary.code)
  assert.deepEqual(group.aliases.map(a => a.code), [alias.code])
  const current = { ...A, verified: true, primary: true }
  for (const input of [
    null, undefined, {}, [null], [alias], [primary, alias, alias],
    [primary, { ...alias, primary: true }], [primary, { ...primary, bvid }],
    [{ ...current, code: B.code }], [{ ...current, bvid: B.bvid }],
    [{ ...current, utm_content: legacy.utm_content }], [{ ...current, code: 'other' }],
    ...[
      { verified: false }, { verified: 1 }, { verified: 'true' }, { verified: undefined },
      { primary: 1 }, { primary: undefined }, { bvid: '' }, { code: 'a' }, { code: ' BILI_001' },
      { code: 'a'.repeat(33) }, { code: 'x?y' }, { utm_source: 'other' }, { utm_medium: null },
      { utm_campaign: 'different' }, { utm_content: 'novice_01' }, { utm_content: 'novice_1234567' },
      { utm_content: ['novice_001'] }, { notes: secret }, { enabled: true }
    ].map(change => [{ ...primary, ...change }])
  ]) {
    assert.throws(() => readVideoBindings(input), /绑定|BV/)
  }
})

test('a known primary cannot be recreated or silently replaced by an alias or derived code', async () => {
  for (const video of [A, legacy]) {
    const binding = { ...video, verified: true, primary: true }
    const run = simulation([empty], { bindings: [binding], confirmedBvid: video.bvid })
    binding.code = 'tampered'
    await assert.rejects(run.ensureVideoCode(video.bvid), /已有绑定.*禁止自动重建/)
    assert.deepEqual(run.methods(), ['GET'])
    assert.equal(run.calls[0].url, root + '?keyword=' + video.code)
  }
  const run = simulation([listed, resolved, empty])
  await run.ensureVideoCode(bvid)
  await assert.rejects(run.ensureVideoCode(bvid), /禁止自动重建/)
  assert.deepEqual(run.methods(), ['GET', 'resolve', 'GET'])
})

test('review does not exempt modern notes or excuse conflicting legacy notes and UTM', async () => {
  for (const video of [legacy, A]) {
    const { bvid, code, ...utm } = video
    const bindings = [{ ...video, verified: true, primary: true }]
    for (const change of [
      { notes: 'hello-ai/v2/' + bvid }, { notes: 'hello-ai/v1/' + B.bvid },
      { notes: '历史投放 ' + B.bvid }, { enabled: false }, { utm_content: 'novice_002' },
      ...(video === A ? [{ notes: null }, { notes: '' }, { notes: 'hello-ai/v1/' + bvid + ' ' }] : [])
    ]) {
      const items = [{ code, ...utm, enabled: true, notes: 'hello-ai/v1/' + bvid, ...change }]
      const run = simulation([{ items }], { bindings, confirmedBvid: bvid })
      await assert.rejects(run.ensureVideoCode(bvid), /备注|停用|UTM/)
      assert.deepEqual(run.methods(), ['GET'])
    }
  }
})

test('3 reads + 1 write then 2 reads + 0 writes, exact payloads and public fields only', async () => {
  const near = { items: [{ ...row, code: code + 'x', notes: secret }] }
  const run = simulation([near, created, listed, resolved, listed, resolved])
  assert.deepEqual(await run.ensureVideoCode(bvid), { code, ...utm, status: 'created' })
  assert.deepEqual(await run.ensureVideoCode(bvid), { code, ...utm, status: 'reused' })
  const get = { url: root + '?keyword=' + code, method: 'GET', body: undefined }
  const resolve = { url: root + '/resolve', method: 'resolve', body: { code } }
  assert.deepEqual(run.calls, [get, { url: root, method: 'POST', body: record }, get, resolve, get, resolve])
})

test('no POST without explicit confirmation of this BV or a trustworthy empty GET', async () => {
  for (const confirmedBvid of [undefined, false, true, B.bvid, bvid.toLowerCase()]) {
    const run = simulation([empty], { confirmedBvid })
    await assert.rejects(run.ensureVideoCode(bvid), /未确认/)
    assert.deepEqual(run.methods(), ['GET'])
  }
  for (const response of [
    offline, fail(400), fail(401), fail(403), fail(404), fail(500), fail(307),
    new Response(secret), { items: null }, { items: [{ code }] }
  ]) {
    const run = simulation([response])
    await assert.rejects(run.ensureVideoCode(bvid), safe(/网络|字段|更换|权限|接口|失败|结构/))
    assert.deepEqual(run.methods(), ['GET'])
  }
})

test('409, 5xx, lost connection and invalid acknowledgements can only recover as reused', async () => {
  for (const response of [
    fail(409), fail(500), fail(503), offline, new Response(secret),
    { success: false, code }, { success: true, code: B.code }
  ]) {
    const run = simulation([empty, response, empty, listed, resolved])
    assert.deepEqual(await run.ensureVideoCode(bvid), { code, ...utm, status: 'reused' })
    assert.deepEqual(run.methods(), ['GET', 'POST', 'GET', 'GET', 'resolve'])
  }
})

test('timeout aborts just the write, verifies via GET and never replays', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const started = Promise.withResolvers()
  const run = simulation([empty, (_, body, signal) => {
    started.resolve(signal)
    return new Promise(() => {})
  }, listed, resolved])
  const result = run.ensureVideoCode(bvid)
  const signal = await started.promise
  t.mock.timers.tick(10000)
  assert.deepEqual(await result, { code, ...utm, status: 'reused' })
  assert.ok(signal.aborted)
  assert.deepEqual(run.methods(), ['GET', 'POST', 'GET', 'resolve'])
})

test('read-back budget includes 429 retries, cooldown uses the client clock', async () => {
  for (const [retry, wait] of [['7', 7000], [null, 60000]]) {
    const run = simulation([empty, fail(409), fail(429, retry), listed, resolved])
    assert.deepEqual(await run.ensureVideoCode(bvid), { code, ...utm, status: 'reused' })
    assert.deepEqual(run.methods(), ['GET', 'POST', 'GET', 'GET', 'resolve'])
    assert.deepEqual(run.waits, [wait])
  }
  const run = simulation([empty, offline, fail(429, '120')])
  await assert.rejects(run.ensureVideoCode(bvid), safe(/待核对.*120 秒/))
  assert.deepEqual(run.methods(), ['GET', 'POST', 'GET'])
  assert.deepEqual(run.waits, [])
})

test('unknown outcome stays pending, including on repeated and concurrent requests in the run', async () => {
  for (const attempts of [
    [created, empty, empty], [fail(409), fail(500), offline], [offline, { items: null }, empty],
    [fail(503), empty, fail(429, '1')], [offline, fail(429), fail(429)]
  ]) {
    const run = simulation([empty, ...attempts, listed, resolved])
    const pending = () => assert.rejects(run.ensureVideoCode(bvid), error => {
      assert.ok(error instanceof UtmError)
      return safe(/待核对.*勿重复创建/)(error)
    })
    await Promise.all([pending(), pending()])
    await pending()
    assert.deepEqual(run.methods(), ['GET', 'POST', 'GET', 'GET'])
  }
})

test('permanent errors stop requests immediately and write rate limits do not trigger recovery', async () => {
  for (const [status, hint] of [[400, /字段/], [401, /更换/], [403, /权限/], [404, /路径/], [429, /GET/]]) {
    const run = simulation([empty, fail(status, '6')])
    await assert.rejects(run.ensureVideoCode(bvid), safe(hint))
    assert.deepEqual(run.methods(), ['GET', 'POST'])
    assert.deepEqual(run.waits, [])
    if (status === 429) continue
    const check = simulation([empty, offline, fail(status)])
    await assert.rejects(check.ensureVideoCode(bvid), safe(hint))
    assert.deepEqual(check.methods(), ['GET', 'POST', 'GET'])
  }
})

test('one conflicting, disabled or duplicate read-back stops before resolve, even after 409', async () => {
  for (const items of [
    [row, row], [{ ...row, enabled: false }], [{ ...row, notes: secret }],
    ...Object.keys(utm).map(field => [{ ...row, [field]: secret }])
  ]) {
    for (const response of [created, fail(409)]) {
      const run = simulation([empty, response, { items }, listed, resolved])
      await assert.rejects(run.ensureVideoCode(bvid), safe(/待核对.*(冲突|不唯一|停用|BV)/))
      assert.deepEqual(run.methods(), ['GET', 'POST', 'GET'])
    }
  }
})

test('resolve must independently match for existing, created and recovered records', async () => {
  for (const change of [
    { matched: false }, { normalized: B.code }, { attribution: { ...utm, utm_medium: 'unmapped_code' } },
    ...Object.keys(utm).map(field => ({ attribution: { ...utm, [field]: secret } }))
  ]) {
    for (const prefix of [[], [empty, created], [empty, fail(409)]]) {
      const run = simulation([...prefix, listed, { ...resolved, ...change }])
      await assert.rejects(run.ensureVideoCode(bvid), safe(prefix.length ? /待核对.*解析/ : /解析/))
      assert.deepEqual(run.methods(), [...(prefix.length ? ['GET', 'POST'] : []), 'GET', 'resolve'])
    }
  }
  const run = simulation([empty, created, listed, offline])
  await assert.rejects(run.ensureVideoCode(bvid), safe(/待核对.*网络/))
  assert.deepEqual(run.methods(), ['GET', 'POST', 'GET', 'resolve'])
})

function uniqueServer() {
  const rows = new Map()
  function reply(method, body) {
    if (method === 'GET') return { items: [...rows.values()] }
    if (method === 'resolve') return resolved
    if (rows.has(body.code)) return fail(409)
    rows.set(body.code, { ...body, enabled: true })
    return created
  }
  return { rows, reply }
}

test('same-run callers share one verified result, independent local runs serialize on BV', async () => {
  const server = uniqueServer()
  const first = simulation(server.reply)
  const second = simulation(server.reply)
  const results = await Promise.all([
    ...Array.from({ length: 10 }, () => first.ensureVideoCode(bvid)),
    second.ensureVideoCode(bvid)
  ])
  assert.equal(results.filter(r => r.status === 'created').length, 1)
  assert.equal(results.filter(r => r.status === 'reused').length, 10)
  assert.ok(results.every(r => r.code === code))
  assert.deepEqual([...server.rows.values()], [row])
  const sequences = [first, second].map(r => r.methods().join(' ')).sort()
  assert.deepEqual(sequences, ['GET POST GET resolve', 'GET resolve'])
})

test('lock unavailable fails before I/O, a failed operation leaves the BV usable by a new run', async () => {
  const run = simulation([fail(403)])
  temp.mock.mockImplementationOnce(() => join(local, 'missing'))
  await assert.rejects(run.ensureVideoCode(bvid), safe(/临时目录权限/))
  assert.deepEqual(run.calls, [])
  await assert.rejects(run.ensureVideoCode(bvid), safe(/权限不足/))
  const next = simulation([listed, resolved], {})
  assert.deepEqual(await next.ensureVideoCode(bvid), { code, ...utm, status: 'reused' })
})

test('a different BV does not wait on the first video lock or inherit its confirmation', async () => {
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  const first = simulation([async () => {
    started.resolve()
    await release.promise
    return listed
  }, resolved])
  const active = first.ensureVideoCode(bvid)
  await started.promise
  try {
    const second = simulation([empty])
    await assert.rejects(second.ensureVideoCode(B.bvid), /未确认/)
    assert.deepEqual(second.methods(), ['GET'])
    assert.equal(second.calls[0].url, root + '?keyword=' + B.code)
  } finally {
    release.resolve()
    await active
  }
})

test('two machines see absence before either writes, unique winner and verified 409 reuse', async () => {
  const server = uniqueServer()
  const barrier = Promise.withResolvers()
  let arrivals = 0
  const endpoint = () => {
    let first = true
    return simulation(async (method, body) => {
      const response = server.reply(method, body)
      if (first) {
        first = false
        if (++arrivals === 2) barrier.resolve()
        await barrier.promise
      }
      return response
    })
  }
  const a = endpoint(), b = endpoint()
  temp.mock.mockImplementationOnce(() => remote)
  const results = await Promise.all([a.ensureVideoCode(bvid), b.ensureVideoCode(bvid)])
  assert.deepEqual(results.map(r => r.status).sort(), ['created', 'reused'])
  assert.deepEqual([...server.rows.values()], [row])
  for (const run of [a, b]) assert.deepEqual(run.methods(), ['GET', 'POST', 'GET', 'resolve'])
})
