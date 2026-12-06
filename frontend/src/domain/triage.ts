import type { EntryRow } from '@/data/types'
import { actionTargetsOf, MODULE_STATUS_ORDER, standardActions } from '@/domain/actions'

export const MODULE = 'triage'
export const ENTITY = '检伤'
export const NAME = '检伤分类'
export const OPERATION_TERM = "检伤确认"
export const FIELDS = ["检伤编号", "分类颜色", "处置优先", "转运方式", "负责人", "附注"]
export const REQUIRED_FIELDS = ["检伤编号", "分类颜色", "处置优先"]
export const STATUS_ORDER: string[] = MODULE_STATUS_ORDER
export const OPERATION_ACTIONS = standardActions(OPERATION_TERM)
export const ACTION_RULES: Record<string, string> = actionTargetsOf(OPERATION_ACTIONS)

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}
