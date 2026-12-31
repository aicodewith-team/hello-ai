import { defineLoader } from 'vitepress'
import registry from '../../../content/videos.json'
import { coursePlayers } from '../../../scripts/video/registry.mts'

export declare const data: ReturnType<typeof coursePlayers>

export default defineLoader({
  load: () => coursePlayers(registry)
})
