import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseLessonVideo, parseVideoInput } from '../../scripts/video/parse.mjs'
import { coursePlayers, videoLinks } from '../../scripts/video/registry.mts'
import fixture from './videos.fixture.json' with { type: 'json' }

const bvid = 'BV1362yz2E9B'
const video = 'https://www.bilibili.com/video/' + bvid + '/'
const player = '//player.bilibili.com/player.html?bvid=' + bvid
const iframe = src => `<iframe src="${src}" scrolling="no" border="0" frameborder="no"
  framespacing="0" allowfullscreen="true"> </iframe>`

test('BV case survives mobile, desktop, player, iframe and share links', () => {
  for (const input of [
    bvid, video, video.replace('www.', 'm.'), video.replace('www.', '').slice(0, -1),
    video + '?vd_source=private&spm_id_from=share#section', player, 'https:' + player,
    iframe(player), iframe('https:' + player + '&amp;autoplay=1')
  ]) {
    const parsed = parseLessonVideo('02', input)
    assert.deepEqual(parsed, { lesson: '02', bvid })
    assert.deepEqual(videoLinks(parsed), { player: 'https:' + player + '&autoplay=0', original: video })
  }
})

test('use the supplied part and player cid, never infer a missing identifier', () => {
  assert.deepEqual(parseVideoInput(video + '?p=11'), { bvid, page: 11 })
  assert.deepEqual(parseVideoInput(player + '&cid=123'), { bvid, cid: 123 })
  assert.deepEqual(parseVideoInput(player + '&amp;page=2'), { bvid, page: 2 })
  assert.deepEqual(parseVideoInput(iframe(player + '&cid=123&p=2')), { bvid, page: 2, cid: 123 })
  const src = player + '&aid=123&amp;page=11&amp;cid=456&autoplay=1&s=test&acw_hop=private'
  const parsed = parseVideoInput(iframe(src))
  assert.deepEqual(parsed, { bvid, page: 11, cid: 456 })
  assert.deepEqual(videoLinks(parsed), {
    player: 'https:' + player + '&page=11&cid=456&autoplay=0',
    original: video + '?p=11'
  })
})

test('invalid, noncanonical and missing lessons are rejected before use', () => {
  for (const lesson of [2, '', '2', '002', ' 02', '..', '../02', '02/../03', '%2e%2e', '02\\index.md']) {
    assert.throws(() => parseLessonVideo(lesson, bvid), /两位课号/)
  }
  for (const lesson of ['00', '49', '99']) {
    assert.throws(() => parseLessonVideo(lesson, bvid), /找不到对应课程/)
  }
  assert.equal(parseLessonVideo('48', bvid).lesson, '48')
})

test('short links, wrong hosts, credentials, malformed paths and aid alone fail locally', () => {
  for (const input of [
    null, '', bvid.toLowerCase(), bvid + '0', bvid.slice(1), 'https://b23.tv/abc',
    video.replace('https:', 'http:'), video.slice(6), video.replace('www.', 'evil.'),
    video.replace('.com', '.com.example.org'), video.replace('.com', '.com:8080'),
    video.replace('www.', 'user:secret@www.'), video.replace('www.', '@www.'),
    video.replace('video/', 'prefix/../video/'), video + 'extra',
    player.replace('player.html', 'other.html'), player.replace('bvid=' + bvid, 'aid=123'),
    player.replace('player.', 'player.evil.'), 'http:' + player, iframe(video),
    iframe('javascript:alert(1)'), iframe(player.replace('player.', 'user@player.'))
  ]) {
    assert.throws(() => parseVideoInput(input), /完整|账号|端口/)
  }
})

test('strict HTML parsing rejects active content, malformed and compound embeds', () => {
  const tag = iframe(player)
  for (const input of [
    tag + tag, tag + '<script>alert(1)</script>', '<div>' + tag + '</div>',
    tag + '</div>', '<!--x-->' + tag, tag.replace(' </iframe>', ''),
    tag.replace(' </iframe>', '<script>alert(1)</script></iframe>'),
    tag.replace('src=', 'oNLoAd="alert(1)" src='), tag.replace('src=', 'srcdoc="test" src='),
    tag.replace('src=', `SRC="${player}" src=`), '<iframe></iframe>'
  ]) {
    assert.throws(() => parseVideoInput(input), /iframe/)
  }
})

test('ambiguous BV, part and cid values stop with a paste-again hint', () => {
  for (const input of [
    video + '?bvid=' + bvid, player + '&bvid=' + bvid, player + '&BVID=BV1HJsb6JE7b',
    iframe(player + '&amp;%62vid=BV1HJsb6JE7b'), video + '?other=BV1HJsb6JE7b',
    video + '#BV1HJsb6JE7b', player + '&BV1HJsb6JE7b', video + '#%42V1HJsb6JE7b',
    video + '?p=1&p=2', player + '&page=2&page=2', iframe(player + '&p=1&page=2'),
    player + '&cid=3&cid=4', player + '&p=1&page=2', video + '?p=2&cid=3'
  ]) {
    assert.throws(() => parseVideoInput(input), /一个 BV|官方嵌入代码/)
  }
  for (const value of ['', '0', '-1', '+2', '1.1', '1e3', '9007199254740993']) {
    for (const prefix of [video + '?p=', player + '&page=', player + '&cid=']) {
      assert.throws(() => parseVideoInput(prefix + value), /正整数/)
    }
  }
})

test('only canonical per-course URLs reach the theme, independent of site base', () => {
  const players = coursePlayers(fixture)
  assert.equal(players['courses/01/index.md'], undefined)
  assert.deepEqual(players['courses/02/index.md'], [videoLinks({ bvid })])
  assert.deepEqual(players['courses/03/index.md'], [{
    player: 'https://player.bilibili.com/player.html?bvid=BV1HJsb6JE7b&page=2&cid=123456&autoplay=0',
    original: 'https://www.bilibili.com/video/BV1HJsb6JE7b/?p=2'
  }])
  const extra = { bvid, notes: 'private', src: 'https://example.org/', s: 'private' }
  assert.deepEqual(coursePlayers({ version: 1, lessons: { '02': [extra] } }),
    { 'courses/02/index.md': [videoLinks({ bvid })] })
})

test('invalid registry data cannot be rendered as player attributes', () => {
  assert.throws(() => coursePlayers({ version: 2, lessons: {} }), /版本/)
  assert.throws(() => coursePlayers({ version: 1, lessons: { '99': [] } }), /对应课程/)
  for (const entry of [
    { bvid: bvid + '&s=bad' }, { bvid, page: '1' }, { bvid, cid: -1 }, { bvid, page: null }
  ]) {
    assert.throws(() => coursePlayers({ version: 1, lessons: { '02': [entry] } }), /BV|正整数/)
  }
})
