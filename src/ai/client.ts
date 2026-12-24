/**
 * 移动端轻量化直连 AI 客户端：支持 OpenAI Chat / OpenAI Responses / Anthropic Messages 三种协议。
 *
 * 通过注入的 postJson 发送 HTTPS POST（Android 端走 CapacitorHttp 原生层，彻底绕开 WebView CORS），
 * 无 Node 子进程与外部 SDK 依赖，可直接跑 Node 单测。
 */

import type { PostJsonFn } from '../core/platform.ts'
import { getProvider, protocolOf } from './providers.ts'
import type { AiProtocol } from './providers.ts'
import { validateAiBaseUrl } from './settings.ts'
import type { MobileAiSettings } from './settings.ts'

export type AiChatMessage = {
  role: 'user' | 'assistant'
  content: string
}

export type CompleteAiOptions = {
  systemPrefix?: string
  messages: AiChatMessage[]
  maxTokens?: number
  timeoutMs?: number
  signal?: AbortSignal
}

export class AiClientError extends Error {
  readonly code: 'BAD_URL' | 'NO_KEY' | 'NO_MODEL' | 'ABORTED' | 'TIMEOUT' | 'NETWORK' | 'HTTP' | 'EMPTY'
  readonly status?: number

  constructor(
    code: AiClientError['code'],
    message: string,
    status?: number,
  ) {
    super(message)
    this.name = 'AiClientError'
    this.code = code
    this.status = status
  }
}

export function resolveAiEndpoint(baseUrl: string, protocol: AiProtocol): string {
  const clean = baseUrl.trim().replace(/\/+$/, '')
  if (protocol === 'anthropic') {
    if (clean.endsWith('/v1/messages')) return clean
    if (clean.endsWith('/v1')) return `${clean}/messages`
    return `${clean}/v1/messages`
  }
  if (protocol === 'responses') {
    if (clean.endsWith('/responses')) return clean
    return `${clean}/responses`
  }
  if (clean.endsWith('/chat/completions')) return clean
  return `${clean}/chat/completions`
}

export function buildAiRequest(
  settings: MobileAiSettings,
  options: CompleteAiOptions,
): { url: string; headers: Record<string, string>; body: Record<string, unknown>; protocol: AiProtocol } {
  const urlCheck = validateAiBaseUrl(settings.baseUrl)
  if (!urlCheck.ok) throw new AiClientError('BAD_URL', urlCheck.error)
  const model = settings.model.trim()
  if (!model) throw new AiClientError('NO_MODEL', '请先填写或选择一个模型名称。')
  const provider = getProvider(settings.provider)
  const apiKey = settings.apiKey.trim()
  if (!provider?.custom && !apiKey) {
    throw new AiClientError('NO_KEY', '请先填写 API Key。')
  }

  const protocol = protocolOf(settings.provider, settings.protocol)
  const url = resolveAiEndpoint(urlCheck.url, protocol)
  const system = (options.systemPrefix || '').trim()
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  }

  if (protocol === 'anthropic') {
    headers['anthropic-version'] = '2023-06-01'
    if (apiKey) headers['x-api-key'] = apiKey
    const body: Record<string, unknown> = {
      model,
      max_tokens: options.maxTokens ?? 1024,
      messages: options.messages.map(m => ({ role: m.role, content: m.content })),
    }
    if (system) body.system = system
    return { url, headers, body, protocol }
  }

  if (apiKey) headers.Authorization = `Bearer ${apiKey}`

  if (protocol === 'responses') {
    const body: Record<string, unknown> = {
      model,
      input: options.messages.map(m => ({ role: m.role, content: m.content })),
    }
    if (system) body.instructions = system
    if (options.maxTokens) body.max_output_tokens = options.maxTokens
    if (settings.effort && settings.effort !== 'none') {
      body.reasoning = { effort: settings.effort }
    }
    return { url, headers, body, protocol }
  }

  // OpenAI Chat Completions 兼容协议
  const messages: { role: string; content: string }[] = []
  if (system) messages.push({ role: 'system', content: system })
  for (const m of options.messages) messages.push({ role: m.role, content: m.content })
  const body: Record<string, unknown> = { model, messages }
  if (options.maxTokens) body.max_tokens = options.maxTokens

  if (provider?.thinking === 'deepseek' && settings.effort) {
    if (settings.effort === 'none') {
      body.thinking = { type: 'disabled' }
    } else {
      body.thinking = { type: 'enabled' }
      body.reasoning_effort = settings.effort
    }
  } else if (provider?.thinking === 'glm' && settings.effort) {
    body.thinking = { type: settings.effort === 'none' ? 'disabled' : 'enabled' }
  }

  return { url, headers, body, protocol }
}

function textFromParts(parts: unknown): string {
  if (typeof parts === 'string') return parts
  if (!Array.isArray(parts)) return ''
  return parts
    .map(item => {
      if (typeof item === 'string') return item
      if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>
        if (typeof obj.text === 'string' && (!obj.type || obj.type === 'text' || obj.type === 'output_text')) {
          return obj.text
        }
      }
      return ''
    })
    .filter(Boolean)
    .join('\n')
}

export function extractAiText(data: unknown, protocol: AiProtocol): string {
  if (!data || typeof data !== 'object') return ''
  const root = data as Record<string, unknown>

  if (protocol === 'anthropic') {
    return textFromParts(root.content).trim()
  }

  if (protocol === 'responses') {
    if (typeof root.output_text === 'string' && root.output_text.trim()) {
      return root.output_text.trim()
    }
    if (Array.isArray(root.output)) {
      const pieces: string[] = []
      for (const item of root.output) {
        if (item && typeof item === 'object') {
          const entry = item as Record<string, unknown>
          const text = textFromParts(entry.content)
          if (text) pieces.push(text)
        }
      }
      if (pieces.length) return pieces.join('\n').trim()
    }
    return ''
  }

  // OpenAI Chat Completions
  if (Array.isArray(root.choices) && root.choices.length) {
    const first = root.choices[0] as Record<string, unknown> | undefined
    const msg = first?.message as Record<string, unknown> | undefined
    const content = textFromParts(msg?.content).trim()
    if (content) return content
    if (typeof first?.text === 'string') return first.text.trim()
  }
  return ''
}

function redactSecret(text: string): string {
  return text
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, 'sk-***')
    .replace(/Bearer\s+[A-Za-z0-9._-]{8,}/gi, 'Bearer ***')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 120)
}

function extractErrorMessage(data: unknown): string {
  if (!data) return ''
  if (typeof data === 'string') return redactSecret(data)
  if (typeof data === 'object') {
    const obj = data as Record<string, unknown>
    if (typeof obj.error === 'string') return redactSecret(obj.error)
    if (obj.error && typeof obj.error === 'object') {
      const errObj = obj.error as Record<string, unknown>
      if (typeof errObj.message === 'string') return redactSecret(errObj.message)
    }
    if (typeof obj.message === 'string') return redactSecret(obj.message)
  }
  return ''
}

export function friendlyAiHttpError(status: number, data: unknown): string {
  const detail = extractErrorMessage(data)
  if (status === 401 || status === 403) {
    return 'API Key 无效或无访问权限，请检查密钥设置。'
  }
  if (status === 404) {
    return '接口地址或模型名称不存在（404），请检查配置。'
  }
  if (status === 429) {
    return '请求过于频繁或账号余额不足（429），请稍后再试。'
  }
  if (status >= 500) {
    return `模型服务暂时异常（HTTP ${status}），请稍后再试。`
  }
  return detail ? `模型接口返回错误（HTTP ${status}）：${detail}` : `模型接口返回错误（HTTP ${status}）。`
}

export async function completeAi(
  settings: MobileAiSettings,
  options: CompleteAiOptions,
  postJsonFn: PostJsonFn,
): Promise<string> {
  const req = buildAiRequest(settings, options)
  let res: Awaited<ReturnType<PostJsonFn>>
  try {
    res = await postJsonFn(req.url, {
      headers: req.headers,
      body: req.body,
      timeoutMs: options.timeoutMs ?? 20_000,
      signal: options.signal,
    })
  } catch (err) {
    if (options.signal?.aborted) throw new AiClientError('ABORTED', '已取消请求。')
    const msg = err instanceof Error ? err.message : ''
    if (msg.includes('MAT_CANCELLED')) throw new AiClientError('ABORTED', '已取消请求。')
    if (msg.includes('MAT_TIMEOUT')) throw new AiClientError('TIMEOUT', '模型响应超时，请稍后再试或调低思考强度。')
    throw new AiClientError('NETWORK', '无法连接到模型接口，请检查网络与接口地址。')
  }

  if (res.status < 200 || res.status >= 300) {
    throw new AiClientError('HTTP', friendlyAiHttpError(res.status, res.data), res.status)
  }

  const text = extractAiText(res.data, req.protocol)
  if (!text) {
    throw new AiClientError('EMPTY', '模型返回了空内容，请检查模型名称与协议是否匹配。')
  }
  return text
}

export async function testAiConnection(
  settings: MobileAiSettings,
  postJsonFn: PostJsonFn,
  signal?: AbortSignal,
): Promise<{ ok: true; latencyMs: number } | { ok: false; error: string }> {
  const started = Date.now()
  try {
    await completeAi(
      settings,
      {
        systemPrefix: '只回复 OK，不要输出任何其他内容。',
        messages: [{ role: 'user', content: 'ping' }],
        maxTokens: 32,
        timeoutMs: 15_000,
        signal,
      },
      postJsonFn,
    )
    return { ok: true, latencyMs: Math.max(1, Date.now() - started) }
  } catch (err) {
    const error = err instanceof Error ? err.message : '连接测试失败，请检查配置。'
    return { ok: false, error }
  }
}
