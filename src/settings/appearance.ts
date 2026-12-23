/**
 * 移动端外观偏好：暖色极简 / 铅笔草稿 × 跟随系统/浅/深 + 动态流形背景开关与场景。
 */

import { computed, reactive, watch } from 'vue'
import { DEFAULT_SCENE_IDS, SCENES } from '../sketch/manifolds.ts'
import { syncStatusBar } from '../core/platform.ts'

export type MobileStyle = 'warm' | 'sketch'
export type ThemeMode = 'system' | 'light' | 'dark'

export const APPEARANCE_STORAGE_KEY = 'yueqian.mobile.appearance.v1'

/** 过滤掉仅适合桌面宽屏 OffscreenCanvas 的重场景（如 GB300 机柜海）。 */
export const MOBILE_SCENES = SCENES.filter(item => item.id !== 'racks')
const MOBILE_SCENE_ID_SET = new Set(MOBILE_SCENES.map(item => item.id))
export const DEFAULT_MOBILE_SHAPES = DEFAULT_SCENE_IDS.filter(id => MOBILE_SCENE_ID_SET.has(id))

export type AppearanceState = {
  style: MobileStyle
  theme: ThemeMode
  manifoldShow: boolean
  manifoldShapes: string[]
}

const state = reactive<AppearanceState>({
  style: 'warm',
  theme: 'system',
  manifoldShow: true,
  manifoldShapes: [...DEFAULT_MOBILE_SHAPES],
})

const mediaDark = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  ? window.matchMedia('(prefers-color-scheme: dark)')
  : null

const systemDark = reactive({ value: Boolean(mediaDark?.matches) })
mediaDark?.addEventListener('change', event => { systemDark.value = event.matches })

export const resolvedTheme = computed<'light' | 'dark'>(() => {
  if (state.theme === 'dark') return 'dark'
  if (state.theme === 'light') return 'light'
  return systemDark.value ? 'dark' : 'light'
})

function loadAppearance() {
  if (typeof localStorage === 'undefined') return
  try {
    const raw = localStorage.getItem(APPEARANCE_STORAGE_KEY)
    if (!raw) return
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return
    if (parsed.style === 'warm' || parsed.style === 'sketch') state.style = parsed.style
    if (parsed.theme === 'system' || parsed.theme === 'light' || parsed.theme === 'dark') {
      state.theme = parsed.theme
    }
    if (typeof parsed.manifoldShow === 'boolean') state.manifoldShow = parsed.manifoldShow
    if (Array.isArray(parsed.manifoldShapes)) {
      const valid = parsed.manifoldShapes.filter((id: unknown): id is string =>
        typeof id === 'string' && MOBILE_SCENE_ID_SET.has(id))
      if (valid.length) state.manifoldShapes = valid
    }
  } catch { /* fallback to defaults */ }
}

function saveAppearance() {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify({
      version: 1,
      style: state.style,
      theme: state.theme,
      manifoldShow: state.manifoldShow,
      manifoldShapes: state.manifoldShapes,
    }))
  } catch { /* ignore */ }
}

export function applyAppearanceToDom() {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.dataset.style = state.style
  root.dataset.theme = resolvedTheme.value
  void syncStatusBar(state.style, resolvedTheme.value === 'dark')
}

let initialized = false

export function initAppearance() {
  if (initialized) return
  initialized = true
  loadAppearance()
  applyAppearanceToDom()
  watch(
    () => [state.style, state.theme, resolvedTheme.value, state.manifoldShow, state.manifoldShapes.join(',')] as const,
    () => {
      applyAppearanceToDom()
      saveAppearance()
    },
  )
}

export function useAppearance() {
  return {
    state,
    resolvedTheme,
    setStyle(style: MobileStyle) { state.style = style },
    setTheme(theme: ThemeMode) { state.theme = theme },
    setManifoldShow(show: boolean) { state.manifoldShow = show },
    toggleShape(id: string) {
      if (!MOBILE_SCENE_ID_SET.has(id)) return
      const exists = state.manifoldShapes.includes(id)
      if (exists && state.manifoldShapes.length <= 1) return
      state.manifoldShapes = exists
        ? state.manifoldShapes.filter(item => item !== id)
        : [...state.manifoldShapes, id]
    },
    resetShapes() {
      state.manifoldShapes = [...DEFAULT_MOBILE_SHAPES]
    },
  }
}
