import { parseFragment } from 'parse5'
import { bvidPattern, validateLesson } from './registry.mts'

const videoHosts = new Set(['www.bilibili.com', 'm.bilibili.com', 'bilibili.com'])
const iframeAttributes = new Set([
  'src', 'width', 'height', 'title', 'scrolling', 'border', 'frameborder',
  'framespacing', 'allowfullscreen', 'allow', 'loading', 'referrerpolicy'
])
const fullLink = '请粘贴展开后的完整 B 站 HTTPS 视频链接。'
const checkPart = '请重新粘贴正确分 P 的官方嵌入代码。'

/** @param {string} html */
function iframeSource(html) {
  const options = {
    sourceCodeLocationInfo: true,
    onParseError() { throw new Error('iframe 格式错误或属性重复。') }
  }
  const { childNodes } = parseFragment(html, options)
  const frame = childNodes[0]
  // HTML parsing can silently discard stray tags. Require a complete source span.
  if (childNodes.length !== 1 || !('tagName' in frame) || frame.tagName !== 'iframe' ||
      frame.sourceCodeLocation?.startOffset !== 0 ||
      frame.sourceCodeLocation.endTag?.endOffset !== html.length ||
      frame.childNodes.some(node => !('value' in node) || node.value.trim())) {
    throw new Error('只接受一个完整的空 iframe，不能包含脚本或其他标签。')
  }
  if (frame.attrs.some(attr => !iframeAttributes.has(attr.name))) {
    throw new Error('iframe 含事件或不支持的属性，请粘贴官方嵌入代码。')
  }
  const src = frame.attrs.find(attr => attr.name === 'src')?.value
  if (!src) throw new Error('iframe 缺少播放器 src。')
  return src
}

/** @param {string} source */
function parseAddress(source) {
  const match = /^(https:)?\/\/([^/?#]+)([^?#]*)/i.exec(source)
  if (!match || /[\s\x00-\x1f\\<>]/.test(source)) throw new Error(fullLink)
  const address = match[1] ? source : 'https:' + source
  if (!URL.canParse(address)) throw new Error(fullLink)
  const url = new URL(address)
  if (url.username || url.password || match[2].includes('@') || url.port) {
    throw new Error('视频地址不能包含账号、密码或非标准端口。' + fullLink)
  }
  // Reject normalized lookalikes and dot segments before checking the exact path.
  if (match[2].toLowerCase().replace(/:443$/, '') !== url.hostname || match[3] !== url.pathname) {
    throw new Error('视频域名或路径无效。' + fullLink)
  }
  return url
}

/** @param {string | null} value */
function positiveInteger(value) {
  if (value === null) return
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new Error('分 P 和 cid 只能填写正整数。' + checkPart)
  }
  return Number(value)
}

/** @param {string} input */
export function parseVideoInput(input) {
  if (typeof input !== 'string' || !input.trim()) throw new Error('缺少视频输入。' + fullLink)
  const text = input.trim()
  if (bvidPattern.test(text)) return { bvid: text }
  if (/^bv/i.test(text)) throw new Error('BV 号必须以大写 BV 开头，后接 10 位字母或数字。' + fullLink)
  const embedded = text.startsWith('<')
  const url = parseAddress(embedded ? iframeSource(text) : text.replaceAll('&amp;', '&'))
  const player = url.hostname === 'player.bilibili.com' && url.pathname === '/player.html'
  const path = /^\/video\/([^/]+)\/?$/.exec(url.pathname)
  if (!player && (embedded || text.startsWith('//') || !videoHosts.has(url.hostname) || !path)) {
    throw new Error('只支持 B 站视频页或官方播放器。' + fullLink)
  }

  const params = url.searchParams
  for (const name of params.keys()) {
    if (/^(bvid|bv|aid|p|page|cid)$/i.test(name) &&
        (name !== name.toLowerCase() || name === 'bv' || params.getAll(name).length !== 1)) {
      throw new Error('视频标识或分 P 重复或冲突。' + checkPart)
    }
  }
  // A second BV may be hidden in an encoded query key, nested URL or fragment.
  let decoded
  try {
    decoded = decodeURIComponent(url.href)
  } catch {
    throw new Error('视频地址编码无效。' + fullLink)
  }
  if ((!player && params.has('bvid')) || (decoded.match(/BV[0-9A-Za-z]{10}/g)?.length ?? 0) > 1) {
    throw new Error('同一输入中只能有一个 BV 号。' + fullLink)
  }
  const bvid = player ? params.get('bvid') : path?.[1]
  if (!bvid || !bvidPattern.test(bvid)) throw new Error('需要完整 BV 号，不能仅提供 aid。' + fullLink)

  // Some iframe snippets spell the part as p. Never choose between two selectors.
  if ((player && params.has('p') && (!embedded || params.has('page'))) ||
      (!player && (params.has('page') || params.has('cid')))) {
    throw new Error('无法确认分 P 与 cid 对应关系。' + checkPart)
  }
  const page = positiveInteger(params.get('page') ?? params.get('p'))
  const cid = positiveInteger(params.get('cid'))
  return { bvid, ...(page && { page }), ...(cid && { cid }) }
}

/** @param {string} lesson @param {string} input */
export function parseLessonVideo(lesson, input) {
  return { lesson: validateLesson(lesson), ...parseVideoInput(input) }
}
