import type { Campaign } from './campaign'

export const SITE = 'hello.aicodewith.ai'

export function pageInfo(path: string) {
  const clean = path.replace(/index\.html$/, '')
  if (clean === '/') return { page_path: '/', surface: 'hello_home' }
  if (/^\/courses\/?$/.test(clean)) return { page_path: '/courses/', surface: 'hello_catalog' }
  const lesson = /^\/courses\/(0[1-9]|[1-3]\d|4[0-8])\/?$/.exec(clean)?.[1]
  if (lesson) return { page_path: '/courses/' + lesson + '/', lesson_id: lesson, surface: 'hello_course' }
}

const mainLinks = new Map([
  ['/zh', 'open_home'], ['/zh/models', 'open_models'], ['/zh/contact', 'open_contact'],
  ['/zh/dashboard/api-keys', 'open_api_keys'], ['/zh/dashboard/usage-records', 'open_usage'],
  ['/zh/ai-image', 'open_image'], ['/zh/ai-video', 'open_video'],
  ['/zh/integrations/workbuddy', 'open_integration']
])

// Never pass text, query strings, download names or raw destinations to the SDK.
export function linkAction(url: URL, start: boolean, sourcePath?: string): Record<string, string> | undefined {
  if (url.protocol !== 'https:' || url.username || url.password) return
  const path = url.pathname.replace(/\/$/, '')
  switch (url.host) {
    case SITE: {
      if (path.startsWith('/course-assets/')) return { element: 'download_asset' }
      // Heading anchors resolve to this lesson too. Count only a different destination.
      const destination = pageInfo(url.pathname)
      if (!destination || destination.page_path === sourcePath) return
      const lesson = destination.lesson_id
      if (lesson) return { element: start ? 'start_learning' : 'open_lesson', target_lesson_id: lesson }
      if (destination.surface === 'hello_catalog') return { element: 'open_catalog' }
      break
    }
    case 'aicodewith.ai': {
      const element = mainLinks.get(path)
      if (element) return { element }
      break
    }
    case 'docs.aicodewith.ai':
      if (/^\/zh\/docs(\/|$)/.test(path)) return { element: 'open_setup_guide' }
      break
    case 'www.workbuddy.cn':
    case 'workbuddy.cn':
      return { element: 'open_tool_site' }
    case 'www.bilibili.com':
    case 'bilibili.com':
      return { element: 'open_bilibili' }
  }
}

export type TrackingEvent = {
  name: '$pageview' | 'page_left' | 'scroll_depth' | 'ui_clicked'
  properties: Record<string, string | number>
}

export function createTracker(
  emit: (event: TrackingEvent) => void,
  now = () => performance.now(),
  uuid: () => string = () => crypto.randomUUID(),
  campaign?: Campaign
) {
  let page: ReturnType<typeof pageInfo>
  let viewId: string
  let visibleSince: number | undefined
  let duration = 0
  let highest = 0

  function send(name: TrackingEvent['name'], extra: TrackingEvent['properties'] = {}) {
    if (!page) return
    const { page_path, lesson_id } = page
    emit({ name, properties: {
      site: 'hello_ai', environment: 'production', event_version: 1, locale: 'zh-CN',
      page_path, page_view_id: viewId, occurred_at: Date.now(),
      $host: SITE, $pathname: page_path, $current_url: 'https://' + SITE + page_path,
      ...(lesson_id && { lesson_id }), ...extra, ...campaign?.properties(name === 'page_left')
    } })
  }

  function visibility(visible: boolean) {
    if (!page) return
    if (visible && visibleSince === undefined) visibleSince = now()
    if (!visible && visibleSince !== undefined) {
      duration += now() - visibleSince
      visibleSince = undefined
    }
  }

  function leave() {
    if (!page) return
    visibility(false)
    send('page_left', { active_ms: Math.round(duration) })
    page = undefined
  }

  return {
    visibility, leave,
    visit(path: string, visible: boolean, search = '') {
      const next = pageInfo(path)
      const changed = page?.page_path !== next?.page_path
      if (changed) leave()
      campaign?.visit(search, changed)
      if (!changed || !next) return
      page = next
      viewId = uuid()
      duration = highest = 0
      visibility(visible)
      send('$pageview')
    },
    scroll(y: number, range: number) {
      if (!page || range <= 0 || visibleSince === undefined) return
      const percent = y >= range - 1 ? 100 : Math.floor(y / range * 4) * 25
      if (percent > highest) {
        highest = percent
        send('scroll_depth', { percent })
      }
    },
    click(target: Element) {
      if (!page) return
      const control = target.closest('a[href],button.copy')
      if (!control) return
      const action = control.matches('button.copy')
        ? { element: 'copy_code' }
        : linkAction(new URL(control.getAttribute('href')!, document.baseURI), control.matches('.acw-learn-button'), page.page_path)
      if (!action) return
      const location = control.closest('.VPSidebar') ? 'sidebar'
        : control.closest('.VPNav') ? 'nav'
        : page.surface === 'hello_home' ? 'hero'
        : page.surface === 'hello_catalog' ? 'catalog' : 'body'
      send('ui_clicked', { surface: page.surface, location, ...action })
    }
  }
}
