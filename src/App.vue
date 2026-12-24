<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import MobileManifoldDoodle from './components/MobileManifoldDoodle.vue'
import SearchPage from './components/SearchPage.vue'
import SettingsSheet from './components/SettingsSheet.vue'
import RepoLinksSheet from './components/RepoLinksSheet.vue'
import ConfirmDialog from './components/ConfirmDialog.vue'
import { useAppearance } from './settings/appearance.ts'
import { materials } from './materials/index.ts'
import { registerAndroidBackHandler } from './core/platform.ts'

const { state: appearance } = useAppearance()
const settingsOpen = ref(false)
const settingsFocusAi = ref(false)
const reposOpen = ref(false)
const confirmClear = ref(false)
const toastText = ref('')
let toastTimer: ReturnType<typeof setTimeout> | undefined
let lastBackPress = 0
let removeBackListener: (() => void) | null = null

const doodlePaused = computed(() => settingsOpen.value || reposOpen.value || confirmClear.value)

const clearMessage = computed(() => {
  const total = materials.statusView.value.total.toLocaleString('en-US')
  return `会删除本机缓存的 ${total} 条资料目录，清空后需要重新同步才能搜索。`
})

function openSettings(focusAi = false) {
  settingsFocusAi.value = focusAi
  settingsOpen.value = true
}

function closeSettings() {
  settingsOpen.value = false
  settingsFocusAi.value = false
}

function notify(text: string) {
  toastText.value = text
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toastText.value = '' }, 2400)
}

async function doClear() {
  confirmClear.value = false
  const message = await materials.clearIndex()
  notify(message || '已清空本地资料索引')
}

onMounted(() => {
  removeBackListener = registerAndroidBackHandler(() => {
    if (confirmClear.value) { confirmClear.value = false; return true }
    if (reposOpen.value) { reposOpen.value = false; return true }
    if (settingsOpen.value) { closeSettings(); return true }
    if (materials.state.search.selectedSite) { materials.selectSite(null); return true }
    if (materials.state.search.submitted || materials.state.draft) { materials.clearQuery(); return true }
    const now = Date.now()
    if (now - lastBackPress < 2000) return false
    lastBackPress = now
    notify('再按一次退出阅迁星穹')
    return true
  })
})

onBeforeUnmount(() => {
  clearTimeout(toastTimer)
  removeBackListener?.()
  materials.dispose()
})
</script>

<template>
  <MobileManifoldDoodle v-if="appearance.manifoldShow" :shapes="appearance.manifoldShapes" :paused="doodlePaused" />

  <SearchPage @open-settings="openSettings(false)" @open-ai-settings="openSettings(true)"
              @open-repos="reposOpen = true" @notify="notify" />

  <SettingsSheet v-if="settingsOpen" :focus-ai="settingsFocusAi" @close="closeSettings"
                 @request-clear="confirmClear = true" @notify="notify" />

  <RepoLinksSheet v-if="reposOpen" @close="reposOpen = false" @notify="notify" />

  <ConfirmDialog v-if="confirmClear" title="清空本地资料索引？" :message="clearMessage"
                 confirm-label="清空索引" danger @confirm="doClear" @cancel="confirmClear = false" />

  <Transition name="toast">
    <div v-if="toastText" class="mobile-toast" role="status" aria-live="polite">{{ toastText }}</div>
  </Transition>
</template>
