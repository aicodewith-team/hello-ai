import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { campaigns } from '../../scripts/video/publication.mts'
import contract from './short-codes.fixture.json' with { type: 'json' }

const { A, B } = contract.videos
const repo = resolve(import.meta.dirname, '../..')

/** @param {{ instrument?: boolean, campaign?: boolean, collect?: boolean, registry?: import('../../scripts/video/publication.mts').Registry }} [options] */
export function build(root, base, options = {}) {
  const { instrument = false, campaign = true, collect = base === '/' } = options
  const docs = join(repo, 'docs')
  fs.cpSync(docs, join(root, 'docs'), {
    recursive: true, mode: fs.constants.COPYFILE_FICLONE,
    filter: path => !/^(?:\.vitepress\/(?:cache|dist|\.temp)$|.*\.env(?:\.|$))/.test(relative(docs, path))
  })
  fs.symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'dir')
  fs.mkdirSync(join(root, 'scripts/video'), { recursive: true })
  fs.copyFileSync(join(repo, 'scripts/video/registry.mts'), join(root, 'scripts/video/registry.mts'))
  const registry = options.registry ?? {
    version: 1, lessons: instrument ? { '02': [{ bvid: A.bvid }] } : {},
    bindings: [A, B].map(row => ({ ...row, verified: true, primary: true, active: true, lessons: ['02'] }))
  }
  fs.mkdirSync(join(root, 'content'))
  fs.writeFileSync(join(root, 'content/videos.json'), JSON.stringify(registry))
  fs.writeFileSync(join(root, 'docs/.vitepress/analytics/campaigns.json'), JSON.stringify(campaigns(registry)))
  if (instrument) {
    // The deployed Pages build must stay silent. Only the temporary copy can
    // use a mock ingestion target on that base and exercise a full remount.
    const vp = join(root, 'docs/.vitepress')
    if (base !== '/' && collect) {
      fs.renameSync(join(vp, 'config.mts'), join(vp, 'site.mts'))
      fs.writeFileSync(join(vp, 'config.mts'), `
        import site from './site.mts'
        site.vite.define.__HELLO_ANALYTICS__ = JSON.stringify({
          projectKey: process.env.VITE_HELLO_POSTHOG_KEY, apiHost: 'https://us.i.posthog.com'
        })
        export default site
      `)
    }
    fs.renameSync(join(vp, 'analytics/client.ts'), join(vp, 'analytics/original.ts'))
    fs.copyFileSync(join(import.meta.dirname, 'fixture-client.mjs'), join(vp, 'analytics/client.js'))
  }
  execFileSync(process.execPath, [join(repo, 'node_modules/vitepress/bin/vitepress.js'), 'build', 'docs'], {
    cwd: root, stdio: 'pipe', env: {
      PATH: process.env.PATH, EDGEONE: base === '/' ? '1' : '0',
      VITE_HELLO_CAMPAIGN_ENABLED: String(campaign), VITE_HELLO_POSTHOG_ENABLED: String(collect),
      VITE_HELLO_POSTHOG_KEY: 'phc_' + 'fixture'.repeat(4)
    }
  })
  return join(root, 'docs/.vitepress/dist')
}
