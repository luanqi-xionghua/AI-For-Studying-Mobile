<script setup lang="ts">
import { ref } from 'vue'
import AppIcon from './AppIcon.vue'
import { MOBILE_SCENES, useAppearance } from '../settings/appearance.ts'
import type { MobileStyle, ThemeMode } from '../settings/appearance.ts'
import { materials } from '../materials/index.ts'
import { relativeTime } from '../materials/types.ts'
import type { SyncMode } from '../materials/types.ts'
import { hapticLight } from '../core/platform.ts'

const emit = defineEmits<{
  close: []
  'request-clear': []
  notify: [text: string]
}>()

const { state: app, setStyle, setTheme, setManifoldShow, toggleShape, resetShapes } = useAppearance()
const status = materials.statusView
const syncState = materials.state.sync
const scenesOpen = ref(false)

function pickStyle(style: MobileStyle) {
  void hapticLight()
  setStyle(style)
}

function pickTheme(theme: ThemeMode) {
  void hapticLight()
  setTheme(theme)
}

async function pickSyncMode(mode: SyncMode) {
  void hapticLight()
  await materials.setSyncMode(mode)
  emit('notify', mode === 'snapshot' ? '已切换为「加速快照」同步' : '已切换为「直连原站」同步')
}

function syncNow() {
  void hapticLight()
  emit('close')
  void materials.startSync(status.value.syncMode)
}
</script>

<template>
  <div class="sheet-backdrop" @click.self="emit('close')">
    <section class="bottom-sheet" role="dialog" aria-modal="true" aria-label="外观与设置">
      <div class="sheet-handle" aria-hidden="true"></div>
      <header class="sheet-header">
        <h2>外观与设置</h2>
        <button type="button" class="icon-button" aria-label="关闭" @click="emit('close')">
          <AppIcon name="close" :size="18" />
        </button>
      </header>

      <div class="sheet-body">
        <section class="setting-block">
          <h3>界面风格</h3>
          <div class="seg-grid two">
            <button type="button" class="seg-btn" :class="{ active: app.style === 'warm' }" @click="pickStyle('warm')">
              <strong>暖色极简</strong>
              <span>羊皮纸、细线与衬线</span>
            </button>
            <button type="button" class="seg-btn" :class="{ active: app.style === 'sketch' }" @click="pickStyle('sketch')">
              <strong>铅笔草稿</strong>
              <span>方格纸、手绘框与手写</span>
            </button>
          </div>
        </section>

        <section class="setting-block">
          <h3>明暗主题</h3>
          <div class="seg-grid three">
            <button type="button" class="seg-pill" :class="{ active: app.theme === 'system' }" @click="pickTheme('system')">
              跟随系统
            </button>
            <button type="button" class="seg-pill" :class="{ active: app.theme === 'light' }" @click="pickTheme('light')">
              浅色
            </button>
            <button type="button" class="seg-pill" :class="{ active: app.theme === 'dark' }" @click="pickTheme('dark')">
              深色
            </button>
          </div>
        </section>

        <section class="setting-block">
          <div class="setting-row">
            <div>
              <h3>动态数学背景</h3>
              <p class="setting-sub">3D 流形、神经网络与公式旁注（切后台与打字时自动暂停省电）</p>
            </div>
            <label class="switch">
              <input type="checkbox" role="switch" :checked="app.manifoldShow"
                     @change="setManifoldShow(($event.target as HTMLInputElement).checked)" />
            </label>
          </div>
          <div v-if="app.manifoldShow" class="scenes-toggle-wrap">
            <button type="button" class="link-button" @click="scenesOpen = !scenesOpen">
              {{ scenesOpen ? '收起画面列表' : `选择轮换画面（已选 ${app.manifoldShapes.length} 项）` }}
            </button>
            <button v-if="scenesOpen" type="button" class="link-button" @click="resetShapes()">恢复默认</button>
          </div>
          <div v-if="app.manifoldShow && scenesOpen" class="scene-chips">
            <button v-for="scene in MOBILE_SCENES" :key="scene.id" type="button"
                    class="scene-chip" :class="{ active: app.manifoldShapes.includes(scene.id) }"
                    @click="toggleShape(scene.id)">
              {{ scene.name }}
            </button>
          </div>
        </section>

        <section class="setting-block">
          <h3>资料索引同步通道</h3>
          <div class="seg-grid two">
            <button type="button" class="seg-btn" :class="{ active: status.syncMode === 'snapshot' }"
                    @click="pickSyncMode('snapshot')">
              <strong>加速快照（推荐）</strong>
              <span>每日预构建，1 秒完成且不限流</span>
            </button>
            <button type="button" class="seg-btn" :class="{ active: status.syncMode === 'direct' }"
                    @click="pickSyncMode('direct')">
              <strong>直连原站</strong>
              <span>直接请求 GitHub 与破壁计划</span>
            </button>
          </div>

          <div v-if="status.sources.length" class="source-meta-list">
            <p v-for="src in status.sources" :key="src.key">
              <span>{{ src.label }}</span>
              <span>{{ src.count.toLocaleString('en-US') }} 条 · {{ relativeTime(src.syncedAt, Date.now()) }}</span>
            </p>
          </div>

          <div class="index-actions">
            <button type="button" class="primary-button" :disabled="syncState.running" @click="syncNow">
              <AppIcon name="reset" :size="15" />立即同步索引
            </button>
            <button type="button" class="head-button danger-outline"
                    :disabled="syncState.running || status.state === 'empty'"
                    @click="emit('close'); emit('request-clear')">
              <AppIcon name="trash" :size="15" />清空本地索引
            </button>
          </div>
          <p class="setting-sub">资料版权归原作者和原站点所有，本应用仅缓存公开目录并提供链接跳转。</p>
        </section>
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
  padding-bottom: calc(14px + var(--safe-bottom));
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

.sheet-header h2 { margin: 0; font-size: 16.5px; color: var(--ink); }

.sheet-body {
  overflow-y: auto;
  padding: 14px 18px 8px;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.setting-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.setting-block h3 {
  margin: 0;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--ink);
}

.setting-sub {
  margin: 2px 0 0;
  font-size: 12px;
  color: var(--muted);
  line-height: 1.5;
}

.setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.switch input {
  width: 20px;
  height: 20px;
  accent-color: var(--accent);
}

.seg-grid { display: grid; gap: 8px; }
.seg-grid.two { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.seg-grid.three { grid-template-columns: repeat(3, minmax(0, 1fr)); }

.seg-btn {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 10px 12px;
  border: 1px solid var(--hairline);
  border-radius: var(--r-control);
  background: var(--surface-2);
  color: var(--ink);
  text-align: left;
  cursor: pointer;
}

.seg-btn strong { font-size: 13.5px; }
.seg-btn span { font-size: 11.5px; color: var(--muted); line-height: 1.4; }
.seg-btn.active { border-color: var(--accent); background: var(--accent-soft); }

.seg-pill {
  min-height: 38px;
  border: 1px solid var(--hairline);
  border-radius: var(--r-control);
  background: var(--surface-2);
  color: var(--ink);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
}

.seg-pill.active {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 600;
}

.scenes-toggle-wrap {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.scene-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.scene-chip {
  min-height: 30px;
  padding: 0 10px;
  border: 1px solid var(--hairline);
  border-radius: var(--r-full);
  background: var(--surface-2);
  color: var(--secondary);
  font-size: 12px;
  cursor: pointer;
}

.scene-chip.active {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 600;
}

.source-meta-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 10px;
  border-radius: var(--r-md);
  background: var(--surface-2);
}

.source-meta-list p {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  margin: 0;
  font-size: 12px;
  color: var(--muted);
}

.index-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.index-actions > button { flex: 1; min-width: 120px; }
.danger-outline { color: var(--danger); border-color: var(--danger); }
</style>
