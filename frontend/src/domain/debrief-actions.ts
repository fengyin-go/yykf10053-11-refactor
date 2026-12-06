import type { ActionDefinition } from '@/domain/actions'

/** 收队总结工作台在正常「总结确认」之外，补充的清单凭据办理入口。 */
export type DebriefActionKey = 'claim' | 'use-prior' | 'reverify' | 'resend' | 'addendum' | 'evidence'

export type DebriefActionDefinition = ActionDefinition & {
  key: DebriefActionKey
  /** 与标准动作并列显示时的业务分组 */
  group: 'claim' | 'decision' | 'resend' | 'addendum' | 'evidence'
  /** 是否要求原记录已经确认 */
  requiresConfirmed?: boolean
  /** 是否要求填写理由 */
  requiresReason?: boolean
}

export const DEBRIEF_EXTRA_ACTIONS: DebriefActionDefinition[] = [
  {
    key: 'claim',
    name: '领用演练清单',
    kind: 'confirm',
    target: '待确认',
    group: 'claim',
    requiresConfirmed: false,
  },
  {
    key: 'use-prior',
    name: '采用先前清单',
    kind: 'confirm',
    target: '待确认',
    group: 'decision',
    requiresConfirmed: false,
  },
  {
    key: 'reverify',
    name: '标记须重新核查',
    kind: 'confirm',
    target: '待确认',
    group: 'decision',
    requiresConfirmed: false,
  },
  {
    key: 'resend',
    name: '登记旧清单重传',
    kind: 'confirm',
    target: '已确认',
    group: 'resend',
    requiresConfirmed: true,
  },
  {
    key: 'addendum',
    name: '补记',
    kind: 'confirm',
    target: '已确认',
    group: 'addendum',
    requiresConfirmed: true,
    requiresReason: true,
  },
  {
    key: 'evidence',
    name: '导出凭据',
    kind: 'confirm',
    target: '已确认',
    group: 'evidence',
  },
]
