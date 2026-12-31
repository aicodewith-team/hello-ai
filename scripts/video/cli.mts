import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { parseArgs } from 'node:util'
import { parseVideoInput } from './parse.mjs'
import { bvidPattern, validateLesson } from './registry.mts'
import { campaigns, link, planVideo, primary, reviewed, validate, VideoError } from './publication.mts'
import { buildSite, files, inspectSite, publish } from './workspace.mts'

async function prompt(message: string) {
  if (!process.stdin.isTTY || !process.stderr.isTTY || process.env.CI) {
    throw new VideoError('请在已审核的本机交互终端操作，未确认不写入。')
  }
  const lines = createInterface({ input: process.stdin, output: process.stderr })
  try {
    process.stderr.write(message)
    let value = ''
    for await (const line of lines) {
      value += (value ? '\n' : '') + line
      if (!/^\s*<iframe\b/i.test(value) || /<\/iframe\s*>/i.test(value)) return value
    }
    throw new VideoError('已取消输入。')
  } finally {
    lines.close()
  }
}

async function authorize() {
  const { credentials } = await import('./credentials.mts')
  const { createUtmClient } = await import('./utm-client.mts')
  return createUtmClient(await credentials().read())
}

const defaults = {
  root: resolve(import.meta.dirname, '../..'), prompt, authorize, build: buildSite, print: console.log
}
type Options = typeof defaults
type Client = Awaited<ReturnType<typeof authorize>>

// Import the entire credential and networking chain only for a confirmed operation.
async function authorized<T>(
  options: Options, run: (client: Client, codes: typeof import('./short-codes.mts').createVideoCodes) => Promise<T>
) {
  const { createVideoCodes } = await import('./short-codes.mts')
  const { CredentialError } = await import('./credentials.mts')
  const { UtmError } = await import('./utm-client.mts')
  try {
    return await run(await options.authorize(), createVideoCodes)
  } catch (error) {
    if (error instanceof CredentialError) throw new VideoError(error.message)
    if (error instanceof UtmError) {
      throw new VideoError((error.status ? 'HTTP ' + error.status + '，' : '') + error.message)
    }
    if (error instanceof Error && /^(已有绑定查不到|无法获取视频锁|视频锁仍在使用|无法释放视频锁)/.test(error.message)) {
      throw new VideoError(error.message)
    }
    throw new VideoError('短码核验失败，请停止投放并核对环境与权限。')
  }
}

function argumentsFor(args: string[]) {
  const invalid = new VideoError('参数无效。请核对 video:embed 或 video:check 的用法，勿传入凭据。')
  try {
    const { values, tokens } = parseArgs({
      args, tokens: true,
      options: {
        lesson: { type: 'string' }, input: { type: 'string' }, apply: { type: 'boolean' },
        append: { type: 'boolean' }, replace: { type: 'string' }, show: { type: 'string' },
        withdraw: { type: 'string' }
      }
    })
    if (tokens.length !== Object.keys(values).length) throw invalid
    if (values.show !== undefined) {
      if (tokens.length !== 1 || !bvidPattern.test(values.show)) throw invalid
    } else if (values.withdraw !== undefined) {
      if (tokens.length !== (values.apply ? 2 : 1)) throw invalid
    } else if (!values.lesson || (values.replace !== undefined &&
        (values.append || !bvidPattern.test(values.replace)))) throw invalid
    return values
  } catch {
    throw invalid
  }
}

async function confirm(options: Options, expected: string) {
  if (await options.prompt('核对环境和变更，输入 ' + expected + ' 确认，其他输入取消：') !== expected) {
    throw new VideoError('确认不匹配，已取消。')
  }
}

async function execute([command, ...args]: string[], options: Options) {
  const { root, print, build } = options
  const { registry, original } = await inspectSite(root)
  if (command === 'check') {
    if (!args.length) return print('视频登记、来源清单及 Markdown 离线校验通过。')
    if (args.length !== 1 || args[0] !== '--remote') throw new VideoError('复核仅支持 --remote。')
    const active = registry.bindings.filter(row => row.active)
    if (!active.length) return print('没有生效中的投放记录，无需远程复核。')
    await authorized(options, async (client, codes) => {
      for (const row of active) {
        print('只读复核 ' + row.code)
        // Check each alias independently too. No confirmedBvid, no create path.
        const bindings = [{ ...reviewed(row), primary: true }]
        await codes(client, { bindings }).ensureVideoCode(row.bvid)
      }
    })
    return print('已核对 ' + active.length + ' 个生效短码及解析结果。')
  }
  if (command !== 'embed') throw new VideoError('请选择 video:embed 或 video:check。')
  const argsForVideo = argumentsFor(args)
  const { show, withdraw, apply, append, replace } = argsForVideo
  if (show !== undefined) {
    const binding = primary(registry, show)
    if (!binding?.lessons.length) throw new VideoError('本地未登记该 BV 的课程。')
    for (const lesson of binding.lessons) {
      const current = registry.lessons[lesson]?.some(v => v.bvid === show)
      print(lesson + ' 课 · ' + show + (current ? ' · 本地登记 ' : ' · 历史投放 ') + link(lesson, binding))
    }
    return
  }
  if (withdraw !== undefined) {
    const row = registry.bindings.find(b => b.active && b.code === withdraw)
    if (!row) throw new VideoError('未找到生效中的短码。')
    print('仅从本地清单撤下 ' + row.code + '，保留播放器和历史绑定，拟改 ' + files.join('、'))
    if (!apply) return
    await confirm(options, 'hello.aicodewith.ai 撤下 ' + row.code)
    row.active = false
    await publish(root, original, async () => registry, build)
    return print('本地已撤下，请提交两份文件并重新部署验证。')
  }

  const lesson = validate(() => validateLesson(argsForVideo.lesson ?? ''))
  const input = argsForVideo.input ?? await options.prompt('请粘贴 BV、完整视频链接或官方 iframe：')
  const video = validate(() => parseVideoInput(input))
  const { bvid } = video
  const plan = planVideo(registry, lesson, video, !!append, replace)
  campaigns(plan.apply(plan.target))
  print(lesson + ' 课 · ' + bvid + ' · ' + plan.action + '\n播放器 ' + plan.player +
    '\n候选码 ' + plan.target.code + ' · 拟修改 ' + files.join('、'))
  if (!apply) return
  print('正式环境 admin.cods.cc，精确查询，必要时新建不可删除的短码。')
  await confirm(options, 'hello.aicodewith.ai ' + lesson + ' ' + bvid)
  let result = ''
  await publish(root, original, async () => {
    const { status, ...mapping } = await authorized(options, (client, codes) =>
      codes(client, { bindings: registry.bindings.map(reviewed), confirmedBvid: bvid }).ensureVideoCode(bvid)
    )
    const action = status === 'created' ? '已创建' : '复用 / 写入后复核'
    result = lesson + ' 课 · ' + bvid + ' · ' + action + '\n推广链接 ' + link(lesson, mapping)
    return plan.apply(mapping)
  }, build)
  print(result)
}

export async function runVideo(args: string[], overrides: Partial<Options> = {}) {
  const options = { ...defaults, ...overrides }
  try {
    await execute(args, options)
    return 0
  } catch (error) {
    options.print(error instanceof VideoError ? error.message : '操作未完成，请检查目录、文件权限和本机环境。')
    if (args[0] === 'check' && args[1] === '--remote') options.print('请停止新投放，核对环境及启用状态。')
    return 1
  }
}

if (import.meta.main) process.exitCode = await runVideo(process.argv.slice(2))
