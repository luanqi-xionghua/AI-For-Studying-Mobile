/**
 * 纯 TypeScript 解析 .xlsx 中的课程百度网盘分享表（fflate 解压 + 零 DOM 依赖 OOXML 提取）。
 * 可在 Android WebView 与 Node.js 单元测试中一致运行。
 */

import { unzipSync } from 'fflate'
import type { MaterialRecord, SourceKey } from '../materials/types.ts'
import {
  MaterialError, isJunk, makeRecord, nfkc, sha1Hex, validateOpenUrl,
} from './material-index.ts'

const MAX_XLSX_UNCOMPRESSED = 4 * 1024 * 1024
const BAIDU_PAN_URL_RE = /https:\/\/pan\.baidu\.com\/s\/[A-Za-z0-9_-]{8,64}(?:\?pwd=[A-Za-z0-9]{4,8})?/
const BAIDU_PWD_RE = /提取码\s*[:：]\s*([A-Za-z0-9]{4,8})/
const BAIDU_SHARE_NAME_RE = /通过网盘分享的文件\s*[:：]\s*([^\r\n]+)/

const UTF8_DECODER = new TextDecoder('utf-8')

function decodeXmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_m, entity: string) => {
    if (entity === 'amp') return '&'
    if (entity === 'lt') return '<'
    if (entity === 'gt') return '>'
    if (entity === 'quot') return '"'
    if (entity === 'apos') return "'"
    if (entity.startsWith('#x')) {
      const code = Number.parseInt(entity.slice(2), 16)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    }
    return ''
  })
}

function parseSharedStrings(xml: string): string[] {
  const out: string[] = []
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g
  const tRe = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g
  let si: RegExpExecArray | null
  while ((si = siRe.exec(xml)) !== null) {
    let combined = ''
    tRe.lastIndex = 0
    let t: RegExpExecArray | null
    while ((t = tRe.exec(si[1])) !== null) {
      combined += decodeXmlEntities(t[1])
    }
    out.push(combined)
  }
  return out
}

function parseSheetRows(xml: string, shared: string[]): Record<string, string>[] {
  const rows: Record<string, string>[] = []
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g
  const cellRe = /<c\b([^>]*)>([\s\S]*?)<\/c>/g
  const tRe = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g

  let rowMatch: RegExpExecArray | null
  while ((rowMatch = rowRe.exec(xml)) !== null) {
    const cols: Record<string, string> = {}
    cellRe.lastIndex = 0
    let cell: RegExpExecArray | null
    while ((cell = cellRe.exec(rowMatch[1])) !== null) {
      const attrs = cell[1]
      const body = cell[2]
      const refMatch = /\br="([A-Z]+)\d+"/.exec(attrs)
      if (!refMatch) continue
      const col = refMatch[1]
      const typeMatch = /\bt="([^"]+)"/.exec(attrs)
      const cellType = typeMatch ? typeMatch[1] : ''
      let value = ''
      if (cellType === 'inlineStr') {
        tRe.lastIndex = 0
        let t: RegExpExecArray | null
        while ((t = tRe.exec(body)) !== null) value += decodeXmlEntities(t[1])
      } else {
        const vMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body)
        if (vMatch) {
          const raw = decodeXmlEntities(vMatch[1])
          if (cellType === 's') {
            const idx = Number.parseInt(raw, 10)
            value = Number.isInteger(idx) && idx >= 0 && idx < shared.length ? shared[idx] : ''
          } else {
            value = raw
          }
        }
      }
      cols[col] = value
    }
    rows.push(cols)
  }
  return rows
}

export function recordsFromBaiduXlsx(
  rawBytes: Uint8Array,
  fetchedAt: number,
  options: { source?: SourceKey; categoryPrefix?: string } = {},
): { records: MaterialRecord[]; stats: { seen: number; kept: number } } {
  const source: SourceKey = options.source ?? 'sysu-docs'
  const categoryPrefix = options.categoryPrefix ?? 'SYSU-DOCS · 百度网盘'
  if (!(rawBytes instanceof Uint8Array) || !rawBytes.byteLength) {
    throw new MaterialError('MAT_UPSTREAM', 'xlsx 内容为空')
  }

  let totalTargetSize = 0
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(rawBytes, {
      filter(file) {
        const wanted = file.name === 'xl/sharedStrings.xml'
          || (file.name.startsWith('xl/worksheets/sheet') && file.name.endsWith('.xml'))
        if (!wanted) return false
        totalTargetSize += file.originalSize || 0
        if (totalTargetSize > MAX_XLSX_UNCOMPRESSED) {
          throw new MaterialError('MAT_TOO_LARGE')
        }
        return true
      },
    })
  } catch (error) {
    if (error instanceof MaterialError) throw error
    throw new MaterialError('MAT_UPSTREAM', 'xlsx 格式无效')
  }

  const sheetNames = Object.keys(files)
    .filter(name => name.startsWith('xl/worksheets/sheet') && name.endsWith('.xml'))
    .sort()
  if (!sheetNames.length) {
    throw new MaterialError('MAT_UPSTREAM', 'xlsx 缺少工作表')
  }

  const shared = files['xl/sharedStrings.xml']
    ? parseSharedStrings(UTF8_DECODER.decode(files['xl/sharedStrings.xml']))
    : []

  const records: MaterialRecord[] = []
  const seenKeys = new Set<string>()
  let rowCount = 0

  for (const sheetName of sheetNames) {
    const xml = UTF8_DECODER.decode(files[sheetName])
    for (const cols of parseSheetRows(xml, shared)) {
      rowCount += 1
      const course = nfkc(cols.A ?? '')
      const shareText = cols.B ?? ''
      if (!course || !shareText) continue
      const urlMatch = BAIDU_PAN_URL_RE.exec(shareText)
      if (!urlMatch) continue
      let url = urlMatch[0]
      const pwdMatch = BAIDU_PWD_RE.exec(shareText)
      let pwd = pwdMatch ? pwdMatch[1] : ''
      if (!pwd && url.includes('?pwd=')) pwd = url.split('?pwd=')[1] ?? ''
      if (pwd && !url.includes('?pwd=')) url = `${url}?pwd=${pwd}`
      try {
        url = validateOpenUrl(url)
      } catch {
        continue
      }
      const dedup = `${course.toLowerCase()}|${url}`
      if (seenKeys.has(dedup)) continue
      seenKeys.add(dedup)
      const shareMatch = BAIDU_SHARE_NAME_RE.exec(shareText)
      const shareName = shareMatch ? nfkc(shareMatch[1]) : ''
      const category = pwd ? `${categoryPrefix} · 提取码 ${pwd}` : categoryPrefix
      const id = `sdp:${sha1Hex(`${course}|${url}`).slice(0, 15)}`
      const record = makeRecord(
        source,
        id,
        `${course}（百度网盘资料）`,
        course,
        category,
        shareName,
        `${course}.pan`,
        'pan',
        0,
        url,
        fetchedAt,
      )
      if (!isJunk(record)) records.push(record)
    }
  }

  return { records, stats: { seen: rowCount, kept: records.length } }
}
