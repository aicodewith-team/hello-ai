import { execFileSync } from 'node:child_process'
import {
  constants, copyFileSync, cpSync, globSync, lstatSync, mkdirSync, readFileSync,
  renameSync, rmSync, writeFileSync
} from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { campaigns, type Registry, VideoError } from './publication.mts'

const registryPath = 'content/videos.json'
const manifestPath = 'docs/.vitepress/analytics/campaigns.json'
export const files = [registryPath, manifestPath]
const lock = '.video-publish.lock'
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n'

function read(root: string, path: string) {
  const file = join(root, path)
  if (!lstatSync(file).isFile()) throw new VideoError('请核对文件类型，禁止符号链接。')
  return readFileSync(file, 'utf8')
}

function snapshot(root: string) {
  for (const dir of ['content', 'docs', 'docs/courses', 'docs/.vitepress', 'docs/.vitepress/analytics']) {
    if (!lstatSync(join(root, dir)).isDirectory()) throw new VideoError('请核对目录，禁止符号链接。')
  }
  const original = files.map(file => read(root, file))
  let registry: Registry
  try {
    registry = JSON.parse(original[0])
  } catch {
    throw new VideoError('视频登记 JSON 无效。')
  }
  if (json(campaigns(registry)) !== original[1]) {
    throw new VideoError('来源清单与视频登记不一致，请还原同一版本的两个文件。')
  }
  return { registry, original }
}

async function checkMarkdown(root: string) {
  const docs = join(root, 'docs')
  for (const path of globSync('**/*.md', { cwd: docs, exclude: ['public/**', '.vitepress/**'] })) {
    const source = read(docs, path)
    if (!/<iframe\b/i.test(source)) continue
    // Use VitePress tokens so literal examples in code spans and fences stay valid.
    const { createMarkdownRenderer } = await import('vitepress')
    const md = await createMarkdownRenderer(docs, { highlight: () => '' })
    const tokens = md.parse(source, {}).flatMap(token => token.children ?? [token])
    if (tokens.some(token => token.type.startsWith('html_') &&
        /<iframe\b/i.test(token.content.replace(/<!--[\s\S]*?-->/g, '')))) {
      throw new VideoError('发现未登记的 iframe，请删除 Markdown 嵌入并改用 npm run video:embed。')
    }
  }
}

export async function inspectSite(root: string) {
  if (lstatSync(join(root, lock), { throwIfNoEntry: false })) {
    throw new VideoError('发布目录被占用，请先核对 .video-publish.lock 和其他发布进程。')
  }
  const state = snapshot(root)
  await checkMarkdown(root)
  return state
}

// No inherited credentials, debug options, npm hooks or arbitrary Vite settings.
const env = { PATH: process.env.PATH }
function clean(root: string, original: string[]) {
  const git = (...args: string[]) => execFileSync('git', [
    '--no-optional-locks', '-c', 'core.fsmonitor=false', ...args
  ], { cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  try {
    git('ls-files', '--error-unmatch', '--', ...files)
    if (!git('status', '--porcelain', '--', ...files, 'scripts/video', 'docs/.vitepress/config.mts',
      'docs/.vitepress/theme', 'docs/courses', 'package.json', 'package-lock.json') &&
      snapshot(root).original.every((text, i) => original[i] === text)) return
  } catch {
    // Includes non-Git directories and unreadable/incomplete checkouts.
  }
  throw new VideoError('工作区存在未提交冲突或文件已变更，请先核对 Git 状态和课程配置。')
}

// Build the proposed pair in isolation, using the installed CLI directly. This
// cannot recurse into video:check or replace the operator's previous dist.
export function buildSite(root: string, stage: string) {
  const docs = join(root, 'docs')
  cpSync(docs, join(stage, 'docs'), {
    recursive: true, mode: constants.COPYFILE_FICLONE,
    filter: path => path !== join(root, manifestPath) &&
      !/^(?:\.vitepress\/(?:cache|dist|\.temp)$|.*\.env(?:\.|$))/.test(relative(docs, path))
  })
  const loader = 'scripts/video/registry.mts'
  mkdirSync(join(stage, dirname(loader)), { recursive: true })
  copyFileSync(join(root, loader), join(stage, loader))
  execFileSync(process.execPath, [join(root, 'node_modules/vitepress/bin/vitepress.js'), 'build', 'docs'], {
    cwd: stage, env: { ...env, EDGEONE: '1' }, stdio: 'ignore'
  })
}

export async function publish(
  root: string, original: string[], prepare: () => Promise<Registry>, build = buildSite
) {
  clean(root, original)
  const stage = join(root, lock)
  try {
    mkdirSync(stage, { mode: 0o700 })
  } catch {
    throw new VideoError('发布目录被占用或不可写，请核对 .video-publish.lock 和其他发布进程。')
  }
  let keepBackup = false
  try {
    const next = await prepare()
    const proposed = [json(next), json(campaigns(next))]
    if (proposed.every((text, i) => text === original[i])) {
      clean(root, original)
      return
    }
    try {
      mkdirSync(join(stage, 'docs/courses'), { recursive: true })
      for (const [i, file] of files.entries()) {
        mkdirSync(join(stage, dirname(file)), { recursive: true })
        writeFileSync(join(stage, file), proposed[i], { flag: 'wx' })
        writeFileSync(join(stage, 'backup-' + i), original[i], { flag: 'wx' })
      }
      snapshot(stage)
      build(root, stage)
      if (snapshot(stage).original.some((text, i) => text !== proposed[i])) throw new Error()
      clean(root, original)
      let installed = 0
      try {
        for (const [i, file] of files.entries()) {
          if (read(root, file) !== original[i]) throw new Error()
          renameSync(join(stage, file), join(root, file))
          installed++
        }
        snapshot(root)
      } catch {
        for (let i = installed - 1; i >= 0; i--) {
          try {
            if (read(root, files[i]) !== proposed[i]) throw new Error()
            renameSync(join(stage, 'backup-' + i), join(root, files[i]))
          } catch {
            keepBackup = true
          }
        }
        throw new Error()
      }
    } catch {
      if (keepBackup) throw new VideoError('恢复受阻，已保留 .video-publish.lock 备份，请停止并人工核对。')
      throw new VideoError('本地构建或写入失败，请检查 Git、磁盘及权限。保留后台码，修复后重跑复用。')
    }
  } finally {
    if (!keepBackup) rmSync(stage, { recursive: true, force: true })
  }
}
