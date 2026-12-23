/**
 * 手机端极简资料检索状态机（无 AI 辅助、无本地文档库、4 网站分站切换）。
 */

import { computed, reactive } from 'vue'
import type {
  MaterialHit, MaterialLink, MaterialProgress, MaterialSearchResult,
  MaterialSiteBucket, MaterialStatus, MaterialSyncResult, MaterialsClient,
  SiteKey, SyncMode, SyncPhase,
} from './types.ts'
import {
  MATERIALS_LIMITS, MATERIALS_STORAGE_KEY, SITE_META, SITE_ORDER,
  friendlyMaterialError, materialErrorCode,
} from './types.ts'

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export type MaterialsDeps = {
  client: MaterialsClient
  storage: StorageLike | null
  now: () => number
}

export type MaterialsView = 'loading' | 'unsynced' | 'first-sync' | 'first-sync-failed'
  | 'idle' | 'searching' | 'results' | 'no-result' | 'search-error'

export type MaterialBanner = {
  tone: 'info' | 'warn' | 'error'
  kind: 'progress' | 'failed' | 'partial' | 'stale'
  text: string
  canFallbackDirect?: boolean
}

const DAY = 24 * 3600 * 1000

function blankStatus(): MaterialStatus {
  return {
    state: 'empty', total: 0, raw: 0, syncedAt: 0, attemptedAt: 0,
    stale: false, syncing: false, syncMode: 'snapshot', sources: [],
  }
}

function stamp(at: number): string {
  const date = new Date(at)
  const pad = (v: number) => String(v).padStart(2, '0')
  return `${pad(date.getMonth() + 1)} 月 ${pad(date.getDate())} 日 ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function daysSince(at: number, now: number): number {
  return Math.max(1, Math.floor((now - at) / DAY))
}

export function createMaterialsState(deps: MaterialsDeps) {
  const state = reactive({
    ready: false,
    status: null as MaterialStatus | null,
    statusError: '',
    sync: {
      running: false,
      cancelling: false,
      committing: false,
      phase: '' as SyncPhase | '',
      done: 0,
      total: 0,
      message: '',
      error: '',
      errorCode: '',
      failedMode: '' as SyncMode | '',
      result: null as MaterialSyncResult | null,
      bannerDismissed: false,
    },
    draft: '',
    search: {
      epoch: 0,
      submitted: '',
      running: false,
      result: null as MaterialSearchResult | null,
      selectedSite: null as SiteKey | null,
      error: '',
      staleAfterSync: false,
    },
    prefs: { recent: [] as string[] },
  })

  const opened = new Map<string, number>()
  const statusView = computed(() => state.status ?? blankStatus())

  function loadPrefs() {
    try {
      const raw = deps.storage?.getItem(MATERIALS_STORAGE_KEY)
      if (!raw) return
      const parsed = JSON.parse(raw)
      if (parsed && Array.isArray(parsed.recent)) {
        state.prefs.recent = parsed.recent
          .filter((item: unknown) => typeof item === 'string' && item.trim())
          .slice(0, MATERIALS_LIMITS.recent)
          .map((item: string) => item.slice(0, MATERIALS_LIMITS.query))
      }
    } catch { /* fallback to empty */ }
  }

  function savePrefs() {
    try {
      deps.storage?.setItem(MATERIALS_STORAGE_KEY, JSON.stringify({
        version: 1,
        recent: state.prefs.recent,
      }))
    } catch { /* ignore */ }
  }

  function remember(query: string) {
    const text = query.trim()
    if (!text) return
    state.prefs.recent = [text, ...state.prefs.recent.filter(item => item !== text)]
      .slice(0, MATERIALS_LIMITS.recent)
    savePrefs()
  }

  // ---------------------------------------------------------------- 派生视图

  const siteBuckets = computed<MaterialSiteBucket[]>(() => {
    const result = state.search.result
    if (!result) return []
    if (Array.isArray(result.sites) && result.sites.length) return result.sites
    return SITE_ORDER.map(key => {
      const meta = SITE_META[key]
      const matched = result.results.filter(hit => {
        const sources = hit.links?.length ? hit.links.map(l => l.source) : [hit.source]
        return sources.some(src => meta.sources.includes(src))
      })
      return {
        key: meta.key, label: meta.label, url: meta.url, host: meta.host,
        total: matched.length, results: matched,
      }
    })
  })

  const activeSite = computed<MaterialSiteBucket | null>(() => {
    const selected = state.search.selectedSite
    if (!selected) return null
    return siteBuckets.value.find(bucket => bucket.key === selected) ?? null
  })

  const hasHits = computed(() => siteBuckets.value.some(bucket => bucket.total > 0))

  const view = computed<MaterialsView>(() => {
    if (!state.ready) return 'loading'
    const s = state.search
    if (s.submitted && s.running && !s.result) return 'searching'
    if (s.submitted && s.error) return 'search-error'
    if (s.submitted && s.result && hasHits.value) return 'results'
    if (s.submitted && s.result) return 'no-result'
    const st = statusView.value
    if (st.state === 'empty' && state.sync.running) return 'first-sync'
    if (st.state === 'empty' && state.sync.error) return 'first-sync-failed'
    if (st.state === 'empty') return 'unsynced'
    return 'idle'
  })

  const displayed = computed<MaterialHit[]>(() => activeSite.value?.results ?? [])

  const banner = computed<MaterialBanner | null>(() => {
    const st = statusView.value
    if (st.state === 'ready' && state.sync.running) {
      return { tone: 'info', kind: 'progress', text: state.sync.message || '正在同步资料索引…' }
    }
    if (st.state === 'ready' && state.sync.error && !state.sync.bannerDismissed) {
      const when = st.syncedAt ? stamp(st.syncedAt) : ''
      return {
        tone: 'error',
        kind: 'failed',
        text: when
          ? `这次更新没有完成：${state.sync.error} 仍在使用 ${when} 的索引。`
          : `这次更新没有完成：${state.sync.error}`,
        canFallbackDirect: state.sync.failedMode === 'snapshot',
      }
    }
    if (state.sync.result?.partial && !state.sync.bannerDismissed) {
      const failed = state.sync.result.sources.filter(item => !item.ok)
      return {
        tone: 'warn',
        kind: 'partial',
        text: `部分来源没有更新：${failed.map(item => item.label).join('、')}。`,
      }
    }
    if (st.stale && !state.sync.running && st.syncedAt && !state.sync.bannerDismissed) {
      return {
        tone: 'info',
        kind: 'stale',
        text: `资料索引已 ${daysSince(st.syncedAt, deps.now())} 天没有更新，建议刷新一次。`,
      }
    }
    return null
  })

  // ---------------------------------------------------------------- 操作

  async function refreshStatus() {
    try {
      state.status = await deps.client.status()
      state.statusError = ''
    } catch (error) {
      state.statusError = friendlyMaterialError(error)
    }
    return state.status
  }

  async function init() {
    if (state.ready) {
      await refreshStatus()
      return
    }
    loadPrefs()
    await refreshStatus()
    state.ready = true
  }

  async function startSync(explicitMode?: SyncMode) {
    if (state.sync.running) return
    const mode = explicitMode ?? statusView.value.syncMode
    state.sync.running = true
    state.sync.cancelling = false
    state.sync.committing = false
    state.sync.error = ''
    state.sync.errorCode = ''
    state.sync.failedMode = ''
    state.sync.phase = 'start'
    state.sync.done = 0
    state.sync.total = mode === 'snapshot' ? 3 : 5
    state.sync.message = mode === 'snapshot' ? '正在拉取加速资料快照…' : '正在直连资料来源…'
    state.sync.bannerDismissed = false
    try {
      const result = await deps.client.sync((event: MaterialProgress) => {
        state.sync.phase = event.phase
        state.sync.done = event.done
        state.sync.total = Math.max(event.total, event.done)
        state.sync.message = event.message
        if (event.phase === 'store' || event.phase === 'index') state.sync.committing = true
      }, explicitMode)
      state.sync.result = result
      state.sync.error = ''
      await refreshStatus()
      if (state.search.submitted) void submit(state.search.submitted)
    } catch (error) {
      state.sync.error = friendlyMaterialError(error)
      state.sync.errorCode = materialErrorCode(error)
      state.sync.failedMode = mode
    } finally {
      state.sync.running = false
      state.sync.cancelling = false
      state.sync.committing = false
    }
  }

  async function cancelSync() {
    if (!state.sync.running || state.sync.cancelling) return
    state.sync.cancelling = true
    try {
      const res = await deps.client.cancel()
      if (res.reason === 'committing') {
        state.sync.cancelling = false
        state.sync.committing = true
        state.sync.message = '正在写入，马上完成'
      }
    } catch {
      state.sync.cancelling = false
    }
  }

  async function setSyncMode(mode: SyncMode) {
    await deps.client.setSyncMode(mode)
    await refreshStatus()
  }

  async function submit(value?: string) {
    const raw = value ?? state.draft
    const query = String(raw ?? '').trim().slice(0, MATERIALS_LIMITS.query)
    if (!query) return
    const epoch = ++state.search.epoch
    state.search.submitted = query
    state.search.running = true
    state.search.error = ''
    state.search.selectedSite = null
    if (state.sync.running) state.search.staleAfterSync = true
    try {
      const result = await deps.client.search(query, MATERIALS_LIMITS.results)
      if (epoch !== state.search.epoch) return
      state.search.result = result
      remember(query)
    } catch (error) {
      if (epoch !== state.search.epoch) return
      state.search.error = friendlyMaterialError(error)
    } finally {
      if (epoch === state.search.epoch) state.search.running = false
    }
  }

  function selectSite(site: SiteKey | null) {
    state.search.selectedSite = site
  }

  function toggleSite(site: SiteKey) {
    state.search.selectedSite = state.search.selectedSite === site ? null : site
  }

  function clearQuery() {
    state.draft = ''
    state.search.epoch++
    state.search.submitted = ''
    state.search.result = null
    state.search.selectedSite = null
    state.search.error = ''
    state.search.running = false
    state.search.staleAfterSync = false
  }

  async function open(link: MaterialLink): Promise<string> {
    const moment = deps.now()
    if (moment - (opened.get(link.id) ?? 0) < 800) return ''
    opened.set(link.id, moment)
    try {
      await deps.client.open(link.id)
      return ''
    } catch (error) {
      return friendlyMaterialError(error)
    }
  }

  async function clearIndex(): Promise<string> {
    if (state.sync.running) return '正在同步，请等这一次完成。'
    try {
      await deps.client.clear()
      await refreshStatus()
      clearQuery()
      return ''
    } catch (error) {
      return friendlyMaterialError(error)
    }
  }

  function forgetRecent() {
    state.prefs.recent = []
    savePrefs()
  }

  function dismissBanner() {
    state.sync.bannerDismissed = true
  }

  return {
    state,
    view,
    siteBuckets,
    activeSite,
    displayed,
    banner,
    statusView,
    init,
    refreshStatus,
    startSync,
    cancelSync,
    setSyncMode,
    submit,
    selectSite,
    toggleSite,
    clearQuery,
    open,
    clearIndex,
    forgetRecent,
    dismissBanner,
  }
}
