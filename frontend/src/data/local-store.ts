import { SEED_ROWS } from './seed'
import type { EntryRow } from './types'
import type { HandoffClaim, HandoffList, LedgerEntry } from '@/domain/handoff'

// 本地持久化：数据放在 localStorage 里，刷新、关掉再打开都还在。
const STORAGE_KEY = 'rescue-logger:entries'
const RECEIPTS_KEY = 'rescue-logger:receipts'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function readStorage(): Record<string, EntryRow[]> {
  const fallback = clone(SEED_ROWS)
  if (typeof window === 'undefined' || !window.localStorage) {
    return fallback
  }
  const raw = window.localStorage.getItem(STORAGE_KEY)
  if (!raw) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(fallback))
    return fallback
  }
  try {
    const parsed = JSON.parse(raw) as Record<string, EntryRow[]>
    return { ...fallback, ...parsed }
  } catch {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(fallback))
    return fallback
  }
}

let cache: Record<string, EntryRow[]> | null = null

export function allRows(): Record<string, EntryRow[]> {
  if (cache === null) {
    cache = readStorage()
  }
  return cache
}

export function listRows(key: string): EntryRow[] {
  return allRows()[key] ?? []
}

export function saveRows(key: string, rows: EntryRow[]): void {
  const next = { ...allRows(), [key]: rows }
  cache = next
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  }
}

export function resetRows(key: string): EntryRow[] {
  const rows = clone(SEED_ROWS[key] ?? [])
  saveRows(key, rows)
  return rows
}

export function storageKey(): string {
  return STORAGE_KEY
}

/** 演练清单凭据与收队复盘领用记录单独存一份，不混进各模块的条目数据。 */
export type ReceiptsData = {
  lists: HandoffList[]
  claims: HandoffClaim[]
  ledger: LedgerEntry[]
}

const EMPTY_RECEIPTS: ReceiptsData = { lists: [], claims: [], ledger: [] }

function readReceipts(): ReceiptsData {
  if (typeof window === 'undefined' || !window.localStorage) {
    return clone(EMPTY_RECEIPTS)
  }
  const raw = window.localStorage.getItem(RECEIPTS_KEY)
  if (!raw) return clone(EMPTY_RECEIPTS)
  try {
    const parsed = JSON.parse(raw) as Partial<ReceiptsData>
    return {
      lists: parsed.lists ?? [],
      claims: parsed.claims ?? [],
      ledger: parsed.ledger ?? [],
    }
  } catch {
    return clone(EMPTY_RECEIPTS)
  }
}

let receiptsCache: ReceiptsData | null = null

export function receipts(): ReceiptsData {
  if (receiptsCache === null) {
    receiptsCache = readReceipts()
  }
  return receiptsCache
}

export function saveReceipts(data: ReceiptsData): void {
  receiptsCache = data
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(RECEIPTS_KEY, JSON.stringify(data))
  }
}

export function resetReceipts(): void {
  saveReceipts(clone(EMPTY_RECEIPTS))
}
