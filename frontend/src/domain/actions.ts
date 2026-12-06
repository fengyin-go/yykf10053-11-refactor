// 动作声明与状态流转的唯一来源：工作台按钮、领域模块规则和本地服务执行检查都从这里取。
// 动作只描述业务含义与目标状态，具体页面如何展示、何时可用由调用方决定。

export const STATUS_DRAFT = '草稿'
export const STATUS_PENDING = '待确认'
export const STATUS_CONFIRMED = '已确认'
export const STATUS_REVOKED = '已撤回'

export const STATUS_ORDER: string[] = [
  STATUS_DRAFT,
  STATUS_PENDING,
  STATUS_CONFIRMED,
  STATUS_REVOKED,
]

/** 各模块共用的状态流转顺序，工作台状态图例与领域快照都按它统计。 */
export const MODULE_STATUS_ORDER: string[] = STATUS_ORDER

export type ActionKind = 'confirm' | 'submit' | 'revoke'

export type ActionDefinition = {
  /** 展示与执行共用的动作名，例如「任务确认」「提交确认」「撤回记录」 */
  name: string
  kind: ActionKind
  /** 执行成功后记录进入的状态 */
  target: string
}

/** 会写进数据的「往回走」动作，命中的记录在看板上标成异常态。 */
export const REVERSAL_VERBS = ['撤回', '撤销', '作废', '拒绝', '驳回', '停用', '忽略', '下线', '回滚']

/**
 * 各模块的确认处理只有操作术语不同，其余动作名、目标状态和顺序完全一致。
 * 工作台和领域模块共用这一份声明，避免按钮列表与实际动作目标各写一遍。
 */
export function standardActions(operationTerm: string): ActionDefinition[] {
  return [
    { name: operationTerm, kind: 'confirm', target: STATUS_CONFIRMED },
    { name: '提交确认', kind: 'submit', target: STATUS_PENDING },
    { name: '撤回记录', kind: 'revoke', target: STATUS_REVOKED },
  ]
}

/** 领域模块的 ACTION_RULES 也从同一份声明派生，不再各自抄一份目标映射。 */
export function actionTargetsOf(actions: ActionDefinition[]): Record<string, string> {
  return Object.fromEntries(actions.map((action) => [action.name, action.target]))
}

export function findAction(actions: ActionDefinition[], name: string): ActionDefinition | undefined {
  return actions.find((action) => action.name === name)
}

export function isReversalAction(action: string): boolean {
  return REVERSAL_VERBS.some((verb) => action.startsWith(verb))
}

export type ActionOutcome = {
  definition: ActionDefinition
  status: string
  pending: boolean
  abnormal: boolean
}

/**
 * 执行检查：动作名必须在声明里找到，落库状态、待处理标记与异常标记由统一规则算出。
 * 各模块不再自行维护目标映射或异常判断。
 */
export function planAction(
  actions: ActionDefinition[],
  statuses: string[],
  action: string,
): ActionOutcome | undefined {
  const definition = findAction(actions, action)
  if (!definition) return undefined
  return {
    definition,
    status: definition.target,
    pending: isPendingTarget(definition.target, statuses),
    abnormal: isReversalAction(action),
  }
}

/** 目标状态是否算「待处理」：已确认和最终状态都不算。 */
export function isPendingTarget(target: string, statuses: string[]): boolean {
  const lastStatus = statuses[statuses.length - 1]
  return target !== lastStatus && target !== STATUS_CONFIRMED
}
