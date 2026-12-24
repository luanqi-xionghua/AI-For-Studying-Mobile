/** 手机端资料检索前端契约：类型、常量与错误文案映射（纯类型与纯函数，无副作用）。 */

export type SourceKey = 'openise' | 'sysu' | 'arxiv' | 'arxiv-pkg' | 'sysu-docs'
export type SiteKey = 'openise' | 'sysu' | 'arxiv' | 'sysu-docs'
export type IntentKey = 'exam' | 'answer' | 'notes' | 'slides' | 'report'
export type SyncPhase = 'start' | 'fetch' | 'store' | 'index' | 'done'
export type SyncMode = 'snapshot' | 'direct'

export type MaterialRecord = {
  id: string
  source: SourceKey
  title: string
  course: string
  category: string
  path: string
  file_name: string
  ext: string
  size: number
  count: number
  year: number | null
  url: string
  remote_updated: string
  fetched_at: number
}

export type MaterialSourceStatus = {
  key: SourceKey
  label: string
  count: number
  syncedAt: number
  error: string
  warning: string
}

export type MaterialStatus = {
  state: 'empty' | 'ready'
  total: number
  raw: number
  syncedAt: number
  attemptedAt: number
  stale: boolean
  syncing: boolean
  syncMode: SyncMode
  sources: MaterialSourceStatus[]
}

export type MaterialProgress = {
  type: 'progress'
  phase: SyncPhase
  source?: SourceKey
  done: number
  total: number
  message: string
}

export type MaterialSyncSource = {
  key: SourceKey
  label: string
  ok: boolean
  count: number
  notModified: boolean
  error: string
  warning: string
}

export type MaterialSyncResult = {
  ok: true
  partial: boolean
  mode: SyncMode
  total: number
  raw: number
  syncedAt: number
  tookMs: number
  sources: MaterialSyncSource[]
}

export type MaterialLink = {
  id: string
  source: SourceKey
  label: string
  host: 'github.com' | 'arxiv.jaison.ink' | 'pan.baidu.com'
}

export type MaterialHit = {
  id: string
  title: string
  course: string
  courseKey: string
  category: string
  ext: string
  format: string
  size: number
  count: number
  year: number | null
  source: SourceKey
  url: string
  links: MaterialLink[]
  score: number
  coverage: number
  intents: IntentKey[]
}

export type MaterialSiteBucket = {
  key: SiteKey
  label: string
  url: string
  host: string
  total: number
  results: MaterialHit[]
}

export type MaterialSearchResult = {
  query: string
  normalized: string
  found: boolean
  reason: '' | 'no-match' | 'low-coverage' | 'empty-index'
  courses: { text: string; key: string }[]
  intents: IntentKey[]
  content: string[]
  results: MaterialHit[]
  total: number
  sites: MaterialSiteBucket[]
  tookMs: number
  indexSyncedAt: number
  hints: ('intent-only' | 'stale' | 'partial')[]
}

export const MATERIALS_STORAGE_KEY = 'yueqian.mobile.materials.v1'

export const MATERIALS_LIMITS = Object.freeze({
  query: 100,
  recent: 8,
  results: 30,
  rerankCandidates: 12,
  rerankCache: 30,
  reasonChars: 40,
  rewriteChars: 60,
  rewriteTimeoutMs: 15_000,
  rerankTimeoutMs: 60_000,
  rerankOutputChars: 8_000,
})

export const INTENT_LABELS: Record<IntentKey, string> = {
  exam: '考试真题',
  answer: '答案解析',
  notes: '笔记总结',
  slides: '课件讲义',
  report: '实验与作业',
}

export const SOURCE_LABELS: Record<SourceKey, string> = {
  openise: 'OpenISE',
  sysu: 'SYSU-Exam',
  arxiv: '破壁计划',
  'arxiv-pkg': '破壁计划 · 课程包',
  'sysu-docs': 'SYSU-DOCS',
}

export const SITE_ORDER: readonly SiteKey[] = ['openise', 'sysu', 'arxiv', 'sysu-docs']

export const SITE_META: Record<SiteKey, {
  key: SiteKey
  label: string
  url: string
  shortUrl: string
  host: string
  sources: readonly SourceKey[]
}> = {
  openise: {
    key: 'openise',
    label: 'OpenISE',
    url: 'https://github.com/changyicheng1234/OpenISE',
    shortUrl: 'github.com/changyicheng1234/OpenISE',
    host: 'github.com',
    sources: ['openise'],
  },
  sysu: {
    key: 'sysu',
    label: 'SYSU-Exam',
    url: 'https://github.com/sysuexam/SYSU-Exam',
    shortUrl: 'github.com/sysuexam/SYSU-Exam',
    host: 'github.com',
    sources: ['sysu'],
  },
  arxiv: {
    key: 'arxiv',
    label: '破壁计划',
    url: 'https://arxiv.jaison.ink',
    shortUrl: 'arxiv.jaison.ink',
    host: 'arxiv.jaison.ink',
    sources: ['arxiv', 'arxiv-pkg'],
  },
  'sysu-docs': {
    key: 'sysu-docs',
    label: 'SYSU-DOCS',
    url: 'https://github.com/luanqi-xionghua/AI-For-Studying-resourse-index',
    shortUrl: 'github.com/luanqi-xionghua/AI-For-Studying-resourse-index',
    host: 'github.com',
    sources: ['sysu-docs'],
  },
}

export type MaterialsClient = {
  status(): Promise<MaterialStatus>
  sync(onProgress: (event: MaterialProgress) => void, mode?: SyncMode): Promise<MaterialSyncResult>
  cancel(): Promise<{ cancelled: boolean; reason?: 'idle' | 'committing' }>
  search(query: string, limit?: number): Promise<MaterialSearchResult>
  open(id: string): Promise<{ opened: true; host: string }>
  clear(): Promise<{ cleared: true }>
  getSyncMode(): Promise<SyncMode>
  setSyncMode(mode: SyncMode): Promise<void>
}

const FRIENDLY: Record<string, string> = {
  MAT_BUSY: '正在同步，请等这一次完成。',
  MAT_TOO_SOON: '刚刚更新过，请 1 分钟后再试。',
  MAT_CANCELLED: '已取消同步，继续使用原来的索引。',
  MAT_NETWORK: '连不上资料来源，请检查网络后重试。已有的索引仍可继续搜索。',
  MAT_TIMEOUT: '资料来源响应太慢，已停止。请稍后重试。',
  MAT_UPSTREAM: '资料来源返回的数据和预期不符，已保留原来的索引。',
  MAT_TOO_LARGE: '资料来源返回的数据过大，已停止读取。',
  MAT_QUERY: '请输入要找的课程或关键词。',
  MAT_NOT_FOUND: '这条资料已不在索引里，请重新搜索。',
  MAT_LINK: '这个链接不在允许打开的网站范围内。',
  MAT_OPEN: '无法打开系统浏览器。可以点「复制链接」后自行粘贴打开。',
  MAT_DB: '本机资料索引读写失败，可在设置里清空本地索引后重新同步。',
}

export function materialErrorCode(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error ?? '')
  const match = /^(MAT_[A-Z_]+)：(.*)$/s.exec(text.trim())
  return match ? match[1] : ''
}

export function friendlyMaterialError(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error ?? '')
  const match = /^(MAT_[A-Z_]+)：(.*)$/s.exec(text.trim())
  if (!match) return '本地资料服务出错，请重试。'
  const [, code, detail] = match
  if (code === 'MAT_RATE_LIMIT') {
    const extra = (detail ?? '').replace(/^GitHub 暂时限制了访问次数[：:]?/, '').trim()
    return extra
      ? `GitHub 暂时限制了访问次数，${extra}。可切换为「加速快照」同步。`
      : 'GitHub 暂时限制了访问次数。可切换为「加速快照」同步。'
  }
  return FRIENDLY[code] || '本地资料服务出错，请重试。'
}

export function relativeTime(at: number, now: number): string {
  if (!at) return '尚未同步'
  const diff = Math.max(0, now - at)
  if (diff < 60_000) return '刚刚'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`
  const date = new Date(at)
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`
}
