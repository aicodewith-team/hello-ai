<script setup lang="ts">
import { useData } from 'vitepress'
import { computed } from 'vue'
import { data as videos } from './videos.data.mts'

const { page } = useData()
const players = computed(() => videos[page.value.relativePath] ?? [])

function videoTitle(index: number) {
  const number = players.value.length > 1 ? ' ' + (index + 1) : ''
  return page.value.title + ' · 课程视频' + number
}
</script>

<template>
  <figure
    v-for="(video, index) in players"
    :key="page.relativePath + video.player"
    class="course-video"
  >
    <iframe
      :src="video.player"
      :title="videoTitle(index)"
      loading="lazy"
      referrerpolicy="no-referrer"
      allowfullscreen
    ></iframe>
    <figcaption>
      <span>{{ videoTitle(index) }}</span>
      <a :href="video.original" target="_blank" rel="noopener noreferrer">
        在 B 站打开原视频 <span aria-hidden="true">↗</span>
      </a>
    </figcaption>
  </figure>
</template>

<style scoped>
.course-video {
  margin: 0 0 28px;
}

iframe {
  display: block;
  width: 100%;
  aspect-ratio: 16 / 9;
  border: 0;
  border-radius: 12px;
  background: var(--vp-c-bg-soft);
}

figcaption {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 4px 16px;
  margin-top: 8px;
  color: var(--vp-c-text-2);
  font-size: 14px;
}

a {
  color: var(--vp-c-brand-1);
  font-weight: 500;
  white-space: nowrap;
}

a:hover, a:focus-visible {
  text-decoration: underline;
}
</style>
