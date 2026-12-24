/**
 * 手机端资料检索状态机（4 网站分站切换 + AI 查询改写与单站按需重排）。
 *
 * 仅依赖注入的 deps（client / rerank / rewrite / rerankAvailable / storage / now），
 * 不直接绑定浏览器或原生平台，可在 Node 单测里完整运行。
 */

import { computed, reactive } from 'vue'
import type {
  IntentKey, MaterialHit, MaterialLink, MaterialProgress, MaterialSearchResult,
  MaterialSiteBucket, MaterialStatus, MaterialSyncResult, MaterialsClient,
  SiteKey, SyncMode, SyncPhase,
} from './types.ts'
import {
  MATERIALS_LIMITS, MATERIALS_STORAGE_KEY, SITE_META, SITE_ORDER,
  friendlyMaterialError, materialErrorCode,
} from './types.ts'

export type RerankInput = {
  query: string
  courses: string[]
  intents: IntentKey[]
  items: MaterialHit[]
}

export type RerankOutcome = {
  order: string[]
  reasons: Record<string, string>
  model: string
}

export type RerankAvailability = {
  ok: boolean
  reason: '' | 'no-config' | 'no-key' | 'no-model' | 'bad-url'
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export type MaterialsDeps = {
  client: MaterialsClient
  rerank?: (input: RerankInput, signal: AbortSignal) => Promise<RerankOutcome>
  rewrite?: (input: { query: string }, signal: AbortSignal) => Promise<string>
  rerankAvailable?: () => RerankAvailability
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
  const checkAvailable = (): RerankAvailability =>
    deps.rerankAvailable ? deps.rerankAvailable() : { ok: false, reason: 'no-config' }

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
      rewritten: '',
      running: false,
      result: null as MaterialSearchResult | null,
      selectedSite: null as SiteKey | null,
      error: '',
      staleAfterSync: false,
    },
    rerank: {
      status: 'idle' as 'idle' | 'off' | 'unavailable' | 'running' | 'done' | 'failed',
      unavailableReason: '' as RerankAvailability['reason'],
      order: null as string[] | null,
      reasons: {} as Record<string, string>,
      model: '',
    },
    prefs: {
      recent: [] as string[],
      aiRerank: false,
    },
  })

  let rerankController: AbortController | null = null
  let rewriteController: AbortController | null = null
  const opened = new Map<string, number>()
  const rerankCache = new Map<string, RerankOutcome>()
  const statusView = computed(() => state.status ?? blankStatus())

  function loadPrefs() {
    try {
      const raw = deps.storage?.getItem(MATERIALS_STORAGE_KEY)
      if (!raw) return
      const parsed = JSON.parse(raw)
      if (!parsed || typeof parsed !== 'object') return
      if (Array.isArray(parsed.recent)) {
        state.prefs.recent = parsed.recent
          .filter((item: unknown) => typeof item === 'string' && item.trim())
          .slice(0, MATERIALS_LIMITS.recent)
          .map((item: string) => item.slice(0, MATERIALS_LIMITS.query))
      }
      if (typeof parsed.aiRerank === 'boolean') {
        state.prefs.aiRerank = parsed.aiRerank
      }
    } catch { /* fallback to default */ }
  }

  function savePrefs() {
    try {
      deps.storage?.setItem(MATERIALS_STORAGE_KEY, JSON.stringify({
        version: 1,
        recent: state.prefs.recent,
        aiRerank: state.prefs.aiRerank,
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

  const displayed = computed<MaterialHit[]>(() => {
    const bucket = activeSite.value
    if (!bucket) return []
    const order = state.rerank.order
    if (!order || !order.length) return bucket.results
    const byId = new Map(bucket.results.map(item => [item.id, item]))
    const head: MaterialHit[] = []
    const seen = new Set<string>()
    for (const id of order) {
      const hit = byId.get(id)
      if (hit && !seen.has(id)) {
        head.push(hit)
        seen.add(id)
      }
    }
    return [...head, ...bucket.results.filter(item => !seen.has(item.id))]
  })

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

  // ---------------------------------------------------------------- AI 重排与改写

  function abortRerank() {
    if (rerankController) {
      rerankController.abort()
      rerankController = null
    }
  }

  function abortRewrite() {
    if (rewriteController) {
      rewriteController.abort()
      rewriteController = null
    }
  }

  function rerankKey(result: MaterialSearchResult, site: SiteKey, items: MaterialHit[]): string {
    return `${result.normalized}|${site}|${items.map(item => item.id).join(',')}`
  }

  function rememberRerank(key: string, outcome: RerankOutcome) {
    rerankCache.delete(key)
    rerankCache.set(key, outcome)
    while (rerankCache.size > MATERIALS_LIMITS.rerankCache) {
      const oldest = rerankCache.keys().next().value
      if (oldest === undefined) break
      rerankCache.delete(oldest)
    }
  }

  function applyRerankOutcome(outcome: RerankOutcome) {
    state.rerank.order = outcome.order
    state.rerank.reasons = outcome.reasons || {}
    state.rerank.model = outcome.model || ''
    state.rerank.status = 'done'
  }

  async function maybeRerank(epoch: number, site?: SiteKey | null) {
    const result = state.search.result
    const targetSite = site ?? state.search.selectedSite
    if (!targetSite) {
      state.rerank.status = 'idle'
      state.rerank.order = null
      return
    }
    if (!state.prefs.aiRerank) {
      state.rerank.status = 'off'
      state.rerank.order = null
      return
    }
    const availability = checkAvailable()
    if (!availability.ok) {
      state.rerank.status = 'unavailable'
      state.rerank.unavailableReason = availability.reason
      state.rerank.order = null
      return
    }
    state.rerank.unavailableReason = ''
    const bucket = siteBuckets.value.find(item => item.key === targetSite)
    if (!deps.rerank || !result || !bucket || bucket.results.length < 3) {
      state.rerank.status = 'idle'
      return
    }
    const items = bucket.results.slice(0, MATERIALS_LIMITS.rerankCandidates)
    const key = rerankKey(result, targetSite, items)
    const cached = rerankCache.get(key)
    if (cached) {
      applyRerankOutcome(cached)
      return
    }
    abortRerank()
    const controller = new AbortController()
    rerankController = controller
    state.rerank.status = 'running'
    state.rerank.order = null
    state.rerank.reasons = {}
    try {
      const outcome = await deps.rerank({
        query: result.query,
        courses: result.courses.map(item => item.text),
        intents: result.intents,
        items,
      }, controller.signal)
      if (epoch !== state.search.epoch || state.search.selectedSite !== targetSite || controller.signal.aborted) return
      rememberRerank(key, outcome)
      applyRerankOutcome(outcome)
    } catch {
      if (epoch === state.search.epoch && state.search.selectedSite === targetSite && !controller.signal.aborted) {
        state.rerank.status = 'failed'
      }
    } finally {
      if (rerankController === controller) rerankController = null
    }
  }

  async function rewriteForSearch(query: string, epoch: number): Promise<string> {
    if (!deps.rewrite || !state.prefs.aiRerank) return query
    if (!checkAvailable().ok) return query
    if (query.length < 2) return query
    const controller = new AbortController()
    rewriteController = controller
    try {
      const rewritten = await deps.rewrite({ query }, controller.signal)
      if (epoch !== state.search.epoch || controller.signal.aborted) return query
      const clean = String(rewritten ?? '').trim().slice(0, MATERIALS_LIMITS.query)
      return clean && clean !== query ? clean : query
    } catch {
      return query
    } finally {
      if (rewriteController === controller) rewriteController = null
    }
  }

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
    refreshRerankAvailability()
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
    abortRerank()
    abortRewrite()
    state.search.submitted = query
    state.search.rewritten = ''
    state.search.running = true
    state.search.error = ''
    state.search.selectedSite = null
    state.rerank.order = null
    state.rerank.reasons = {}
    state.rerank.model = ''
    state.rerank.status = 'idle'
    if (state.sync.running) state.search.staleAfterSync = true
    try {
      const effective = await rewriteForSearch(query, epoch)
      if (epoch !== state.search.epoch) return
      let result = await deps.client.search(effective, MATERIALS_LIMITS.results)
      if (epoch !== state.search.epoch) return
      if (effective !== query && !result.found) {
        const fallback = await deps.client.search(query, MATERIALS_LIMITS.results)
        if (epoch !== state.search.epoch) return
        if (fallback.found) result = fallback
      }
      state.search.result = result
      state.search.rewritten = result.query && result.query !== query ? result.query : ''
      remember(query)
    } catch (error) {
      if (epoch !== state.search.epoch) return
      state.search.error = friendlyMaterialError(error)
    } finally {
      if (epoch === state.search.epoch) state.search.running = false
    }
  }

  function selectSite(site: SiteKey | null) {
    if (state.search.selectedSite === site) return
    abortRerank()
    state.search.selectedSite = site
    state.rerank.order = null
    state.rerank.reasons = {}
    state.rerank.model = ''
    if (!site) {
      state.rerank.status = 'idle'
      return
    }
    if (state.search.result) void maybeRerank(state.search.epoch, site)
  }

  function toggleSite(site: SiteKey) {
    selectSite(state.search.selectedSite === site ? null : site)
  }

  function clearQuery() {
    state.draft = ''
    state.search.epoch++
    abortRerank()
    abortRewrite()
    state.search.submitted = ''
    state.search.rewritten = ''
    state.search.result = null
    state.search.selectedSite = null
    state.search.error = ''
    state.search.running = false
    state.search.staleAfterSync = false
    state.rerank.status = 'idle'
    state.rerank.order = null
    state.rerank.reasons = {}
    state.rerank.model = ''
  }

  function setAiRerank(on: boolean) {
    state.prefs.aiRerank = on
    savePrefs()
    if (!on) {
      abortRerank()
      state.rerank.order = null
      state.rerank.reasons = {}
      state.rerank.model = ''
      state.rerank.status = 'off'
      return
    }
    if (state.search.result && state.search.selectedSite) {
      void maybeRerank(state.search.epoch, state.search.selectedSite)
    } else {
      refreshRerankAvailability()
    }
  }

  function refreshRerankAvailability() {
    const availability = checkAvailable()
    if (availability.ok) {
      if (state.rerank.status === 'unavailable') state.rerank.status = 'idle'
      state.rerank.unavailableReason = ''
      if (state.search.result && state.search.selectedSite && state.prefs.aiRerank) {
        void maybeRerank(state.search.epoch, state.search.selectedSite)
      }
      return
    }
    state.rerank.unavailableReason = availability.reason
    if (state.prefs.aiRerank) {
      state.rerank.status = 'unavailable'
      state.rerank.order = null
      state.rerank.reasons = {}
    }
  }

  function clearRerankCache() {
    rerankCache.clear()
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

  function dispose() {
    abortRerank()
    abortRewrite()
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
    setAiRerank,
    refreshRerankAvailability,
    clearRerankCache,
    open,
    clearIndex,
    forgetRecent,
    dismissBanner,
    dispose,
  }
}
