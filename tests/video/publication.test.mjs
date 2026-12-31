import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import os from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { runVideo } from '../../scripts/video/cli.mts'
import { campaigns } from '../../scripts/video/publication.mts'
import { coursePlayers } from '../../scripts/video/registry.mts'
import { createUtmClient } from '../../scripts/video/utm-client.mts'
import { buildSite, files } from '../../scripts/video/workspace.mts'
import contract from './short-codes.fixture.json' with { type: 'json' }

const { A, B, legacy } = contract.videos
const [registry, manifest] = files
const empty = { version: 1, lessons: {}, bindings: [] }
const video = 'https://www.bilibili.com/video/' + A.bvid + '/?vd_source=private'
const player = 'https://player.bilibili.com/player.html?bvid=' + A.bvid + '&autoplay=0'
const link = 'https://hello.aicodewith.ai/courses/02/?s=' + A.code
const key = 'sk_acw_' + randomUUID()
const privateValue = randomUUID()
const repo = resolve(import.meta.dirname, '../..')
const json = value => JSON.stringify(value, null, 2) + '\n'
const embed = (input = video, lesson = '02', ...args) =>
  ['embed', '--lesson', lesson, '--input', input, ...args, '--apply']

function sandbox(t, initial = empty) {
  const root = fs.mkdtempSync(join(os.tmpdir(), 'hello-video-'))
  t.after(() => fs.rmSync(root, { force: true, recursive: true }))
  t.mock.method(os, 'tmpdir', () => root)
  const write = (file, data) => {
    fs.mkdirSync(join(root, dirname(file)), { recursive: true })
    fs.writeFileSync(join(root, file), data)
  }
  const read = file => fs.readFileSync(join(root, file), 'utf8')
  const git = (...args) => execFileSync('git', args, {
    cwd: root, stdio: 'ignore', env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' }
  })
  git('init', '--quiet')
  const commit = () => {
    git('add', '--', 'docs', 'content')
    git('-c', 'user.name=fixture', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture')
  }
  write(registry, json(initial))
  write(manifest, json(campaigns(initial)))
  for (const id of ['02', '03', '04']) write('docs/courses/' + id + '/index.md', '# 课程 ' + id + '\n')
  commit()
  const calls = [], rows = new Map(), logs = []
  const state = {
    root, read, write, git, commit, calls, rows, logs, auth: 0, builds: 0,
    pair: () => files.map(read), data: () => JSON.parse(read(registry)),
    async respond(method, code, body) {
      if (method === 'GET') return { items: rows.has(code) ? [rows.get(code)] : [] }
      if (method === 'resolve') return { matched: true, normalized: code, attribution: rows.get(code) }
      assert.equal(rows.has(code), false)
      rows.set(code, { ...body, enabled: true, internal: privateValue })
      return { success: true, code, privateValue }
    }
  }
  const options = {
    root, print: message => logs.push(message),
    prompt: async message => message.match(/输入 (.+) 确认/)?.[1] ?? video,
    build() { state.builds++ },
    async authorize() {
      state.auth++
      let now = 0
      return createUtmClient(key, {
        clock: { now: () => now, sleep: async ms => { now += ms } },
        async transport(url, init) {
          const method = url.endsWith('/resolve') ? 'resolve' : init.method
          const body = init.body && JSON.parse(init.body)
          const code = body?.code ?? new URL(url).searchParams.get('keyword')
          calls.push(method)
          const response = await state.respond(method, code, body, init.signal)
          return response instanceof Response ? response : Response.json(response)
        }
      })
    }
  }
  state.run = async (args, exit = 0, overrides = {}) => {
    logs.length = 0
    calls.length = 0
    const actual = await runVideo(args, { ...options, ...overrides })
    const text = logs.join('\n')
    assert.ok(![key, privateValue, 'hello-ai/v1/', 'Authorization', 'vd_source'].some(s => text.includes(s)))
    if (exit) assert.ok(!text.includes('https://hello.aicodewith.ai/'))
    assert.equal(actual, exit, text)
    return text
  }
  return state
}

test('V01 preview, prompt, malformed input, wrong environment and cancellation stay offline', async t => {
  const f = sandbox(t), before = f.pair()
  const text = await f.run(['embed', '--lesson', '02'])
  assert.ok(text.includes(player) && text.includes(A.code) && files.every(file => text.includes(file)))
  assert.ok(!text.includes(link))
  for (const args of [
    embed('https://b23.tv/abc'), embed('invalid'), embed(video, '49'), embed(video, '../02'),
    embed('<iframe onload="bad"></iframe>'), [...embed(), '--apply'], [...embed(), '--key', key],
    [...embed(), '--append', '--replace', A.bvid], ['check', '--apply'], ['embed', '--show', A.bvid, '--apply']
  ]) await f.run(args, 1)
  for (const input of ['', 'example.invalid 02 ' + A.bvid, 'hello.aicodewith.ai 03 ' + A.bvid]) {
    assert.match(await f.run(embed(), 1, { prompt: async () => input }), /已取消/)
  }
  await f.run(['check', '--remote'])
  assert.equal(f.auth, 0)
  assert.deepEqual(f.pair(), before)
  assert.equal(fs.existsSync(join(f.root, '.video-publish.lock')), false)
})

test('V01 offline check and build guard catch actual Markdown embeds, invalid registry and manifest drift', async t => {
  const f = sandbox(t)
  const file = 'docs/courses/02/index.md'
  const tag = '<iframe src="//player.bilibili.com/player.html?bvid=' + A.bvid + '"></iframe>'
  f.write(file, ['~~~html', tag, '~~~', '', '    ' + tag, '', '\x60' + tag + '\x60', '',
    '<!-- ' + tag + ' -->', '', '[旧分集](https://www.bilibili.com/video/' + B.bvid + '/?p=11)'].join('\n'))
  await f.run(['check'])
  for (const html of [tag, '文字 ' + tag, '<div>\n' + tag + '\n</div>', tag.replace('iframe ', 'IFRAME\n')]) {
    f.write(file, html)
    assert.match(await f.run(['check'], 1), /video:embed/)
  }
  f.write(file, '# 课程 02\n')
  f.write(manifest, '{"extra":{}}\n')
  assert.match(await f.run(['check'], 1), /不一致/)
  await f.run(embed(), 1)
  f.write(manifest, json({}))
  for (const change of [
    { version: 2 }, { notes: privateValue }, { bindings: [{ ...A }] },
    { lessons: { '02': [{ bvid: A.bvid }] } }, { lessons: { '49': [] } }
  ]) {
    f.write(registry, json({ ...empty, ...change }))
    await f.run(['check'], 1)
    await f.run(embed(), 1)
  }
  assert.equal(f.auth, 0)
})

function siteFixture(t) {
  const f = sandbox(t)
  for (const path of [
    'docs/.vitepress/config.mts', 'docs/.vitepress/theme', 'docs/.vitepress/analytics',
    'docs/public/aicodewith-logo-wordmark.png', 'docs/public/favicon.svg', 'scripts/video/registry.mts'
  ]) {
    fs.cpSync(join(repo, path), join(f.root, path), { recursive: true, force: false })
  }
  fs.symlinkSync(join(repo, 'node_modules'), join(f.root, 'node_modules'), 'dir')
  f.git('add', '--', 'scripts/video/registry.mts')
  f.commit()
  return f
}

test('V01 build an empty site without credentials, fail before VitePress on drift', t => {
  const f = siteFixture(t)
  fs.cpSync(join(repo, 'scripts/video'), join(f.root, 'scripts/video'), { recursive: true })
  fs.copyFileSync(join(repo, 'package.json'), join(f.root, 'package.json'))
  const build = () => execFileSync('npm', ['run', 'docs:build'], {
    cwd: f.root, stdio: 'ignore',
    env: { PATH: process.env.PATH, HOME: f.root, npm_config_offline: 'true', EDGEONE: '1' }
  })
  build()
  const html = f.read('docs/.vitepress/dist/courses/02/index.html')
  assert.ok(html.includes('课程 02') && !html.includes('<iframe'))
  f.write(manifest, '{"extra":{}}\n')
  assert.throws(build)
  assert.equal(f.read('docs/.vitepress/dist/courses/02/index.html'), html)
})

test('V02 + V08 build the proposed registry offline, only isolated player URLs enter the page', async t => {
  const f = siteFixture(t)
  let html
  const result = await f.run(embed(), 0, {
    build(root, stage) {
      buildSite(root, stage)
      fs.cpSync(join(stage, 'docs/.vitepress/dist'), join(root, 'preview'), { recursive: true })
      html = fs.readFileSync(join(stage, 'docs/.vitepress/dist/courses/02/index.html'), 'utf8')
    }
  })
  assert.match(result, /已创建.*\n推广链接 .*待部署验证/)
  assert.ok(result.includes(link) && result.includes(A.utm_content))
  assert.deepEqual(f.calls, ['GET', 'POST', 'GET', 'resolve'])
  assert.equal(f.rows.size, 1)
  assert.deepEqual(f.data().lessons, { '02': [{ bvid: A.bvid }] })
  const { bvid, code, ...utm } = A
  assert.deepEqual(JSON.parse(f.read(manifest)), { [code]: utm })
  assert.deepEqual(coursePlayers(f.data())['courses/02/index.md'], [{ player, original: video.split('?')[0] }])
  assert.equal(html.match(/<iframe\b/g)?.length, 1)
  assert.ok(html.includes('src="' + player.replace('&', '&amp;') + '"'))
  assert.match(html, /referrerpolicy="no-referrer"/)
  for (const s of [A.code, A.utm_content, 'admin.cods.cc', 'ACW_UTM_API_KEY', 'utm_source']) assert.ok(!html.includes(s))
  for (const s of [key, privateValue, 'hello-ai/v1/', 'vd_source', 'admin.cods.cc']) {
    assert.ok(![html, ...f.pair()].some(text => text.includes(s)))
  }
  assert.equal(fs.existsSync(join(f.root, 'docs/.vitepress/dist')), false)
  await f.run(['check'])
  await checkPlayerRequests(f.root)
})

async function checkPlayerRequests(root) {
  const profile = fs.mkdtempSync(join(root, 'chromium-'))
  const context = await chromium.launchPersistentContext(profile, {
    headless: true, serviceWorkers: 'block',
    args: ['--use-mock-keychain', '--host-resolver-rules=MAP * ~NOTFOUND'],
    env: { PATH: process.env.PATH, HOME: profile, TMPDIR: profile }
  })
  try {
    const origin = 'https://course.test'
    const requests = []
    await context.route('**/*', async route => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin === origin) {
        const path = url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname
        const file = join(root, 'preview', path)
        return fs.existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 })
      }
      const headers = await request.allHeaders()
      requests.push({
        expected: url.href === player, referrer: !!headers.referer,
        credentials: !!headers.authorization || !!headers.cookie
      })
      await route.abort()
    })
    const page = context.pages()[0]
    for (const query of ['', '?s=' + A.code + '&email=private#acw_hop=private']) {
      await page.goto(origin + '/courses/02/' + query, { waitUntil: 'networkidle' })
      assert.equal(await page.locator('.course-video iframe').count(), 1)
      assert.ok(await page.locator('.vp-doc h1').isVisible())
      assert.deepEqual(requests.splice(0), [{ expected: true, referrer: false, credentials: false }])
    }
  } finally {
    await context.close()
  }
}

test('V03 rerun is byte-identical, local lookup is offline and cross-course reuse keeps the BV', async t => {
  const f = sandbox(t)
  await f.run(embed())
  f.commit()
  const before = f.pair()
  assert.match(await f.run(embed(A.bvid)), /复用/)
  assert.deepEqual(f.calls, ['GET', 'resolve'])
  assert.deepEqual(f.pair(), before)
  assert.equal(f.builds, 1)
  const text = await f.run(embed(video + '&p=2', '03'))
  assert.ok(text.includes(link.replace('02/', '03/')))
  assert.deepEqual(f.calls, ['GET', 'resolve'])
  assert.equal(f.rows.size, 1)
  assert.deepEqual(f.data().lessons['03'], [{ bvid: A.bvid, page: 2 }])
  const show = await f.run(['embed', '--show', A.bvid])
  assert.ok(show.includes(link) && show.includes(link.replace('02/', '03/')))
  assert.equal(f.auth, 3)
  assert.deepEqual(f.calls, [])
})

test('V04 append and replace unambiguously, retain historical codes until local withdrawal', async t => {
  const f = sandbox(t)
  await f.run(embed(B.bvid))
  f.commit()
  await f.run(embed(), 1)
  await f.run(embed(video, '02', '--replace', A.bvid), 1)
  assert.equal(f.auth, 1)
  await f.run(embed(video, '02', '--append'))
  f.commit()
  assert.deepEqual(Object.keys(JSON.parse(f.read(manifest))), [A.code, B.code])
  assert.equal(f.data().lessons['02'].length, 2)
  await f.run(embed(video, '02', '--replace', B.bvid), 1)
  const C = 'BV0000000000'
  await f.run(embed(C, '02', '--replace', A.bvid))
  f.commit()
  assert.deepEqual(f.data().lessons['02'].map(v => v.bvid), [B.bvid, C])
  assert.equal(f.rows.size, 3)
  assert.equal(JSON.parse(f.read(manifest))[A.code].utm_content, A.utm_content)
  assert.match(await f.run(['embed', '--show', A.bvid]), /历史投放/)
  const before = f.pair()
  await f.run(['embed', '--withdraw', A.code])
  assert.deepEqual(f.pair(), before)
  await f.run(['embed', '--withdraw', A.code, '--apply'])
  assert.equal(JSON.parse(f.read(manifest))[A.code], undefined)
  assert.equal(f.rows.get(A.code).enabled, true)
  assert.equal(f.auth, 3)
  await f.run(['embed', '--show', A.bvid], 1)
  await f.run(embed(A.bvid, '03'), 1)
  assert.equal(f.auth, 3)
})

test('V04 different parts can share a code but a non-unique replacement is refused', async t => {
  const f = sandbox(t)
  await f.run(embed(video + '&p=1'))
  f.commit()
  await f.run(embed(A.bvid, '02', '--append'), 1)
  await f.run(embed(player + '&page=1&cid=123', '02', '--append'), 1)
  await f.run(embed(video + '&p=2', '02', '--append'))
  f.commit()
  assert.equal(f.rows.size, 1)
  assert.match(await f.run(embed(B.bvid, '02', '--replace', A.bvid), 1), /唯一/)
  assert.equal(f.auth, 2)
})

test('V05 invalid credentials, permission, rate limit, network and wrong endpoint never publish', async t => {
  const f = sandbox(t), before = f.pair()
  await f.run(embed(), 1, { authorize: async () => createUtmClient(privateValue) })
  assert.deepEqual(f.calls, [])
  for (const [response, pattern] of [
    [() => new Response(key, { status: 401 }), /401.*更换/],
    [() => new Response(key, { status: 403 }), /403.*权限/],
    [() => new Response(key, { status: 429, headers: { 'Retry-After': '9' } }), /429.*9 秒/],
    [() => Response.redirect('https://example.invalid'), /重定向/],
    [() => { throw Error(key + privateValue) }, /网络/],
    [() => ({ items: null }), /结构/]
  ]) {
    f.respond = response
    const text = await f.run(embed(), 1)
    assert.match(text, pattern)
    assert.deepEqual(f.calls, text.includes('429') ? ['GET', 'GET'] : ['GET'])
    assert.deepEqual(f.pair(), before)
  }
  assert.equal(f.builds, 0)
})

test('V05 dirty, staged, conflicted or redirected targets are protected before credentials', async t => {
  const f = sandbox(t)
  const file = 'docs/courses/02/index.md'
  f.write(file, '# 我的改动')
  assert.match(await f.run(embed(), 1), /未提交/)
  f.git('add', file)
  await f.run(embed(), 1)
  assert.equal(f.read(file), '# 我的改动')
  f.commit()
  f.write(registry, json(empty) + '\n')
  await f.run(embed(), 1)
  assert.equal(f.read(registry), json(empty) + '\n')
  fs.renameSync(join(f.root, registry), join(f.root, 'outside'))
  fs.symlinkSync(join(f.root, 'outside'), join(f.root, registry))
  await f.run(embed(), 1)
  assert.equal(f.read('outside'), json(empty) + '\n')
  assert.equal(f.auth, 0)
})

test('V06 disabled, conflicting, missing known mapping and failed resolve leave both files intact', async t => {
  const f = sandbox(t)
  await f.run(embed())
  f.commit()
  const before = f.pair(), row = f.rows.get(A.code)
  for (const [items, pattern] of [
    [[], /环境.*禁止自动重建/], [[{ ...row, enabled: false }], /停用/],
    [[row, row], /不唯一/], [[{ ...row, notes: privateValue }], /备注/],
    [[{ ...row, utm_content: B.utm_content }], /冲突/]
  ]) {
    f.respond = () => ({ items })
    assert.match(await f.run(embed(A.bvid, '03'), 1), pattern)
    assert.deepEqual(f.calls, ['GET'])
    assert.match(await f.run(['check', '--remote'], 1), pattern)
    assert.deepEqual(f.calls, ['GET'])
    assert.deepEqual(f.pair(), before)
  }
  f.respond = method => method === 'GET' ? { items: [row] } : { matched: false }
  await f.run(embed(A.bvid, '03'), 1)
  assert.deepEqual(f.calls, ['GET', 'resolve'])
  assert.deepEqual(f.pair(), before)
})

test('V06 reviewed legacy primary and all aliases are read-only checked, including after replacement', async t => {
  const bindings = contract.bindings.map(b => ({ ...b, active: true, lessons: ['02'] }))
  const f = sandbox(t, { version: 1, lessons: { '02': [{ bvid: legacy.bvid }] }, bindings })
  for (const b of bindings) f.rows.set(b.code, { ...b, enabled: true, notes: null })
  assert.ok((await f.run(embed(legacy.bvid, '03'))).includes('?s=' + legacy.code))
  assert.deepEqual(f.calls, ['GET', 'resolve'])
  await f.run(['check', '--remote'])
  assert.deepEqual(f.calls, ['GET', 'resolve', 'GET', 'resolve'])
  f.commit()
  await f.run(embed(A.bvid, '02', '--replace', legacy.bvid))
  const before = f.pair()
  f.rows.get(bindings[0].code).enabled = false
  assert.match(await f.run(['check', '--remote'], 1), /停用/)
  assert.ok(!f.calls.includes('POST'))
  assert.deepEqual(f.pair(), before)
})

test('V06 concurrent publication cannot lose edits or post twice', async t => {
  const f = sandbox(t)
  const entered = Promise.withResolvers(), resume = Promise.withResolvers()
  const reply = f.respond
  f.respond = async (...args) => {
    entered.resolve()
    await resume.promise
    return reply(...args)
  }
  const first = f.run(embed())
  await entered.promise
  try {
    assert.match(await f.run(embed(B.bvid), 1), /占用/)
    assert.equal(f.auth, 1)
  } finally {
    resume.resolve()
    await first
  }
  assert.deepEqual([...f.rows.keys()], [A.code])
  assert.equal(fs.existsSync(join(f.root, '.video-publish.lock')), false)
})

test('V06 write timeout recovers by verified reads only, uncertain outcome gives no link', async t => {
  const f = sandbox(t), before = f.pair()
  const reply = f.respond
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const saved of [false, true]) {
    const started = Promise.withResolvers()
    f.respond = async (method, ...rest) => {
      if (method !== 'POST') return reply(method, ...rest)
      if (saved) await reply(method, ...rest)
      started.resolve()
      return new Promise(() => {})
    }
    const result = f.run(embed(), saved ? 0 : 1)
    await started.promise
    t.mock.timers.tick(10000)
    if (saved) {
      assert.match(await result, /复用/)
      assert.deepEqual(f.calls, ['GET', 'POST', 'GET', 'resolve'])
    } else {
      assert.match(await result, /待核对/)
      assert.deepEqual(f.calls, ['GET', 'POST', 'GET', 'GET'])
      assert.deepEqual(f.pair(), before)
    }
  }
})

test('V07 build failure after creation, retry reuses the remote code and preserves old dist', async t => {
  const f = siteFixture(t), before = f.pair()
  const config = 'docs/.vitepress/config.mts'
  const saved = f.read(config)
  f.write(config, 'throw new Error("fixture build failure")')
  f.commit()
  f.write('docs/.vitepress/dist/index.html', 'old')
  assert.match(await f.run(embed(), 1, { build: buildSite }), /构建或写入失败/)
  assert.equal(f.rows.size, 1)
  assert.deepEqual(f.pair(), before)
  assert.equal(f.read('docs/.vitepress/dist/index.html'), 'old')
  assert.equal(fs.existsSync(join(f.root, '.video-publish.lock')), false)
  f.write(config, saved)
  f.commit()
  assert.match(await f.run(embed(), 0, { build: buildSite }), /复用/)
  assert.deepEqual(f.calls, ['GET', 'resolve'])
})

test('V07 second rename denied restores first file byte for byte and retry never recreates', async t => {
  const f = sandbox(t)
  await f.run(embed())
  f.commit()
  const before = f.pair()
  const rename = fs.renameSync
  let replaced = false, restored = false
  const mock = t.mock.method(fs, 'renameSync', (source, target) => {
    if (target === join(f.root, manifest)) throw Object.assign(Error(privateValue), { code: 'EACCES' })
    rename(source, target)
    if (target === join(f.root, registry)) {
      if (source.endsWith('backup-0')) restored = true
      else replaced = true
    }
  })
  syncBuiltinESMExports()
  try {
    await f.run(embed(B.bvid, '03'), 1)
  } finally {
    mock.mock.restore()
    syncBuiltinESMExports()
  }
  assert.ok(replaced && restored)
  assert.equal(f.rows.size, 2)
  assert.deepEqual(f.pair(), before)
  assert.equal(fs.existsSync(join(f.root, '.video-publish.lock')), false)
  assert.match(await f.run(embed(B.bvid, '03')), /复用/)
  assert.deepEqual(f.calls, ['GET', 'resolve'])
})

test('V07 concurrent operator edits or tampered staging data stop installation', async t => {
  const f = sandbox(t), before = f.pair()
  await f.run(embed(), 1, { build(root, stage) { fs.writeFileSync(join(stage, manifest), '{}\n') } })
  assert.deepEqual(f.pair(), before)
  await f.run(embed(), 1, { build() { f.write(registry, before[0] + '\n') } })
  assert.deepEqual(f.pair(), [before[0] + '\n', before[1]])
  assert.equal(fs.existsSync(join(f.root, '.video-publish.lock')), false)
})
