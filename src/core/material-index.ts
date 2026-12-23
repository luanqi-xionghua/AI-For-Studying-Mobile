/**
 * 资料检索纯计算引擎（1:1 移植自桌面端 backend/services/material_index.py）。
 *
 * 零网络 IO、零 DOM/存储依赖：可直接在 Node 单元测试与 Android WebView 中运行。
 */

import type {
  IntentKey, MaterialHit, MaterialLink, MaterialRecord, MaterialSearchResult,
  MaterialSiteBucket, SiteKey, SourceKey,
} from '../materials/types.ts'
import { SITE_META, SITE_ORDER } from '../materials/types.ts'

// ---------------------------------------------------------------- 常量

export const SOURCES: Record<SourceKey, {
  label: string
  host: 'github.com' | 'arxiv.jaison.ink'
  priority: number
  site: SiteKey
}> = {
  openise: { label: 'OpenISE', host: 'github.com', priority: 0, site: 'openise' },
  sysu: { label: 'SYSU-Exam', host: 'github.com', priority: 1, site: 'sysu' },
  arxiv: { label: '破壁计划', host: 'arxiv.jaison.ink', priority: 2, site: 'arxiv' },
  'arxiv-pkg': { label: '破壁计划 · 课程包', host: 'arxiv.jaison.ink', priority: 3, site: 'arxiv' },
  'sysu-docs': { label: 'SYSU-DOCS', host: 'github.com', priority: 4, site: 'sysu-docs' },
}

export const SOURCE_ORDER: readonly SourceKey[] = ['openise', 'sysu', 'arxiv', 'arxiv-pkg', 'sysu-docs']

export const GITHUB_REPOS: Record<'openise' | 'sysu' | 'sysu-docs', readonly [string, string]> = {
  openise: ['changyicheng1234/OpenISE', 'main'],
  sysu: ['sysuexam/SYSU-Exam', 'master'],
  'sysu-docs': ['luanqi-xionghua/AI-For-Studying-resourse-index', 'main'],
}

const GITHUB_ID_PREFIX: Record<string, string> = { openise: 'oi', sysu: 'sy', 'sysu-docs': 'sd' }
export const SYSU_DOCS_SKIP_NAMES = new Set(['说明.txt', '文件清单.csv'])
export const SYSU_DOCS_XLSX_DIR = 'SYSU-DOCS-Original'
export const ARXIV_ORIGIN = 'https://arxiv.jaison.ink'
export const OPEN_HOSTS = new Set(['github.com', 'arxiv.jaison.ink', 'pan.baidu.com'])

export const DOC_EXT = new Set('pdf doc docx ppt pptx xls xlsx md txt html htm caj zip rar 7z'.split(' '))
export const IMG_EXT = new Set('jpg jpeg png bmp webp heic'.split(' '))
export const BINARY_EXT = new Set('pdf doc docx ppt pptx xls xlsx caj zip rar 7z'.split(' '))
export const SKIP_NAMES = new Set(['readme.md', 'license', 'license.md', '.gitkeep'])

export const FIELD_WEIGHTS = { title: 3.0, course: 2.0, category: 1.2, path: 1.0 } as const
type FieldName = keyof typeof FIELD_WEIGHTS
const FIELD_NAMES: readonly FieldName[] = ['title', 'course', 'category', 'path']

export const K1 = 1.2
export const B = 0.75
export const COURSE_TOKEN_WEIGHT = 0.35
export const COURSE_FACTOR = { match: 4.0, related: 2.0, empty: 0.85, other: 0.4 } as const
export const COVERAGE_GATE = 0.5
export const QUERY_MAX_CHARS = 100
export const RESULT_LIMIT_DEFAULT = 30
export const RESULT_LIMIT_MAX = 50
export const SAME_FILE_MIN_BYTES = 20 * 1024
export const TITLE_MAX = 200
export const COURSE_MAX = 60
export const CATEGORY_MAX = 120
export const PATH_MAX = 500
export const MAX_LINKS = 4

export const FORMAT_RANK: Record<string, number> = {
  pdf: 0, docx: 1, pptx: 2, ppt: 3, md: 4, pan: 4, html: 5, htm: 5,
  xlsx: 6, xls: 6, doc: 7, txt: 8, caj: 8, images: 8,
  zip: 9, rar: 9, '7z': 9,
}

export const FORMAT_LABEL: Record<string, string> = {
  pdf: 'PDF', doc: 'Word', docx: 'Word', ppt: 'PPT', pptx: 'PPT',
  xls: 'Excel', xlsx: 'Excel', md: 'Markdown', txt: '文本',
  html: '网页', htm: '网页', caj: 'CAJ', zip: '压缩包',
  rar: '压缩包', '7z': '压缩包', images: '图片', jpg: '图片',
  jpeg: '图片', png: '图片', bmp: '图片', webp: '图片',
  heic: '图片', pan: '网盘',
}

export const ARXIV_CATEGORY: Record<string, string> = {
  study_material: '学习资料', past_exam: '往年试题', experience: '经验分享',
}

export const ARXIV_SUBCATEGORY: Record<string, string> = {
  lecture: '课件讲义', summary: '复习总结', notes: '笔记',
  past_exam: '往年试题', mock_exam: '模拟题',
  exam_answer: '试题答案', textbook_answer: '课后答案',
}

export const COURSE_ALIASES: Record<string, string> = {
  线代: '线性代数',
  高数: '高等数学',
  计网: '计算机网络',
  模电: '模拟电路',
  数电: '数字电路',
  概统: '概率论与数理统计',
  概率统计: '概率论与数理统计',
  大物: '大学物理',
  大化: '大学化学',
  离散: '离散数学',
  电路基础: '电路原理',
  电路理论基础: '电路原理',
  史纲: '中国近现代史纲要',
  近代史纲: '中国近现代史纲要',
  中国近代史纲要: '中国近现代史纲要',
  马原: '马克思主义基本原理',
  马克思主义原理: '马克思主义基本原理',
  毛概: '毛泽东思想和中国特色社会主义理论体系概论',
  毛中特: '毛泽东思想和中国特色社会主义理论体系概论',
  习概: '习近平新时代中国特色社会主义思想概论',
  'xi概': '习近平新时代中国特色社会主义思想概论',
  军理: '军事理论',
  程设: '程序设计',
  计组: '计算机组成原理',
  数据库: '数据库系统',
  数据库原理: '数据库系统',
  数据库系统原理: '数据库系统',
  数据结构: '数据结构与算法',
  思修: '思想道德与法治',
  思想道德与法制: '思想道德与法治',
}

const NOT_COURSE = new Set(['未分类', '无', '1', '我', '其他资料', '实验报告模板'])
const COURSE_SUFFIX = /(（[^）]*）|\([^)]*\)|[-_][^-_]*$|\d{4}$|[上下]册?$|[一二三四]$|[ⅠⅡ12]$)/
const GRADE_DIR = /^大[一二三四五][上下]$/
const WEAK_TITLE = /^(img|dsc|p|image|scan|扫描件?|photo|微信图片)?[_\- ]?\d{1,20}$/i
const YEAR_RE = /(?<!\d)(19[89]\d|20[0-3]\d)(?!\d)/

export const INTENTS: readonly { key: IntentKey; queryRe: RegExp; titleRe: RegExp; weight: number }[] = [
  {
    key: 'exam',
    queryRe: /期末|期中|试卷|真题|考试|试题|考卷|卷子|刷题|习题|exam|final|midterm/i,
    titleRe: /期末|期中|试卷|真题|考试|试题|考卷|[A-D]卷|样卷|模拟卷|模拟试题|刷题|习题集|exam|final|midterm|test/i,
    weight: 2.0,
  },
  {
    key: 'answer',
    queryRe: /答案|解析|解答|题解|详解/i,
    titleRe: /答案|解析|解答|题解|详解|参考|sol(ution)?s?|answer/i,
    weight: 1.5,
  },
  {
    key: 'notes',
    queryRe: /笔记|知识点|总结|提纲|重点|大纲|梳理|汇总|复习|背诵|宝典/i,
    titleRe: /笔记|知识点|总结|提纲|重点|大纲|梳理|汇总|复习|背诵|宝典|学练结合|考点|大题集锦|思维导图|notes?/i,
    weight: 1.35,
  },
  {
    key: 'slides',
    queryRe: /ppt|课件|讲义|幻灯片|slides?|lecture/i,
    titleRe: /ppt|课件|讲义|幻灯片|slides?|lecture|第\s*\d+\s*[讲章]/i,
    weight: 1.6,
  },
  {
    key: 'report',
    queryRe: /报告|大作业|实验|作业|project|lab|homework/i,
    titleRe: /报告|大作业|实验|作业|lab|project|homework|hw\d*/i,
    weight: 1.25,
  },
]

const INTENT_QUERY_PATTERN = INTENTS.map(item => `(?:${item.queryRe.source})`).join('|')
const INTENT_QUERY_RE_G = new RegExp(INTENT_QUERY_PATTERN, 'gi')
const INTENT_QUERY_RE_ALL = new RegExp(INTENT_QUERY_PATTERN, 'i')
const INTENT_BY_KEY = Object.fromEntries(INTENTS.map(item => [item.key, item])) as Record<IntentKey, (typeof INTENTS)[number]>

const QUERY_FILLER = /课后|题库|资料|复习资料/g
const BOUNDARY_FILLER = new RegExp(
  `(?:${INTENT_QUERY_PATTERN})|(?:课后|题库|资料|复习资料)|的|和|与|及|[上下]册?|[a-d]卷|\\d+|[a-z]+`,
  'gi',
)
const STOPWORDS = new Set('的 了 和 与 及 资料 文件 有没有 求 一下 相关 关于 课程 课 中大 中山大学'.split(' '))
const CONTENT_SPLIT = /[\s,，。.;；:：/\\|、!！?？()（）[\]【】"“”‘’]+/

const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/
const TOKEN_RE = /([\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+)|([a-z0-9][a-z0-9.+#]*)/g
const CONTROL_CHARS_RE = /[\p{Cc}\p{Cf}]/gu

export const MESSAGES: Record<string, string> = {
  MAT_BUSY: '正在同步资料索引，请等这一次完成',
  MAT_TOO_SOON: '刚刚更新过资料索引，请 1 分钟后再试',
  MAT_CANCELLED: '已取消同步',
  MAT_NETWORK: '连不上资料来源，请检查网络后重试',
  MAT_TIMEOUT: '资料来源响应超时',
  MAT_RATE_LIMIT: 'GitHub 暂时限制了访问次数',
  MAT_UPSTREAM: '资料来源返回的数据和预期不符，接口可能已变化',
  MAT_TOO_LARGE: '资料来源返回的数据过大',
  MAT_QUERY: '搜索词无效：请输入 1–100 个字',
  MAT_NOT_FOUND: '这条资料已不在索引里',
  MAT_LINK: '链接不在允许打开的网站范围内',
  MAT_OPEN: '无法调用系统浏览器',
  MAT_DB: '本机资料索引读写失败',
}

export class MaterialError extends Error {
  readonly code: string
  constructor(code: string, detail = '') {
    const message = MESSAGES[code] ?? MESSAGES.MAT_DB
    super(`${code}：${message}${detail ? '：' + detail : ''}`)
    this.name = 'MaterialError'
    this.code = code
  }
}

// ---------------------------------------------------------------- 纯同步 SHA-1（与 Python hashlib.sha1 一致）

const UTF8_ENCODER = new TextEncoder()

export function sha1Hex(text: string): string {
  const input = UTF8_ENCODER.encode(text)
  const bitLen = input.length * 8
  const paddedLen = (((input.length + 9) + 63) >> 6) << 6
  const data = new Uint8Array(paddedLen)
  data.set(input)
  data[input.length] = 0x80
  const view = new DataView(data.buffer)
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false)
  view.setUint32(paddedLen - 4, bitLen >>> 0, false)

  let h0 = 0x67452301
  let h1 = 0xefcdab89
  let h2 = 0x98badcfe
  let h3 = 0x10325476
  let h4 = 0xc3d2e1f0
  const w = new Uint32Array(80)

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false)
    for (let i = 16; i < 80; i++) {
      const x = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]
      w[i] = ((x << 1) | (x >>> 31)) >>> 0
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4
    for (let i = 0; i < 80; i++) {
      let f = 0, k = 0
      if (i < 20) { f = (b & c) | (~b & d); k = 0x5a827999 }
      else if (i < 40) { f = b ^ c ^ d; k = 0x6ed9eba1 }
      else if (i < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8f1bbcdc }
      else { f = b ^ c ^ d; k = 0xca62c1d6 }
      const temp = ((((a << 5) | (a >>> 27)) >>> 0) + f + e + k + w[i]) >>> 0
      e = d; d = c; c = ((b << 30) | (b >>> 2)) >>> 0; b = a; a = temp
    }
    h0 = (h0 + a) >>> 0
    h1 = (h1 + b) >>> 0
    h2 = (h2 + c) >>> 0
    h3 = (h3 + d) >>> 0
    h4 = (h4 + e) >>> 0
  }
  return [h0, h1, h2, h3, h4].map(n => n.toString(16).padStart(8, '0')).join('')
}

// ---------------------------------------------------------------- 归一化与分词

export function nfkc(text: unknown): string {
  if (typeof text !== 'string') return ''
  return text.normalize('NFKC').replace(CONTROL_CHARS_RE, '').trim().replace(/\s+/g, ' ')
}

export function tokenize(text: string): string[] {
  if (typeof text !== 'string' || !text) return []
  const normalized = nfkc(text).toLowerCase()
  const out: string[] = []
  TOKEN_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = TOKEN_RE.exec(normalized)) !== null) {
    const cjk = match[1]
    const word = match[2]
    if (cjk) {
      if (cjk.length === 1) out.push(cjk)
      else for (let i = 0; i < cjk.length - 1; i++) out.push(cjk.slice(i, i + 2))
    } else if (word) {
      const clean = word.replace(/\.+$/, '')
      if (clean) out.push(clean)
    }
  }
  return out
}

export function stemName(fileName: string): string {
  const text = nfkc(fileName)
  const dot = text.lastIndexOf('.')
  return dot > 0 ? text.slice(0, dot) : text
}

function clip(text: string, limit: number): string {
  return nfkc(text).slice(0, limit)
}

function hasCjk(text: string): boolean {
  return CJK_RE.test(text)
}

// ---------------------------------------------------------------- 课程与链接

export function courseKey(name: string): string {
  const s = nfkc(name).toLowerCase().replace(/ /g, '')
  if (!s || NOT_COURSE.has(s)) return ''
  if (COURSE_ALIASES[s]) return COURSE_ALIASES[s]
  let base = s
  for (let i = 0; i < 4; i++) {
    const trimmed = base.replace(COURSE_SUFFIX, '')
    if (trimmed === base || trimmed.length < 2) break
    base = trimmed
    if (COURSE_ALIASES[base]) return COURSE_ALIASES[base]
  }
  return COURSE_ALIASES[base] ?? base
}

export function courseNamesFor(key: string): string[] {
  if (!key) return []
  const names = new Set<string>([key])
  for (const [alias, target] of Object.entries(COURSE_ALIASES)) {
    if (target === key) names.add(alias)
  }
  return [...names].sort((a, b) => b.length - a.length)
}

function courseIndex(path: string, source: SourceKey): number {
  const parts = path.split('/')
  if (source === 'sysu') return parts.length >= 2 ? 0 : -1
  if (source === 'sysu-docs') {
    if (parts.length >= 3) return 1
    return parts.length === 2 ? 0 : -1
  }
  for (let i = 0; i < parts.length - 1; i++) {
    if (parts[i] === '往届课程' && i + 2 <= parts.length - 1) return i + 1
  }
  for (let i = 0; i < parts.length - 1; i++) {
    if (GRADE_DIR.test(parts[i]) && i + 2 <= parts.length - 1) return i + 1
  }
  return -1
}

export function githubCourse(path: string, source: SourceKey): string {
  const idx = courseIndex(path, source)
  if (idx < 0) return ''
  return clip(path.split('/')[idx] ?? '', COURSE_MAX)
}

export function githubCategory(path: string, source: SourceKey): string {
  const idx = courseIndex(path, source)
  if (idx < 0) return ''
  const parts = path.split('/')
  if (source === 'sysu-docs') {
    const extras: string[] = []
    if (idx >= 1) {
      extras.push(parts[0] === 'SYSU-DOCS-Kang' ? '网上打印店资料' : parts[0])
    }
    extras.push(...parts.slice(idx + 1, -1))
    return clip(extras.join(' / '), CATEGORY_MAX)
  }
  return clip(parts.slice(idx + 1, -1).join(' / '), CATEGORY_MAX)
}

export function encodePath(path: string): string {
  return path.split('/').map(seg => encodeURIComponent(seg)).join('/')
}

export function githubBlobUrl(repo: string, branch: string, path: string): string {
  return `https://github.com/${repo}/blob/${branch}/${encodePath(path)}`
}

export function githubTreeUrl(repo: string, branch: string, path: string): string {
  return `https://github.com/${repo}/tree/${branch}/${encodePath(path)}`
}

export function arxivUrl(kind: 'material' | 'package', ident: number): string {
  if (!Number.isInteger(ident) || ident <= 0) throw new Error('资料编号无效')
  return `${ARXIV_ORIGIN}/${kind}/${ident}`
}

export function validateOpenUrl(url: unknown): string {
  if (typeof url !== 'string' || !url) throw new MaterialError('MAT_LINK')
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new MaterialError('MAT_LINK')
  }
  if (
    parsed.protocol !== 'https:'
    || !OPEN_HOSTS.has(parsed.hostname)
    || parsed.username
    || parsed.password
    || (parsed.port !== '' && parsed.port !== '443')
    || parsed.hash
  ) {
    throw new MaterialError('MAT_LINK')
  }
  return url
}

// ---------------------------------------------------------------- 来源解析

export function isJunk(record: MaterialRecord): boolean {
  if (record.ext === 'pan') return !record.title || !record.url
  if (record.size < 256) return true
  if (BINARY_EXT.has(record.ext) && record.size < 1024) return true
  if (!record.title) return true
  const stem = stemName(record.file_name).toLowerCase()
  return stem === 'readme' || stem === 'license'
}

export function makeRecord(
  source: SourceKey,
  id: string,
  title: string,
  course: string,
  category: string,
  path: string,
  fileName: string,
  ext: string,
  size: number,
  url: string,
  fetchedAt: number,
  count = 1,
  year: number | null = null,
  remoteUpdated = '',
): MaterialRecord {
  return {
    id,
    source,
    title: clip(title, TITLE_MAX),
    course: clip(course, COURSE_MAX),
    category: clip(category, CATEGORY_MAX),
    path: clip(path, PATH_MAX),
    file_name: clip(fileName, TITLE_MAX),
    ext: ext.slice(0, 10),
    size: Math.max(0, Math.trunc(size || 0)),
    count: Math.max(1, Math.trunc(count || 1)),
    year,
    url,
    remote_updated: remoteUpdated,
    fetched_at: fetchedAt,
  }
}

export type GithubTreeNode = { path?: unknown; type?: unknown; size?: unknown; sha?: unknown }

export function recordsFromGithubTree(
  source: 'openise' | 'sysu' | 'sysu-docs',
  repo: string,
  branch: string,
  tree: unknown,
  fetchedAt: number,
  skipPaths?: ReadonlySet<string>,
): { records: MaterialRecord[]; stats: { seen: number; kept: number; folders: number } } {
  if (!Array.isArray(tree)) throw new MaterialError('MAT_UPSTREAM', 'tree 结构')
  const prefix = GITHUB_ID_PREFIX[source] ?? 'sy'
  const records: MaterialRecord[] = []
  const images = new Map<string, { path: string; fileName: string; ext: string; size: number }[]>()
  let seen = 0

  for (const node of tree as GithubTreeNode[]) {
    if (!node || typeof node !== 'object' || node.type !== 'blob') continue
    if (typeof node.path !== 'string' || typeof node.size !== 'number' || !Number.isInteger(node.size)) {
      throw new MaterialError('MAT_UPSTREAM', 'tree 结构')
    }
    const path = node.path
    const size = node.size
    seen += 1
    const parts = path.split('/')
    const lastLower = parts[parts.length - 1].toLowerCase()
    if (
      parts.length < 2
      || parts.some(seg => seg.startsWith('.'))
      || parts[0] === 'scripts'
      || SKIP_NAMES.has(lastLower)
      || size <= 0
    ) continue
    if (skipPaths?.has(path)) continue
    if (source === 'sysu-docs' && SYSU_DOCS_SKIP_NAMES.has(lastLower)) continue

    const fileName = parts[parts.length - 1]
    const dot = fileName.lastIndexOf('.')
    const ext = dot > 0 ? fileName.slice(dot + 1).toLowerCase() : ''
    if (DOC_EXT.has(ext)) {
      records.push(makeRecord(
        source,
        `${prefix}:${sha1Hex(path).slice(0, 16)}`,
        stemName(fileName),
        githubCourse(path, source),
        githubCategory(path, source),
        '',
        fileName,
        ext,
        size,
        githubBlobUrl(repo, branch, path),
        fetchedAt,
      ))
    } else if (IMG_EXT.has(ext) && source === 'sysu') {
      const dir = parts.slice(0, -1).join('/')
      const group = images.get(dir)
      if (group) group.push({ path, fileName, ext, size })
      else images.set(dir, [{ path, fileName, ext, size }])
    }
  }

  let folders = 0
  for (const [directory, group] of images) {
    if (group.length === 1) {
      const item = group[0]
      records.push(makeRecord(
        source,
        `${prefix}:${sha1Hex(item.path).slice(0, 16)}`,
        stemName(item.fileName),
        githubCourse(item.path, source),
        githubCategory(item.path, source),
        '',
        item.fileName,
        item.ext,
        item.size,
        githubBlobUrl(repo, branch, item.path),
        fetchedAt,
      ))
      continue
    }
    folders += 1
    const name = directory.split('/').pop() ?? directory
    const totalSize = group.reduce((sum, item) => sum + item.size, 0)
    records.push(makeRecord(
      source,
      `${prefix}:d${sha1Hex(directory).slice(0, 15)}`,
      `${name}（${group.length} 张图片）`,
      githubCourse(directory, source),
      githubCategory(directory, source),
      '',
      directory,
      'images',
      totalSize,
      githubTreeUrl(repo, branch, directory),
      fetchedAt,
      group.length,
    ))
  }

  const kept = records.filter(item => !isJunk(item))
  return { records: kept, stats: { seen, kept: kept.length, folders } }
}

export function recordsFromArxiv(
  kind: 'material' | 'package',
  items: unknown,
  fetchedAt: number,
): { records: MaterialRecord[]; stats: { seen: number; kept: number; folders: number } } {
  if (!Array.isArray(items)) throw new MaterialError('MAT_UPSTREAM', 'items 结构')
  const records: MaterialRecord[] = []
  let missing = 0

  for (const raw of items) {
    if (!raw || typeof raw !== 'object') { missing += 1; continue }
    const item = raw as Record<string, unknown>
    const ident = Number(item.id)
    const fileName = nfkc(item.file_name)
    const title = nfkc(item.title) || stemName(fileName)
    if (!Number.isInteger(ident) || ident <= 0 || !title) { missing += 1; continue }
    const dot = fileName.lastIndexOf('.')
    const ext = dot > 0 ? fileName.slice(dot + 1).toLowerCase() : ''
    const rawYear = item.year
    const year = typeof rawYear === 'number' && Number.isInteger(rawYear) && rawYear >= 1950 && rawYear <= 2100
      ? rawYear
      : null
    const remote = nfkc(item.updated_at).slice(0, 40)

    let record: MaterialRecord
    if (kind === 'package') {
      record = makeRecord(
        'arxiv-pkg',
        `axp:${ident}`,
        title,
        nfkc(item.course_name),
        '课程资料包',
        nfkc(item.description),
        fileName,
        ext || 'zip',
        Number(item.file_size) || 0,
        arxivUrl('package', ident),
        fetchedAt,
        1,
        null,
        remote,
      )
    } else {
      const category = nfkc(item.category)
      const sub = nfkc(item.sub_category)
      const label = [ARXIV_CATEGORY[category] ?? '', ARXIV_SUBCATEGORY[sub] ?? ''].filter(Boolean).join(' ')
      if (!(DOC_EXT.has(ext) || (IMG_EXT.has(ext) && category === 'past_exam'))) continue
      record = makeRecord(
        'arxiv',
        `axm:${ident}`,
        title,
        nfkc(item.course_name),
        label,
        nfkc(item.description),
        fileName,
        ext,
        Number(item.file_size) || 0,
        arxivUrl('material', ident),
        fetchedAt,
        1,
        year,
        remote,
      )
    }
    if (!isJunk(record)) records.push(record)
  }

  if (items.length && missing / items.length > 0.2) {
    throw new MaterialError('MAT_UPSTREAM', 'items 结构')
  }
  return { records, stats: { seen: items.length, kept: records.length, folders: 0 } }
}

// ---------------------------------------------------------------- 快照编解码

export type SnapshotTuple = [
  string, SourceKey, string, string, string, string,
  string, string, number, number, number | null, string,
]

export type SnapshotPayload = {
  schemaVersion: number
  generatedAt: number
  sources: Partial<Record<SourceKey, { count: number; syncedAt: number; ok?: boolean; error?: string; warning?: string }>>
  records: SnapshotTuple[]
}

export function decodeSnapshotPayload(raw: unknown): {
  generatedAt: number
  sources: SnapshotPayload['sources']
  records: MaterialRecord[]
} {
  if (!raw || typeof raw !== 'object') throw new MaterialError('MAT_UPSTREAM', '快照结构无效')
  const payload = raw as Partial<SnapshotPayload>
  if (payload.schemaVersion !== 2 || !Array.isArray(payload.records)) {
    throw new MaterialError('MAT_UPSTREAM', '快照版本不匹配')
  }
  const generatedAt = typeof payload.generatedAt === 'number' && payload.generatedAt > 0
    ? Math.trunc(payload.generatedAt)
    : Date.now()
  const records: MaterialRecord[] = []
  for (const row of payload.records) {
    if (!Array.isArray(row) || row.length < 12) continue
    const source = row[1] as SourceKey
    if (!(source in SOURCES)) continue
    let url: string
    try {
      url = validateOpenUrl(row[11])
    } catch {
      continue
    }
    const year = typeof row[10] === 'number' && row[10] >= 1950 && row[10] <= 2100 ? Math.trunc(row[10]) : null
    const rec = makeRecord(
      source,
      String(row[0] ?? ''),
      String(row[2] ?? ''),
      String(row[3] ?? ''),
      String(row[4] ?? ''),
      String(row[5] ?? ''),
      String(row[6] ?? ''),
      String(row[7] ?? ''),
      Number(row[8]) || 0,
      url,
      generatedAt,
      Number(row[9]) || 1,
      year,
      '',
    )
    if (rec.id && !isJunk(rec)) records.push(rec)
  }
  return { generatedAt, sources: payload.sources ?? {}, records }
}

// ---------------------------------------------------------------- 合并与内存索引

type MergedEntry = {
  id: string
  primary: MaterialRecord
  links: MaterialRecord[]
  course: string
  courseKey: string
  year: number | null
  intentText: string
}

function intentTextOf(primary: MaterialRecord): string {
  let text = primary.title
  if ((primary.source === 'openise' || primary.source === 'sysu') && WEAK_TITLE.test(text)) {
    const parts = primary.path.split('/')
    if (parts.length >= 2) text = `${text} ${parts[parts.length - 2]}`
  }
  return text
}

export function mergeRecords(records: MaterialRecord[]): MergedEntry[] {
  const groups = new Map<string, MaterialRecord[]>()
  const order: string[] = []
  for (const record of records) {
    const key = record.source === 'arxiv-pkg' || record.ext === 'pan'
      ? record.id
      : `${nfkc(record.file_name).toLowerCase()}|${record.size}`
    const list = groups.get(key)
    if (list) list.push(record)
    else { groups.set(key, [record]); order.push(key) }
  }

  const entries: MergedEntry[] = []
  for (const key of order) {
    const group = groups.get(key)!
    group.sort((a, b) => {
      const p = SOURCES[a.source].priority - SOURCES[b.source].priority
      if (p !== 0) return p
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
    })
    const primary = group[0]
    const course = group.find(item => item.course)?.course ?? ''
    let year = group.find(item => item.year !== null)?.year ?? null
    if (year === null) {
      const found = YEAR_RE.exec(primary.title)
      year = found ? Number(found[1]) : null
    }
    entries.push({
      id: primary.id,
      primary,
      links: group.slice(0, MAX_LINKS),
      course,
      courseKey: courseKey(course),
      year,
      intentText: intentTextOf(primary),
    })
  }
  return entries
}

export class MaterialIndex {
  entries: MergedEntry[] = []
  byRecord = new Map<string, MaterialRecord>()
  tf: Record<FieldName, Map<string, number>>[] = []
  lens: Record<FieldName, number>[] = []
  alltok: Set<string>[] = []
  postings = new Map<string, number[]>()
  df = new Map<string, number>()
  avglen: Record<FieldName, number> = { title: 1, course: 1, category: 1, path: 1 }
  n = 0
  courseVocab = new Map<string, string>()
  courseNames: string[] = []
  syncedAt = 0
  rawCount = 0
}

function countTokens(tokens: string[]): Map<string, number> {
  const map = new Map<string, number>()
  for (const t of tokens) map.set(t, (map.get(t) ?? 0) + 1)
  return map
}

export function buildIndex(records: MaterialRecord[], syncedAt: number): MaterialIndex {
  const entries = mergeRecords(records)
  const index = new MaterialIndex()
  index.entries = entries
  index.n = entries.length
  index.syncedAt = syncedAt
  index.rawCount = records.length

  const totals: Record<FieldName, number> = { title: 0, course: 0, category: 0, path: 0 }

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    const primary = entry.primary
    const fields: Record<FieldName, string[]> = {
      title: tokenize(primary.title),
      course: tokenize([entry.course, entry.courseKey, ...courseNamesFor(entry.courseKey)].join(' ')),
      category: tokenize([primary.category, ...entry.links.slice(1).map(item => item.category)].join(' ')),
      path: tokenize([primary.path, ...entry.links.slice(1).map(item => item.path)].join(' ')),
    }
    index.tf.push({
      title: countTokens(fields.title),
      course: countTokens(fields.course),
      category: countTokens(fields.category),
      path: countTokens(fields.path),
    })
    const rowLens: Record<FieldName, number> = {
      title: fields.title.length,
      course: fields.course.length,
      category: fields.category.length,
      path: fields.path.length,
    }
    index.lens.push(rowLens)
    for (const name of FIELD_NAMES) totals[name] += rowLens[name]

    const merged = new Set<string>()
    for (const name of FIELD_NAMES) for (const tok of fields[name]) merged.add(tok)
    index.alltok.push(merged)

    for (const tok of merged) {
      index.df.set(tok, (index.df.get(tok) ?? 0) + 1)
      const list = index.postings.get(tok)
      if (list) list.push(i)
      else index.postings.set(tok, [i])
    }
    for (const link of entry.links) {
      index.byRecord.set(link.id, link)
    }
  }

  for (const name of FIELD_NAMES) {
    index.avglen[name] = (index.n ? totals[name] / index.n : 1) || 1
  }

  for (const entry of entries) {
    const raw = nfkc(entry.course).toLowerCase().replace(/ /g, '')
    if (raw.length >= 2) index.courseVocab.set(raw, entry.courseKey)
    if (entry.courseKey) index.courseVocab.set(entry.courseKey, entry.courseKey)
  }
  for (const [alias, key] of Object.entries(COURSE_ALIASES)) {
    if (alias.length >= 2) index.courseVocab.set(alias, key)
  }
  index.courseNames = [...index.courseVocab.keys()].sort((a, b) => b.length - a.length)
  return index
}

// ---------------------------------------------------------------- 查询解析

export type ParsedQuery = {
  text: string
  tokens: string[]
  weights: Map<string, number>
  courses: { text: string; key: string }[]
  intents: IntentKey[]
  content: string[]
}

function courseHitsForRun(run: string, index: MaterialIndex): { text: string; key: string }[] {
  const used = new Uint8Array(run.length)
  const hits: string[] = []
  for (const name of index.courseNames) {
    if (name.length > run.length) continue
    let start = 0
    while (true) {
      const at = run.indexOf(name, start)
      if (at < 0) break
      let overlap = false
      for (let off = at; off < at + name.length; off++) {
        if (used[off]) { overlap = true; break }
      }
      if (!overlap) {
        for (let off = at; off < at + name.length; off++) used[off] = 1
        hits.push(name)
      }
      start = at + 1
    }
  }
  if (!hits.length) return []
  let leftover = ''
  for (let i = 0; i < run.length; i++) if (!used[i]) leftover += run[i]
  const clean = leftover.replace(BOUNDARY_FILLER, '').trim()
  return hits
    .filter(name => name.length >= 4 || !clean)
    .map(name => ({ text: name, key: index.courseVocab.get(name)! }))
}

export function parseQuery(query: string, index: MaterialIndex): ParsedQuery {
  const text = nfkc(query).slice(0, QUERY_MAX_CHARS).toLowerCase()
  const rawTokens = tokenize(text)
  if (!rawTokens.length) throw new MaterialError('MAT_QUERY')

  const courses: { text: string; key: string }[] = []
  for (const run of text.split(' ')) {
    if (run) courses.push(...courseHitsForRun(run, index))
  }

  // 与 Python 原版保持一致：只要查询命中任一意图正则，收集匹配的意图集合
  // 注意：原版 parse_query 里当存在任一意图词时，intents 按 INTENT 顺序检查；这里精准检查各意图
  const intents: IntentKey[] = INTENT_QUERY_RE_ALL.test(text)
    ? INTENTS.filter(item => item.queryRe.test(text)).map(item => item.key)
    : []

  let rest = text
  for (const item of [...courses].sort((a, b) => b.text.length - a.text.length)) {
    rest = rest.split(item.text).join(' ')
  }
  rest = rest.replace(INTENT_QUERY_RE_G, ' ').replace(QUERY_FILLER, ' ')
  const content = rest
    .split(CONTENT_SPLIT)
    .filter(part => part && !STOPWORDS.has(part) && (hasCjk(part) || part.length >= 2))

  const tokens = [...new Set(rawTokens)]
  const courseTokens = new Set<string>()
  for (const item of courses) for (const tok of tokenize(item.text)) courseTokens.add(tok)
  const weights = new Map<string, number>()
  for (const tok of tokens) weights.set(tok, courseTokens.has(tok) ? COURSE_TOKEN_WEIGHT : 1.0)

  return { text, tokens, weights, courses, intents, content }
}

// ---------------------------------------------------------------- 打分与 4 站分桶检索

function bm25(index: MaterialIndex, row: number, tokens: string[], weights: Map<string, number>): number {
  let score = 0
  const rowTf = index.tf[row]
  const rowLens = index.lens[row]
  for (const field of FIELD_NAMES) {
    const weight = FIELD_WEIGHTS[field]
    const length = rowLens[field] || 0
    const avg = index.avglen[field] || 1
    const norm = 1 - B + B * length / avg
    const counter = rowTf[field]
    for (const tok of tokens) {
      const count = counter.get(tok)
      if (!count) continue
      const df = index.df.get(tok) ?? 0
      if (!df) continue
      const idf = Math.log(1 + (index.n - df + 0.5) / (df + 0.5))
      score += (weights.get(tok) ?? 1) * weight * idf * count * (K1 + 1) / (count + K1 * norm)
    }
  }
  return score
}

function isCovered(term: string, tokens: Set<string>): boolean {
  const parts = tokenize(term)
  if (!parts.length) return false
  let hit = 0
  for (const p of parts) if (tokens.has(p)) hit += 1
  return hit / parts.length >= 0.5
}

function coverageOf(parsed: ParsedQuery, tokens: Set<string>, courseKeys: Set<string>): number {
  const terms: { kind: 'course' | 'content'; text: string; key: string }[] = [
    ...parsed.courses.map(c => ({ kind: 'course' as const, text: c.text, key: c.key })),
    ...parsed.content.map(text => ({ kind: 'content' as const, text, key: '' })),
  ]
  if (terms.length) {
    let hits = 0
    for (const term of terms) {
      if (term.kind === 'course') {
        if (courseKeys.has(term.key) || isCovered(term.text, tokens)) hits += 1
      } else if (isCovered(term.text, tokens)) {
        hits += 1
      }
    }
    return hits / terms.length
  }
  for (const key of courseKeys) {
    if (parsed.courses.some(c => c.key === key)) return 1.0
  }
  if (parsed.intents.length) {
    const joined = [...tokens].sort().join(' ')
    if (parsed.intents.some(key => INTENT_BY_KEY[key].titleRe.test(joined))) return 1.0
  }
  return parsed.tokens.some(tok => tokens.has(tok)) ? 1.0 : 0.0
}

function courseFactorOf(parsed: ParsedQuery, courseKeys: Set<string>): number {
  if (!parsed.courses.length) return 1.0
  for (const item of parsed.courses) {
    if (courseKeys.has(item.key)) return COURSE_FACTOR.match
  }
  if (!courseKeys.size) return COURSE_FACTOR.empty
  for (const own of courseKeys) {
    for (const item of parsed.courses) {
      if (own.includes(item.key) || item.key.includes(own)) return COURSE_FACTOR.related
      if (item.text && own.includes(item.text)) return COURSE_FACTOR.related
    }
  }
  return COURSE_FACTOR.other
}

function intentFactorOf(parsed: ParsedQuery, text: string, ext: string): { factor: number; hits: IntentKey[] } {
  let factor = 1.0
  const hits: IntentKey[] = []
  for (const key of parsed.intents) {
    const def = INTENT_BY_KEY[key]
    if (def.titleRe.test(text) || (key === 'slides' && (ext === 'ppt' || ext === 'pptx'))) {
      factor *= def.weight
      hits.push(key)
    }
  }
  return { factor, hits }
}

function formatLabel(ext: string): string {
  return FORMAT_LABEL[ext] ?? (ext ? ext.toUpperCase() : '文件')
}

function linkOf(record: MaterialRecord): MaterialLink {
  let host: MaterialLink['host'] = SOURCES[record.source].host
  try {
    const parsed = new URL(record.url).hostname
    if (parsed === 'github.com' || parsed === 'arxiv.jaison.ink' || parsed === 'pan.baidu.com') {
      host = parsed
    }
  } catch { /* fallback */ }
  return { id: record.id, source: record.source, label: SOURCES[record.source].label, host }
}

function emptySites(): MaterialSiteBucket[] {
  return SITE_ORDER.map(key => {
    const meta = SITE_META[key]
    return { key: meta.key, label: meta.label, url: meta.url, host: meta.host, total: 0, results: [] }
  })
}

export function searchIndex(
  index: MaterialIndex | null,
  parsed: ParsedQuery,
  options: { query: string; limit?: number; partial?: boolean; tookMs?: number },
): MaterialSearchResult {
  const bind = Math.max(1, Math.min(RESULT_LIMIT_MAX, Math.trunc(options.limit || RESULT_LIMIT_DEFAULT)))
  const base = {
    query: options.query,
    normalized: parsed.text,
    courses: parsed.courses.map(c => ({ text: c.text, key: c.key })),
    intents: [...parsed.intents],
    content: [...parsed.content],
    tookMs: options.tookMs ?? 0,
  }

  if (!index) {
    return {
      ...base,
      found: false,
      reason: 'empty-index',
      results: [],
      total: 0,
      sites: emptySites(),
      indexSyncedAt: 0,
      hints: [],
    }
  }

  const candidates = new Set<number>()
  for (const tok of parsed.tokens) {
    const list = index.postings.get(tok)
    if (list) for (const row of list) candidates.add(row)
  }

  const scored: { score: number; coverage: number; hits: IntentKey[]; entry: MergedEntry }[] = []
  for (const row of candidates) {
    const entry = index.entries[row]
    const keys = entry.courseKey ? new Set([entry.courseKey]) : new Set<string>()
    const coverage = coverageOf(parsed, index.alltok[row], keys)
    if (coverage < COVERAGE_GATE) continue
    const { factor, hits } = intentFactorOf(parsed, entry.intentText, entry.primary.ext)
    const score = bm25(index, row, parsed.tokens, parsed.weights)
      * courseFactorOf(parsed, keys)
      * factor
      * (0.5 + 0.5 * coverage)
    if (score <= 0) continue
    scored.push({ score, coverage, hits, entry })
  }

  scored.sort((a, b) => {
    const sa = Math.round(a.score * 1e6)
    const sb = Math.round(b.score * 1e6)
    if (sa !== sb) return sb - sa
    const ra = FORMAT_RANK[a.entry.primary.ext] ?? 10
    const rb = FORMAT_RANK[b.entry.primary.ext] ?? 10
    if (ra !== rb) return ra - rb
    if (a.entry.primary.title.length !== b.entry.primary.title.length) {
      return a.entry.primary.title.length - b.entry.primary.title.length
    }
    return a.entry.id < b.entry.id ? -1 : a.entry.id > b.entry.id ? 1 : 0
  })

  const seenTitle = new Set<string>()
  const seenFile = new Set<string>()
  const picked: MaterialHit[] = []
  for (const { score, coverage, hits, entry } of scored) {
    const primary = entry.primary
    const ext = primary.ext
    const titleKey = `${nfkc(primary.title).toLowerCase()}|${entry.courseKey}`
    const sizeKey = primary.size >= SAME_FILE_MIN_BYTES && entry.courseKey
      ? `${entry.courseKey}|${primary.size}|${ext}`
      : ''
    if (seenTitle.has(titleKey) || (sizeKey && seenFile.has(sizeKey))) continue
    seenTitle.add(titleKey)
    if (sizeKey) seenFile.add(sizeKey)
    picked.push({
      id: entry.id,
      title: primary.title,
      course: entry.course,
      courseKey: entry.courseKey,
      category: primary.category,
      ext,
      format: formatLabel(ext),
      size: primary.size,
      count: primary.count,
      year: entry.year,
      source: primary.source,
      url: primary.url,
      links: entry.links.map(linkOf),
      score: Math.round(score * 100) / 100,
      coverage: Math.round(coverage * 100) / 100,
      intents: [...hits],
    })
  }

  const sites: MaterialSiteBucket[] = SITE_ORDER.map(siteKey => {
    const meta = SITE_META[siteKey]
    const allowed = new Set<SourceKey>(meta.sources)
    const siteSeenTitle = new Set<string>()
    const siteSeenFile = new Set<string>()
    const sitePicked: MaterialHit[] = []

    for (const { score, coverage, hits, entry } of scored) {
      const siteRecords = entry.links.filter(rec => allowed.has(rec.source))
      if (!siteRecords.length) continue
      const rec = siteRecords[0]
      const ext = rec.ext
      const titleKey = `${nfkc(rec.title).toLowerCase()}|${entry.courseKey}`
      const sizeKey = rec.size >= SAME_FILE_MIN_BYTES && entry.courseKey
        ? `${entry.courseKey}|${rec.size}|${ext}`
        : ''
      if (siteSeenTitle.has(titleKey) || (sizeKey && siteSeenFile.has(sizeKey))) continue
      siteSeenTitle.add(titleKey)
      if (sizeKey) siteSeenFile.add(sizeKey)
      sitePicked.push({
        id: rec.id,
        title: rec.title,
        course: rec.course || entry.course,
        courseKey: entry.courseKey,
        category: rec.category,
        ext,
        format: formatLabel(ext),
        size: rec.size,
        count: rec.count,
        year: rec.year ?? entry.year,
        source: rec.source,
        url: rec.url,
        links: siteRecords.map(linkOf),
        score: Math.round(score * 100) / 100,
        coverage: Math.round(coverage * 100) / 100,
        intents: [...hits],
      })
    }

    return {
      key: meta.key,
      label: meta.label,
      url: meta.url,
      host: meta.host,
      total: sitePicked.length,
      results: sitePicked.slice(0, bind),
    }
  })

  const hints: ('intent-only' | 'stale' | 'partial')[] = []
  if (parsed.intents.length && !parsed.courses.length && !parsed.content.length) hints.push('intent-only')
  if (options.partial) hints.push('partial')

  const anySite = sites.some(bucket => bucket.total > 0)
  const reason: MaterialSearchResult['reason'] = !anySite && !picked.length
    ? (candidates.size ? 'low-coverage' : 'no-match')
    : ''

  return {
    ...base,
    found: anySite || picked.length > 0,
    reason,
    results: picked.slice(0, bind),
    total: picked.length,
    sites,
    indexSyncedAt: index.syncedAt,
    hints,
  }
}
