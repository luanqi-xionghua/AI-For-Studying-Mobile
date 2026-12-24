<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import AppIcon from './AppIcon.vue'
import { MOBILE_SCENES, useAppearance } from '../settings/appearance.ts'
import type { MobileStyle, ThemeMode } from '../settings/appearance.ts'
import { materials } from '../materials/index.ts'
import { relativeTime } from '../materials/types.ts'
import type { SyncMode } from '../materials/types.ts'
import { hapticLight, postJson } from '../core/platform.ts'
import {
  EFFORT_LABELS, PROTOCOLS, PROVIDERS, effortOptionsFor,
  getProvider, protocolOf, recommendedEffortFor,
} from '../ai/providers.ts'
import {
  aiAvailability, loadMobileAiSettings, saveMobileAiSettings, validateAiBaseUrl,
} from '../ai/settings.ts'
import { testAiConnection } from '../ai/client.ts'

const props = withDefaults(defineProps<{ focusAi?: boolean }>(), { focusAi: false })

const emit = defineEmits<{
  close: []
  'request-clear': []
  notify: [text: string]
}>()

const { state: app, setStyle, setTheme, setManifoldShow, toggleShape, resetShapes } = useAppearance()
const status = materials.statusView
const syncState = materials.state.sync
const scenesOpen = ref(false)

// ---------------------------------------------------------------- AI 辅助精简单配置
const savedAi = ref(loadMobileAiSettings())
const aiForm = reactive({ ...savedAi.value })
const aiExpanded = ref(props.focusAi)
const showKey = ref(false)
const testing = ref(false)
const testResult = ref<{ ok: boolean; text: string } | null>(null)
const aiBlockEl = ref<HTMLElement | null>(null)
let testController: AbortController | null = null

const currentProvider = computed(() => getProvider(aiForm.provider))
const effortOptions = computed(() => effortOptionsFor(aiForm.provider, aiForm.model))
const savedAvailability = computed(() => aiAvailability(savedAi.value))
const aiEnabled = computed(() => materials.state.prefs.aiRerank)

const aiSummaryText = computed(() => {
  if (!savedAvailability.value.ok) return '尚未配置模型接口'
  const providerName = getProvider(savedAi.value.provider)?.name || savedAi.value.provider
  return `${providerName} · ${savedAi.value.model}`
})

onMounted(() => {
  if (props.focusAi) {
    aiExpanded.value = true
    void nextTick(() => {
      aiBlockEl.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  }
})

onBeforeUnmount(() => {
  testController?.abort()
  testController = null
})

function onToggleAi(checked: boolean) {
  void hapticLight()
  materials.setAiRerank(checked)
  if (checked && !savedAvailability.value.ok) {
    aiExpanded.value = true
  }
}

function onProviderChange() {
  const def = getProvider(aiForm.provider)
  if (!def) return
  aiForm.protocol = protocolOf(def.id, aiForm.protocol)
  if (!def.custom) {
    aiForm.baseUrl = def.baseUrl
    aiForm.model = def.defaultModel
    aiForm.effort = recommendedEffortFor(def.id, def.defaultModel)
  } else {
    aiForm.effort = ''
  }
  testResult.value = null
}

function pickModelChip(modelId: string) {
  void hapticLight()
  aiForm.model = modelId
  aiForm.effort = recommendedEffortFor(aiForm.provider, modelId)
  testResult.value = null
}

async function runAiTest() {
  if (testing.value) return
  void hapticLight()
  const urlCheck = validateAiBaseUrl(aiForm.baseUrl)
  if (!urlCheck.ok) {
    testResult.value = { ok: false, text: urlCheck.error }
    return
  }
  if (!aiForm.model.trim()) {
    testResult.value = { ok: false, text: '请先填写或选择一个模型名称。' }
    return
  }
  if (!currentProvider.value?.custom && !aiForm.apiKey.trim()) {
    testResult.value = { ok: false, text: '请先填写 API Key。' }
    return
  }
  testController?.abort()
  const controller = new AbortController()
  testController = controller
  testing.value = true
  testResult.value = null
  try {
    const res = await testAiConnection({ ...aiForm }, postJson, controller.signal)
    if (controller.signal.aborted) return
    testResult.value = res.ok
      ? { ok: true, text: `连接成功（耗时 ${res.latencyMs} ms）` }
      : { ok: false, text: res.error }
  } finally {
    if (testController === controller) testController = null
    testing.value = false
  }
}

function saveAiConfig() {
  void hapticLight()
  const urlCheck = validateAiBaseUrl(aiForm.baseUrl)
  if (!urlCheck.ok) {
    testResult.value = { ok: false, text: urlCheck.error }
    return
  }
  if (!aiForm.model.trim()) {
    testResult.value = { ok: false, text: '请先填写或选择一个模型名称。' }
    return
  }
  if (!currentProvider.value?.custom && !aiForm.apiKey.trim()) {
    testResult.value = { ok: false, text: '请先填写 API Key。' }
    return
  }
  const saved = saveMobileAiSettings({ ...aiForm, baseUrl: urlCheck.url })
  savedAi.value = saved
  Object.assign(aiForm, saved)
  materials.clearRerankCache()
  if (!materials.state.prefs.aiRerank) {
    materials.setAiRerank(true)
  } else {
    materials.refreshRerankAvailability()
  }
  testResult.value = { ok: true, text: '配置已保存并生效' }
  emit('notify', '已保存 AI 辅助配置')
}

function clearAiKey() {
  void hapticLight()
  aiForm.apiKey = ''
  const saved = saveMobileAiSettings({ ...aiForm })
  savedAi.value = saved
  materials.clearRerankCache()
  materials.refreshRerankAvailability()
  testResult.value = null
  emit('notify', '已清空本机保存的 API Key')
}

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

        <section ref="aiBlockEl" class="setting-block">
          <div class="setting-row">
            <div>
              <h3>AI 辅助搜索与排序</h3>
              <p class="setting-sub">改写口语检索词，并在点开网站后按相关性重排前 12 条资料与写一句理由</p>
            </div>
            <label class="switch">
              <input type="checkbox" role="switch" :checked="aiEnabled"
                     @change="onToggleAi(($event.target as HTMLInputElement).checked)" />
            </label>
          </div>

          <div class="ai-summary-row">
            <span class="ai-summary-badge" :class="{ ready: savedAvailability.ok }">
              {{ aiSummaryText }}
            </span>
            <button type="button" class="link-button" @click="aiExpanded = !aiExpanded">
              {{ aiExpanded ? '收起模型配置' : (savedAvailability.ok ? '修改模型配置' : '配置模型') }}
            </button>
          </div>

          <div v-if="aiExpanded" class="ai-panel">
            <label class="ai-field">
              <span>服务商</span>
              <select v-model="aiForm.provider" @change="onProviderChange">
                <option v-for="p in PROVIDERS" :key="p.id" :value="p.id">{{ p.name }}</option>
              </select>
            </label>

            <label v-if="currentProvider?.custom" class="ai-field">
              <span>接口协议</span>
              <select v-model="aiForm.protocol">
                <option v-for="proto in PROTOCOLS" :key="proto.id" :value="proto.id">{{ proto.name }}</option>
              </select>
            </label>

            <label class="ai-field">
              <span>接口地址（HTTPS）</span>
              <input v-model="aiForm.baseUrl" type="url" inputmode="url"
                     placeholder="https://api.deepseek.com"
                     autocomplete="off" spellcheck="false" />
            </label>

            <label class="ai-field">
              <span>模型名称</span>
              <input v-model="aiForm.model" type="text"
                     placeholder="输入或点选下方模型 ID"
                     autocomplete="off" spellcheck="false" />
            </label>

            <div v-if="currentProvider?.models.length" class="model-chips">
              <button v-for="m in currentProvider.models" :key="m.id" type="button"
                      class="scene-chip" :class="{ active: aiForm.model === m.id }"
                      @click="pickModelChip(m.id)">
                {{ m.name }}
              </button>
            </div>

            <label v-if="effortOptions.length" class="ai-field">
              <span>思考强度</span>
              <select v-model="aiForm.effort">
                <option value="">{{ EFFORT_LABELS[''] }}</option>
                <option v-for="e in effortOptions" :key="e" :value="e">{{ EFFORT_LABELS[e] || e }}</option>
              </select>
            </label>

            <div class="ai-field">
              <div class="ai-field-head">
                <span>API Key{{ currentProvider?.custom ? '（可选）' : '' }}</span>
                <button v-if="savedAi.apiKey" type="button" class="link-button danger-link" @click="clearAiKey">
                  清空密钥
                </button>
              </div>
              <div class="key-input-wrap">
                <input v-model="aiForm.apiKey" :type="showKey ? 'text' : 'password'"
                       placeholder="sk-..." autocomplete="off" spellcheck="false" />
                <button type="button" class="key-eye" :aria-label="showKey ? '隐藏密钥' : '显示密钥'"
                        @click="showKey = !showKey">
                  <AppIcon :name="showKey ? 'eyeOff' : 'eye'" :size="16" />
                </button>
              </div>
              <p class="setting-sub">密钥仅保存在本机应用私有存储，只发送到你填写的 HTTPS 模型接口。</p>
            </div>

            <p v-if="testResult" class="ai-test-msg" :class="{ ok: testResult.ok, err: !testResult.ok }" role="status">
              {{ testResult.text }}
            </p>

            <div class="index-actions">
              <button type="button" class="head-button" :disabled="testing" @click="runAiTest">
                {{ testing ? '测试中…' : '测试连接' }}
              </button>
              <button type="button" class="primary-button" :disabled="testing" @click="saveAiConfig">
                保存配置
              </button>
            </div>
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

.scene-chips, .model-chips {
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

.ai-summary-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border-radius: var(--r-md);
  background: var(--surface-2);
}

.ai-summary-badge {
  font-size: 12px;
  color: var(--muted);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-summary-badge.ready {
  color: var(--ink);
  font-weight: 500;
}

.ai-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  border: 1px solid var(--hairline);
  border-radius: var(--r-card);
  background: var(--surface-2);
}

.ai-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.ai-field > span,
.ai-field-head > span {
  font-size: 12px;
  font-weight: 600;
  color: var(--secondary);
}

.ai-field-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.ai-field input,
.ai-field select {
  width: 100%;
  min-height: 38px;
  padding: 6px 10px;
  border: 1px solid var(--hairline);
  border-radius: var(--r-sm);
  background: var(--panel);
  color: var(--ink);
  font-size: 13.5px;
  outline: none;
}

.ai-field input:focus,
.ai-field select:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent-ring);
}

.ai-field select option {
  background: var(--panel);
  color: var(--ink);
}

.key-input-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
}

.key-input-wrap input {
  flex: 1;
  min-width: 0;
  font-family: var(--font-mono);
  font-size: 12.5px;
}

.key-eye {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  border: 1px solid var(--hairline);
  border-radius: var(--r-sm);
  background: var(--panel);
  color: var(--secondary);
  cursor: pointer;
}

.danger-link {
  color: var(--danger);
  font-size: 12px;
}

.ai-test-msg {
  margin: 0;
  padding: 7px 10px;
  border-radius: var(--r-sm);
  font-size: 12px;
  line-height: 1.5;
}

.ai-test-msg.ok {
  background: rgb(47 122 91 / .12);
  color: var(--success);
}

.ai-test-msg.err {
  background: var(--danger-soft);
  color: var(--danger);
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
