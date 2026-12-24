/**
 * 移动端 AI 辅助精简单配置持久化与合法性校验。
 *
 * API Key 仅保存于本机应用私有存储，只发送到用户指定的 HTTPS 模型接口。
 */

import { getProvider, protocolOf, recommendedEffortFor } from './providers.ts'
import type { AiProtocol } from './providers.ts'

export const AI_SETTINGS_STORAGE_KEY = 'yueqian.mobile.ai.v1'

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export type MobileAiSettings = {
  version: 1
  provider: string
  baseUrl: string
  protocol: AiProtocol
  model: string
  effort: string
  apiKey: string
}

export type AiAvailability = {
  ok: boolean
  reason: '' | 'no-config' | 'no-key' | 'no-model' | 'bad-url'
}

export function defaultMobileAiSettings(): MobileAiSettings {
  const provider = getProvider('deepseek')!
  return {
    version: 1,
    provider: provider.id,
    baseUrl: provider.baseUrl,
    protocol: provider.protocol,
    model: provider.defaultModel,
    effort: recommendedEffortFor(provider.id, provider.defaultModel),
    apiKey: '',
  }
}

export function validateAiBaseUrl(raw: string): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = String(raw ?? '').trim().replace(/\/+$/, '')
  if (!trimmed) return { ok: false, error: '请填写模型接口地址（需以 https:// 开头）。' }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return { ok: false, error: '接口地址格式不正确，请输入完整的 https:// 地址。' }
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: '出于手机端安全策略限制，模型接口地址必须使用 https://。' }
  }
  if (!parsed.hostname || parsed.username || parsed.password || parsed.hash) {
    return { ok: false, error: '接口地址格式不受支持，请去掉多余的账号信息或锚点。' }
  }
  return { ok: true, url: trimmed }
}

export function normalizeMobileAiSettings(raw: unknown): MobileAiSettings {
  const fallback = defaultMobileAiSettings()
  if (!raw || typeof raw !== 'object') return fallback
  const src = raw as Record<string, unknown>
  const providerId = typeof src.provider === 'string' && getProvider(src.provider) ? src.provider : fallback.provider
  const providerDef = getProvider(providerId)!
  const baseUrl = typeof src.baseUrl === 'string' && src.baseUrl.trim()
    ? src.baseUrl.trim().replace(/\/+$/, '')
    : providerDef.baseUrl
  const protocol = protocolOf(providerId, typeof src.protocol === 'string' ? src.protocol : undefined)
  const model = typeof src.model === 'string'
    ? src.model.trim().slice(0, 120)
    : providerDef.defaultModel
  const effort = typeof src.effort === 'string' ? src.effort.trim().slice(0, 24) : ''
  const apiKey = typeof src.apiKey === 'string' ? src.apiKey.trim().slice(0, 400) : ''
  return {
    version: 1,
    provider: providerId,
    baseUrl,
    protocol,
    model,
    effort,
    apiKey,
  }
}

export function aiAvailability(settings: MobileAiSettings): AiAvailability {
  const provider = getProvider(settings.provider)
  const urlCheck = validateAiBaseUrl(settings.baseUrl)
  if (!urlCheck.ok) {
    return { ok: false, reason: settings.baseUrl.trim() ? 'bad-url' : 'no-config' }
  }
  if (!settings.model.trim()) return { ok: false, reason: 'no-model' }
  if (!provider?.custom && !settings.apiKey.trim()) return { ok: false, reason: 'no-key' }
  return { ok: true, reason: '' }
}

function defaultStorage(): StorageLike | null {
  return typeof localStorage === 'undefined' ? null : localStorage
}

export function loadMobileAiSettings(storage: StorageLike | null = defaultStorage()): MobileAiSettings {
  try {
    const raw = storage?.getItem(AI_SETTINGS_STORAGE_KEY)
    if (!raw) return defaultMobileAiSettings()
    return normalizeMobileAiSettings(JSON.parse(raw))
  } catch {
    return defaultMobileAiSettings()
  }
}

export function saveMobileAiSettings(
  settings: MobileAiSettings,
  storage: StorageLike | null = defaultStorage(),
): MobileAiSettings {
  const normalized = normalizeMobileAiSettings(settings)
  try {
    storage?.setItem(AI_SETTINGS_STORAGE_KEY, JSON.stringify(normalized))
  } catch {
    // 忽略受限存储写入失败
  }
  return normalized
}
