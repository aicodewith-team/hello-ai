---
# https://vitepress.dev/reference/default-theme-home-page
layout: home

hero:
  name: "AICodeWith开源教程"
  text: "AI前沿知识开源教程"
  tagline: 开始学起来吧~
  image:
    src: /learning.GIF
    alt: AICodeWith开源教程

features:
  - title: 💥 前沿
    details: 紧跟技术发展输出最前沿的知识
  - title: 🎁 免费
    details: 无任何形式的收费
  - title: 🌐 开源
    details: 教程和代码源文件全部托管在GitHub
---

<script setup>
import { withBase } from 'vitepress'
</script>

<section class="acw-practice" aria-labelledby="acw-practice-title">
  <div class="acw-practice-heading">
    <h2 id="acw-practice-title">从学习到实战</h2>
    <a class="acw-learn-button" :href="withBase('/chapter1/')">开始学习 <span aria-hidden="true">→</span></a>
  </div>
  <p class="acw-practice-subtitle">跟着 AICodeWith，用 AI 完成你的第一个作品</p>
  <p class="acw-practice-description">一个账号接入 Claude、GPT、Gemini 等模型，跟着教程直接动手实践。</p>

  <div class="acw-practice-grid">
    <a class="acw-practice-card" href="https://docs.aicodewith.ai/zh/docs/WorkBuddy-AI" target="_blank" rel="noopener noreferrer">
      <svg class="acw-practice-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M2 21h20M9 17l-1 4M15 17l1 4"/></svg>
      <div class="acw-practice-card-body">
        <h3>AI 办公</h3>
        <p>写文档、做 PPT、分析表格</p>
        <span class="acw-practice-link">查看工具配置 →</span>
      </div>
    </a>
    <a class="acw-practice-card" href="https://docs.aicodewith.ai/zh/docs" target="_blank" rel="noopener noreferrer">
      <svg class="acw-practice-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m8 6-6 6 6 6m8-12 6 6-6 6M14 4l-4 16"/></svg>
      <div class="acw-practice-card-body">
        <h3>AI 编程</h3>
        <p>使用 Codex、Claude Code 开发应用</p>
        <span class="acw-practice-link">查看安装教程 →</span>
      </div>
    </a>
    <a class="acw-practice-card" href="https://aicodewith.ai/zh/ai-image" target="_blank" rel="noopener noreferrer">
      <svg class="acw-practice-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m3 17 5-5 4 4 4-6 5 7"/></svg>
      <div class="acw-practice-card-body">
        <h3>AI 创作</h3>
        <p>生成图片、制作视频</p>
        <span class="acw-practice-link">进入创作平台 →</span>
      </div>
    </a>
  </div>

  <div class="acw-practice-actions">
    <a class="acw-experience-button" href="https://aicodewith.ai/zh" target="_blank" rel="noopener noreferrer">立即体验 AICodeWith</a>
    <a class="acw-pricing-button" href="https://aicodewith.ai/zh/models" target="_blank" rel="noopener noreferrer">查看模型与价格</a>
  </div>
  <p class="acw-practice-note">课程免费学习，模型服务按实际用量计费。</p>
</section>

<style scoped>
.acw-practice {
  max-width: 1152px;
  margin: 0 auto;
  padding: 48px 0 16px;
  text-align: center;
  color: var(--vp-c-text-1);
}
.acw-practice-heading {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  gap: 20px;
}
.acw-practice-heading h2 {
  grid-column: 2;
  margin: 0;
  padding: 0;
  border: 0;
  font-size: clamp(26px, 3vw, 36px);
  font-weight: 700;
  letter-spacing: -0.02em;
  line-height: 1.25;
}
.acw-learn-button {
  grid-column: 3;
  justify-self: end;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 13px 25px;
  border-radius: 12px;
  background: var(--vp-button-brand-bg);
  color: var(--vp-button-brand-text);
  font-size: 17px;
  font-weight: 700;
  white-space: nowrap;
  text-decoration: none;
  transition: background-color .18s ease, box-shadow .18s ease;
}
.acw-learn-button:hover {
  background: var(--vp-button-brand-hover-bg);
  color: var(--vp-button-brand-hover-text);
  text-decoration: none;
}
.acw-practice-subtitle {
  margin: 14px 0 6px;
  font-size: clamp(17px, 2vw, 22px);
  line-height: 1.5;
  font-weight: 600;
  color: var(--vp-c-text-1);
}
.acw-practice-description {
  margin: 0;
  font-size: 15px;
  line-height: 1.7;
  color: var(--vp-c-text-2);
}
.acw-practice-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 18px;
  margin: 28px 0;
}
.acw-practice-card {
  display: flex;
  align-items: flex-start;
  gap: 15px;
  padding: 22px 24px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 14px;
  background: var(--vp-c-bg-soft);
  color: var(--vp-c-text-1);
  text-align: left;
  text-decoration: none;
  transition: border-color .18s ease, background-color .18s ease, transform .18s ease;
}
.acw-practice-card:hover {
  color: var(--vp-c-text-1);
  border-color: var(--vp-c-brand-1);
  text-decoration: none;
  transform: translateY(-2px);
}
.acw-practice-icon {
  width: 30px;
  height: 30px;
  color: var(--vp-c-brand-1);
  flex-shrink: 0;
  margin-top: 2px;
}
.acw-practice-card-body { min-width: 0; }
.acw-practice-card h3 {
  margin: 0;
  font-weight: 650;
  font-size: 18px;
  line-height: 1.4;
}
.acw-practice-card p {
  margin: 7px 0 12px;
  color: var(--vp-c-text-2);
  font-size: 14px;
  line-height: 1.6;
}
.acw-practice-link {
  color: var(--vp-c-brand-1);
  font-weight: 600;
  font-size: 14px;
}
.acw-practice-actions {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 14px;
  flex-wrap: wrap;
}
.acw-experience-button, .acw-pricing-button {
  padding: 10px 24px;
  border-radius: 12px;
  font-size: 15px;
  font-weight: 600;
  text-decoration: none;
  border: 1px solid var(--vp-c-brand-1);
  transition: background-color .18s ease;
}
.acw-experience-button {
  color: var(--vp-button-brand-text);
  background: var(--vp-button-brand-bg);
}
.acw-experience-button:hover {
  color: var(--vp-button-brand-hover-text);
  background: var(--vp-button-brand-hover-bg);
  text-decoration: none;
}
.acw-pricing-button {
  color: var(--vp-c-brand-1);
  background: transparent;
}
.acw-pricing-button:hover {
  background: var(--vp-c-brand-soft);
  text-decoration: none;
}
.acw-practice a:focus-visible {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: 4px;
}
.acw-practice-note {
  margin: 14px 0 0;
  color: var(--vp-c-text-3);
  font-size: 12px;
  line-height: 1.6;
}
@media (max-width: 900px) {
  .acw-practice-card { padding: 18px 16px; gap: 10px; }
  .acw-practice-icon { width: 26px; height: 26px; }
}
@media (max-width: 700px) {
  .acw-practice { padding-top: 32px; }
  .acw-practice-heading { display: flex; justify-content: space-between; gap: 12px; }
  .acw-practice-heading h2 { font-size: 25px; text-align: left; }
  .acw-learn-button { font-size: 15px; padding: 10px 15px; border-radius: 9px; }
  .acw-practice-grid { grid-template-columns: 1fr; gap: 12px; margin: 22px 0; }
  .acw-practice-actions { gap: 10px; }
  .acw-experience-button, .acw-pricing-button { padding: 10px 16px; }
}
@media (prefers-reduced-motion: reduce) {
  .acw-practice-card { transition: none; }
  .acw-practice-card:hover { transform: none; }
}
</style>
