import DefaultTheme from 'vitepress/theme'
import './custom.css'
import type { Theme } from 'vitepress'
import 'viewerjs/dist/viewer.min.css';
import imageViewer from 'vitepress-plugin-image-viewer';
import vImageViewer from 'vitepress-plugin-image-viewer/lib/vImageViewer.vue';
import { useRoute } from 'vitepress';
import { h, onMounted, onUnmounted, watch } from 'vue'
import { mountAnalytics } from '../analytics/client'
import CourseVideos from './CourseVideos.vue'

export default {
    extends: DefaultTheme,
    Layout: () => h(DefaultTheme.Layout, null, {
        'doc-before': () => h(CourseVideos)
    }),
    enhanceApp({ app }) {
        // 注册全局组件（可选）
        app.component('vImageViewer', vImageViewer);
    },
    setup() {
        const route = useRoute();
        // 启用插件
        imageViewer(route);

        let dispose: (() => void) | undefined
        onMounted(() => {
            const tracker = mountAnalytics()
            if (!tracker) return
            const stop = watch([() => route.path, () => tracker.watchQuery && route.query],
                ([path]) => tracker.visit(path), { immediate: true, flush: 'post' })
            dispose = () => {
                stop()
                tracker.dispose()
            }
        })
        onUnmounted(() => dispose?.())
    }
} satisfies Theme
