/**
 * 移动端本地离线索引存储：IndexedDB（Android WebView / 浏览器）+ 内存兜底（单测环境）。
 * 按 source 分块保存 records，单源更新或失败保留旧数据均为原子操作。
 */

import type { MaterialRecord, SourceKey } from '../materials/types.ts'
import { MaterialError, SOURCE_ORDER } from './material-index.ts'

const DB_NAME = 'yueqian_materials_v2'
const DB_VERSION = 1
const STORE_RECORDS = 'source_records'
const STORE_META = 'sync_meta'

export interface MaterialsStore {
  getAllRecords(): Promise<MaterialRecord[]>
  getSourceRecords(source: SourceKey): Promise<MaterialRecord[]>
  putSourceRecords(source: SourceKey, records: MaterialRecord[]): Promise<void>
  getMeta(key: string): Promise<string | null>
  getAllMeta(): Promise<Record<string, string>>
  setMeta(entries: Record<string, string>): Promise<void>
  clearAll(): Promise<void>
}

export class MemoryMaterialsStore implements MaterialsStore {
  private bySource = new Map<SourceKey, MaterialRecord[]>()
  private meta = new Map<string, string>()

  async getAllRecords(): Promise<MaterialRecord[]> {
    const out: MaterialRecord[] = []
    for (const key of SOURCE_ORDER) {
      const list = this.bySource.get(key)
      if (list) out.push(...list)
    }
    return out
  }

  async getSourceRecords(source: SourceKey): Promise<MaterialRecord[]> {
    return [...(this.bySource.get(source) ?? [])]
  }

  async putSourceRecords(source: SourceKey, records: MaterialRecord[]): Promise<void> {
    this.bySource.set(source, [...records])
  }

  async getMeta(key: string): Promise<string | null> {
    return this.meta.get(key) ?? null
  }

  async getAllMeta(): Promise<Record<string, string>> {
    return Object.fromEntries(this.meta.entries())
  }

  async setMeta(entries: Record<string, string>): Promise<void> {
    for (const [k, v] of Object.entries(entries)) this.meta.set(k, String(v))
  }

  async clearAll(): Promise<void> {
    this.bySource.clear()
    this.meta.clear()
  }
}

class IndexedDbMaterialsStore implements MaterialsStore {
  private dbPromise: Promise<IDBDatabase> | null = null

  private open(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise
    this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE_RECORDS)) db.createObjectStore(STORE_RECORDS)
        if (!db.objectStoreNames.contains(STORE_META)) db.createObjectStore(STORE_META)
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => {
        this.dbPromise = null
        reject(new MaterialError('MAT_DB'))
      }
    })
    return this.dbPromise
  }

  private async run<T>(
    stores: string[],
    mode: IDBTransactionMode,
    fn: (tx: IDBTransaction) => Promise<T> | T,
  ): Promise<T> {
    try {
      const db = await this.open()
      const tx = db.transaction(stores, mode)
      const result = await fn(tx)
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(new MaterialError('MAT_DB'))
        tx.onabort = () => reject(new MaterialError('MAT_DB'))
      })
      return result
    } catch (error) {
      if (error instanceof MaterialError) throw error
      throw new MaterialError('MAT_DB')
    }
  }

  private req<T>(request: IDBRequest<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(new MaterialError('MAT_DB'))
    })
  }

  async getAllRecords(): Promise<MaterialRecord[]> {
    return this.run([STORE_RECORDS], 'readonly', async tx => {
      const store = tx.objectStore(STORE_RECORDS)
      const out: MaterialRecord[] = []
      for (const source of SOURCE_ORDER) {
        const rows = await this.req<MaterialRecord[] | undefined>(store.get(source))
        if (Array.isArray(rows)) out.push(...rows)
      }
      return out
    })
  }

  async getSourceRecords(source: SourceKey): Promise<MaterialRecord[]> {
    return this.run([STORE_RECORDS], 'readonly', async tx => {
      const rows = await this.req<MaterialRecord[] | undefined>(tx.objectStore(STORE_RECORDS).get(source))
      return Array.isArray(rows) ? rows : []
    })
  }

  async putSourceRecords(source: SourceKey, records: MaterialRecord[]): Promise<void> {
    await this.run([STORE_RECORDS], 'readwrite', tx => {
      tx.objectStore(STORE_RECORDS).put(records, source)
    })
  }

  async getMeta(key: string): Promise<string | null> {
    return this.run([STORE_META], 'readonly', async tx => {
      const value = await this.req<string | undefined>(tx.objectStore(STORE_META).get(key))
      return typeof value === 'string' ? value : null
    })
  }

  async getAllMeta(): Promise<Record<string, string>> {
    return this.run([STORE_META], 'readonly', async tx => {
      const store = tx.objectStore(STORE_META)
      const keys = await this.req<IDBValidKey[]>(store.getAllKeys())
      const vals = await this.req<unknown[]>(store.getAll())
      const out: Record<string, string> = {}
      for (let i = 0; i < keys.length; i++) {
        out[String(keys[i])] = String(vals[i] ?? '')
      }
      return out
    })
  }

  async setMeta(entries: Record<string, string>): Promise<void> {
    await this.run([STORE_META], 'readwrite', tx => {
      const store = tx.objectStore(STORE_META)
      for (const [k, v] of Object.entries(entries)) store.put(String(v), k)
    })
  }

  async clearAll(): Promise<void> {
    await this.run([STORE_RECORDS, STORE_META], 'readwrite', tx => {
      tx.objectStore(STORE_RECORDS).clear()
      tx.objectStore(STORE_META).clear()
    })
  }
}

export function createDefaultStore(): MaterialsStore {
  if (typeof indexedDB !== 'undefined') return new IndexedDbMaterialsStore()
  return new MemoryMaterialsStore()
}
