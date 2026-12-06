import { MODULE_BY_KEY } from '@/data/modules'
import { allRows, listRows, receipts, resetRows, saveReceipts, saveRows } from '@/data/local-store'
import type { ActionResult, EntryRow, ModuleMeta, OverviewResult, PageResult } from '@/data/types'
import { domainFor } from '@/domain'
import { planAction, STATUS_CONFIRMED } from '@/domain/actions'
import {
  addendumSerialNumber,
  buildSnapshotRows,
  digestSnapshot,
  drillChanges,
  evaluateDebriefConfirmation,
  isRedelivery,
  reviewClaim,
  validateAddendum,
} from '@/domain/handoff'
import type {
  ClaimDecision,
  ClaimReview,
  HandoffClaim,
  HandoffList,
  LedgerEntry,
  LedgerKind,
} from '@/domain/handoff'

export function moduleMeta(key: string): ModuleMeta {
  const meta = MODULE_BY_KEY.get(key)
  if (!meta) {
    throw new Error(`没有登记名为 ${key} 的业务模块`)
  }
  return meta
}

/** 本机时间戳：清单交出、领用、确认和补记都按这个口径记时间。 */
function nowIso(): string {
  return new Date().toISOString()
}

function nextLedgerId(entries: LedgerEntry[]): number {
  return Math.max(0, ...entries.map((entry) => entry.id)) + 1
}

function recordLedger(input: {
  kind: LedgerKind
  at: string
  module: string
  detail: string
  recordId?: number
  listId?: number
  debriefId?: number
}): void {
  const data = receipts()
  saveReceipts({
    ...data,
    ledger: [...data.ledger, { id: nextLedgerId(data.ledger), ...input }],
  })
}

export function filterRows(rows: EntryRow[], filters: Record<string, string>): EntryRow[] {
  const pairs = Object.entries(filters).filter(([, value]) => value.trim() !== '')
  if (pairs.length === 0) {
    return rows
  }
  return rows.filter((row) =>
    pairs.every(([field, value]) => String(row[field] ?? '').includes(value.trim())),
  )
}

export function listEntries(key: string, filters: Record<string, string> = {}): PageResult {
  const matched = filterRows(listRows(key), filters)
  return { items: matched, total: matched.length, page: 1, size: matched.length }
}

export function createEntry(key: string, values: Record<string, string>): ActionResult {
  const meta = moduleMeta(key)
  const missing = domainFor(key).validate(values)
  if (missing.length) {
    return { ok: false, message: `缺少必填字段：${missing.join('、')}` }
  }
  const rows = listRows(key)
  const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  const entry: EntryRow = {
    id,
    ...Object.fromEntries(meta.fields.map((field) => [field, values[field]?.trim() ?? ''])),
    status: meta.statuses[0],
    pending: true,
    abnormal: false,
  }
  saveRows(key, [...rows, entry])
  return { ok: true, message: `${meta.entity}已登记` }
}

export function runAction(key: string, id: number, action: string): ActionResult {
  const meta = moduleMeta(key)
  const plan = planAction(meta.actions, meta.statuses, action)
  if (!plan) {
    return { ok: false, message: `${meta.entity}没有登记「${action}」这个动作` }
  }
  const rows = listRows(key)
  const index = rows.findIndex((row) => Number(row.id) === id)
  if (index < 0) {
    return { ok: false, message: `没有找到编号为 ${id} 的${meta.entity}` }
  }
  const hold = meta.hold
  if (hold && action === hold.action) {
    const link = rows[index][hold.match_field]
    if (!link || listRows(hold.source).some(row => row[hold.match_field] === link && row.status === hold.source_status)) {
      return { ok: false, message: hold.message }
    }
  }

  // 收队总结的确认动作：领用了演练清单的，先核清单与当前演练是否仍一致。
  // 已经签过结论的记录再按同一动作只作复核，结论与凭据都保持原样。
  // 领用清单不是签结论：带清单或无清单的收队记录，正常仍由这个动作办理。
  let handoffNote = ''
  let bookkeeping: Record<string, string | number | boolean> = {}
  if (plan.definition.kind === 'confirm' && key === 'debrief') {
    const current = rows[index]
    const signed = String(current.status) === STATUS_CONFIRMED
    const review = reviewDebriefClaim(Number(id))
    const check = evaluateDebriefConfirmation(review, nowIso(), signed)
    if (!check.ok) {
      return {
        ok: false,
        message: `${check.message}（本次未改动记录状态，仍为「${String(current.status)}」）`,
      }
    }
    if (review && check.reopen) {
      const adoptedAt = String(check.bookkeeping.proofAdoptedAt ?? '')
      const claims = receipts().claims.map((claim) =>
        claim.debriefId === Number(id) && claim.status !== 'adopted'
          ? { ...claim, status: 'adopted' as const, adoptedAt }
          : claim,
      )
      saveReceipts({ ...receipts(), claims })
      recordLedger({
        kind: 'adopt',
        at: adoptedAt,
        module: key,
        recordId: Number(id),
        listId: review.list.id,
        debriefId: Number(id),
        detail: String(check.bookkeeping.proofBasis ?? '清单核对无误'),
      })
    }
    bookkeeping = check.bookkeeping
    handoffNote = check.message
  }

  const updated: EntryRow = {
    ...rows[index],
    ...bookkeeping,
    status: plan.status,
    pending: plan.pending,
    abnormal: plan.abnormal,
  }
  const next = [...rows]
  next[index] = updated
  saveRows(key, next)

  // 演练撤回不改已交出的清单，只把撤回事实记进流水，供复盘核对。
  if (plan.definition.kind === 'revoke' && key === 'drill') {
    recordLedger({
      kind: 'revocation',
      at: nowIso(),
      module: key,
      recordId: Number(id),
      detail: `演练 #${id} 撤回，已交出的清单保持原样`,
    })
  }

  const message = handoffNote
    ? `${meta.entity}已${action}，当前状态「${plan.status}」；${handoffNote}`
    : `${meta.entity}已${action}，当前状态「${plan.status}」`
  return { ok: true, message }
}

export function resetModule(key: string): PageResult {
  resetRows(key)
  return listEntries(key)
}

/** 演练清单交出时冻结的凭据、收队复盘领用记录和办理流水。 */
export function loadHandoffReceipts(): {
  lists: HandoffList[]
  claims: HandoffClaim[]
  ledger: LedgerEntry[]
} {
  const data = receipts()
  return { lists: [...data.lists], claims: [...data.claims], ledger: [...data.ledger] }
}

/**
 * 把当前演练清单交给系统文件应用并留存回执。
 * 只有真正完成交出（下载动作已执行）时才生成，生成后的凭据本机无法撤回。
 */
export function handoffDrillList(filters: Record<string, string> = {}): {
  ok: boolean
  message: string
  list?: HandoffList
} {
  const meta = moduleMeta('drill')
  // 回执冻结的是真正交给系统文件应用的那份 CSV：内容、名单行和摘要都从同一份导出取。
  const exported = exportEntries('drill', filters)
  const rows = buildSnapshotRows(filterRows(listRows('drill'), filters), meta.fields)
  const digest = digestSnapshot(rows)
  const data = receipts()
  const same = data.lists.find(
    (list) => list.digest === digest && list.content === exported.content,
  )
  if (same) {
    return { ok: true, message: '同一份演练清单此前已交出，沿用原回执。', list: same }
  }
  const id = Math.max(0, ...data.lists.map((list) => list.id)) + 1
  const list: HandoffList = {
    id,
    module: 'drill',
    filename: exported.filename,
    content: exported.content,
    digest,
    rowCount: rows.length,
    rows,
    handedOffAt: nowIso(),
  }
  saveReceipts({ ...data, lists: [...data.lists, list] })
  recordLedger({
    kind: 'handoff',
    at: list.handedOffAt,
    module: 'drill',
    listId: id,
    detail: `演练清单 #${id} 已交给系统文件应用（${list.filename}，${list.rowCount} 条）`,
  })
  return { ok: true, message: `演练清单已交给系统文件应用，回执 #${id}，交出时间 ${list.handedOffAt}。`, list }
}

function findClaim(debriefId: number): HandoffClaim | undefined {
  return receipts()
    .claims.filter((claim) => claim.debriefId === debriefId)
    .sort((a, b) => b.id - a.id)[0]
}

function findList(listId: number): HandoffList | undefined {
  return receipts().lists.find((list) => list.id === listId)
}

/** 只有交出动作同时记了流水的那份清单，才算真正交给了系统文件应用。 */
function isHandedOff(list: HandoffList | undefined): list is HandoffList {
  if (!list || !list.handedOffAt || !list.digest) return false
  return receipts().ledger.some((entry) => entry.kind === 'handoff' && entry.listId === list.id)
}

/** 收队人员领用一份已经实际交出的演练清单，作为复盘的凭据。 */
export function claimDrillList(
  debriefId: number,
  listId: number,
  decision?: ClaimDecision,
): ActionResult {
  const row = listRows('debrief').find((item) => Number(item.id) === debriefId)
  if (!row) return { ok: false, message: `没有找到编号为 ${debriefId} 的总结` }
  if (String(row.status) === STATUS_CONFIRMED) {
    return { ok: false, message: '该总结已经确认，不能再领用清单；如需补充请办理补记。' }
  }
  // 只认交出动作生成的回执：清单必须在这份留底里，且带交出时间、摘要和交出流水。
  const list = findList(listId)
  if (!isHandedOff(list)) {
    return { ok: false, message: `清单 #${listId} 没有实际交出到系统文件应用的记录，不能当作已领用回执。` }
  }
  const existing = findClaim(debriefId)
  if (existing && existing.listId === listId) {
    return { ok: false, message: `总结 #${debriefId} 已领用清单 #${listId}，可直接继续复盘。` }
  }
  // 领取时如已发现清单与当前演练不一致，可以一并注明采用事实或须重新核查；
  // 未注明的照常领用，等到按「总结确认」时再明确。
  const changes = drillChanges(list, listRows('drill'))
  const chosen = changes.length ? decision : undefined
  const data = receipts()
  const id = Math.max(0, ...data.claims.map((claim) => claim.id)) + 1
  const at = nowIso()
  const claim: HandoffClaim = {
    id,
    listId,
    debriefId,
    claimedAt: at,
    status: chosen === 'reverify' ? 'reverify' : 'claimed',
    ...(chosen ? { decision: chosen, decisionAt: at } : {}),
  }
  saveReceipts({ ...data, claims: [...data.claims, claim] })
  recordLedger({
    kind: 'claim',
    at,
    module: 'debrief',
    debriefId,
    listId,
    detail: `总结 #${debriefId} 领用演练清单 #${listId}`,
  })
  if (changes.length) {
    recordLedger({
      kind: 'decision',
      at,
      module: 'debrief',
      debriefId,
      listId,
      detail:
        chosen === 'use-prior'
          ? '领取时明确采用先前清单及撤回事实'
          : '领取时标记须重新核查',
    })
  }
  return { ok: true, message: `已领用清单 #${listId}，可把清单内容抄入复盘。` }
}

/** 演练交出的清单之后发生的撤回，按引用的演练编号查出来。 */
function revokedDrillIds(): number[] {
  return receipts()
    .ledger.filter((entry) => entry.kind === 'revocation' && entry.recordId !== undefined)
    .map((entry) => Number(entry.recordId))
}

/** 按某条收队记录查找它领用的清单，并核对当前演练状态。 */
export function reviewDebriefClaim(debriefId: number): ClaimReview | null {
  const claim = findClaim(debriefId)
  if (claim) {
    const list = findList(claim.listId)
    if (!list) return null
    return reviewClaim(claim, list, listRows('drill'), revokedDrillIds())
  }
  // 兼容历史：早期确认的收队记录把凭据字段直接写在记录里，没有单独的领用记录。
  const row = listRows('debrief').find((item) => Number(item.id) === debriefId)
  const listId = Number(row?.proofListId ?? 0)
  if (!listId) return null
  const list = findList(listId)
  if (!list) return null
  const legacy: HandoffClaim = {
    id: 0,
    listId,
    debriefId,
    claimedAt: String(row?.proofClaimedAt ?? ''),
    status: 'adopted',
    adoptedAt: String(row?.proofAdoptedAt ?? ''),
  }
  return reviewClaim(legacy, list, listRows('drill'), revokedDrillIds())
}

export function decideDebriefClaim(
  debriefId: number,
  decision: ClaimDecision,
): ActionResult {
  const claim = findClaim(debriefId)
  if (!claim) return { ok: false, message: '该总结尚未领用演练清单。' }
  if (claim.status === 'adopted') {
    return { ok: false, message: '该总结已经确认，清单结论不再更改。' }
  }
  const data = receipts()
  const at = nowIso()
  const claims = data.claims.map((item) =>
    item.id === claim.id
      ? { ...item, decision, decisionAt: at, status: decision === 'reverify' ? ('reverify' as const) : item.status }
      : item,
  )
  saveReceipts({ ...data, claims })
  recordLedger({
    kind: 'decision',
    at,
    module: 'debrief',
    debriefId,
    listId: claim.listId,
    detail: decision === 'use-prior' ? '明确采用先前清单及撤回事实' : '标记须重新核查',
  })
  return {
    ok: true,
    message:
      decision === 'use-prior'
        ? '已记录采用先前清单及撤回事实，可按原总结确认继续复盘。'
        : '已标记须重新核查，总结确认在重新核查前不办理。',
  }
}

/** 收到同一份旧清单的再次传递：只登记收到事实，不更改已确认结论。 */
export function resendDebriefList(debriefId: number, listId?: number): ActionResult {
  const claim = findClaim(debriefId)
  if (!claim) return { ok: false, message: '该总结没有领用清单记录，不能按重传办理。' }
  const list = findList(listId ?? claim.listId)
  if (!list) return { ok: false, message: `清单 #${listId ?? claim.listId} 没有交出记录。` }
  const claimed = findList(claim.listId)
  if (!claimed || !isRedelivery({ id: claim.listId, digest: claimed.digest }, list)) {
    return { ok: false, message: '重传的须是先前同一份旧清单，不能拿另一份清单代替已签结论。' }
  }
  const row = listRows('debrief').find((item) => Number(item.id) === debriefId)
  const status = String(row?.status ?? '')
  recordLedger({
    kind: 'resend',
    at: nowIso(),
    module: 'debrief',
    debriefId,
    listId: list.id,
    detail: `再次收到清单 #${list.id}，不更改已签结论`,
  })
  return {
    ok: true,
    message: `已登记再次收到清单 #${list.id}，${status === STATUS_CONFIRMED ? '原结论与凭据不变。' : '原结论尚未签署，按原流程办理。'}`,
  }
}

/** 已确认收队记录的补记：必须给出理由，单独新增一条，不能拿重传清单替代已签结论。 */
export function addendumDebrief(debriefId: number, reason: string): ActionResult {
  const row = listRows('debrief').find((item) => Number(item.id) === debriefId)
  const check = validateAddendum(row, reason)
  if (!check.ok) return { ok: false, message: check.message }
  const source = row as EntryRow
  const meta = moduleMeta('debrief')
  const rows = listRows('debrief')
  const id = Math.max(0, ...rows.map((item) => Number(item.id) || 0)) + 1
  const serial = addendumSerialNumber(String(source['总结编号'] ?? `DEBR-${debriefId}`), rows)
  const at = nowIso()
  const addendum: EntryRow = {
    id,
    ...Object.fromEntries(meta.fields.map((field) => [field, String(source[field] ?? '')])),
    总结编号: serial,
    附注: `补记理由：${reason.trim()}（原总结 #${debriefId}）`,
    status: STATUS_CONFIRMED,
    pending: false,
    abnormal: false,
    addendumOf: debriefId,
    addendumReason: reason.trim(),
    addendumAt: at,
  }
  saveRows('debrief', [...rows, addendum])
  recordLedger({
    kind: 'addendum',
    at,
    module: 'debrief',
    debriefId: Number(id),
    detail: `原总结 #${debriefId} 补记：${reason.trim()}`,
  })
  return { ok: true, message: `已新增补记「${serial}」，原结论保持不变。` }
}

export type DebriefEvidence = {
  filename: string
  content: string
  addenda: { filename: string; content: string }[]
}

/** 原结论与补记分别导出，两份历史各自留存。 */
export function exportDebriefEvidence(debriefId: number): DebriefEvidence | undefined {
  const rows = listRows('debrief')
  const original = rows.find((row) => Number(row.id) === debriefId)
  if (!original) return undefined
  const serial = String(original['总结编号'] ?? '')
  const toCsv = (items: EntryRow[], filename: string) => {
    const meta = moduleMeta('debrief')
    const header = ['id', ...meta.fields, 'status']
    const lines = [header.map(csvCell).join(',')]
    for (const row of items) {
      lines.push([row.id, ...meta.fields.map((field) => row[field] ?? ''), row.status].map(csvCell).join(','))
    }
    return { filename, content: `\uFEFF${lines.join('\n')}` }
  }
  const addenda = rows.filter(
    (row) => Number(row.addendumOf) === debriefId && String(row['总结编号']) !== serial,
  )
  return {
    filename: `debrief-${debriefId}.csv`,
    content: toCsv([original], `debrief-${debriefId}.csv`).content,
    addenda: addenda.map((row, index) => ({
      filename: `debrief-${debriefId}-addendum-${index + 1}.csv`,
      content: toCsv([row], `debrief-${debriefId}-addendum-${index + 1}.csv`).content,
    })),
  }
}

function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value)
  if (/^[=+@-]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

export function exportEntries(
  key: string,
  filters: Record<string, string> = {},
): { filename: string; content: string } {
  const meta = moduleMeta(key)
  const header = ['id', ...meta.fields, 'status']
  const lines = [header.map(csvCell).join(',')]
  for (const row of filterRows(listRows(key), filters)) {
    lines.push([row.id, ...meta.fields.map((field) => row[field] ?? ''), row.status].map(csvCell).join(','))
  }
  return { filename: `${meta.key}.csv`, content: `\uFEFF${lines.join('\n')}` }
}

export function downloadEntries(key: string, filters: Record<string, string> = {}): void {
  const { filename, content } = exportEntries(key, filters)
  deliverCsvToFileApp(filename, content)
}

/** 真正交给系统文件应用的一步：两页共用，只有走到这里才算文件已交出。 */
export function deliverCsvToFileApp(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

export function loadOverview(): OverviewResult {
  const rows = allRows()
  const modules = [...MODULE_BY_KEY.values()].map((meta) => {
    const entries = rows[meta.key] ?? []
    return {
      name: meta.name,
      created: entries.length,
      pending: entries.filter((row) => row.pending).length,
      abnormal: entries.filter((row) => row.abnormal).length,
    }
  })
  const cards = [
    { label: '业务模块', value: modules.length },
    { label: '登记总量', value: modules.reduce((sum, item) => sum + item.created, 0) },
    { label: '待处理', value: modules.reduce((sum, item) => sum + item.pending, 0) },
    { label: '异常量', value: modules.reduce((sum, item) => sum + item.abnormal, 0) },
  ]
  return { cards, modules }
}
