/**
 * 平台原生能力统一适配层（Android Capacitor 原生 + 浏览器开发预览平滑降级）。
 */

import { Capacitor, CapacitorHttp } from '@capacitor/core'
import { App as CapApp } from '@capacitor/app'
import { Browser } from '@capacitor/browser'
import { Clipboard } from '@capacitor/clipboard'
import { Haptics, ImpactStyle } from '@capacitor/haptics'
import { StatusBar, Style } from '@capacitor/status-bar'
import { MaterialError, validateOpenUrl } from './material-index.ts'

export type HttpResponse<T> = {
  status: number
  headers: Record<string, string>
  data: T
}

export interface HttpTransport {
  getJson(url: string, options: { headers?: Record<string, string>; timeoutMs?: number; signal?: AbortSignal }): Promise<HttpResponse<unknown>>
  getBytes(url: string, options: { headers?: Record<string, string>; timeoutMs?: number; maxBytes?: number; signal?: AbortSignal }): Promise<HttpResponse<Uint8Array | null>>
  postJson?(url: string, options: { headers?: Record<string, string>; body: unknown; timeoutMs?: number; signal?: AbortSignal }): Promise<HttpResponse<unknown>>
}

export type PostJsonFn = (
  url: string,
  options: { headers?: Record<string, string>; body: unknown; timeoutMs?: number; signal?: AbortSignal },
) => Promise<HttpResponse<unknown>>

export function isNativeAndroid(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'
}

export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, '')
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(clean, 'base64'))
  }
  const binary = atob(clean)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

function normalizeHeaders(headers: Record<string, string> | Headers | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  if (!headers) return out
  if (typeof (headers as Headers).forEach === 'function') {
    ;(headers as Headers).forEach((v, k) => { out[k.toLowerCase()] = v })
  } else {
    for (const [k, v] of Object.entries(headers)) out[k.toLowerCase()] = String(v)
  }
  return out
}

function raceAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(new MaterialError('MAT_CANCELLED'))
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new MaterialError('MAT_CANCELLED'))
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      val => { signal.removeEventListener('abort', onAbort); resolve(val) },
      err => { signal.removeEventListener('abort', onAbort); reject(err) },
    )
  })
}

async function fetchWithTimeout(
  url: string,
  headers: Record<string, string>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController()
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { headers, signal: controller.signal, redirect: 'follow' })
  } catch (err) {
    if (signal?.aborted) throw new MaterialError('MAT_CANCELLED')
    if (err instanceof DOMException && err.name === 'AbortError') throw new MaterialError('MAT_TIMEOUT')
    throw new MaterialError('MAT_NETWORK')
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

export const defaultTransport: HttpTransport = {
  async getJson(url, { headers = {}, timeoutMs = 25_000, signal }) {
    if (Capacitor.isNativePlatform()) {
      try {
        const res = await raceAbort(
          CapacitorHttp.get({
            url,
            headers,
            connectTimeout: 10_000,
            readTimeout: timeoutMs,
            responseType: 'json',
          }),
          signal,
        )
        const data = typeof res.data === 'string' && res.status === 200
          ? JSON.parse(res.data)
          : res.data
        return { status: res.status, headers: normalizeHeaders(res.headers), data }
      } catch (err) {
        if (err instanceof MaterialError) throw err
        if (err instanceof SyntaxError) throw new MaterialError('MAT_UPSTREAM', 'JSON 解析失败')
        throw new MaterialError('MAT_NETWORK')
      }
    }

    const res = await fetchWithTimeout(url, headers, timeoutMs, signal)
    const normHeaders = normalizeHeaders(res.headers)
    if (res.status === 304) return { status: 304, headers: normHeaders, data: null }
    if (res.status !== 200) return { status: res.status, headers: normHeaders, data: null }
    try {
      return { status: 200, headers: normHeaders, data: await res.json() }
    } catch {
      throw new MaterialError('MAT_UPSTREAM', 'JSON 解析失败')
    }
  },

  async getBytes(url, { headers = {}, timeoutMs = 30_000, maxBytes = 16 * 1024 * 1024, signal }) {
    if (Capacitor.isNativePlatform()) {
      try {
        const res = await raceAbort(
          CapacitorHttp.get({
            url,
            headers,
            connectTimeout: 10_000,
            readTimeout: timeoutMs,
            responseType: 'arraybuffer',
          }),
          signal,
        )
        const normHeaders = normalizeHeaders(res.headers)
        if (res.status === 304) return { status: 304, headers: normHeaders, data: null }
        if (res.status !== 200) return { status: res.status, headers: normHeaders, data: null }
        let bytes: Uint8Array
        if (res.data instanceof Uint8Array) bytes = res.data
        else if (res.data instanceof ArrayBuffer) bytes = new Uint8Array(res.data)
        else if (typeof res.data === 'string') bytes = base64ToBytes(res.data)
        else throw new MaterialError('MAT_UPSTREAM', '二进制响应无效')
        if (bytes.byteLength > maxBytes) throw new MaterialError('MAT_TOO_LARGE')
        return { status: 200, headers: normHeaders, data: bytes }
      } catch (err) {
        if (err instanceof MaterialError) throw err
        throw new MaterialError('MAT_NETWORK')
      }
    }

    const res = await fetchWithTimeout(url, headers, timeoutMs, signal)
    const normHeaders = normalizeHeaders(res.headers)
    if (res.status === 304) return { status: 304, headers: normHeaders, data: null }
    if (res.status !== 200) return { status: res.status, headers: normHeaders, data: null }
    const buf = await res.arrayBuffer()
    if (buf.byteLength > maxBytes) throw new MaterialError('MAT_TOO_LARGE')
    return { status: 200, headers: normHeaders, data: new Uint8Array(buf) }
  },

  async postJson(url, options) {
    return postJson(url, options)
  },
}

function safeJsonParse(raw: string): unknown {
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    return JSON.parse(trimmed)
  } catch {
    return trimmed
  }
}

export const postJson: PostJsonFn = async (url, { headers = {}, body, timeoutMs = 20_000, signal }) => {
  const mergedHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    ...headers,
  }

  if (Capacitor.isNativePlatform()) {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const request = CapacitorHttp.post({
        url,
        headers: mergedHeaders,
        data: body,
        connectTimeout: Math.min(10_000, timeoutMs),
        readTimeout: timeoutMs,
        responseType: 'json',
      })
      const timed = Promise.race([
        request,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new MaterialError('MAT_TIMEOUT')), timeoutMs + 1_500)
        }),
      ])
      const res = await raceAbort(timed, signal)
      const data = typeof res.data === 'string' ? safeJsonParse(res.data) : res.data
      return { status: res.status, headers: normalizeHeaders(res.headers), data }
    } catch (err) {
      if (err instanceof MaterialError) throw err
      const msg = err instanceof Error ? err.message.toLowerCase() : ''
      if (msg.includes('timeout') || msg.includes('timed out')) throw new MaterialError('MAT_TIMEOUT')
      throw new MaterialError('MAT_NETWORK')
    } finally {
      clearTimeout(timer)
    }
  }

  const controller = new AbortController()
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: mergedHeaders,
      body: JSON.stringify(body),
      signal: controller.signal,
      redirect: 'follow',
    })
    const normHeaders = normalizeHeaders(res.headers)
    const text = await res.text()
    return { status: res.status, headers: normHeaders, data: safeJsonParse(text) }
  } catch (err) {
    if (signal?.aborted) throw new MaterialError('MAT_CANCELLED')
    if (err instanceof DOMException && err.name === 'AbortError') throw new MaterialError('MAT_TIMEOUT')
    throw new MaterialError('MAT_NETWORK')
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

export async function openExternalUrl(rawUrl: string): Promise<{ opened: true; host: string }> {
  const url = validateOpenUrl(rawUrl)
  const host = new URL(url).hostname
  try {
    if (Capacitor.isNativePlatform()) {
      await Browser.open({ url, presentationStyle: 'popover' })
    } else {
      window.open(url, '_blank', 'noopener,noreferrer')
    }
    return { opened: true, host }
  } catch {
    throw new MaterialError('MAT_OPEN')
  }
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (Capacitor.isNativePlatform()) {
      await Clipboard.write({ string: text })
      return true
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
    return false
  } catch {
    return false
  }
}

export async function hapticLight(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  try {
    await Haptics.impact({ style: ImpactStyle.Light })
  } catch { /* ignore unsupported devices */ }
}

export async function syncStatusBar(styleName: 'warm' | 'sketch', dark: boolean): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  const color = styleName === 'sketch'
    ? (dark ? '#22211e' : '#efe9db')
    : (dark ? '#262624' : '#f5f4ed')
  try {
    await StatusBar.setBackgroundColor({ color })
    await StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light })
  } catch { /* ignore on web or unsupported */ }
}

export function registerAndroidBackHandler(onBack: () => boolean): () => void {
  if (!Capacitor.isNativePlatform()) return () => {}
  let removeFn: (() => Promise<void>) | null = null
  void CapApp.addListener('backButton', () => {
    const handled = onBack()
    if (!handled) void CapApp.exitApp()
  }).then(handle => {
    removeFn = () => handle.remove()
  })
  return () => { void removeFn?.() }
}

export function registerAppStateListener(onActiveChange: (isActive: boolean) => void): () => void {
  if (!Capacitor.isNativePlatform()) return () => {}
  let removeFn: (() => Promise<void>) | null = null
  void CapApp.addListener('appStateChange', ({ isActive }) => {
    onActiveChange(isActive)
  }).then(handle => {
    removeFn = () => handle.remove()
  })
  return () => { void removeFn?.() }
}
