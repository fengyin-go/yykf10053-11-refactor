import type { EntryRow } from '@/data/types'
import { actionTargetsOf, MODULE_STATUS_ORDER, standardActions } from '@/domain/actions'

export const MODULE = 'medkit'
export const ENTITY = '急救包'
export const NAME = '急救包清单'
export const OPERATION_TERM = "物料确认"
export const FIELDS = ["包体编号", "物品名称", "现有数量", "补充数量", "负责人", "附注"]
export const REQUIRED_FIELDS = ["包体编号", "物品名称", "现有数量"]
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
