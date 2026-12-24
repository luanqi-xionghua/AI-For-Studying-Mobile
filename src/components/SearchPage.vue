<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import AppIcon from './AppIcon.vue'
import ResultRow from './ResultRow.vue'
import { materials } from '../materials/index.ts'
import { SITE_META, relativeTime } from '../materials/types.ts'
import type { MaterialLink, MaterialSiteBucket, SiteKey } from '../materials/types.ts'
import { copyText, hapticLight } from '../core/platform.ts'
import { aiAvailability, loadMobileAiSettings } from '../ai/settings.ts'

const emit = defineEmits<{
  'open-settings': []
  'open-ai-settings': []
  'open-repos': []
  notify: [text: string]
}>()

const EXAMPLES = ['计算机网络 期末试卷', '线代 课后答案', '高等数学', '概率论 笔记', '史纲']

const input = ref<HTMLInputElement | null>(null)
const state = materials.state
const view = materials.view
const status = materials.statusView
const banner = materials.banner
const siteBuckets = materials.siteBuckets
const activeSite = materials.activeSite

onMounted(() => { void materials.init() })

const withinMinute = computed(() => {
  const synced = status.value.syncedAt
  return Boolean(synced) && Date.now() - synced < 60_000
})

const syncDisabled = computed(() => state.sync.running || withinMinute.value)

const statusLine = computed(() => {
  const cur = status.value
  if (cur.state !== 'ready') return '尚未同步资料索引'
  if (state.sync.running) return '正在同步资料索引…'
  const total = cur.total.toLocaleString('en-US')
  return `共 ${total} 条 · 更新于 ${relativeTime(cur.syncedAt, Date.now())}`
})

const activeCountLabel = computed(() => {
  const bucket = activeSite.value
  if (!bucket) return ''
  return bucket.total > bucket.results.length
    ? `共 ${bucket.total} 条，显示前 ${bucket.results.length} 条`
    : `共 ${bucket.total} 条`
})

const progressPercent = computed(() => {
  if (!state.sync.total) return 0
  return Math.min(100, Math.round((state.sync.done / state.sync.total) * 100))
})

const canCancel = computed(() => state.sync.running && !state.sync.cancelling && !state.sync.committing)

const cancelLabel = computed(() => {
  if (state.sync.committing) return '正在写入，马上完成'
  if (state.sync.cancelling) return '取消中…'
  return '取消'
})

const showSiteRerankBar = computed(() => {
  const bucket = activeSite.value
  if (!bucket || !state.prefs.aiRerank) return false
  const st = state.rerank.status
  if (st === 'unavailable') return true
  if (bucket.results.length < 3) return false
  return st === 'running' || st === 'done' || st === 'failed'
})

function shortSiteUrl(bucket: MaterialSiteBucket): string {
  return bucket.url.replace(/^https?:\/\//, '')
}

function isSiteUnsynced(siteKey: SiteKey): boolean {
  const sources = SITE_META[siteKey]?.sources ?? []
  const list = status.value.sources
  if (!sources.length || !list.length) return false
  return sources.every(key => {
    const found = list.find(item => item.key === key)
    return Boolean(found && !found.syncedAt && !found.count)
  })
}

function submit() {
  input.value?.blur()
  void materials.submit()
}

function runQuery(text: string) {
  state.draft = text
  input.value?.blur()
  void hapticLight()
  void materials.submit(text)
}

function onToggleSite(siteKey: SiteKey) {
  void hapticLight()
  materials.toggleSite(siteKey)
}

function toggleAi() {
  void hapticLight()
  const next = !state.prefs.aiRerank
  materials.setAiRerank(next)
  if (next && !aiAvailability(loadMobileAiSettings()).ok) {
    emit('notify', '尚未配置 AI 模型，请点击「去设置」完成配置')
  }
}

function openRepos() {
  void hapticLight()
  emit('open-repos')
}

async function openLink(link: MaterialLink) {
  void hapticLight()
  const message = await materials.open(link)
  if (message) emit('notify', message)
}

async function copyLink(url: string) {
  void hapticLight()
  const ok = await copyText(url)
  emit('notify', ok ? '已复制链接' : '复制失败，请稍后重试')
}

function triggerSync() {
  if (syncDisabled.value) {
    if (withinMinute.value) emit('notify', '刚刚更新过，请 1 分钟后再试')
    return
  }
  void hapticLight()
  void materials.startSync()
}

function fallbackDirectSync() {
  void hapticLight()
  void materials.startSync('direct')
}
</script>

<template>
  <main class="mobile-page" aria-label="资料检索">
    <header class="mobile-header">
      <div class="brand-row">
        <div class="brand-mark" aria-hidden="true">
          <svg width="20" height="20" viewBox="0 0 1024 1024">
            <path d="M220 418c118-52 214-44 278 22v372c-66-56-162-66-278-24z" fill="currentColor" />
            <path d="M804 418c-118-52-214-44-278 22v372c66-56 162-66 278-24z" fill="currentColor" fill-opacity=".62" />
            <path d="M512 150c11 92 41 122 133 133-92 11-122 41-133 133-11-92-41-122-133-133 92-11 122-41 133-133z" fill="currentColor" />
          </svg>
        </div>
        <div class="brand-text">
          <h1 class="brand-title">阅迁星穹</h1>
          <p class="brand-status" role="status">{{ statusLine }}</p>
        </div>
      </div>
      <div class="header-actions">
        <button type="button" class="icon-button" aria-label="项目 GitHub 地址" @click="openRepos">
          <AppIcon name="github" :size="18" />
        </button>
        <button type="button" class="icon-button" :disabled="state.sync.running"
                aria-label="更新资料索引" @click="triggerSync">
          <AppIcon name="reset" :size="18" :class="{ spinning: state.sync.running }" />
        </button>
        <button type="button" class="icon-button" aria-label="外观与设置" @click="emit('open-settings')">
          <AppIcon name="settings" :size="18" />
        </button>
      </div>
    </header>

    <div v-if="banner" class="mobile-banner" :class="banner.tone" :role="banner.tone === 'error' ? 'alert' : 'status'">
      <span class="banner-text">{{ banner.text }}</span>
      <div class="banner-actions">
        <button v-if="banner.kind === 'progress' && canCancel" type="button" class="banner-btn" @click="materials.cancelSync()">
          取消
        </button>
        <button v-if="banner.kind === 'stale' || banner.kind === 'failed' || banner.kind === 'partial'"
                type="button" class="banner-btn" @click="materials.startSync()">
          {{ banner.kind === 'stale' ? '更新索引' : '重试' }}
        </button>
        <button v-if="banner.canFallbackDirect" type="button" class="banner-btn" @click="fallbackDirectSync">
          直连原站
        </button>
        <button v-if="banner.kind !== 'progress'" type="button" class="banner-btn" @click="materials.dismissBanner()">
          知道了
        </button>
      </div>
    </div>

    <div class="search-sticky">
      <form class="materials-search" role="search" @submit.prevent="submit">
        <AppIcon name="search" :size="16" class="search-icon" />
        <input ref="input" v-model="state.draft" type="search" maxlength="100"
               placeholder="搜索课程或关键词，如：线代"
               aria-label="输入课程或关键词" enterkeyhint="search" autocomplete="off" />
        <button v-if="state.draft" type="button" class="search-clear" aria-label="清空" @click="materials.clearQuery()">
          <AppIcon name="close" :size="15" />
        </button>
        <button type="submit" class="primary-button search-submit" :disabled="!state.draft.trim()">搜索</button>
      </form>
      <p v-if="state.search.rewritten" class="materials-rewritten">
        已按「{{ state.search.rewritten }}」检索。
      </p>
    </div>

    <div class="mobile-body" aria-live="polite">
      <div v-if="view === 'loading'" class="state-box">
        <span class="spinner"></span>
        <p>正在读取资料索引…</p>
      </div>

      <section v-else-if="view === 'unsynced'" class="state-box page-card">
        <h2>先同步一次资料索引</h2>
        <p>只需拉取四个公开来源的文件目录（约 250 KB，不下载任何资料原文件），之后断网也能离线秒搜。</p>
        <ul class="source-list">
          <li>OpenISE</li>
          <li>SYSU-Exam</li>
          <li>破壁计划</li>
          <li>SYSU-DOCS</li>
        </ul>
        <button type="button" class="primary-button full-btn" @click="materials.startSync()">
          同步资料索引
        </button>
        <p class="muted-note">
          当前通道：{{ status.syncMode === 'snapshot' ? '加速快照（推荐）' : '直连原站' }}，可在右上角设置切换。
        </p>
      </section>

      <section v-else-if="view === 'first-sync'" class="state-box page-card">
        <h2>正在同步资料索引</h2>
        <progress :value="state.sync.done" :max="Math.max(state.sync.total, 1)"></progress>
        <p class="muted-note">{{ state.sync.message }}（{{ progressPercent }}%）</p>
        <button type="button" class="head-button" :disabled="!canCancel" @click="materials.cancelSync()">
          {{ cancelLabel }}
        </button>
      </section>

      <section v-else-if="view === 'first-sync-failed'" class="state-box page-card">
        <h2>同步没有完成</h2>
        <p class="warn-text" role="alert">{{ state.sync.error || state.statusError }}</p>
        <div class="fail-actions">
          <button type="button" class="primary-button" @click="materials.startSync()">重试</button>
          <button v-if="state.sync.failedMode === 'snapshot'" type="button" class="head-button" @click="fallbackDirectSync">
            改用直连原站
          </button>
        </div>
      </section>

      <section v-else-if="view === 'idle'" class="idle-box">
        <h2>想找什么资料？</h2>
        <p class="muted-note">输入课程名加上资料类型，结果会更准。</p>
        <div class="chips-wrap">
          <button v-for="example in EXAMPLES" :key="example" type="button" class="materials-chip" @click="runQuery(example)">
            {{ example }}
          </button>
        </div>
        <div v-if="state.prefs.recent.length" class="recent-section">
          <div class="recent-head">
            <span>最近搜索</span>
            <button type="button" class="link-button" @click="materials.forgetRecent()">清除</button>
          </div>
          <div class="chips-wrap">
            <button v-for="item in state.prefs.recent" :key="item" type="button" class="materials-chip" @click="runQuery(item)">
              {{ item }}
            </button>
          </div>
        </div>
      </section>

      <div v-else-if="view === 'searching'" class="state-box">
        <span class="spinner"></span>
        <p>{{ state.prefs.aiRerank ? '正在理解查询并检索…' : '正在搜索…' }}</p>
      </div>

      <section v-else-if="view === 'search-error'" class="state-box page-card">
        <p class="warn-text" role="alert">搜索失败：{{ state.search.error }}</p>
        <button type="button" class="head-button" @click="materials.submit(state.search.submitted)">重试</button>
      </section>

      <section v-else-if="view === 'no-result'" class="state-box page-card">
        <template v-if="state.search.result?.reason === 'empty-index'">
          <h2>还没有同步网络资料</h2>
          <p>先同步一次资料索引后再搜索「{{ state.search.submitted }}」吧。</p>
          <button type="button" class="primary-button" @click="materials.startSync()">同步资料索引</button>
        </template>
        <template v-else>
          <h2>没有找到足够相关的资料</h2>
          <p>「{{ state.search.submitted }}」在四个来源里没有可靠匹配，可以试试只写课程名，或换个简称（如线代、高数、计网、史纲）。</p>
          <button type="button" class="head-button" :disabled="syncDisabled" @click="triggerSync">更新索引</button>
        </template>
      </section>

      <template v-else-if="view === 'results'">
        <p v-if="state.search.result?.hints?.includes('intent-only')" class="muted-note hint-line">
          只写了资料类型，结果会混合各门课；加上课程名会更准。
        </p>

        <section class="sites-section">
          <header class="sites-head">
            <h2>网络资料网站<span>点击网址查看结果</span></h2>
            <div class="sites-controls">
              <button v-if="activeSite" type="button" class="link-button" @click="materials.selectSite(null)">
                收起结果
              </button>
              <button type="button" class="ai-toggle-pill" :class="{ on: state.prefs.aiRerank }"
                      role="switch" :aria-checked="state.prefs.aiRerank" aria-label="AI 辅助搜索与排序"
                      @click="toggleAi">
                <span class="pill-track" aria-hidden="true"><span class="pill-thumb"></span></span>
                <span>AI 辅助</span>
              </button>
            </div>
          </header>

          <div v-if="!activeSite && state.prefs.aiRerank && state.rerank.status === 'unavailable'" class="ai-setup-tip">
            <span>AI 辅助已开启，但尚未配置模型接口。</span>
            <button type="button" class="link-button" @click="emit('open-ai-settings')">去设置</button>
          </div>

          <div class="materials-site-grid" role="group" aria-label="资料来源网站">
            <button v-for="site in siteBuckets" :key="site.key" type="button"
                    class="materials-site-card"
                    :class="{ active: activeSite?.key === site.key, empty: site.total === 0 }"
                    :aria-pressed="activeSite?.key === site.key"
                    @click="onToggleSite(site.key)">
              <span class="site-card-top">
                <span class="site-card-name">{{ site.label }}</span>
                <span class="site-card-count" :class="{ zero: site.total === 0 }">
                  {{ site.total > 0 ? `${site.total} 条` : (isSiteUnsynced(site.key) ? '未同步' : '0 条') }}
                </span>
              </span>
              <span class="site-card-url">{{ shortSiteUrl(site) }}</span>
            </button>
          </div>
        </section>

        <section v-if="activeSite" class="site-results">
          <header class="site-results-head">
            <h2>{{ activeSite.label }}<span>{{ activeCountLabel }}</span></h2>
            <span class="site-results-url">{{ shortSiteUrl(activeSite) }}</span>
          </header>

          <div v-if="showSiteRerankBar" class="rerank-bar" :class="state.rerank.status" role="status">
            <template v-if="state.rerank.status === 'running'">
              <span class="mini-spinner" aria-hidden="true"></span>
              <span>AI 正在挑选最相关的几条…</span>
            </template>
            <template v-else-if="state.rerank.status === 'done'">
              <AppIcon name="sparkle" :size="13" />
              <span>已由 AI 按相关性排序{{ state.rerank.model ? `（${state.rerank.model}）` : '' }}</span>
            </template>
            <template v-else-if="state.rerank.status === 'failed'">
              <span>本次未完成 AI 排序，已按本地顺序显示</span>
            </template>
            <template v-else-if="state.rerank.status === 'unavailable'">
              <span>未配置 AI 模型，当前按本地顺序显示</span>
              <button type="button" class="link-button" @click="emit('open-ai-settings')">去设置</button>
            </template>
          </div>

          <ol v-if="activeSite.results.length" class="materials-list">
            <ResultRow v-for="hit in materials.displayed.value" :key="hit.id" :hit="hit"
                       :reason="state.rerank.reasons[hit.id] || ''"
                       @open="openLink" @copy="copyLink" />
          </ol>
          <div v-else class="site-empty">
            <template v-if="isSiteUnsynced(activeSite.key)">
              <p>「{{ activeSite.label }}」尚未同步到本机索引，更新索引后即可搜索。</p>
              <button type="button" class="head-button" :disabled="syncDisabled" @click="triggerSync">更新索引</button>
            </template>
            <p v-else>「{{ activeSite.label }}」下没有找到与「{{ state.search.submitted }}」足够相关的资料，可以切换上方其他网站看看。</p>
          </div>
        </section>
      </template>
    </div>
  </main>
</template>

<style scoped>
.mobile-page {
  position: relative;
  z-index: 1;
  width: 100%;
  max-width: 640px;
  min-height: 100dvh;
  margin: 0 auto;
  padding: calc(10px + var(--safe-top)) 14px calc(56px + var(--safe-bottom));
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.mobile-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 2px 2px 0;
}

.brand-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 1;
  min-width: 0;
}

.brand-mark {
  flex: none;
  width: 34px;
  height: 34px;
  border-radius: 9px;
  background: var(--ink);
  color: var(--canvas);
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.brand-text { min-width: 0; }

.brand-title {
  margin: 0;
  font-size: 18px;
  line-height: 1.2;
  color: var(--ink);
}

.brand-status {
  margin: 2px 0 0;
  font-size: 11.5px;
  color: var(--muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: none;
}

.spinning {
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

.mobile-banner {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--r-control);
  background: var(--frost);
  border: 1px solid var(--hairline);
}

.mobile-banner.warn { border-left: 3px solid var(--warning); }
.mobile-banner.error { border-left: 3px solid var(--danger); background: var(--danger-soft); }
.banner-text { font-size: 12.5px; line-height: 1.55; }
.banner-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.banner-btn {
  min-height: 30px;
  padding: 0 10px;
  border: 1px solid var(--hairline);
  border-radius: var(--r-sm);
  background: var(--panel);
  color: var(--control-ink);
  font-size: 12px;
  cursor: pointer;
}

.search-sticky {
  position: sticky;
  top: 0;
  z-index: var(--z-header);
  padding: 6px 0;
  background: linear-gradient(180deg, var(--canvas) 78%, transparent);
}

.materials-search {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 6px 5px 10px;
  border: 1px solid var(--hairline);
  border-radius: var(--r-control);
  background: var(--panel);
  color: var(--muted);
  box-shadow: var(--shadow-1);
}

.materials-search:focus-within {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-ring);
}

.search-icon {
  flex: none;
}

.materials-search input {
  flex: 1;
  min-width: 0;
  width: 100%;
  height: auto;
  min-height: 36px;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 0;
  outline: none;
  background: none;
  -webkit-appearance: none;
  appearance: none;
  color: var(--ink);
  -webkit-text-fill-color: var(--ink);
  caret-color: var(--accent);
  font-size: 14.5px;
  line-height: 1.4;
}

.materials-search input::placeholder {
  color: var(--muted);
  -webkit-text-fill-color: var(--muted);
  opacity: .82;
  font-size: 13.5px;
  text-overflow: ellipsis;
}

.materials-search input::-webkit-search-cancel-button,
.materials-search input::-webkit-search-decoration {
  -webkit-appearance: none;
  appearance: none;
}

.search-clear {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: var(--r-full);
  background: none;
  color: var(--muted);
  cursor: pointer;
}

.search-submit {
  min-height: 36px;
  padding: 0 12px;
  flex: none;
}

.materials-rewritten {
  margin: 6px 0 0;
  padding: 0 2px;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.45;
}

.mobile-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.state-box {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
  padding: 18px 4px;
  color: var(--secondary);
}

.state-box.page-card {
  padding: 18px;
  border: 1px solid var(--hairline);
  border-radius: var(--r-card);
  background: var(--frost);
}

.state-box h2, .idle-box h2 {
  margin: 0;
  font-size: 16px;
  color: var(--ink);
}

.state-box p { margin: 0; font-size: 13.5px; line-height: 1.65; }
.source-list { margin: 0; padding-left: 18px; color: var(--secondary); font-size: 13px; line-height: 1.85; }
.full-btn { width: 100%; }
.fail-actions { display: flex; gap: 10px; flex-wrap: wrap; }
.warn-text { color: var(--danger); }
.muted-note { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.5; }
.hint-line { margin: -4px 0 0; }
progress { width: 100%; height: 6px; accent-color: var(--accent); }

.idle-box {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 6px 2px;
}

.chips-wrap {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.materials-chip {
  min-height: 34px;
  padding: 0 12px;
  border: 1px solid var(--hairline);
  border-radius: var(--r-full);
  background: var(--frost);
  color: var(--control-ink);
  font-size: 13px;
  cursor: pointer;
}

.materials-chip:active { background: var(--frost-hover); transform: scale(.97); }

.recent-section {
  margin-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.recent-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: var(--muted);
  font-size: 12.5px;
}

.sites-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.sites-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.sites-head h2 {
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin: 0;
  font-size: 14.5px;
  color: var(--ink);
}

.sites-head h2 span {
  font-family: var(--font);
  font-size: 11.5px;
  font-weight: 400;
  color: var(--muted);
}

.sites-controls {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: none;
}

.ai-toggle-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px 4px 6px;
  border: 1px solid var(--hairline);
  border-radius: var(--r-full);
  background: var(--frost);
  color: var(--secondary);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.ai-toggle-pill.on {
  border-color: var(--accent);
  color: var(--accent);
}

.pill-track {
  position: relative;
  display: inline-block;
  width: 26px;
  height: 15px;
  border-radius: var(--r-full);
  background: var(--line-strong);
  transition: background-color var(--dur-1) ease;
}

.ai-toggle-pill.on .pill-track {
  background: var(--accent);
}

.pill-thumb {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 11px;
  height: 11px;
  border-radius: 50%;
  background: var(--panel);
  transition: transform var(--dur-1) ease;
}

.ai-toggle-pill.on .pill-thumb {
  transform: translateX(11px);
}

.ai-setup-tip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 10px;
  border: 1px solid var(--hairline);
  border-radius: var(--r-md);
  background: var(--frost);
  color: var(--muted);
  font-size: 12px;
}

.materials-site-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.materials-site-card {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 5px;
  min-height: 68px;
  padding: 11px 12px;
  border: 1px solid var(--hairline);
  border-radius: var(--r-card);
  background: var(--frost);
  color: var(--ink);
  text-align: left;
  cursor: pointer;
  transition: border-color var(--dur-1) ease, background-color var(--dur-1) ease, transform var(--dur-1) ease;
}

.materials-site-card:active { transform: scale(.98); }

.materials-site-card.active {
  border-color: var(--accent);
  background: var(--accent-soft);
  box-shadow: 0 0 0 2px var(--accent-ring);
}

.materials-site-card.empty:not(.active) { opacity: .68; }

.site-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.site-card-name {
  font-size: 14px;
  font-weight: 700;
  color: var(--ink);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.materials-site-card.active .site-card-name { color: var(--accent); }

.site-card-count {
  flex: none;
  padding: 1px 7px;
  border-radius: var(--r-full);
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 11px;
  font-weight: 600;
}

.materials-site-card.active .site-card-count {
  background: var(--panel);
}

.site-card-count.zero {
  background: var(--fill-3);
  color: var(--muted);
  font-weight: 500;
}

.site-card-url {
  color: var(--secondary);
  font-family: var(--font-mono);
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.site-results {
  padding-top: 10px;
  border-top: 1px solid var(--hairline);
}

.site-results-head {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-bottom: 4px;
}

.site-results-head h2 {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin: 0;
  font-size: 15px;
  color: var(--ink);
}

.site-results-head h2 span {
  font-family: var(--font);
  font-size: 12px;
  font-weight: 500;
  color: var(--muted);
}

.site-results-url {
  color: var(--muted);
  font-family: var(--font-mono);
  font-size: 11px;
  word-break: break-all;
}

.rerank-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  margin: 6px 0 4px;
  padding: 6px 10px;
  border-radius: var(--r-sm);
  background: var(--fill-3);
  color: var(--muted);
  font-size: 12px;
  line-height: 1.4;
}

.rerank-bar.done {
  background: var(--accent-soft);
  color: var(--accent);
}

.rerank-bar.failed {
  color: var(--warning);
}

.mini-spinner {
  display: inline-block;
  width: 12px;
  height: 12px;
  border: 2px solid var(--fill-1);
  border-top-color: var(--accent);
  border-radius: 50%;
  animation: spin .8s linear infinite;
}

.materials-list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.site-empty {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
  padding: 14px 2px;
  color: var(--muted);
  font-size: 13px;
  line-height: 1.65;
}

.site-empty p { margin: 0; }
</style>
