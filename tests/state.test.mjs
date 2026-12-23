import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gzipSync } from 'fflate'
import { createMobileMaterialsClient } from '../src/core/client.ts'
import { MemoryMaterialsStore } from '../src/core/storage.ts'
import { createMaterialsState } from '../src/materials/state.ts'

const encoder = new TextEncoder()

function memoryStorage() {
  const map = new Map()
  return {
    getItem: k => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: k => map.delete(k),
  }
}

function makeSnapshotGz(now) {
  const payload = {
    schemaVersion: 2,
    generatedAt: now,
    sources: {
      openise: { count: 1, syncedAt: now, ok: true },
      sysu: { count: 1, syncedAt: now, ok: true },
      arxiv: { count: 1, syncedAt: now, ok: true },
      'arxiv-pkg': { count: 0, syncedAt: now, ok: true },
      'sysu-docs': { count: 2, syncedAt: now, ok: true },
    },
    records: [
      ['oi:1111111111111111', 'openise', '17线代期末试题答案', '线性代数', '真题', '', '17线代期末试题答案.pdf', 'pdf', 102400, 1, 2017, 'https://github.com/changyicheng1234/OpenISE/blob/main/a.pdf'],
      ['sy:2222222222222222', 'sysu', '18线代期末试卷', '线性代数', '', '', '18线代期末试卷.pdf', 'pdf', 204800, 1, 2018, 'https://github.com/sysuexam/SYSU-Exam/blob/master/b.pdf'],
      ['axm:100', 'arxiv', '线性代数笔记', '线性代数', '笔记', '', '线性代数笔记.pdf', 'pdf', 51200, 1, 2022, 'https://arxiv.jaison.ink/material/100'],
      ['sd:3333333333333333', 'sysu-docs', '中山大学线性代数期末真题及详解', '线性代数', '网上打印店资料', '', '中山大学线性代数期末真题及详解.pdf', 'pdf', 10402866, 1, null, 'https://github.com/luanqi-xionghua/AI-For-Studying-resourse-index/blob/main/c.pdf'],
      ['sdp:444444444444444', 'sysu-docs', '线性代数（百度网盘资料）', '线性代数', 'SYSU-DOCS · 百度网盘 · 提取码 SYSU', '线性代数', '线性代数.pan', 'pan', 0, 1, null, 'https://pan.baidu.com/s/1e6eTcvR8s9n80zyLFf95BA?pwd=SYSU'],
    ],
  }
  return gzipSync(encoder.encode(JSON.stringify(payload)))
}

test('快照同步、4 网站分站选择（默认不展开）与打开链接全链路', async () => {
  let now = 1_766_500_000_000
  const openedUrls = []
  const gz = makeSnapshotGz(now)
  const store = new MemoryMaterialsStore()
  const client = createMobileMaterialsClient({
    store,
    now: () => now,
    openUrl: async url => { openedUrls.push(url); return { opened: true, host: new URL(url).hostname } },
    transport: {
      async getJson() { throw new Error('unexpected json call in snapshot mode') },
      async getBytes(url, { headers }) {
        if (headers?.['If-None-Match'] === '"snap-1"') return { status: 304, headers: { etag: '"snap-1"' }, data: null }
        return { status: 200, headers: { etag: '"snap-1"' }, data: gz }
      },
    },
  })
  const state = createMaterialsState({ client, storage: memoryStorage(), now: () => now })
  await state.init()
  assert.equal(state.view.value, 'unsynced')

  await state.startSync()
  assert.equal(state.view.value, 'idle')
  assert.equal(state.statusView.value.total, 5)

  // 搜索线代：结果页先只陈列 4 个网站，displayed 为空
  await state.submit('线代')
  assert.equal(state.view.value, 'results')
  assert.equal(state.state.search.selectedSite, null)
  assert.deepEqual(state.displayed.value, [])
  assert.equal(state.siteBuckets.value.length, 4)
  const counts = Object.fromEntries(state.siteBuckets.value.map(b => [b.key, b.total]))
  assert.deepEqual(counts, { openise: 1, sysu: 1, arxiv: 1, 'sysu-docs': 2 })

  // 点击 SYSU-DOCS：只显示 SYSU-DOCS 的 2 条，且点百度网盘链接通过白名单打开
  state.toggleSite('sysu-docs')
  assert.equal(state.displayed.value.length, 2)
  const panHit = state.displayed.value.find(h => h.ext === 'pan')
  assert.ok(panHit)
  const err = await state.open(panHit.links[0])
  assert.equal(err, '')
  assert.equal(openedUrls[0], 'https://pan.baidu.com/s/1e6eTcvR8s9n80zyLFf95BA?pwd=SYSU')

  // 再次点击收起结果
  state.toggleSite('sysu-docs')
  assert.equal(state.state.search.selectedSite, null)
  assert.deepEqual(state.displayed.value, [])

  // 2 分钟后再同步命中 ETag 304
  now += 120_000
  await state.startSync()
  assert.equal(state.state.sync.result?.sources.every(s => s.notModified), true)
})

test('快照全部失败时记录 failedMode=snapshot 以便界面提供直连原站回退', async () => {
  const store = new MemoryMaterialsStore()
  const client = createMobileMaterialsClient({
    store,
    transport: {
      async getJson() { return { status: 503, headers: {}, data: null } },
      async getBytes() { return { status: 503, headers: {}, data: null } },
    },
  })
  const state = createMaterialsState({ client, storage: memoryStorage(), now: () => Date.now() })
  await state.init()
  await state.startSync()
  assert.equal(state.view.value, 'first-sync-failed')
  assert.equal(state.state.sync.failedMode, 'snapshot')
})
