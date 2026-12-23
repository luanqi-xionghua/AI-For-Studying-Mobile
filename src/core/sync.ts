/**
 * 手机端双通道资料同步器：
 * 1) 加速快照模式（默认）：单次拉取 GitHub Actions 每日生成的 materials-index.v2.json.gz（~250 KB），
 *    自动轮询 GitHub Pages + jsDelivr 镜像 + Raw 备用地址，国内校园网 / 4G / 5G 秒同步、不撞限流。
 * 2) 直连原站模式（备选）：并发直连 4 个公开来源（OpenISE / SYSU-Exam / 破壁计划 / SYSU-DOCS + xlsx），
 *    支持 ETag 304、单源容错与进度回报。
 */

import { gunzipSync } from 'fflate'
import type {
  MaterialProgress, MaterialRecord, MaterialSyncResult, MaterialSyncSource,
  SourceKey, SyncMode,
} from '../materials/types.ts'
import {
  ARXIV_ORIGIN, GITHUB_REPOS, MaterialError, SOURCE_ORDER, SOURCES,
  SYSU_DOCS_XLSX_DIR, buildIndex, decodeSnapshotPayload, encodePath,
  recordsFromArxiv, recordsFromGithubTree,
} from './material-index.ts'
import type { MaterialIndex } from './material-index.ts'
import { recordsFromBaiduXlsx } from './xlsx-parser.ts'
import type { MaterialsStore } from './storage.ts'
import type { HttpTransport } from './platform.ts'
import { base64ToBytes } from './platform.ts'

export const SNAPSHOT_URLS: readonly string[] = [
  'https://cdn.jsdelivr.net/gh/luanqi-xionghua/AI-For-Studying-Mobile@index-data/materials-index.v2.json.gz',
  'https://luanqi-xionghua.github.io/AI-For-Studying-Mobile/materials-index.v2.json.gz',
  'https://raw.githubusercontent.com/luanqi-xionghua/AI-For-Studying-Mobile/index-data/materials-index.v2.json.gz',
]

export const FETCH_HOSTS = new Set([
  'api.github.com',
  'raw.githubusercontent.com',
  'arxiv.jaison.ink',
  'cdn.jsdelivr.net',
  'luanqi-xionghua.github.io',
])

const USER_AGENT = 'YueqianXingqiong-Mobile/1.0.0'
const ARXIV_PAGE_SIZE = 100
const ARXIV_MAX_PAGES = 200
const ARXIV_CONCURRENCY = 3
const MAX_SNAPSHOT_BYTES = 8 * 1024 * 1024
const MAX_SNAPSHOT_UNCOMPRESSED = 32 * 1024 * 1024
const MAX_TREE_BYTES = 16 * 1024 * 1024
const MAX_PAGE_BYTES = 4 * 1024 * 1024
const MAX_RECORDS_PER_SOURCE = 20_000
const RETRY_BACKOFF_MS = [800, 2000]
const UTF8_DECODER = new TextDecoder('utf-8')

function checkFetchUrl(url: string): void {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new MaterialError('MAT_UPSTREAM')
  }
  if (
    parsed.protocol !== 'https:'
    || !FETCH_HOSTS.has(parsed.hostname)
    || parsed.username
    || parsed.password
    || (parsed.port !== '' && parsed.port !== '443')
  ) {
    throw new MaterialError('MAT_UPSTREAM')
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(new MaterialError('MAT_CANCELLED'))
  return new Promise((resolve, reject) => {
    const onAbort = () => { clearTimeout(timer); reject(new MaterialError('MAT_CANCELLED')) }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

async function withRetry<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  for (let attempt = 0; attempt <= RETRY_BACKOFF_MS.length; attempt++) {
    try {
      return await fn()
    } catch (error) {
      const retryable = error instanceof MaterialError
        && (error.code === 'MAT_NETWORK' || error.code === 'MAT_TIMEOUT'
          || (error.code === 'MAT_UPSTREAM' && error.message.includes('HTTP 5')))
      if (!retryable || attempt >= RETRY_BACKOFF_MS.length) throw error
      await sleep(RETRY_BACKOFF_MS[attempt], signal)
    }
  }
  throw new MaterialError('MAT_NETWORK')
}

function handleHttpError(status: number, headers: Record<string, string>, nowMs: number): never {
  if (status === 403 || status === 429) {
    const remaining = headers['x-ratelimit-remaining']
    if (remaining === '0' || status === 429) {
      const reset = Number(headers['x-ratelimit-reset'] || 0)
      const detail = reset > 0
        ? `约 ${Math.max(1, Math.ceil((reset * 1000 - nowMs) / 60_000))} 分钟后再试`
        : ''
      throw new MaterialError('MAT_RATE_LIMIT', detail)
    }
  }
  throw new MaterialError('MAT_UPSTREAM', `HTTP ${status}`)
}

function parseSourceMeta(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {}
  } catch {
    return {}
  }
}

type FetchOutcome = {
  key: SourceKey
  ok: boolean
  notModified: boolean
  records: MaterialRecord[]
  warning: string
  error: string
  code: string
  detail: string
  etag?: string
  branch?: string
}

export type SyncContext = {
  store: MaterialsStore
  transport: HttpTransport
  now: () => number
  snapshotUrls?: readonly string[]
  signal: AbortSignal
  onProgress: (event: MaterialProgress) => void
  onCommitting: (committing: boolean) => void
}

export async function runSnapshotSync(ctx: SyncContext): Promise<{
  index: MaterialIndex
  result: MaterialSyncResult
}> {
  const started = ctx.now()
  const urls = ctx.snapshotUrls?.length ? ctx.snapshotUrls : SNAPSHOT_URLS
  const prevEtag = await ctx.store.getMeta('snapshot_etag')
  const prevTotal = Number(await ctx.store.getMeta('index_total') || 0)
  const etag = prevTotal > 0 ? prevEtag : null

  ctx.onProgress({ type: 'progress', phase: 'start', done: 0, total: 3, message: '正在拉取加速资料快照…' })

  let rawBytes: Uint8Array | null = null
  let notModified = false
  let responseEtag = ''
  let lastError: MaterialError | null = null

  for (let i = 0; i < urls.length; i++) {
    const url = urls[i]
    if (ctx.signal.aborted) throw new MaterialError('MAT_CANCELLED')
    checkFetchUrl(url)
    try {
      const headers: Record<string, string> = { 'User-Agent': USER_AGENT }
      if (etag) headers['If-None-Match'] = etag
      const res = await ctx.transport.getBytes(url, {
        headers,
        timeoutMs: 18_000,
        maxBytes: MAX_SNAPSHOT_BYTES,
        signal: ctx.signal,
      })
      if (res.status === 304) {
        notModified = true
        responseEtag = res.headers.etag || etag || ''
        break
      }
      if (res.status === 200 && res.data && res.data.byteLength > 0) {
        rawBytes = res.data
        responseEtag = res.headers.etag || ''
        break
      }
      lastError = new MaterialError('MAT_UPSTREAM', `HTTP ${res.status}`)
    } catch (error) {
      if (error instanceof MaterialError && error.code === 'MAT_CANCELLED') throw error
      lastError = error instanceof MaterialError ? error : new MaterialError('MAT_NETWORK')
    }
  }

  if (!notModified && !rawBytes) {
    throw lastError ?? new MaterialError('MAT_NETWORK')
  }

  ctx.onProgress({ type: 'progress', phase: 'fetch', done: 1, total: 3, message: '已获取快照，正在解析目录…' })

  const syncedAt = ctx.now()
  let allRecords: MaterialRecord[]
  const sourceSummaries: MaterialSyncSource[] = []

  ctx.onCommitting(true)
  try {
    if (notModified) {
      allRecords = await ctx.store.getAllRecords()
      const meta = await ctx.store.getAllMeta()
      const metaUpdate: Record<string, string> = { last_success_at: String(syncedAt) }
      if (responseEtag) metaUpdate.snapshot_etag = responseEtag
      for (const key of SOURCE_ORDER) {
        const prev = parseSourceMeta(meta[`source:${key}`])
        const count = Number(prev.count || 0)
        prev.syncedAt = syncedAt
        prev.error = ''
        metaUpdate[`source:${key}`] = JSON.stringify(prev)
        sourceSummaries.push({
          key,
          label: SOURCES[key].label,
          ok: true,
          count,
          notModified: true,
          error: '',
          warning: String(prev.warning || ''),
        })
      }
      await ctx.store.setMeta(metaUpdate)
    } else {
      let jsonBytes: Uint8Array
      // 兼容服务器已透明解压 gzip 或仍为 .gz 压缩字节流两种情况
      const isGzip = rawBytes!.length >= 2 && rawBytes![0] === 0x1f && rawBytes![1] === 0x8b
      if (isGzip) {
        try {
          jsonBytes = gunzipSync(rawBytes!)
        } catch {
          throw new MaterialError('MAT_UPSTREAM', '快照解压失败')
        }
        if (jsonBytes.byteLength > MAX_SNAPSHOT_UNCOMPRESSED) {
          throw new MaterialError('MAT_TOO_LARGE')
        }
      } else {
        jsonBytes = rawBytes!
      }
      let parsedJson: unknown
      try {
        parsedJson = JSON.parse(UTF8_DECODER.decode(jsonBytes))
      } catch {
        throw new MaterialError('MAT_UPSTREAM', '快照 JSON 解析失败')
      }
      const decoded = decodeSnapshotPayload(parsedJson)
      allRecords = decoded.records

      ctx.onProgress({ type: 'progress', phase: 'store', done: 2, total: 3, message: '正在写入本机离线缓存…' })
      const bySource = new Map<SourceKey, MaterialRecord[]>()
      for (const key of SOURCE_ORDER) bySource.set(key, [])
      for (const rec of allRecords) bySource.get(rec.source)?.push(rec)

      const metaUpdate: Record<string, string> = {
        last_success_at: String(syncedAt),
        snapshot_generated_at: String(decoded.generatedAt),
      }
      if (responseEtag) metaUpdate.snapshot_etag = responseEtag

      for (const key of SOURCE_ORDER) {
        const rows = bySource.get(key) ?? []
        await ctx.store.putSourceRecords(key, rows)
        const remote = decoded.sources?.[key]
        const prev = {
          syncedAt: remote?.syncedAt || syncedAt,
          count: rows.length,
          error: String(remote?.error || ''),
          warning: String(remote?.warning || ''),
        }
        metaUpdate[`source:${key}`] = JSON.stringify(prev)
        sourceSummaries.push({
          key,
          label: SOURCES[key].label,
          ok: remote?.ok !== false,
          count: rows.length,
          notModified: false,
          error: prev.error,
          warning: prev.warning,
        })
      }
      await ctx.store.setMeta(metaUpdate)
    }

    ctx.onProgress({ type: 'progress', phase: 'index', done: 2, total: 3, message: '正在整理检索索引…' })
    const index = buildIndex(allRecords, syncedAt)
    await ctx.store.setMeta({ index_total: String(index.n) })

    ctx.onProgress({
      type: 'progress',
      phase: 'done',
      done: 3,
      total: 3,
      message: `同步完成，共 ${index.n.toLocaleString('en-US')} 条资料`,
    })
    return {
      index,
      result: {
        ok: true,
        partial: sourceSummaries.some(s => !s.ok),
        mode: 'snapshot',
        total: index.n,
        raw: allRecords.length,
        syncedAt,
        tookMs: ctx.now() - started,
        sources: sourceSummaries,
      },
    }
  } finally {
    ctx.onCommitting(false)
  }
}

export async function runDirectSync(ctx: SyncContext): Promise<{
  index: MaterialIndex
  result: MaterialSyncResult
}> {
  const started = ctx.now()
  const state = { done: 0, total: 5, pages: {} as Record<string, number> }
  const existingMeta = await ctx.store.getAllMeta()

  const emitProgress = (phase: MaterialProgress['phase'], message: string, source?: SourceKey) => {
    ctx.onProgress({
      type: 'progress',
      phase,
      source,
      done: state.done,
      total: Math.max(state.total, state.done),
      message,
    })
  }

  emitProgress('start', '正在直连 4 个公开资料来源…')

  async function getJsonChecked(url: string, headers: Record<string, string>) {
    checkFetchUrl(url)
    return withRetry(async () => {
      const res = await ctx.transport.getJson(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...headers },
        timeoutMs: 25_000,
        signal: ctx.signal,
      })
      if (res.status === 200 || res.status === 304) return res
      handleHttpError(res.status, res.headers, ctx.now())
    }, ctx.signal)
  }

  async function getBytesChecked(url: string, maxBytes: number) {
    checkFetchUrl(url)
    return withRetry(async () => {
      const res = await ctx.transport.getBytes(url, {
        headers: { 'User-Agent': USER_AGENT },
        timeoutMs: 25_000,
        maxBytes,
        signal: ctx.signal,
      })
      if (res.status === 200 || res.status === 304) return res
      handleHttpError(res.status, res.headers, ctx.now())
    }, ctx.signal)
  }

  async function fetchGithubBlobBytes(
    repo: string,
    branch: string,
    path: string,
    sha: string,
    ghHeaders: Record<string, string>,
  ): Promise<Uint8Array> {
    const rawUrl = `https://raw.githubusercontent.com/${repo}/${branch}/${encodePath(path)}`
    try {
      const res = await getBytesChecked(rawUrl, MAX_PAGE_BYTES)
      if (res.status === 200 && res.data && res.data.byteLength) return res.data
    } catch (error) {
      if (error instanceof MaterialError && error.code === 'MAT_CANCELLED') throw error
    }
    if (sha) {
      const blobUrl = `https://api.github.com/repos/${repo}/git/blobs/${sha}`
      const res = await getJsonChecked(blobUrl, ghHeaders)
      const data = res.data as Record<string, unknown> | null
      if (res.status === 200 && data && data.encoding === 'base64' && typeof data.content === 'string') {
        return base64ToBytes(data.content)
      }
    }
    throw new MaterialError('MAT_UPSTREAM', 'blob 读取失败')
  }

  async function fetchGithub(key: 'openise' | 'sysu' | 'sysu-docs'): Promise<FetchOutcome> {
    const [repo, defaultBranch] = GITHUB_REPOS[key]
    const label = SOURCES[key].label
    const prev = parseSourceMeta(existingMeta[`source:${key}`])
    let branch = String(prev.branch || defaultBranch)
    const etag = Number(prev.count || 0) > 0 && typeof prev.etag === 'string' ? prev.etag : ''
    const ghHeaders: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    }
    const outcome: FetchOutcome = {
      key, ok: false, notModified: false, records: [], warning: '', error: '', code: '', detail: '',
    }
    try {
      let url = `https://api.github.com/repos/${repo}/git/trees/${branch}?recursive=1`
      let res
      try {
        res = await getJsonChecked(url, etag ? { ...ghHeaders, 'If-None-Match': etag } : ghHeaders)
      } catch (err) {
        if (!(err instanceof MaterialError) || !err.message.includes('HTTP 404')) throw err
        const repoRes = await getJsonChecked(`https://api.github.com/repos/${repo}`, ghHeaders)
        const repoData = repoRes.data as Record<string, unknown> | null
        branch = String(repoData?.default_branch || branch)
        url = `https://api.github.com/repos/${repo}/git/trees/${branch}?recursive=1`
        res = await getJsonChecked(url, ghHeaders)
      }

      state.done += 1
      if (res.status === 304) {
        outcome.ok = true
        outcome.notModified = true
        emitProgress('fetch', `${label} 文件目录没有变化`, key)
        return outcome
      }

      const data = res.data as Record<string, unknown> | null
      const tree = data?.tree
      if (!Array.isArray(tree)) throw new MaterialError('MAT_UPSTREAM', 'tree 结构')

      const skipPaths = new Set<string>()
      const extraRecords: MaterialRecord[] = []
      const warnings: string[] = []

      if (key === 'sysu-docs') {
        const prefix = `${SYSU_DOCS_XLSX_DIR}/`
        for (const node of tree) {
          if (
            node && typeof node === 'object'
            && (node as Record<string, unknown>).type === 'blob'
            && typeof (node as Record<string, unknown>).path === 'string'
          ) {
            const p = String((node as Record<string, unknown>).path)
            if (p.startsWith(prefix) && p.toLowerCase().endsWith('.xlsx')) {
              try {
                const rawBytes = await fetchGithubBlobBytes(
                  repo, branch, p, String((node as Record<string, unknown>).sha || ''), ghHeaders,
                )
                const parsed = recordsFromBaiduXlsx(rawBytes, ctx.now(), { source: key })
                extraRecords.push(...parsed.records)
                skipPaths.add(p)
              } catch (err) {
                if (err instanceof MaterialError && err.code === 'MAT_CANCELLED') throw err
                warnings.push('部分百度网盘索引表暂时未读取到')
              }
            }
          }
        }
      }

      const { records } = recordsFromGithubTree(key, repo, branch, tree, ctx.now(), skipPaths)
      records.push(...extraRecords)
      if (records.length > MAX_RECORDS_PER_SOURCE) throw new MaterialError('MAT_TOO_LARGE')
      if (data?.truncated) warnings.push('目录过大，GitHub 只返回了一部分')
      outcome.ok = true
      outcome.records = records
      outcome.etag = res.headers.etag || ''
      outcome.branch = branch
      outcome.warning = [...new Set(warnings)].join('；')
      emitProgress('fetch', `已读取 ${label} 文件目录`, key)
    } catch (err) {
      if (err instanceof MaterialError && err.code === 'MAT_CANCELLED') throw err
      const me = err instanceof MaterialError ? err : new MaterialError('MAT_NETWORK')
      outcome.code = me.code
      outcome.error = me.message
      state.done += 1
      emitProgress('fetch', `${label} 这次没有连上`, key)
    }
    return outcome
  }

  async function fetchArxiv(kind: 'material' | 'package'): Promise<FetchOutcome> {
    const key: SourceKey = kind === 'material' ? 'arxiv' : 'arxiv-pkg'
    const label = SOURCES[key].label
    const path = kind === 'material' ? 'materials' : 'packages'
    const noun = kind === 'material' ? '资料列表' : '课程包'
    const outcome: FetchOutcome = {
      key, ok: false, notModified: false, records: [], warning: '', error: '', code: '', detail: '',
    }

    async function fetchPage(num: number): Promise<Record<string, unknown>> {
      const url = `${ARXIV_ORIGIN}/api/${path}?page=${num}&page_size=${ARXIV_PAGE_SIZE}`
      const res = await getJsonChecked(url, {})
      const data = res.data as Record<string, unknown> | null
      if (!data || !Array.isArray(data.items)) throw new MaterialError('MAT_UPSTREAM', 'items 结构')
      if (Number(data.page || 0) !== num) throw new MaterialError('MAT_UPSTREAM', '页码回显')
      if (Number(data.page_size || 0) !== ARXIV_PAGE_SIZE) throw new MaterialError('MAT_UPSTREAM', 'page_size 回显')
      if (data.items.length > ARXIV_PAGE_SIZE) throw new MaterialError('MAT_UPSTREAM', '单页条数')
      state.done += 1
      emitProgress('fetch', `正在读取破壁计划${noun} ${num} / ${state.pages[key] ?? num}`, key)
      return data
    }

    try {
      const first = await fetchPage(1)
      const totalPages = Math.max(1, Number(first.total_pages || 1))
      if (totalPages > ARXIV_MAX_PAGES) throw new MaterialError('MAT_TOO_LARGE')
      state.pages[key] = totalPages
      state.total += Math.max(0, totalPages - 1)
      const batches: Record<string, unknown>[] = [first]

      if (totalPages > 1) {
        const remaining = Array.from({ length: totalPages - 1 }, (_, i) => i + 2)
        let cursor = 0
        const workers = Array.from({ length: Math.min(ARXIV_CONCURRENCY, remaining.length) }, async () => {
          while (cursor < remaining.length) {
            const pageNum = remaining[cursor++]
            batches.push(await fetchPage(pageNum))
          }
        })
        await Promise.all(workers)
      }

      const items: unknown[] = []
      const seen = new Set<unknown>()
      for (const batch of batches) {
        for (const item of batch.items as unknown[]) {
          const ident = item && typeof item === 'object' ? (item as Record<string, unknown>).id : undefined
          if (seen.has(ident)) continue
          seen.add(ident)
          items.push(item)
        }
      }

      const { records } = recordsFromArxiv(kind, items, ctx.now())
      if (records.length > MAX_RECORDS_PER_SOURCE) throw new MaterialError('MAT_TOO_LARGE')
      outcome.ok = true
      outcome.records = records
      emitProgress('fetch', `已读取破壁计划${noun}`, key)
    } catch (err) {
      if (err instanceof MaterialError && err.code === 'MAT_CANCELLED') throw err
      const me = err instanceof MaterialError ? err : new MaterialError('MAT_NETWORK')
      outcome.code = me.code
      outcome.error = me.message
      emitProgress('fetch', `${label} 这次没有连上`, key)
    }
    return outcome
  }

  const fetches = await Promise.all([
    fetchGithub('openise'),
    fetchGithub('sysu'),
    fetchArxiv('material'),
    fetchArxiv('package'),
    fetchGithub('sysu-docs'),
  ])

  if (!fetches.some(item => item.ok)) {
    const firstErr = fetches.find(item => item.code)
    throw new MaterialError(firstErr?.code || 'MAT_NETWORK', firstErr?.detail || '')
  }

  ctx.onCommitting(true)
  try {
    emitProgress('store', '正在写入本机离线缓存…')
    const syncedAt = ctx.now()
    const allRecords: MaterialRecord[] = []
    const metaUpdate: Record<string, string> = { last_success_at: String(syncedAt) }
    const sourcesOut: MaterialSyncSource[] = []

    for (const fetch of fetches) {
      const prev = parseSourceMeta(existingMeta[`source:${fetch.key}`])
      let count = Number(prev.count || 0)
      if (fetch.ok && !fetch.notModified) {
        await ctx.store.putSourceRecords(fetch.key, fetch.records)
        allRecords.push(...fetch.records)
        count = fetch.records.length
        prev.syncedAt = syncedAt
        prev.count = count
        prev.error = ''
        prev.warning = fetch.warning
        if (fetch.etag) prev.etag = fetch.etag
        if (fetch.branch) prev.branch = fetch.branch
      } else {
        const cached = await ctx.store.getSourceRecords(fetch.key)
        allRecords.push(...cached)
        count = cached.length
        if (fetch.ok) {
          prev.syncedAt = syncedAt
          prev.error = ''
          prev.warning = ''
        } else {
          prev.error = fetch.error
        }
      }
      metaUpdate[`source:${fetch.key}`] = JSON.stringify(prev)
      sourcesOut.push({
        key: fetch.key,
        label: SOURCES[fetch.key].label,
        ok: fetch.ok,
        count,
        notModified: fetch.notModified,
        error: fetch.error,
        warning: fetch.warning,
      })
    }

    await ctx.store.setMeta(metaUpdate)
    emitProgress('index', '正在整理检索索引…')
    const index = buildIndex(allRecords, syncedAt)
    await ctx.store.setMeta({ index_total: String(index.n) })
    emitProgress('done', `同步完成，共 ${index.n.toLocaleString('en-US')} 条资料`)

    return {
      index,
      result: {
        ok: true,
        partial: fetches.some(item => !item.ok),
        mode: 'direct',
        total: index.n,
        raw: allRecords.length,
        syncedAt,
        tookMs: ctx.now() - started,
        sources: sourcesOut,
      },
    }
  } finally {
    ctx.onCommitting(false)
  }
}

export async function runSync(mode: SyncMode, ctx: SyncContext) {
  return mode === 'direct' ? runDirectSync(ctx) : runSnapshotSync(ctx)
}
