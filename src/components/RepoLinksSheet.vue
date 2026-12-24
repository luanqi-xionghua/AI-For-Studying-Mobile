<script setup lang="ts">
import AppIcon from './AppIcon.vue'
import { copyText, hapticLight, openExternalUrl } from '../core/platform.ts'
import { friendlyMaterialError } from '../materials/types.ts'

const emit = defineEmits<{
  close: []
  notify: [text: string]
}>()

const REPOS = [
  {
    key: 'desktop',
    title: '电脑版（Windows 桌面端）',
    badge: '桌面全功能版',
    repoUrl: 'https://github.com/luanqi-xionghua/AI-For-Studying',
    shortUrl: 'github.com/luanqi-xionghua/AI-For-Studying',
    releaseUrl: 'https://github.com/luanqi-xionghua/AI-For-Studying/releases/latest',
  },
  {
    key: 'mobile',
    title: '手机版（Android 独立端）',
    badge: '当前应用',
    repoUrl: 'https://github.com/luanqi-xionghua/AI-For-Studying-Mobile',
    shortUrl: 'github.com/luanqi-xionghua/AI-For-Studying-Mobile',
    releaseUrl: 'https://github.com/luanqi-xionghua/AI-For-Studying-Mobile/releases/latest',
  },
] as const

async function openUrl(url: string) {
  void hapticLight()
  try {
    await openExternalUrl(url)
  } catch (err) {
    emit('notify', friendlyMaterialError(err))
  }
}

async function copyUrl(url: string, label: string) {
  void hapticLight()
  const ok = await copyText(url)
  emit('notify', ok ? `已复制${label}地址` : '复制失败，请稍后重试')
}
</script>

<template>
  <div class="sheet-backdrop" @click.self="emit('close')">
    <section class="bottom-sheet" role="dialog" aria-modal="true" aria-label="项目 GitHub 地址">
      <div class="sheet-handle" aria-hidden="true"></div>
      <header class="sheet-header">
        <h2 class="repo-sheet-title"><AppIcon name="github" :size="18" />项目开源地址</h2>
        <button type="button" class="icon-button" aria-label="关闭" @click="emit('close')">
          <AppIcon name="close" :size="18" />
        </button>
      </header>

      <div class="sheet-body">
        <p class="repo-intro">阅迁星穹提供 Windows 桌面版与 Android 手机版，均开源托管于 GitHub，可在下方直接访问仓库或查看最新版安装包。</p>

        <article v-for="repo in REPOS" :key="repo.key" class="repo-card">
          <div class="repo-card-top">
            <h3>{{ repo.title }}</h3>
            <span class="repo-badge" :class="{ current: repo.key === 'mobile' }">{{ repo.badge }}</span>
          </div>
          <p class="repo-url">{{ repo.repoUrl }}</p>
          <div class="repo-actions">
            <button type="button" class="repo-btn primary" @click="openUrl(repo.repoUrl)">
              <AppIcon name="external" :size="14" />打开仓库
            </button>
            <button type="button" class="repo-btn" @click="openUrl(repo.releaseUrl)">
              <AppIcon name="download" :size="14" />最新版 Release
            </button>
            <button type="button" class="repo-btn" :aria-label="`复制${repo.title}地址`" @click="copyUrl(repo.repoUrl, repo.title)">
              <AppIcon name="copy" :size="14" />复制
            </button>
          </div>
        </article>
      </div>
    </section>
  </div>
</template>

<style scoped>
.sheet-backdrop {
  position: fixed;
  inset: 0;
  z-index: var(--z-sheet);
  display: flex;
  align-items: flex-end;
  justify-content: center;
  background: rgb(20 18 14 / .36);
}

.bottom-sheet {
  position: relative;
  width: 100%;
  max-width: 640px;
  max-height: 86dvh;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--hairline);
  border-bottom: 0;
  border-radius: 20px 20px 0 0;
  background: var(--panel);
  box-shadow: var(--shadow-3);
  padding-bottom: calc(16px + var(--safe-bottom));
  animation: sheet-up var(--dur-3) var(--ease-out) both;
}

@keyframes sheet-up {
  from { transform: translateY(36px); opacity: 0; }
  to { transform: none; opacity: 1; }
}

.sheet-handle {
  width: 36px;
  height: 4px;
  margin: 10px auto 2px;
  border-radius: var(--r-full);
  background: var(--line-strong);
  opacity: .5;
}

.sheet-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 12px 8px 18px;
  border-bottom: 1px solid var(--hairline);
}

.repo-sheet-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  font-size: 16.5px;
  color: var(--ink);
}

.sheet-body {
  overflow-y: auto;
  padding: 14px 18px 8px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.repo-intro {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--muted);
}

.repo-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 13px 14px;
  border: 1px solid var(--hairline);
  border-radius: var(--r-card);
  background: var(--surface-2);
}

.repo-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.repo-card h3 {
  margin: 0;
  font-size: 14.5px;
  font-weight: 600;
  color: var(--ink);
}

.repo-badge {
  flex: none;
  padding: 2px 8px;
  border-radius: var(--r-full);
  background: var(--fill-2);
  color: var(--secondary);
  font-size: 11px;
  font-weight: 600;
}

.repo-badge.current {
  background: var(--accent-soft);
  color: var(--accent);
}

.repo-url {
  margin: 0;
  font-family: var(--font-mono);
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--secondary);
  word-break: break-all;
}

.repo-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 2px;
}

.repo-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 36px;
  padding: 0 12px;
  border: 1px solid var(--hairline);
  border-radius: var(--r-control);
  background: var(--panel);
  color: var(--control-ink);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
}

.repo-btn.primary {
  border-color: var(--accent);
  color: var(--accent);
  font-weight: 600;
}

.repo-btn:active {
  background: var(--frost-hover);
  transform: scale(.97);
}
</style>
