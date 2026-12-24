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
      openise: { count: 3, syncedAt: now, ok: true },
      sysu: { count: 1, syncedAt: now, ok: true },
      arxiv: { count: 1, syncedAt: now, ok: true },
      'arxiv-pkg': { count: 0, syncedAt: now, ok: true },
      'sysu-docs': { count: 2, syncedAt: now, ok: true },
    },
    records: [
      ['oi:1111111111111111', 'openise', '17线代期末试题答案', '线性代数', '真题', '', '17线代期末试题答案.pdf', 'pdf', 102400, 1, 2017, 'https://github.com/changyicheng1234/OpenISE/blob/main/a.pdf'],
      ['oi:1111111111111112', 'openise', '22线性代数期末试卷及详解', '线性代数', '真题', '', '22线性代数期末试卷及详解.pdf', 'pdf', 180000, 1, 2022, 'https://github.com/changyicheng1234/OpenISE/blob/main/a2.pdf'],
      ['oi:1111111111111113', 'openise', '线代笔记汇总', '线性代数', '笔记', '', '线代笔记汇总.pdf', 'pdf', 90000, 1, 2020, 'https://github.com/changyicheng1234/OpenISE/blob/main/a3.pdf'],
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
  assert.equal(state.statusView.value.total, 7)

  // 搜索线代：结果页先只陈列 4 个网站，displayed 为空
  await state.submit('线代')
  assert.equal(state.view.value, 'results')
  assert.equal(state.state.search.selectedSite, null)
  assert.deepEqual(state.displayed.value, [])
  assert.equal(state.siteBuckets.value.length, 4)
  const counts = Object.fromEntries(state.siteBuckets.value.map(b => [b.key, b.total]))
  assert.deepEqual(counts, { openise: 3, sysu: 1, arxiv: 1, 'sysu-docs': 2 })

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

test('AI 辅助：搜索改写、按需单站重排、缓存命中与关闭开关回落', async () => {
  const now = 1_766_500_000_000
  const gz = makeSnapshotGz(now)
  const store = new MemoryMaterialsStore()
  const client = createMobileMaterialsClient({
    store,
    now: () => now,
    transport: {
      async getJson() { throw new Error('unexpected') },
      async getBytes() { return { status: 200, headers: {}, data: gz } },
    },
  })

  let rewriteCalls = 0
  let rerankCalls = 0
  const state = createMaterialsState({
    client,
    storage: memoryStorage(),
    now: () => now,
    rerankAvailable: () => ({ ok: true, reason: '' }),
    rewrite: async ({ query }) => {
      rewriteCalls++
      return query === '线代 期末' ? '线性代数 期末试卷' : query
    },
    rerank: async ({ items }) => {
      rerankCalls++
      const reversed = [...items].reverse().map(i => i.id)
      return {
        order: reversed,
        reasons: { [reversed[0]]: '优先推荐：题答齐全' },
        model: 'deepseek-chat',
      }
    },
  })

  await state.init()
  await state.startSync()
  state.setAiRerank(true)

  // 搜索触发改写，但不自动触发重排（尚未点击任何网站）
  await state.submit('线代 期末')
  assert.equal(rewriteCalls, 1)
  assert.equal(rerankCalls, 0)
  assert.equal(state.state.search.rewritten, '线性代数 期末试卷')

  // 点击 OpenISE（3 条结果 ≥ 3）：触发 AI 重排
  state.selectSite('openise')
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(rerankCalls, 1)
  assert.equal(state.state.rerank.status, 'done')
  const firstAfterRerank = state.displayed.value[0].id
  assert.equal(state.state.rerank.reasons[firstAfterRerank], '优先推荐：题答齐全')

  // 切到其他站再切回 OpenISE：命中 LRU 缓存，不重复调用模型
  state.selectSite('sysu-docs')
  state.selectSite('openise')
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(rerankCalls, 1)
  assert.equal(state.displayed.value[0].id, firstAfterRerank)

  // 关闭 AI 辅助开关后恢复本地排序并清空理由
  state.setAiRerank(false)
  assert.equal(state.state.rerank.status, 'off')
  assert.deepEqual(state.state.rerank.reasons, {})
})

test('AI 辅助：改写结果无命中时静默回落原始查询', async () => {
  const now = 1_766_500_000_000
  const gz = makeSnapshotGz(now)
  const store = new MemoryMaterialsStore()
  const client = createMobileMaterialsClient({
    store,
    now: () => now,
    transport: {
      async getJson() { throw new Error('unexpected') },
      async getBytes() { return { status: 200, headers: {}, data: gz } },
    },
  })

  const state = createMaterialsState({
    client,
    storage: memoryStorage(),
    now: () => now,
    rerankAvailable: () => ({ ok: true, reason: '' }),
    rewrite: async () => '量子场论 完全不存在的课程',
  })

  await state.init()
  await state.startSync()
  state.setAiRerank(true)
  await state.submit('线代')
  assert.equal(state.view.value, 'results')
  assert.equal(state.state.search.rewritten, '')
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
