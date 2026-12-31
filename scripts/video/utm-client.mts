import https from 'node:https'
import { Readable } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'
import { validateKey } from './credentials.mts'

const root = 'https://admin.cods.cc/api/integrations/utm-short-codes'
const timeout = 10_000
const maxBytes = 256 * 1024
const minute = 60_000
const limits = { read: 60, write: 20 }
const codePattern = /^[a-z0-9_-]{2,32}$/
const fields = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'] as const
type Attribution = Record<typeof fields[number], string>
type Creation = Attribution & { code: string; notes: string }
type Clock = { now: () => number; sleep: (ms: number) => Promise<void> }
type Transport = (url: string, init: {
  signal: AbortSignal; method: 'GET' | 'POST'; headers: Record<string, string>; body?: string
}) => Promise<Response>
type Options = { transport?: Transport; clock?: Clock }

export class UtmError extends Error {
  readonly status?: number
  readonly retryAfterMs?: number

  constructor(message: string, status?: number, retryAfterMs?: number) {
    super(message)
    this.status = status
    this.retryAfterMs = retryAfterMs
  }
}

// Node fetch may replay a POST with a string body on HTTP 421. Use one fresh
// TLS connection per call, without a redirect handler, shared agent or retries.
const sendOnce: Transport = (url, { method, headers, body, signal }) =>
  new Promise((resolve, reject) => {
    const req = https.request(url, {
      method, headers, signal, agent: false, rejectUnauthorized: true
    }, res => {
      try {
        const status = res.statusCode
        const headers = new Headers()
        for (const name of ['content-length', 'content-type', 'retry-after']) {
          const value = res.headers[name]
          if (typeof value === 'string') headers.set(name, value)
        }
        if (status !== 200) res.destroy()
        const stream = status === 200 ? Readable.toWeb(res) as ReadableStream<Uint8Array> : null
        resolve(new Response(stream, { status, headers }))
      } catch {
        res.destroy()
        reject(new Error())
      }
    })
    req.on('error', reject)
    if (body) req.setHeader('Content-Length', Buffer.byteLength(body))
    req.end(body)
  })

function retryDelay(value: string | null, now: number) {
  if (!value) return minute
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now
  return Number.isSafeInteger(ms) && ms > 0 ? ms : minute
}

function httpError(status: number, write: boolean, delay: number) {
  const hints: Record<number, string> = {
    400: '请检查短码字段和请求格式。',
    401: '网站 API Key 缺失、无效或已停用，请检查或更换本地 Key。',
    403: '权限不足，请联系管理员核对账号角色。',
    404: '请核对集成接口路径，不能视为没有记录。',
    409: '短码冲突，请精确回查并验证启用状态及解析结果，勿重复创建。',
    429: '请求受限，请至少等待 ' + Math.ceil(delay / 1000) + ' 秒后从 GET 重新检查。'
  }
  const fallback = write ? '写入结果待核对，请先回查，勿重发。' : '读取失败，请稍后重新检查。'
  return new UtmError(hints[status] ?? fallback, status, status === 429 ? delay : undefined)
}

// Share one serial queue and rolling windows across production clients in this process.
// The service enforces the account-wide quota across machines and processes.
function scheduler(clock: Clock) {
  const history: Record<keyof typeof limits, number[]> = { read: [], write: [] }
  let tail = Promise.resolve()
  let cooldown = 0

  async function reserve(kind: keyof typeof limits) {
    const times = history[kind]
    while (true) {
      const now = clock.now()
      while (times.length && times[0] <= now - minute) times.shift()
      const next = times.length >= limits[kind] ? times[0] + minute : now
      const wait = Math.max(next, cooldown) - now
      if (wait <= 0) {
        times.push(now)
        return
      }
      if (wait > minute) throw httpError(429, kind === 'write', wait)
      await clock.sleep(wait)
    }
  }

  return function schedule<T>(kind: keyof typeof limits, retry: boolean, send: () => Promise<T>) {
    const job = tail.then(async () => {
      for (let attempt = 0; ; attempt++) {
        await reserve(kind)
        try {
          return await send()
        } catch (error) {
          if (!(error instanceof UtmError) || !error.retryAfterMs) throw error
          cooldown = clock.now() + error.retryAfterMs
          if (kind === 'write' || !retry || attempt > 0 || error.retryAfterMs > minute) throw error
        }
      }
    })
    tail = job.then(() => {}, () => {})
    return job
  }
}

const systemClock = { now: Date.now, sleep }
const sharedSchedule = scheduler(systemClock)

function invalid(write = false) {
  return new UtmError(write
    ? '创建响应异常，写入结果待核对，请先回查，勿重发。'
    : '响应结构无效，请检查接口返回的 JSON，不能视为空列表。', 200)
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

async function readJson(response: Response, write: boolean) {
  const tooLarge = () => new UtmError('响应过大，请缩小查询范围或人工核对，勿重复写入。', 200)
  if (Number(response.headers.get('content-length')) > maxBytes) throw tooLarge()
  if (!response.body || !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')) {
    throw invalid(write)
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxBytes) throw tooLarge()
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  try {
    const json: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
    if (object(json)) return json
  } catch {
    // Parser messages can contain fragments of a credential or response.
  }
  throw invalid(write)
}

function checkCode(code: string) {
  if (typeof code !== 'string' || !codePattern.test(code)) {
    throw new UtmError('请核对短码，禁止自定义请求地址。')
  }
}

function exactItems(items: unknown, code: string) {
  if (!Array.isArray(items)) throw invalid()
  return items.flatMap(item => {
    if (!object(item) || typeof item.code !== 'string' || !codePattern.test(item.code)) {
      throw invalid()
    }
    if (item.code !== code) return []
    const { enabled, utm_source, utm_medium, utm_campaign, utm_content, notes } = item
    const nullable = (v: unknown) => v === null || typeof v === 'string'
    if (typeof enabled !== 'boolean' || typeof utm_source !== 'string' ||
        !nullable(utm_medium) || !nullable(utm_campaign) || !nullable(utm_content) || !nullable(notes)) {
      throw invalid()
    }
    return [{ code, enabled, utm_source, utm_medium, utm_campaign, utm_content, notes }]
  })
}

function attribution(input: Attribution) {
  if (!object(input) || fields.some(k => typeof input[k] !== 'string' || !input[k].trim())) {
    throw new UtmError('请提供完整的四项 UTM。')
  }
  const { utm_source, utm_medium, utm_campaign, utm_content } = input
  return { utm_source, utm_medium, utm_campaign, utm_content }
}

export function createUtmClient(key: string, options: Options = {}) {
  validateKey(key)
  if (Object.keys(options).some(k => k !== 'clock' && k !== 'transport')) {
    throw new UtmError('禁止自定义请求目标、方法或请求头。')
  }
  const { transport = sendOnce, clock = systemClock } = options
  const schedule = options.clock ? scheduler(clock) : sharedSchedule
  let stopped: UtmError | undefined
  let writeBlocked: UtmError | undefined
  let needsLookup: string | undefined

  async function request(url: string, body?: string, creating?: string) {
    const write = creating !== undefined
    if (stopped) throw stopped
    if (write && writeBlocked) throw writeBlocked
    if (write && needsLookup) throw new UtmError('写入受限，请先用 GET 重新核对。')
    const controller = new AbortController()
    const { signal } = controller
    let response: Response | undefined

    async function send() {
      if (process.env.NODE_DEBUG || process.env.NODE_DEBUG_NATIVE) {
        throw new UtmError('请关闭 Node 调试日志后重试。')
      }
      const headers = { Authorization: 'Bearer ' + key }
      response = await transport(url, body
        ? { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body, signal }
        : { method: 'GET', headers, signal })
      const { status, redirected } = response
      if (redirected || (response.url && response.url !== url) || (status >= 300 && status < 400)) {
        throw new UtmError('拒绝重定向或非受信任的响应地址，请核对集成接口。', status)
      }
      if (status !== 200) {
        throw httpError(status, write, retryDelay(response.headers.get('retry-after'), clock.now()))
      }
      return readJson(response, write)
    }

    let timer: NodeJS.Timeout | undefined
    try {
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new UtmError(write ? '写入超时，请先回查，勿重发。' : '读取超时，请检查网络后重试。'))
          controller.abort()
        }, timeout)
      })
      return await Promise.race([send(), deadline])
    } catch (error) {
      if (!(error instanceof UtmError)) {
        throw new UtmError(write ? '连接中断，写入结果待核对，请先回查，勿重发。' : '连接失败，请检查网络后重试。')
      }
      if (error.status === 401 || error.status === 403) stopped = error
      if (error.status === 400 || error.status === 404) writeBlocked = error
      if (write && error.status === 429) needsLookup = creating
      throw error
    } finally {
      clearTimeout(timer)
      controller.abort()
      if (response?.body && !response.body.locked) void response.body.cancel().catch(() => {})
    }
  }

  return {
    async listByKeyword(code: string, { retry429 = true } = {}) {
      checkCode(code)
      const url = new URL(root)
      url.searchParams.set('keyword', code)
      return schedule('read', retry429, async () => {
        const { items } = await request(url.href)
        const results = exactItems(items, code)
        if (needsLookup === code) needsLookup = undefined
        return results
      })
    },
    async createCode(input: Creation) {
      const { code, notes } = input
      checkCode(code)
      if (typeof notes !== 'string' || !/^hello-ai\/v1\/BV[0-9A-Za-z]{10}$/.test(notes) ||
          Object.keys(input).some(k => !['code', ...fields, 'notes'].includes(k))) {
        throw new UtmError('请检查创建字段及视频备注。')
      }
      const body = JSON.stringify({ code, ...attribution(input), notes })
      return schedule('write', false, async () => {
        const json = await request(root, body, code)
        if (json.success !== true || json.code !== code) throw invalid(true)
        return { success: true, code }
      })
    },
    async resolveCode(code: string, expected: Attribution) {
      checkCode(code)
      const target = attribution(expected)
      return schedule('read', true, async () => {
        const { matched, normalized, attribution: actual } = await request(
          root + '/resolve', JSON.stringify({ code })
        )
        if (matched !== true || normalized !== code || !object(actual) ||
            actual.utm_medium === 'unmapped_code' || fields.some(k => actual[k] !== target[k])) {
          throw new UtmError('解析未命中或与预期不符，请回查精确记录及启用状态。', 200)
        }
        return { matched: true, normalized: code, attribution: target }
      })
    }
  }
}
