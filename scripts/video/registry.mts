import { lstatSync } from 'node:fs'

export const bvidPattern = /^BV[0-9A-Za-z]{10}$/
const courses = new URL('../../docs/courses/', import.meta.url)

export function validateLesson(lesson: string) {
  if (typeof lesson !== 'string' || !/^\d{2}$/.test(lesson)) {
    throw new Error('请填写两位课号，例如 02。')
  }
  // Neither the lesson directory nor its Markdown entry can be a symlink.
  if (!lstatSync(new URL(lesson, courses), { throwIfNoEntry: false })?.isDirectory() ||
      !lstatSync(new URL(lesson + '/index.md', courses), { throwIfNoEntry: false })?.isFile()) {
    throw new Error('找不到对应课程，请核对课程目录中的课号。')
  }
  return lesson
}

type Video = { bvid: string; page?: number; cid?: number }

export function videoLinks(video: Video) {
  const { bvid, page, cid } = video
  if (typeof bvid !== 'string' || !bvidPattern.test(bvid)) {
    throw new Error('视频登记中的 BV 号无效。')
  }
  for (const value of [page, cid]) {
    if (value !== undefined && (!Number.isSafeInteger(value) || value <= 0)) {
      throw new Error('视频登记中的分 P 和 cid 必须是正整数。')
    }
  }
  const player = new URL('https://player.bilibili.com/player.html')
  const original = new URL('https://www.bilibili.com/video/' + bvid + '/')
  player.searchParams.set('bvid', bvid)
  if (page !== undefined) {
    player.searchParams.set('page', String(page))
    original.searchParams.set('p', String(page))
  }
  if (cid !== undefined) player.searchParams.set('cid', String(cid))
  player.searchParams.set('autoplay', '0')
  return { player: player.href, original: original.href }
}

// Only these rebuilt links enter the VitePress data payload.
export function coursePlayers(registry: { version: number; lessons: Record<string, Video[]> }) {
  if (registry.version !== 1 || !registry.lessons ||
      typeof registry.lessons !== 'object' || Array.isArray(registry.lessons)) {
    throw new Error('课程视频登记格式或版本无效。')
  }
  const players: Record<string, ReturnType<typeof videoLinks>[]> = {}
  for (const [lesson, videos] of Object.entries(registry.lessons)) {
    validateLesson(lesson)
    if (!Array.isArray(videos)) throw new Error('每课的视频登记必须是数组。')
    players['courses/' + lesson + '/index.md'] = videos.map(videoLinks)
  }
  return players
}
