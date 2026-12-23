import { test } from 'node:test'
import assert from 'node:assert/strict'
import { zipSync } from 'fflate'
import { recordsFromBaiduXlsx } from '../src/core/xlsx-parser.ts'

const encoder = new TextEncoder()

function xmlEscape(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function makeXlsx(rows) {
  const shared = []
  const idxMap = new Map()
  const intern = text => {
    if (!idxMap.has(text)) { idxMap.set(text, shared.length); shared.push(text) }
    return idxMap.get(text)
  }
  const rowXml = rows.map(([a, b], i) => {
    const r = i + 1
    return `<row r="${r}"><c r="A${r}" t="s"><v>${intern(a)}</v></c><c r="B${r}" t="s"><v>${intern(b)}</v></c></row>`
  }).join('')
  const ssXml = `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${shared.map(t => `<si><t>${xmlEscape(t)}</t></si>`).join('')}</sst>`
  const sheetXml = `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowXml}</sheetData></worksheet>`
  return zipSync({
    'xl/sharedStrings.xml': encoder.encode(ssXml),
    'xl/worksheets/sheet1.xml': encoder.encode(sheetXml),
  })
}

test('纯 TS .xlsx 解析器提取百度网盘链接与提取码并拦截恶意域名', () => {
  const bytes = makeXlsx([
    ['线性代数', '通过网盘分享的文件：线性代数\n链接: https://pan.baidu.com/s/1e6eTcvR8s9n80zyLFf95BA?pwd=SYSU 提取码: SYSU'],
    ['中国近现代史纲要', '通过网盘分享的文件：史纲\n链接: https://pan.baidu.com/s/1To27aE5hP9vSuPOvr5U7HQ 提取码: SYSU'],
    ['恶意测试', '链接: https://evil.example/s/1234567890 提取码: ABCD'],
  ])
  const { records, stats } = recordsFromBaiduXlsx(bytes, 1_766_500_000_000)
  assert.equal(stats.seen, 3)
  assert.equal(records.length, 2)
  assert.equal(records[0].course, '线性代数')
  assert.equal(records[0].ext, 'pan')
  assert.ok(records[0].id.startsWith('sdp:'))
  assert.equal(records[1].url, 'https://pan.baidu.com/s/1To27aE5hP9vSuPOvr5U7HQ?pwd=SYSU')
  assert.equal(records[1].path, '史纲')
  assert.ok(records[1].category.includes('提取码 SYSU'))
})

test('损坏的 zip 抛出 MAT_UPSTREAM', () => {
  assert.throws(() => recordsFromBaiduXlsx(new Uint8Array([1, 2, 3, 4]), 1000), /MAT_UPSTREAM/)
})
