// Copied alongside the real client in the disposable site only. Pages has
// no production collector. Feed its route to the same tracker without the base.
import { mountAnalytics as mount } from './original.ts'

export function mountAnalytics() {
  let client = mount()
  if (!client) return
  function visit(path) {
    const base = import.meta.env.BASE_URL
    client.visit(base === '/' ? path : '/' + path.slice(base.length))
  }
  window.remountAnalytics = () => {
    client.dispose()
    client = mount()
    visit(location.pathname)
  }
  return { visit, watchQuery: client.watchQuery, dispose: () => client.dispose() }
}
