import { readVideoBindings, videoCodeCandidate, type Mapping } from './bindings.mts'
import { coursePlayers, validateLesson, videoLinks } from './registry.mts'

type Player = Parameters<typeof videoLinks>[0]
type Binding = Mapping & {
  bvid: string
  verified: true
  primary: boolean
  active: boolean
  lessons: string[]
}
export type Registry = {
  version: 1
  lessons: Record<string, Player[]>
  bindings: Binding[]
}

export class VideoError extends Error {}

// Only our input/registry validators throw plain Errors with fixed user messages.
// Never forward filesystem, JSON parser, transport or subprocess diagnostics.
export function validate<T>(fn: () => T): T {
  try {
    return fn()
  } catch (error) {
    if (error instanceof Error && error.constructor === Error && !('code' in error)) {
      throw new VideoError(error.message)
    }
    throw new VideoError('无法校验视频登记或课程目录，请检查格式与权限。')
  }
}

export function reviewed({ active, lessons, ...binding }: Binding) {
  return binding
}

function compareCode(a: Mapping, b: Mapping) {
  return a.code < b.code ? -1 : a.code > b.code ? 1 : 0
}

export function campaigns(registry: Registry) {
  const invalid = () => new VideoError('课程、投放状态或视频绑定无效，请核对登记文件。')
  if (!registry || registry.version !== 1 || !Array.isArray(registry.bindings) ||
      Object.keys(registry).length !== 3) throw new VideoError('请核对视频登记版本及字段。')
  validate(() => coursePlayers(registry))
  const { bindings, lessons } = registry
  validate(() => readVideoBindings(bindings.map(reviewed)))
  for (const row of bindings) {
    if (typeof row.active !== 'boolean' || !Array.isArray(row.lessons) ||
        new Set(row.lessons).size !== row.lessons.length ||
        /^sk[_-]acw[_-]/.test(row.code)) throw invalid()
    for (const lesson of row.lessons) validate(() => validateLesson(lesson))
  }
  for (const [lesson, videos] of Object.entries(lessons)) {
    for (const [index, video] of videos.entries()) {
      if (Object.keys(video).some(k => !['bvid', 'page', 'cid'].includes(k)) ||
          !bindings.some(b => b.primary && b.bvid === video.bvid && b.lessons.includes(lesson))) {
        throw invalid()
      }
      // Different cid metadata alone cannot prove two distinct episodes.
      if (videos.slice(0, index).some(v => v.bvid === video.bvid &&
          (!v.page || !video.page || v.page === video.page))) {
        throw new VideoError('同课 BV 重复或分 P 不明确，请核对分 P 或指定 --replace。')
      }
    }
  }

  return Object.fromEntries(bindings.filter(row => row.active).sort(compareCode).map(row => {
    const { utm_source, utm_medium, utm_campaign, utm_content } = row
    return [row.code, { utm_source, utm_medium, utm_campaign, utm_content }]
  }))
}

export function primary(registry: Registry, bvid: string) {
  const match = registry.bindings.find(row => row.primary && row.bvid === bvid)
  if (match && !match.active) throw new VideoError('主码已撤下，请停止投放并人工核对。')
  return match
}

export function link(lesson: string, mapping: Mapping) {
  const url = new URL('/courses/' + lesson + '/', 'https://hello.aicodewith.ai')
  url.searchParams.set('s', mapping.code)
  return url.href + ' · utm_content=' + mapping.utm_content + ' · 待部署验证'
}

export function planVideo(
  registry: Registry, lesson: string, video: Player, append: boolean, replace?: string
) {
  const prior = primary(registry, video.bvid)
  const target = prior ?? videoCodeCandidate(video.bvid)
  const player = videoLinks(video).player
  const videos = registry.lessons[lesson] ?? []
  const same = videos.findIndex(v => videoLinks(v).player === player)
  let index = same
  let action = '核对已有视频'
  if (replace !== undefined) {
    const matches = videos.filter(v => v.bvid === replace)
    if (matches.length !== 1) throw new VideoError('旧 BV 必须在该课唯一命中，请核对分 P。')
    index = videos.indexOf(matches[0])
    if (same !== -1 && index !== same) throw new VideoError('替换将造成重复播放器。')
    action = '替换 ' + replace + '，保留历史投放'
  } else if (same === -1) {
    if (videos.length && !append) {
      throw new VideoError('该课已有视频，请指定 --append 或 --replace 旧BV。')
    }
    index = videos.length
    action = videos.length ? '追加视频' : '首次嵌入'
  }

  function apply(mapping: Mapping) {
    const next = structuredClone(registry)
    const list = next.lessons[lesson] ??= []
    list[index] = video
    const row = primary(next, video.bvid)
    if (row) {
      if (!row.lessons.includes(lesson)) row.lessons.push(lesson)
      row.lessons.sort()
    } else {
      next.bindings.push({
        bvid: video.bvid, ...mapping, primary: true, verified: true, active: true, lessons: [lesson]
      })
      next.bindings.sort(compareCode)
    }
    return next
  }

  return { action, player, target, apply }
}
