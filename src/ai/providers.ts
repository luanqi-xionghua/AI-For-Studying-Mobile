/**
 * 移动端 AI 服务商与协议目录（与桌面端 providers.mjs 对齐，零 Node 运行时依赖）。
 */

export type AiProtocol = 'chat' | 'responses' | 'anthropic'
export type ThinkingMode = '' | 'deepseek' | 'glm'

export type AiModelDef = {
  id: string
  name: string
  efforts: readonly string[]
  defaultEffort: string
}

export type AiProviderDef = {
  id: string
  name: string
  protocol: AiProtocol
  thinking?: ThinkingMode
  custom?: boolean
  baseUrl: string
  defaultModel: string
  models: readonly AiModelDef[]
}

const CLAUDE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const

export const PROVIDERS: readonly AiProviderDef[] = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    protocol: 'chat',
    thinking: 'deepseek',
    baseUrl: 'https://api.deepseek.com',
    defaultModel: 'deepseek-chat',
    models: [
      { id: 'deepseek-chat', name: 'DeepSeek Chat', efforts: [], defaultEffort: '' },
      { id: 'deepseek-reasoner', name: 'DeepSeek Reasoner', efforts: ['none', 'low', 'high'], defaultEffort: 'low' },
      { id: 'deepseek-flash', name: 'DeepSeek Flash', efforts: ['none', 'low', 'high', 'max'], defaultEffort: 'low' },
      { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro', efforts: ['none', 'low', 'high', 'max'], defaultEffort: 'low' },
    ],
  },
  {
    id: 'openai',
    name: 'OpenAI API',
    protocol: 'responses',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-5.4-mini',
    models: [
      { id: 'gpt-5.4-mini', name: 'GPT-5.4 Mini', efforts: ['none', 'low', 'medium', 'high', 'xhigh'], defaultEffort: 'low' },
      { id: 'gpt-5.4', name: 'GPT-5.4', efforts: ['none', 'low', 'medium', 'high', 'xhigh'], defaultEffort: 'low' },
    ],
  },
  {
    id: 'anthropic',
    name: 'Claude（Anthropic）',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    defaultModel: 'claude-sonnet-5-5',
    models: [
      { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', efforts: CLAUDE_EFFORTS, defaultEffort: 'low' },
      { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', efforts: CLAUDE_EFFORTS, defaultEffort: 'low' },
      { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', efforts: CLAUDE_EFFORTS, defaultEffort: 'medium' },
    ],
  },
  {
    id: 'kimi',
    name: 'Kimi（月之暗面）',
    protocol: 'chat',
    baseUrl: 'https://api.moonshot.cn/v1',
    defaultModel: 'kimi-k2-turbo-preview',
    models: [
      { id: 'kimi-k2-turbo-preview', name: 'Kimi K2 Turbo', efforts: [], defaultEffort: '' },
      { id: 'kimi-k2-thinking', name: 'Kimi K2 Thinking', efforts: [], defaultEffort: '' },
    ],
  },
  {
    id: 'glm',
    name: '智谱 GLM',
    protocol: 'chat',
    thinking: 'glm',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4.6',
    models: [
      { id: 'glm-4.6', name: 'GLM-4.6', efforts: ['none', 'high'], defaultEffort: 'none' },
      { id: 'glm-4.5-air', name: 'GLM-4.5 Air', efforts: ['none', 'high'], defaultEffort: 'none' },
    ],
  },
  {
    id: 'qwen',
    name: '通义千问',
    protocol: 'chat',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    models: [
      { id: 'qwen-plus', name: 'Qwen Plus', efforts: [], defaultEffort: '' },
      { id: 'qwen-max', name: 'Qwen Max', efforts: [], defaultEffort: '' },
      { id: 'qwen-turbo', name: 'Qwen Turbo', efforts: [], defaultEffort: '' },
    ],
  },
  {
    id: 'custom',
    name: '自定义接口',
    protocol: 'chat',
    custom: true,
    baseUrl: '',
    defaultModel: '',
    models: [],
  },
]

export const PROTOCOLS: readonly { id: AiProtocol; name: string }[] = [
  { id: 'chat', name: 'OpenAI 兼容（/chat/completions）' },
  { id: 'responses', name: 'OpenAI Responses（/responses）' },
  { id: 'anthropic', name: 'Anthropic Messages（/v1/messages）' },
]

export const EFFORT_LABELS: Record<string, string> = {
  '': '模型默认',
  none: '关闭思考（最快）',
  low: '低（推荐）',
  medium: '中',
  high: '高',
  xhigh: '极高',
  max: '最大',
}

export const FALLBACK_EFFORTS: readonly string[] = ['none', 'low', 'medium', 'high']

export function getProvider(id: string): AiProviderDef | undefined {
  return PROVIDERS.find(item => item.id === id)
}

export function getModel(providerId: string, modelId: string): AiModelDef | undefined {
  return getProvider(providerId)?.models.find(item => item.id === modelId)
}

export function protocolOf(providerId: string, chosen?: string): AiProtocol {
  const known = getProvider(providerId)
  if (known?.custom) {
    return PROTOCOLS.some(item => item.id === chosen) ? (chosen as AiProtocol) : 'chat'
  }
  return known?.protocol ?? 'chat'
}

export function effortOptionsFor(providerId: string, modelId: string): string[] {
  const provider = getProvider(providerId)
  if (!provider) return []
  const known = getModel(providerId, modelId)
  if (known) return [...known.efforts]
  if (provider.custom || provider.thinking || provider.protocol === 'responses') {
    return [...FALLBACK_EFFORTS]
  }
  return []
}

export function recommendedEffortFor(providerId: string, modelId: string): string {
  const known = getModel(providerId, modelId)
  if (!known) return ''
  if (known.efforts.includes('low')) return 'low'
  if (known.efforts.includes('none')) return 'none'
  return known.defaultEffort || ''
}

export function effectiveEffort(providerId: string, modelId: string, chosen: string): string {
  if (chosen) return chosen
  return getModel(providerId, modelId)?.defaultEffort || ''
}
