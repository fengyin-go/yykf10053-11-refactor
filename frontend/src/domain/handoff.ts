import type { EntryRow } from '@/data/types'

/**
 * 演练确认清单与收队复盘凭据的业务规则。
 *
 * 边界：
 * - 演练清单只能由「实际交出到系统文件应用」的导出动作生成，生成即冻结；
 *   本机没有撤回已交出清单的入口，撤回演练记录也不会改写已交出的清单。
 * - 收队人员领用清单后，才可把清单内容抄入复盘；只在本机导出、没有交出记录的清单不能当作已领用回执。
 * - 正常复盘仍由收队总结的「总结确认」动作办理；清单交出后演练又被撤回的，
 *   须先明确采用先前清单加撤回事实，或标记须重新核查。
 * - 已经确认的收队记录保留原清单凭据；重传同一旧清单不改变结论，
 *   需要补充的只能办理有理由的补记，不能拿重传清单替代已签结论。
 */

export type DrillSnapshotRow = {
  id: number
  status: string
  values: Record<string, string>
}

export type HandoffList = {
  id: number
  module: 'drill'
  filename: string
  content: string
  digest: string
  rowCount: number
  rows: DrillSnapshotRow[]
  /** 文件实际交给系统文件应用的时间，之后不可撤回。 */
  handedOffAt: string
}

export type LedgerKind =
  | 'handoff'
  | 'revocation'
  | 'claim'
  | 'adopt'
  | 'resend'
  | 'addendum'
  | 'decision'

export type LedgerEntry = {
  id: number
  kind: LedgerKind
  at: string
  module: string
  recordId?: number
  listId?: number
  debriefId?: number
  detail: string
}

export type ClaimDecision = 'use-prior' | 'reverify'

export type ClaimStatus = 'claimed' | 'reverify' | 'adopted' | 'resend'

export type HandoffClaim = {
  id: number
  listId: number
  debriefId: number
  claimedAt: string
  status: ClaimStatus
  decision?: ClaimDecision
  decisionAt?: string
  adoptedAt?: string
}

export type DrillChange = {
  id: number
  from: string
  to: string
}

export function buildSnapshotRows(rows: EntryRow[], fields: string[]): DrillSnapshotRow[] {
  return rows.map((row) => ({
    id: Number(row.id),
    status: String(row.status ?? ''),
    values: Object.fromEntries(fields.map((field) => [field, String(row[field] ?? '')])),
  }))
}

export function digestSnapshot(rows: DrillSnapshotRow[]): string {
  const text = JSON.stringify(rows)
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

/** 逐条比对清单冻结时的演练状态与当前演练状态。 */
export function drillChanges(list: HandoffList, currentRows: EntryRow[]): DrillChange[] {
  const changes: DrillChange[] = []
  for (const snapshot of list.rows) {
    const current = currentRows.find((row) => Number(row.id) === snapshot.id)
    if (!current) {
      changes.push({ id: snapshot.id, from: snapshot.status, to: '记录不存在' })
      continue
    }
    const status = String(current.status ?? '')
    if (status !== snapshot.status) {
      changes.push({ id: snapshot.id, from: snapshot.status, to: status })
    }
  }
  return changes
}

export function revocationChanges(changes: DrillChange[]): DrillChange[] {
  return changes.filter((item) => item.to === '已撤回')
}

export function describeChanges(changes: DrillChange[]): string {
  if (!changes.length) return ''
  return changes
    .map((item) => `演练 #${item.id} ${item.from}→${item.to}`)
    .join('；')
}

export type ClaimReview = {
  claim: HandoffClaim
  list: HandoffList
  changes: DrillChange[]
  revocations: DrillChange[]
  /** 是否已明确采用先前清单与撤回事实 */
  usePrior: boolean
  /** 是否被明确要求重新核查 */
  needsReverify: boolean
  /** 现在按「总结确认」会发生什么 */
  confirmation: 'normal' | 'use-prior' | 'blocked'
  message: string
}

export function reviewClaim(
  claim: HandoffClaim,
  list: HandoffList,
  currentDrillRows: EntryRow[],
  revokedIds: number[] = [],
): ClaimReview {
  const changes = drillChanges(list, currentDrillRows)
  const revocations = revocationChanges(changes)
  const usePrior = claim.decision === 'use-prior'
  const pendingRevocation = revocations.some((item) => revokedIds.includes(item.id))
  let confirmation: ClaimReview['confirmation'] = 'normal'
  let message = ''

  if (claim.status === 'adopted') {
    confirmation = 'normal'
    message = changes.length
      ? `已确认的总结保留原清单 #${list.id} 及交出时间；此后演练状态有变（${describeChanges(changes)}），以原结论为准。`
      : `清单 #${list.id} 已用于确认的总结，原凭据保留。`
  } else if (claim.status === 'reverify') {
    confirmation = 'blocked'
    message = '已标记须重新核查：请改用先前清单及撤回事实，或领用新清单后再按原总结确认。'
  } else if (revocations.length && usePrior) {
    confirmation = 'use-prior'
    message = `清单交出后演练撤回（${describeChanges(revocations)}），已选择采用先前清单及撤回事实。`
  } else if (revocations.length) {
    confirmation = 'blocked'
    message = pendingRevocation
      ? `清单交出后演练撤回同时到达（${describeChanges(revocations)}），迟到的撤回不撤回已交出的文件；须先明确采用先前清单及撤回事实，或标记须重新核查。`
      : `清单交出后演练撤回（${describeChanges(revocations)}），须先明确采用先前清单及撤回事实，或标记须重新核查，才能按原总结确认。`
  } else if (changes.length) {
    confirmation = 'normal'
    message = `清单与当前演练记录有小幅变化（${describeChanges(changes)}），可按原总结确认继续复盘。`
  } else {
    confirmation = 'normal'
    message = '清单与当前演练记录一致，可按原总结确认继续复盘。'
  }

  return { claim, list, changes, revocations, usePrior, needsReverify: confirmation === 'blocked', confirmation, message }
}

/** 已确认记录再按「总结确认」只作复核，不改已签结论和凭据。 */
export type DebriefConfirmationCheck = {
  ok: boolean
  message: string
  /** 已经确认过的记录不重写内部凭据字段 */
  reopen: boolean
  /** 该记录已签结论且带有清单凭据（含早期直接写在记录里的凭据） */
  signed: boolean
  bookkeeping: Record<string, string | number | boolean>
}

export function evaluateDebriefConfirmation(
  review: ClaimReview | null,
  at: string,
  signed = false,
): DebriefConfirmationCheck {
  if (!review) {
    return { ok: true, message: '', reopen: false, signed, bookkeeping: {} }
  }
  const { claim, list, changes, revocations } = review
  if (claim.status === 'adopted') {
    return {
      ok: true,
      message: review.message,
      reopen: false,
      signed,
      bookkeeping: {},
    }
  }
  if (claim.status === 'reverify' || ((changes.length > 0 || revocations.length > 0) && !review.usePrior)) {
    return {
      ok: false,
      message: review.message || '清单交出后演练有变，须重新核查。',
      reopen: false,
      signed,
      bookkeeping: {},
    }
  }
  const changed = [...changes, ...revocations.filter((item) => !changes.some((change) => change.id === item.id))]
  const bookkeeping: Record<string, string | number | boolean> = {
    proofListId: list.id,
    proofDigest: list.digest,
    proofHandedOffAt: list.handedOffAt,
    proofClaimedAt: claim.claimedAt,
    proofAdoptedAt: at,
    proofBasis: changed.length ? '先前清单及演练撤回事实' : '清单核对无误',
    proofChangeIds: changed.map((item) => item.id).join(','),
  }
  return {
    ok: true,
    message: changed.length
      ? `按原总结确认，采用先前清单及撤回事实（${describeChanges(changed)}）。`
      : '按原总结确认，清单核对无误。',
    reopen: true,
    signed,
    bookkeeping,
  }
}

export type AddendumCheck = {
  ok: boolean
  message: string
}

/** 只有已确认的收队记录能补记，且必须写明理由；补记条目本身不能再被当作原结论补记。 */
export function validateAddendum(row: EntryRow | undefined, reason: string): AddendumCheck {
  if (!row) return { ok: false, message: '没有找到要补记的收队总结记录' }
  if (row.addendumOf !== undefined) {
    return { ok: false, message: '补记条目不能再补记，请对原收队总结办理' }
  }
  if (String(row.status) !== '已确认') {
    return { ok: false, message: '只有已经确认的收队记录才能办理补记' }
  }
  if (!reason.trim()) {
    return { ok: false, message: '补记必须填写理由，不能用重传清单替代已签结论' }
  }
  return { ok: true, message: '' }
}

/** 补记单独新增一条：编号沿用原总结编号加「-补记」，重复时顺延序号。 */
export function addendumSerialNumber(base: string, existing: EntryRow[]): string {
  const root = `${base}-补记`
  if (!existing.some((row) => String(row['总结编号']) === root)) return root
  let index = 2
  while (existing.some((row) => String(row['总结编号']) === `${root}-${index}`)) {
    index += 1
  }
  return `${root}-${index}`
}

/** 再次收到的是否就是同一份旧清单（按清单号或摘要比对）。 */
export function isRedelivery(a: { id?: number; digest?: string }, list: HandoffList): boolean {
  return a.id === list.id || Boolean(a.digest && a.digest === list.digest)
}
