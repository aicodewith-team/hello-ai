import { credentials, CredentialError } from './credentials.mts'
import { createUtmClient, UtmError } from './utm-client.mts'

export async function runAuth(
  args: string[], store = credentials(), client = createUtmClient, print = console.log
) {
  try {
    if (args.length === 1) {
      switch (args[0]) {
        case 'set':
          await store.set()
          print('已保存到本机 macOS 钥匙串。')
          return 0
        case 'clear':
          print(await store.clear() ? '已清除本机保存项，网站权限不变。' : '本机没有保存项。')
          return 0
        case 'check':
          await client(await store.read()).listByKeyword('helloaiauthcheck', { retry429: false })
          print('HTTP 200，结构有效，短码列表可读。')
          return 0
      }
    }
    print('仅支持 set、clear 或 check，不接受其他命令参数。')
  } catch (error) {
    if (error instanceof UtmError) {
      const status = error.status ? 'HTTP ' + error.status : '未取得有效响应'
      print(status + (error.status === 200 ? '，结构无效。' : '，未通过结构检查。') + error.message)
    } else {
      print(error instanceof CredentialError ? error.message : '操作失败，请核对本机环境及权限。')
    }
  }
  return 1
}

if (import.meta.main) process.exitCode = await runAuth(process.argv.slice(2))
