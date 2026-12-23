/**
 * 手机端本机资料服务客户端：把 IndexedDB 存储、内存 BM25 索引、双通道同步与白名单外链整合为 MaterialsClient。
 */

import type {
  MaterialProgress, MaterialSearchResult, MaterialSourceStatus, MaterialStatus,
  MaterialSyncResult, MaterialsClient, SyncMode,
} from '../materials/types.ts'
import {
  MaterialError, MaterialIndex, RESULT_LIMIT_DEFAULT, SOURCE_ORDER, SOURCES,
  buildIndex, parseQuery, searchIndex,
} from './material-index.ts'
import type { MaterialsStore } from './storage.ts'
import { createDefaultStore } from './storage.ts'
import type { HttpTransport } from './platform.ts'
import { defaultTransport, openExternalUrl } from './platform.ts'
import { runSync } from './sync.ts'

const MIN_SYNC_INTERVAL_MS = 60_000
const STALE_AFTER_MS = 7 * 24 * 3600 * 1000

export type MobileClientOptions = {
  store?: MaterialsStore
  transport?: HttpTransport
  now?: () => number
  snapshotUrls?: readonly string[]
  openUrl?: (url: string) => Promise<{ opened: true; host: string }>
}

export function createMobileMaterialsClient(options: MobileClientOptions = {}): MaterialsClient {
  const store = options.store ?? createDefaultStore()
  const transport = options.transport ?? defaultTransport
  const now = options.now ?? (() => Date.now())
  const openUrl = options.openUrl ?? openExternalUrl

  let index: MaterialIndex | null = null
  let syncController: AbortController | null = null
  let committing = false

  async function ensureIndex(): Promise<MaterialIndex | null> {
    if (index) return index
    const records = await store.getAllRecords()
    if (!records.length) return null
    const synced = Number(await store.getMeta('last_success_at') || 0)
    index = buildIndex(records, synced)
    return index
  }

  async function readSyncMode(): Promise<SyncMode> {
    const raw = await store.getMeta('sync_mode')
    return raw === 'direct' ? 'direct' : 'snapshot'
  }

  async function hasSourceError(): Promise<boolean> {
    const meta = await store.getAllMeta()
    for (const key of SOURCE_ORDER) {
      const raw = meta[`source:${key}`]
      if (!raw) continue
      try {
        const parsed = JSON.parse(raw)
        if (parsed && typeof parsed === 'object' && parsed.error) return true
      } catch { /* ignore */ }
    }
    return false
  }

  return {
    async getSyncMode(): Promise<SyncMode> {
      return readSyncMode()
    },

    async setSyncMode(mode: SyncMode): Promise<void> {
      await store.setMeta({ sync_mode: mode })
    },

    async status(): Promise<MaterialStatus> {
      const meta = await store.getAllMeta()
      const syncMode: SyncMode = meta.sync_mode === 'direct' ? 'direct' : 'snapshot'
      const sources: MaterialSourceStatus[] = []
      let rawCount = 0
      for (const key of SOURCE_ORDER) {
        let parsed: Record<string, unknown> = {}
        try {
          parsed = JSON.parse(meta[`source:${key}`] || '{}') || {}
        } catch { parsed = {} }
        const count = Number(parsed.count || 0)
        rawCount += count
        sources.push({
          key,
          label: SOURCES[key].label,
          count,
          syncedAt: Number(parsed.syncedAt || 0),
          error: String(parsed.error || ''),
          warning: String(parsed.warning || ''),
        })
      }
      const total = Number(meta.index_total || 0)
      const syncedAt = Number(meta.last_success_at || 0)
      return {
        state: total > 0 ? 'ready' : 'empty',
        total,
        raw: rawCount,
        syncedAt,
        attemptedAt: Number(meta.last_attempt_at || 0),
        stale: Boolean(syncedAt) && now() - syncedAt > STALE_AFTER_MS,
        syncing: syncController !== null,
        syncMode,
        sources,
      }
    },

    async sync(onProgress: (event: MaterialProgress) => void, explicitMode?: SyncMode): Promise<MaterialSyncResult> {
      if (syncController) throw new MaterialError('MAT_BUSY')
      const last = Number(await store.getMeta('last_success_at') || 0)
      if (last && now() - last < MIN_SYNC_INTERVAL_MS && !explicitMode) {
        throw new MaterialError('MAT_TOO_SOON')
      }
      const mode = explicitMode ?? await readSyncMode()
      const controller = new AbortController()
      syncController = controller
      committing = false
      await store.setMeta({ last_attempt_at: String(now()) })
      try {
        const outcome = await runSync(mode, {
          store,
          transport,
          now,
          snapshotUrls: options.snapshotUrls,
          signal: controller.signal,
          onProgress,
          onCommitting: value => { committing = value },
        })
        index = outcome.index
        return outcome.result
      } finally {
        committing = false
        syncController = null
      }
    },

    async cancel() {
      if (committing) return { cancelled: false, reason: 'committing' }
      if (!syncController) return { cancelled: false, reason: 'idle' }
      syncController.abort()
      return { cancelled: true }
    },

    async search(query: string, limit = RESULT_LIMIT_DEFAULT): Promise<MaterialSearchResult> {
      if (typeof query !== 'string') throw new MaterialError('MAT_QUERY')
      const started = performance.now()
      const current = await ensureIndex()
      const parsed = parseQuery(query, current ?? new MaterialIndex())
      const partial = await hasSourceError()
      return searchIndex(current, parsed, {
        query,
        limit,
        partial,
        tookMs: Math.round((performance.now() - started) * 10) / 10,
      })
    },

    async open(id: string): Promise<{ opened: true; host: string }> {
      const current = await ensureIndex()
      const record = current?.byRecord.get(id)
      if (!record) throw new MaterialError('MAT_NOT_FOUND')
      return openUrl(record.url)
    },

    async clear(): Promise<{ cleared: true }> {
      if (syncController) throw new MaterialError('MAT_BUSY')
      const mode = await readSyncMode()
      index = null
      await store.clearAll()
      await store.setMeta({ sync_mode: mode })
      return { cleared: true }
    },
  }
}
