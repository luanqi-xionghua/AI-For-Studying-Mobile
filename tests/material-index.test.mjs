import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  buildIndex, decodeSnapshotPayload, parseQuery, recordsFromArxiv,
  recordsFromGithubTree, searchIndex, sha1Hex, validateOpenUrl,
} from '../src/core/material-index.ts'

const NOW = 1_766_500_000_000

const OPENISE_TREE = [
  { path: '大一公共课程/大一下/线代/17线代期末试题答案.pdf', type: 'blob', size: 1913880 },
  { path: '智能科学与技术/大二下/计算机网络/2021年秋季学期/真题/12级计网/期末考试答案-2014计算机网络A.pdf', type: 'blob', size: 322939 },
  { path: '智能科学与技术/大二下/计算机网络/2021年秋季学期/复习资料/计算机网络复习提纲.pdf', type: 'blob', size: 2211237 },
  { path: 'README.md', type: 'blob', size: 4096 },
  { path: '.github/workflows/sync.yml', type: 'blob', size: 512 },
]

const SYSU_TREE = [
  { path: '计算机网络/12级计网/期末考试答案-2014计算机网络A.pdf', type: 'blob', size: 322939 },
  { path: '数据库系统原理/08数据库期中试卷/P5069868.JPG', type: 'blob', size: 3145728 },
  { path: '数据库系统原理/08数据库期中试卷/P5069869.JPG', type: 'blob', size: 3145728 },
]

const SYSU_DOCS_TREE = [
  { path: 'README.md', type: 'blob', size: 609 },
  { path: 'SYSU-DOCS-Kang/高等数学/中山大学高数上刷题宝典完整版（26.9.21）.pdf', type: 'blob', size: 6834476 },
  { path: 'SYSU-DOCS-Kang/毛中特/中山大学毛中特背诵宝典（含主观题全梳理）.pdf', type: 'blob', size: 9635975 },
  { path: 'SYSU-DOCS-Kang/说明.txt', type: 'blob', size: 1253 },
  { path: 'SYSU-DOCS-Kang/文件清单.csv', type: 'blob', size: 10209 },
  { path: 'SYSU-DOCS-Original/SYSU-DOCS.xlsx', type: 'blob', size: 11807 },
]

const ARXIV_ITEMS = [
  {
    id: 3683, title: '期末考试答案-2014计算机网络A',
    file_name: '期末考试答案-2014计算机网络A.pdf', file_size: 322939,
    course_name: '计算机网络', category: 'study_material', sub_category: 'other', year: 2014, description: '',
  },
  {
    id: 5320, title: 'tiny-junk', file_name: 'mat.txt', file_size: 40,
    course_name: null, category: 'study_material', sub_category: 'other', year: null, description: '',
  },
]

test('sha1Hex 与 Node crypto.createHash(sha1) 逐字节一致', () => {
  for (const sample of ['', 'abc', 'SYSU-DOCS-Kang/高等数学/中山大学高数上.pdf', 'a'.repeat(200)]) {
    const expected = createHash('sha1').update(sample, 'utf8').digest('hex')
    assert.equal(sha1Hex(sample), expected)
  }
})

test('GitHub 与破壁计划解析过滤规则及 4 站独立分桶检索', () => {
  const oi = recordsFromGithubTree('openise', 'changyicheng1234/OpenISE', 'main', OPENISE_TREE, NOW).records
  const sy = recordsFromGithubTree('sysu', 'sysuexam/SYSU-Exam', 'master', SYSU_TREE, NOW).records
  const sd = recordsFromGithubTree(
    'sysu-docs',
    'luanqi-xionghua/AI-For-Studying-resourse-index',
    'main',
    SYSU_DOCS_TREE,
    NOW,
    new Set(['SYSU-DOCS-Original/SYSU-DOCS.xlsx']),
  ).records
  const ax = recordsFromArxiv('material', ARXIV_ITEMS, NOW).records

  assert.equal(oi.length, 3)
  assert.equal(sy.length, 2)
  assert.equal(sy.find(r => r.ext === 'images')?.count, 2)
  assert.equal(sd.length, 2)
  assert.equal(sd[0].course, '高等数学')
  assert.equal(sd[0].category, '网上打印店资料')
  assert.equal(ax.length, 1)

  const index = buildIndex([...oi, ...sy, ...sd, ...ax], NOW)

  // 跨站共有文件在 OpenISE、SYSU-Exam、破壁计划 3 个桶里各自出现且 links 只归属该站
  const netRes = searchIndex(index, parseQuery('2014 计算机网络 A卷 答案', index), { query: '2014 计算机网络 A卷 答案' })
  assert.equal(netRes.found, true)
  assert.deepEqual(netRes.sites.map(s => s.key), ['openise', 'sysu', 'arxiv', 'sysu-docs'])
  const bySite = Object.fromEntries(netRes.sites.map(s => [s.key, s]))
  for (const [key, host] of [['openise', 'github.com'], ['sysu', 'github.com'], ['arxiv', 'arxiv.jaison.ink']]) {
    assert.equal(bySite[key].total, 1, key)
    assert.equal(bySite[key].results[0].links.length, 1)
    assert.equal(bySite[key].results[0].links[0].source, key)
    assert.equal(bySite[key].results[0].links[0].host, host)
  }
  assert.equal(bySite['sysu-docs'].total, 0)

  // 课程别名：毛概命中毛中特
  const maoRes = searchIndex(index, parseQuery('毛概', index), { query: '毛概' })
  assert.equal(maoRes.found, true)
  assert.equal(maoRes.sites.find(s => s.key === 'sysu-docs')?.total, 1)

  // 覆盖率闸门拦住无关词
  const miss = searchIndex(index, parseQuery('量子色动力学', index), { query: '量子色动力学' })
  assert.equal(miss.found, false)
  assert.equal(miss.sites.every(s => s.total === 0), true)
})

test('快照解码过滤非法域名并保留合规记录', () => {
  const decoded = decodeSnapshotPayload({
    schemaVersion: 2,
    generatedAt: NOW,
    sources: { 'sysu-docs': { count: 2, syncedAt: NOW, ok: true } },
    records: [
      ['sdp:1234567890abcde', 'sysu-docs', '线性代数（百度网盘资料）', '线性代数', 'SYSU-DOCS · 百度网盘 · 提取码 SYSU', '线性代数', '线性代数.pan', 'pan', 0, 1, null, 'https://pan.baidu.com/s/1e6eTcvR8s9n80zyLFf95BA?pwd=SYSU'],
      ['sd:badbadbadbadbad1', 'sysu-docs', '恶意链接', '线性代数', '', '', 'x.pdf', 'pdf', 4096, 1, null, 'https://evil.example/x.pdf'],
    ],
  })
  assert.equal(decoded.records.length, 1)
  assert.equal(decoded.records[0].ext, 'pan')
})

test('validateOpenUrl 严格执行 HTTPS 与白名单', () => {
  assert.ok(validateOpenUrl('https://github.com/luanqi-xionghua/AI-For-Studying-resourse-index/blob/main/a.pdf'))
  assert.ok(validateOpenUrl('https://arxiv.jaison.ink/material/1'))
  assert.ok(validateOpenUrl('https://pan.baidu.com/s/1e6eTcvR8s9n80zyLFf95BA?pwd=SYSU'))
  for (const bad of [
    'http://github.com/a/b',
    'https://evil.example/a',
    'https://github.com/a#frag',
    'https://user:pass@github.com/a',
    'javascript:alert(1)',
  ]) {
    assert.throws(() => validateOpenUrl(bad), /MAT_LINK/)
  }
})
