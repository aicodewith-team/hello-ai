import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { inspect } from 'node:util'
import { credentials, hiddenKey, validateKey } from '../../scripts/video/credentials.mts'
import { runAuth } from '../../scripts/video/auth.mts'
import { createUtmClient } from '../../scripts/video/utm-client.mts'

const key = 'sk_acw_' + randomUUID()
const other = 'sk-acw-' + randomUUID()
const email = randomUUID() + '@example.invalid'
const secret = [key, other, email, 'Authorization', 'Bearer ', 'private response']
function clean(output) {
  const text = inspect(output, { depth: null, maxStringLength: null })
  assert.ok(secret.every(s => !text.includes(s)), 'output must be redacted')
}

function fixture() {
  let saved = null
  const actions = []
  const env = {}
  const store = credentials({
    env,
    async prompt() { actions.push('prompt'); return key },
    async open() {
      actions.push('open')
      return {
        async getPassword() { actions.push('read'); return saved },
        async setPassword(value) { actions.push('set'); saved = value },
        async deleteCredential() {
          actions.push('clear')
          const found = saved !== null
          saved = null
          return found
        }
      }
    }
  })
  return { store, env, actions }
}

test('set only prompts, read prefers explicit injection, clear deletes only the saved entry', async () => {
  const { store, env, actions } = fixture()
  assert.deepEqual(actions, [])
  env.ACW_UTM_API_KEY = other
  const log = []
  const run = name => runAuth([name], store, () => { throw Error('unexpected network') }, s => log.push(s))
  assert.equal(await run('set'), 0)
  assert.ok(await store.read() === other)
  assert.deepEqual(actions, ['prompt', 'open', 'set'])
  env.ACW_UTM_API_KEY = ''
  await assert.rejects(store.read(), /格式/)
  delete env.ACW_UTM_API_KEY
  assert.ok(await store.read() === key)
  assert.equal(await run('clear'), 0)
  assert.equal(await run('clear'), 0)
  assert.match(log[2], /没有保存项/)
  assert.ok(await store.read() === key)
  assert.deepEqual(actions.slice(3), ['open', 'read', 'open', 'clear', 'open', 'clear', 'open', 'read', 'prompt'])
  clean(log)
})

test('inaccessible keychain permits a transient prompt only, errors never include native diagnostics', async () => {
  const failure = new Error(key + email)
  const open = async () => { throw failure }
  const store = credentials({ env: {}, open, prompt: async () => other })
  assert.ok(await store.read() === other)
  for (const action of [store.set, store.clear, credentials({ env: {}, open, prompt: open }).read]) {
    await assert.rejects(action(), err => {
      clean(err)
      return /权限|输入/.test(err.message) && !err.cause
    })
  }
  const noTTY = credentials({ env: {}, open, prompt: () => hiddenKey({ isTTY: false }) })
  await assert.rejects(noTTY.read(), /缺少/)
  await assert.rejects(noTTY.set(), /缺少/)
})

test('hidden input restores terminal mode on submit, interruption, multiline and EOF', async () => {
  for (const [chunks, expected] of [
    [[key.slice(0, 5), 'A\x7f', key.slice(5) + '\r'], true],
    [[key + '\r\n'], true], [[key, '\x03'], false], [[key + '\n' + other], false], [[key], false]
  ]) {
    const input = Readable.from(chunks.map(s => Buffer.from(s)))
    const modes = [], log = []
    input.isTTY = true
    input.isRaw = false
    input.setRawMode = mode => modes.push(mode)
    const result = hiddenKey(input, { isTTY: true, write: s => log.push(s) })
    if (expected) assert.ok(await result === key)
    else await assert.rejects(result, /取消|一行|中断/)
    assert.deepEqual(modes, [true, false])
    assert.equal(log.length, 2)
    clean(log)
  }
})

test('invalid input, command arguments and non-interactive missing credentials never reach transport', async () => {
  const open = async () => ({ getPassword: async () => null })
  const prompt = () => hiddenKey({ isTTY: false })
  let calls = 0
  const client = () => { calls++; throw Error(key) }
  const log = []
  for (const value of [
    undefined, null, '', 'sk_acw_', 'sk-acw-', randomUUID(), ' ' + key, key + '\n', key + '\rX',
    key + '\0', key + '\x7f', key + '\t', key + ' ', key + '\u0085'
  ]) {
    assert.throws(() => validateKey(value), /格式/)
    const store = credentials({ env: { ACW_UTM_API_KEY: value }, open, prompt })
    assert.equal(await runAuth(['check'], store, client, s => log.push(s)), 1)
  }
  const { store, actions } = fixture()
  for (const args of [['check', key], ['set', other], ['clear', '--url'], ['create'], []]) {
    assert.equal(await runAuth(args, store, client, s => log.push(s)), 1)
  }
  assert.deepEqual(actions, [])
  assert.equal(calls, 0)
  clean(log)
})

test('auth check issues exactly one keyword GET, including on 429, and reports only a safe verdict', async () => {
  const raw = 'private response ' + key + ' ' + email
  for (const [response, expected] of [
    [() => Response.json({ items: [] }), /HTTP 200，结构有效，短码列表可读/],
    [() => Response.json({ items: [{ code: 'other', notes: raw }], email }), /列表可读/],
    [() => Response.json({ items: null }), /HTTP 200，结构无效/],
    [() => Response.json({ items: [null] }), /结构无效/],
    [() => new Response('<html>' + raw), /结构无效/],
    [() => new Response(null), /结构无效/],
    [() => new Response(raw, { headers: { 'Content-Type': 'application/json' } }), /结构无效/],
    [() => new Response(raw, { status: 401 }), /HTTP 401.*更换/],
    [() => new Response(raw, { status: 403 }), /HTTP 403.*管理员/],
    [() => new Response(raw, { status: 429 }), /HTTP 429.*60 秒/],
    [() => new Response(raw, { status: 503 }), /HTTP 503.*稍后/],
    [() => { throw Object.assign(Error(raw), { config: { Authorization: 'Bearer ' + key } }) }, /检查网络/]
  ]) {
    const log = [], methods = []
    const { store } = fixture()
    const client = value => createUtmClient(value, {
      clock: { now: () => 0, sleep: async () => { throw Error('no retries') } },
      transport: async (url, init) => {
        methods.push(init.method)
        assert.ok(new URL(url).searchParams.get('keyword'))
        assert.ok(init.body === undefined)
        return response()
      }
    })
    const exit = await runAuth(['check'], store, client, line => log.push(line))
    clean(log)
    assert.equal(log.length, 1)
    assert.match(log[0], expected)
    assert.equal(exit, log[0].includes('列表可读') ? 0 : 1)
    assert.deepEqual(methods, ['GET'])
  }
})
