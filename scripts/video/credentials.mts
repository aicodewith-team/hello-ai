import { userInfo } from 'node:os'
import type { AsyncEntry } from '@napi-rs/keyring'

const service = 'ai.aicodewith.hello.utm-short-codes'
type Entry = Pick<AsyncEntry, 'getPassword' | 'setPassword' | 'deleteCredential'>

export class CredentialError extends Error {}

export function validateKey(key: string) {
  if (typeof key !== 'string' || !/^(?:sk_acw_|sk-acw-)[!-~]+$/.test(key)) {
    throw new CredentialError('网站 API Key 格式无效，请检查前缀及内容，勿包含空白或控制字符。')
  }
  return key
}

async function openKeychain(): Promise<Entry> {
  if (process.platform !== 'darwin' || process.env.NAPI_RS_NATIVE_LIBRARY_PATH) {
    throw new CredentialError('需要本机 macOS 钥匙串。')
  }
  const { AsyncEntry } = await import('@napi-rs/keyring')
  return new AsyncEntry(service, userInfo().username)
}

// Raw TTY only. No shell, readline history, argv, redirection or temporary file.
export async function hiddenKey(input = process.stdin, output = process.stderr) {
  if (process.env.NODE_DEBUG || process.env.NODE_DEBUG_NATIVE) {
    throw new CredentialError('请关闭 Node 调试日志后重试。')
  }
  if (!input.isTTY || !output.isTTY) {
    throw new CredentialError('缺少网站 API Key。请在本机终端设置或由受信进程临时注入 ACW_UTM_API_KEY。')
  }
  const wasRaw = input.isRaw
  let value = ''
  try {
    input.setRawMode(true)
    output.write('请输入网站 API Key（不回显，回车确认）')
    for await (const chunk of input.iterator({ destroyOnReturn: false })) {
      const text = chunk.toString('utf8')
      for (let i = 0; i < text.length; i++) {
        const char = text[i]
        if (char === '\r' || char === '\n') {
          if (!/^(?:\r\n?|\n)$/.test(text.slice(i))) throw new CredentialError('请只输入一行。')
          return value
        }
        if (char === '\x03' || char === '\x04') throw new CredentialError('已取消输入。')
        if (char === '\x7f' || char === '\b') value = value.slice(0, -1)
        else value += char
      }
    }
    throw new CredentialError('输入中断，请重试。')
  } finally {
    input.pause()
    input.setRawMode(wasRaw)
    output.write('\n')
  }
}

export function credentials({
  env = process.env, open = openKeychain, prompt = hiddenKey
} = {}) {
  async function ask() {
    try {
      return validateKey(await prompt())
    } catch (error) {
      if (error instanceof CredentialError) throw error
      throw new CredentialError('无法安全读取输入，请检查本机终端。')
    }
  }

  return {
    async read() {
      const injected = env.ACW_UTM_API_KEY
      if (injected !== undefined) return validateKey(injected)
      let saved
      try {
        saved = await (await open()).getPassword()
      } catch {
        // A locked or unavailable Keychain only permits an in-process prompt.
      }
      return saved == null ? ask() : validateKey(saved)
    },
    async set() {
      const key = await ask()
      try {
        await (await open()).setPassword(key)
      } catch {
        throw new CredentialError('无法保存到 macOS 钥匙串。请检查权限，或在鉴权时临时注入 ACW_UTM_API_KEY。')
      }
    },
    async clear() {
      try {
        return await (await open()).deleteCredential()
      } catch {
        throw new CredentialError('无法确认本机保存项已清除，请检查 macOS 钥匙串及权限。')
      }
    }
  }
}
