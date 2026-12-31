import { createHash } from 'node:crypto'
import { mkdir, rmdir } from 'node:fs/promises'
import os from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { bvidPattern } from './registry.mts'
import { UtmError, type createUtmClient } from './utm-client.mts'

const campaign = {
  utm_source: 'bilibili',
  utm_medium: 'video',
  utm_campaign: 'hello_ai_novice'
}
const fields = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'] as const
type Client = ReturnType<typeof createUtmClient>
type Rows = Awaited<ReturnType<Client['listByKeyword']>>
type Mapping = typeof campaign & { code: string; utm_content: string }
type Verified = Mapping & { status: 'created' | 'reused' }

// Offline candidate only. Neither lesson metadata nor the original URL is an input.
export function videoCodeCandidate(bvid: string): Mapping {
  if (typeof bvid !== 'string' || !bvidPattern.test(bvid)) throw new Error('请核对完整 BV 号。')
  const digest = createHash('sha256').update('bilibili:' + bvid, 'utf8').digest('hex').slice(0, 20)
  return { code: 'bili_' + digest, ...campaign, utm_content: 'novice_' + digest }
}

// Pass the complete reviewed list, including aliases. Missing input is never an empty list.
export function readVideoBindings(input: unknown) {
  const invalid = () => new Error('短码绑定未经核验、格式无效或存在冲突，请人工核对。')
  if (!Array.isArray(input)) throw invalid()
  const codes = new Set<string>()
  const bindings = new Map<string, { primary?: Mapping; aliases: Mapping[] }>()
  const allowed = new Set(['bvid', 'verified', 'primary', 'code', ...fields])
  for (const row of input) {
    if (!row || typeof row !== 'object' || Array.isArray(row) ||
        Object.keys(row).length !== allowed.size || Object.keys(row).some(k => !allowed.has(k)) ||
        row.verified !== true || typeof row.primary !== 'boolean') throw invalid()
    const { bvid, code, utm_content } = row
    const candidate = videoCodeCandidate(bvid)
    if (typeof code !== 'string' || !/^[a-z0-9_-]{2,32}$/.test(code) || codes.has(code) ||
        typeof utm_content !== 'string' || row.utm_source !== campaign.utm_source ||
        row.utm_medium !== campaign.utm_medium || row.utm_campaign !== campaign.utm_campaign) {
      throw invalid()
    }
    // A code in the new namespace can never claim the legacy notes exemption.
    if (/^bili_[0-9a-f]{20}$/.test(code)
      ? code !== candidate.code || utm_content !== candidate.utm_content
      : !/^novice_[0-9]{3,6}$/.test(utm_content)) throw invalid()
    codes.add(code)
    const group = bindings.get(bvid) ?? { aliases: [] }
    const mapping = { code, ...campaign, utm_content }
    if (row.primary) {
      if (group.primary) throw invalid()
      group.primary = mapping
    } else {
      group.aliases.push(mapping)
    }
    bindings.set(bvid, group)
  }
  for (const group of bindings.values()) {
    if (!group.primary) throw invalid()
  }
  return bindings
}

function verifyRow(rows: Rows, target: Mapping, bvid: string) {
  if (rows.length !== 1) throw new UtmError('短码精确匹配不唯一，请人工核对。')
  const [row] = rows
  if (row.enabled !== true) throw new UtmError('短码已停用，不能自动启用。')
  if (row.code !== target.code || fields.some(k => row[k] !== target[k])) {
    throw new UtmError('短码或 UTM 冲突，请人工核对。')
  }
  const notes = row.notes ?? ''
  const legacy = /^novice_[0-9]{3,6}$/.test(target.utm_content)
  if (notes !== 'hello-ai/v1/' + bvid &&
      (!legacy || /hello-ai\//i.test(notes) || notes.match(/BV[0-9A-Za-z]{10}/gi)?.some(id => id !== bvid))) {
    throw new UtmError('短码备注与 BV 不符，请人工核对。')
  }
}

// mkdir is atomic across local CLI processes. Never break a possibly live lock.
async function withVideoLock(key: string, run: () => Promise<Verified>) {
  const path = join(os.tmpdir(), 'hello-ai-' + key + '.lock')
  for (let attempt = 0; ; attempt++) {
    try {
      await mkdir(path, { mode: 0o700 })
      break
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw new Error('无法获取视频锁，请检查临时目录权限。')
      }
      if (attempt >= 300) throw new Error('视频锁仍在使用，请确认没有其他发布进程后人工核对。')
      await sleep(100)
    }
  }
  try {
    return await run()
  } finally {
    await rmdir(path).catch(() => { throw new Error('无法释放视频锁，请人工核对临时目录与短码记录。') })
  }
}

// Own the entire two-GET budget here. The client still enforces the cooldown.
async function readBack(client: Client, code: string) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const rows = await client.listByKeyword(code, { retry429: false })
      if (rows.length) return rows
    } catch (error) {
      if (attempt || !(error instanceof UtmError) || [400, 401, 403, 404].includes(error.status ?? 0) ||
          (error.retryAfterMs ?? 0) > 60_000) throw error
    }
  }
  throw new UtmError('未查到精确记录。')
}

// One instance per run. A missing confirmation permits read-only verification.
export function createVideoCodes(client: Client, options: { bindings: unknown; confirmedBvid?: string }) {
  const bindings = readVideoBindings(options.bindings)
  const { confirmedBvid } = options
  const known = new Set(bindings.keys())
  const inFlight = new Map<string, Promise<Verified>>()
  const failed = new Map<string, UtmError>()

  async function check(bvid: string, target: Mapping): Promise<Verified> {
    const { code } = target
    const rows = await client.listByKeyword(code)
    const creating = !rows.length
    if (creating && known.has(bvid)) throw new Error('已有绑定查不到，请核对环境与记录，禁止自动重建。')
    if (creating && confirmedBvid !== bvid) throw new Error('未确认该 BV 的写入，不能创建短码。')
    known.add(bvid)
    let status: Verified['status'] = 'reused'
    if (creating) {
      try {
        await client.createCode({ ...target, notes: 'hello-ai/v1/' + bvid })
        status = 'created'
      } catch (error) {
        if (error instanceof UtmError && [400, 401, 403, 404, 429].includes(error.status ?? 0)) throw error
        // A conflict or lost acknowledgement proves neither success nor ownership.
      }
    }
    try {
      verifyRow(creating ? await readBack(client, code) : rows, target, bvid)
      await client.resolveCode(code, target)
      return { ...target, status }
    } catch (error) {
      if (!creating) throw error
      const cause = error instanceof UtmError ? error : undefined
      const failure = new UtmError('写入结果待核对，请人工核对环境与记录，勿重复创建。' +
        (cause?.message ?? ''), cause?.status, cause?.retryAfterMs)
      failed.set(bvid, failure)
      throw failure
    }
  }

  async function ensureVideoCode(bvid: string): Promise<Verified> {
    const candidate = videoCodeCandidate(bvid)
    const failure = failed.get(bvid)
    if (failure) throw failure
    const active = inFlight.get(bvid)
    if (active) return { ...await active, status: 'reused' }
    const target = bindings.get(bvid)?.primary ?? candidate
    const task = withVideoLock(candidate.code, () => check(bvid, target))
    inFlight.set(bvid, task)
    try {
      return await task
    } finally {
      inFlight.delete(bvid)
    }
  }

  return { ensureVideoCode }
}
