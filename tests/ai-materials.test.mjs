import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildAiRequest, completeAi, extractAiText, friendlyAiHttpError,
  resolveAiEndpoint, testAiConnection,
} from '../src/ai/client.ts'
import {
  applyRerank, discoverTimeouts, parseRerank, parseRewrite,
  rerankMaterials, rewriteQuery, serializeCandidates,
} from '../src/ai/materials.ts'
import {
  aiAvailability, defaultMobileAiSettings, normalizeMobileAiSettings, validateAiBaseUrl,
} from '../src/ai/settings.ts'

test('ai-settings: HTTPS 强校验与可用性判断', () => {
  assert.equal(validateAiBaseUrl('https://api.deepseek.com/').ok, true)
  assert.equal(validateAiBaseUrl('http://api.deepseek.com').ok, false)
  assert.equal(validateAiBaseUrl('https://user:pass@api.deepseek.com').ok, false)
  assert.equal(validateAiBaseUrl('').ok, false)

  const def = defaultMobileAiSettings()
  assert.deepEqual(aiAvailability(def), { ok: false, reason: 'no-key' })
  assert.deepEqual(aiAvailability({ ...def, apiKey: 'sk-test-1234' }), { ok: true, reason: '' })
  // 自定义接口允许无 Key（例如内部白名单网关），但仍须 HTTPS + 模型名
  const custom = normalizeMobileAiSettings({
    provider: 'custom',
    baseUrl: 'https://relay.example.com/v1',
    protocol: 'chat',
    model: 'my-model',
    apiKey: '',
  })
  assert.deepEqual(aiAvailability(custom), { ok: true, reason: '' })
})

test('ai-client: 三种协议请求组装、端点拼接与响应解析', () => {
  assert.equal(resolveAiEndpoint('https://api.deepseek.com/', 'chat'), 'https://api.deepseek.com/chat/completions')
  assert.equal(resolveAiEndpoint('https://api.openai.com/v1', 'responses'), 'https://api.openai.com/v1/responses')
  assert.equal(resolveAiEndpoint('https://api.anthropic.com', 'anthropic'), 'https://api.anthropic.com/v1/messages')
  assert.equal(resolveAiEndpoint('https://proxy.example.com/v1', 'anthropic'), 'https://proxy.example.com/v1/messages')

  // DeepSeek chat + thinking
  const dsReq = buildAiRequest({
    version: 1,
    provider: 'deepseek',
    baseUrl: 'https://api.deepseek.com',
    protocol: 'chat',
    model: 'deepseek-reasoner',
    effort: 'low',
    apiKey: 'sk-ds-demo',
  }, { systemPrefix: 'sys', messages: [{ role: 'user', content: 'hi' }] })
  assert.equal(dsReq.headers.Authorization, 'Bearer sk-ds-demo')
  assert.deepEqual(dsReq.body.thinking, { type: 'enabled' })
  assert.equal(dsReq.body.reasoning_effort, 'low')
  assert.equal(extractAiText({ choices: [{ message: { content: '计算机网络 期末试卷' } }] }, 'chat'), '计算机网络 期末试卷')

  // OpenAI Responses
  const oaReq = buildAiRequest({
    version: 1,
    provider: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    protocol: 'responses',
    model: 'gpt-5.4-mini',
    effort: 'medium',
    apiKey: 'sk-oa-demo',
  }, { systemPrefix: 'sys', messages: [{ role: 'user', content: 'hi' }] })
  assert.equal(oaReq.body.instructions, 'sys')
  assert.deepEqual(oaReq.body.reasoning, { effort: 'medium' })
  assert.equal(extractAiText({ output_text: '线性代数 答案' }, 'responses'), '线性代数 答案')
  assert.equal(
    extractAiText({ output: [{ content: [{ type: 'output_text', text: '概率论 笔记' }] }] }, 'responses'),
    '概率论 笔记',
  )

  // Anthropic Messages
  const clReq = buildAiRequest({
    version: 1,
    provider: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    protocol: 'anthropic',
    model: 'claude-sonnet-5-5',
    effort: 'low',
    apiKey: 'sk-ant-demo',
  }, { systemPrefix: 'sys', messages: [{ role: 'user', content: 'hi' }] })
  assert.equal(clReq.headers['x-api-key'], 'sk-ant-demo')
  assert.equal(clReq.headers['anthropic-version'], '2023-06-01')
  assert.equal(extractAiText({ content: [{ type: 'text', text: '高等数学 期末试卷' }] }, 'anthropic'), '高等数学 期末试卷')

  // 错误脱敏：绝不泄露 sk- 密钥
  const safeErr = friendlyAiHttpError(400, { error: { message: 'bad key sk-1234567890abcdef' } })
  assert.ok(!safeErr.includes('sk-1234567890abcdef'))
  assert.ok(safeErr.includes('sk-***'))
})

test('ai-client: testAiConnection 与 completeAi 正常/失败链路', async () => {
  const settings = { ...defaultMobileAiSettings(), apiKey: 'sk-ok-key' }
  const ok = await testAiConnection(settings, async () => ({
    status: 200,
    headers: {},
    data: { choices: [{ message: { content: 'OK' } }] },
  }))
  assert.equal(ok.ok, true)

  const bad = await testAiConnection(settings, async () => ({
    status: 401,
    headers: {},
    data: { error: { message: 'invalid api key' } },
  }))
  assert.equal(bad.ok, false)
  if (!bad.ok) assert.ok(bad.error.includes('API Key'))

  const text = await completeAi(settings, {
    systemPrefix: 'sys',
    messages: [{ role: 'user', content: '线代 答案' }],
  }, async () => ({
    status: 200,
    headers: {},
    data: { choices: [{ message: { content: '线性代数 答案' } }] },
  }))
  assert.equal(text, '线性代数 答案')
})

test('ai-materials: 改写清洗、候选脱敏、重排防注入与分档超时', async () => {
  assert.equal(parseRewrite('改写结果：「线性代数 期末试卷」。\n多余解释'), '线性代数 期末试卷')
  assert.equal(parseRewrite('```text\n计算机网络 笔记\n```'), '计算机网络 笔记')

  assert.deepEqual(discoverTimeouts('low'), { rewrite: 12_000, rerank: 30_000 })
  assert.deepEqual(discoverTimeouts(''), { rewrite: 15_000, rerank: 60_000 })
  assert.deepEqual(discoverTimeouts('high'), { rewrite: 20_000, rerank: 90_000 })

  const hits = [
    {
      id: 'id-1', title: '线代压缩包', course: '线性代数', courseKey: '线性代数',
      category: '资料', ext: 'zip', format: '压缩包', size: 1000, count: 1, year: 2016,
      source: 'openise', url: 'https://github.com/secret-url-1', links: [], score: 10, coverage: 1, intents: ['exam'],
    },
    {
      id: 'id-2', title: '2023线性代数期末真题含答案', course: '线性代数', courseKey: '线性代数',
      category: '往年真题', ext: 'pdf', format: 'PDF', size: 2000, count: 1, year: 2023,
      source: 'sysu-docs', url: 'https://github.com/secret-url-2', links: [], score: 9, coverage: 1, intents: ['exam', 'answer'],
    },
    {
      id: 'id-3', title: '线代课件', course: '线性代数', courseKey: '线性代数',
      category: '课件', ext: 'ppt', format: 'PPT', size: 3000, count: 1, year: 2020,
      source: 'arxiv', url: 'https://arxiv.jaison.ink/material/3', links: [], score: 8, coverage: 1, intents: ['slides'],
    },
  ]

  const serialized = serializeCandidates(hits)
  assert.ok(!serialized.includes('https://'))
  assert.ok(!serialized.includes('id-1'))
  assert.ok(serialized.includes('[2] 2023线性代数期末真题含答案'))

  // 含代码块、越界编号、重复编号、漏掉编号、URL 注入
  const parsed = parseRerank(
    '```json\n{"order":[{"n":2,"why":"最新真题且含答案 https://evil.com/a"},{"n":99,"why":"越界"},{"n":2,"why":"重复"},{"n":3,"why":"课件可辅助复习"}]}\n```',
    3,
  )
  assert.ok(parsed)
  assert.deepEqual(parsed.order, [2, 3, 1])
  assert.equal(parsed.reasons.get(2), '最新真题且含答案')

  const reordered = applyRerank(hits, ['id-2', 'id-3', 'id-1'])
  assert.deepEqual(reordered.map(h => h.id), ['id-2', 'id-3', 'id-1'])

  const ctrl = new AbortController()
  const rewritten = await rewriteQuery({ query: '线代 期末' }, {
    signal: ctrl.signal,
    complete: async () => '线性代数 期末试卷',
  })
  assert.equal(rewritten, '线性代数 期末试卷')

  const outcome = await rerankMaterials({
    query: '线性代数 期末试卷',
    courses: ['线性代数'],
    intents: ['exam', 'answer'],
    items: hits,
  }, {
    signal: ctrl.signal,
    model: 'deepseek-chat',
    complete: async () => '{"order":[{"n":2,"why":"年份较新且题答齐全"},{"n":3,"why":"可辅助复习"},{"n":1,"why":"较早的压缩包"}]}',
  })
  assert.deepEqual(outcome.order, ['id-2', 'id-3', 'id-1'])
  assert.equal(outcome.reasons['id-2'], '年份较新且题答齐全')
  assert.equal(outcome.model, 'deepseek-chat')
})
