import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { campaigns } from '../../scripts/video/publication.mts'
import contract from './short-codes.fixture.json' with { type: 'json' }

const { A, B } = contract.videos
const site = 'https://hello.aicodewith.ai'
const keys = 'https://aicodewith.ai/zh/dashboard/api-keys'
const guide = 'https://docs.aicodewith.ai/zh/docs/WorkBuddy-AI'
const models = 'https://aicodewith.ai/zh/models'
const repo = resolve(import.meta.dirname, '../..')

function build(root, base) {
  const docs = join(repo, 'docs')
  fs.cpSync(docs, join(root, 'docs'), {
    recursive: true, mode: fs.constants.COPYFILE_FICLONE,
    filter: path => !/^(?:\.vitepress\/(?:cache|dist|\.temp)$|.*\.env(?:\.|$))/.test(relative(docs, path))
  })
  fs.symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'dir')
  fs.mkdirSync(join(root, 'scripts/video'), { recursive: true })
  fs.copyFileSync(join(repo, 'scripts/video/registry.mts'), join(root, 'scripts/video/registry.mts'))
  const registry = {
    version: 1, lessons: {},
    bindings: [A, B].map(row => ({ ...row, verified: true, primary: true, active: true, lessons: ['02'] }))
  }
  fs.mkdirSync(join(root, 'content'))
  fs.writeFileSync(join(root, 'content/videos.json'), JSON.stringify(registry))
  fs.writeFileSync(join(root, 'docs/.vitepress/analytics/campaigns.json'), JSON.stringify(campaigns(registry)))
  execFileSync(process.execPath, [join(repo, 'node_modules/vitepress/bin/vitepress.js'), 'build', 'docs'], {
    cwd: root, stdio: 'pipe', env: {
      PATH: process.env.PATH, EDGEONE: base === '/' ? '1' : '0',
      VITE_HELLO_CAMPAIGN_ENABLED: 'true', VITE_HELLO_POSTHOG_KEY: 'phc_' + 'fixture'.repeat(4)
    }
  })
  return join(root, 'docs/.vitepress/dist')
}

for (const base of ['/', '/hello-ai/']) test('offline campaign navigation at ' + base, async t => {
  const root = fs.mkdtempSync(join(tmpdir(), 'hello-links-'))
  t.after(() => fs.rmSync(root, { force: true, recursive: true }))
  const dist = build(root, base)
  const profile = fs.mkdtempSync(join(root, 'chromium-'))
  const context = await chromium.launchPersistentContext(profile, {
    headless: true, serviceWorkers: 'block', viewport: { width: 1440, height: 900 },
    args: ['--use-mock-keychain', '--host-resolver-rules=MAP * ~NOTFOUND'],
    env: { PATH: process.env.PATH, HOME: profile, TMPDIR: profile }
  })
  try {
    context.setDefaultTimeout(6000)
    const page = context.pages()[0]
    const home = site + base
    const requests = [], errors = []
    let blockedSDK = false
    page.on('pageerror', error => errors.push(error.name))
    await context.route('**/*', route => {
      const request = route.request()
      const url = new URL(request.url())
      if (request.isNavigationRequest()) requests.push(url.href)
      if (url.origin === site && url.pathname.startsWith(base)) {
        if (url.pathname.includes('/module.slim.no-external.')) {
          blockedSDK = true
          return route.abort()
        }
        const file = join(dist, decodeURIComponent(url.pathname.slice(base.length)),
          url.pathname.endsWith('/') ? 'index.html' : '')
        if (file.startsWith(dist + '/') && fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
          return route.fulfill({ path: file })
        }
      } else if (request.isNavigationRequest() &&
        ['https://aicodewith.ai', 'https://docs.aicodewith.ai'].includes(url.origin)) {
        return route.fulfill({ contentType: 'text/html', body: '<title>First hop</title>' })
      }
      errors.push(url.host)
      return route.abort()
    })
    async function newTab(action, expected) {
      requests.length = 0
      const [tab] = await Promise.all([context.waitForEvent('page'), action()])
      await tab.waitForLoadState('domcontentloaded')
      assert.equal(tab.url(), expected)
      assert.deepEqual(requests, [expected.split('#')[0]])
      await tab.close()
    }

    const tag = '?s=' + A.code
    await page.clock.install()
    await page.goto(home + tag + '&utm_source=ignored&extra=private')
    await page.locator('.acw-learn-button[href$="' + tag + '"]').click()
    await page.waitForURL(home + 'courses/01/')
    const sidebar = page.locator('.VPSidebar a[href*="/courses/02/"]')
    await newTab(() => sidebar.click({ button: 'middle' }), home + 'courses/02/' + tag)
    await sidebar.press('Enter')
    await page.waitForURL(home + 'courses/02/')
    const api = page.locator('a[href^="' + keys + '"]')
    const docs = page.locator('a[href^="' + guide + '"]')
    await newTab(() => api.click(), keys + tag)
    await newTab(() => docs.press('Enter'), guide + tag)
    assert.equal(blockedSDK, base === '/')
    assert.equal(await docs.getAttribute('target'), '_blank')
    assert.equal(await docs.getAttribute('rel'), 'noreferrer')
    const attachment = page.locator('.vp-doc a[download][href*=".pptx"]')
    assert.equal(await attachment.getAttribute('href'), base + 'course-assets/02/source-01.pptx')
    assert.equal(await attachment.getAttribute('download'), '')
    assert.equal(await page.locator('a[href^="https://www.workbuddy.cn/"]').first().getAttribute('href'),
      'https://www.workbuddy.cn/')
    await page.locator('.vp-doc img').first().click()
    const viewer = page.locator('.viewer-container.viewer-in')
    await viewer.locator('.viewer-canvas img').waitFor()
    await viewer.locator('.viewer-close').click()
    await viewer.waitFor({ state: 'hidden' })

    await page.evaluate(models => {
      document.querySelector('.vp-doc').insertAdjacentHTML('beforeend', [
        '<a id="dynamic" href="' + models + '?tab=all#price">Models</a>',
        '<a id="author" href="' + models + '?s=author">Author</a>',
        '<pre><code><a id="sample" href="' + models + '">Code</a></code></pre>'
      ].join(''))
    }, models)
    const dynamic = page.locator('#dynamic')
    assert.equal(await dynamic.getAttribute('href'), models + '?tab=all&s=' + A.code + '#price')
    assert.equal(await page.locator('#sample').getAttribute('href'), models)
    await newTab(() => dynamic.click({ button: 'middle' }), models + '?tab=all&s=' + A.code + '#price')
    const change = search => page.evaluate(q => history.pushState({}, '', q), search)
    await change('?s=' + B.code)
    await page.goBack() // The previous SPA destination had no explicit code.
    assert.equal(await api.getAttribute('href'), keys + '?s=' + B.code)
    await change(tag)
    await change('?s=' + B.code)
    assert.equal(await dynamic.getAttribute('href'), models + '?tab=all&s=' + B.code + '#price')
    await page.goBack()
    assert.equal(await api.getAttribute('href'), keys + tag)
    await dynamic.evaluate((el, url) => el.setAttribute('href', url), guide + '#setup')
    assert.equal(await dynamic.getAttribute('href'), guide + tag + '#setup')
    await dynamic.evaluate(el => el.setAttribute('download', ''))
    assert.equal(await dynamic.getAttribute('href'), guide + '#setup')
    await dynamic.evaluate(el => el.removeAttribute('download'))
    assert.equal(await dynamic.getAttribute('href'), guide + tag + '#setup')
    await change('?s=unknown')
    assert.equal(await dynamic.getAttribute('href'), guide + '#setup')
    assert.equal(await api.getAttribute('href'), keys)
    await change(tag)
    await page.evaluate(() => {
      // Simulate restoring a cached page after the active campaign changed.
      sessionStorage.removeItem('acw_hello_campaign_v1')
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    })
    assert.equal(await api.getAttribute('href'), keys)
    await change('?s=' + B.code)
    await page.clock.fastForward(30 * 60 * 1000)
    assert.equal(await api.getAttribute('href'), keys)
    assert.equal(await page.locator('#author').getAttribute('href'), models + '?s=author')
    await change(tag)
    await page.evaluate(() => Object.defineProperty(navigator, 'globalPrivacyControl', { value: true }))
    await newTab(() => api.click(), keys)
    assert.equal(await dynamic.getAttribute('href'), guide + '#setup')

    await page.goto(home + 'courses/' + tag)
    await newTab(() => page.locator('.vp-doc a[href^="./48/"]').click({ button: 'middle' }),
      home + 'courses/48/' + tag)
    await page.goto(home + 'courses/48/' + tag)
    await page.locator('a[href="' + guide + tag + '"]').waitFor()
    assert.equal(await page.locator('a[href*="www.bilibili.com/"]').getAttribute('href'),
      'https://www.bilibili.com/video/' + B.bvid + '/?p=11')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})
