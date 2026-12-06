<template>
  <section class="page" :data-module="meta.key">
    <header class="page-head">
      <div>
        <h2>{{ meta.name }}</h2>
        <p class="page-desc">{{ meta.desc }}</p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="open-create" type="button" @click="openCreate">
          登记{{ meta.entity }}
        </button>
        <button class="btn" data-testid="export" type="button" @click="exportRows">
          导出{{ meta.name }}清单
        </button>
        <button
          v-if="isDrill"
          class="btn"
          data-testid="handoff"
          type="button"
          @click="handoffList"
        >
          交给系统文件应用
        </button>
      </div>
    </header>

    <section v-if="isDrill && handoffReceipts.lists.length" class="receipt-panel" data-testid="drill-receipts">
      <h3>已交出的演练清单</h3>
      <div
        v-for="list in handoffReceipts.lists"
        :key="list.id"
        class="receipt-item"
        :data-testid="`handoff-list-${list.id}`"
      >
        <span class="receipt-title">清单 #{{ list.id }} · {{ list.filename }}</span>
        <span class="receipt-meta">交出时间 {{ list.handedOffAt }} · {{ list.rowCount }} 条 · 摘要 {{ list.digest }}</span>
        <span class="receipt-meta">已交出，本机无法撤回。</span>
      </div>
    </section>

    <section v-if="isDebrief" class="receipt-panel" data-testid="debrief-evidence">
      <h3>复盘凭据</h3>
      <div v-if="!handoffReceipts.lists.length" class="receipt-meta" data-testid="no-handoff-lists">
        还没有实际交给系统文件应用的演练清单；本机导出但没有交出记录的清单不能当作已领用回执。
      </div>
      <div v-for="list in handoffReceipts.lists" :key="list.id" class="receipt-item" :data-testid="`debrief-list-${list.id}`">
        <span class="receipt-title">演练清单 #{{ list.id }} · {{ list.filename }}</span>
        <span class="receipt-meta">交出时间 {{ list.handedOffAt }} · {{ list.rowCount }} 条 · 摘要 {{ list.digest }}</span>
        <label class="receipt-claim">
          <span>领用记录：</span>
          <select v-model.number="claimTargets[list.id]" :data-testid="`claim-select-${list.id}`">
            <option :value="0">未指定</option>
            <option v-for="row in rows" :key="row.id" :value="Number(row.id)">
              总结 #{{ row.id }} {{ row['总结编号'] }}（{{ row.status }}）
            </option>
          </select>
          <button class="btn" type="button" :data-testid="`claim-${list.id}`" @click="claimList(list.id)">
            领用
          </button>
        </label>
      </div>
      <div v-if="handoffReceipts.claims.length" class="receipt-claims">
        <h4>领取与采用</h4>
        <div v-for="claim in handoffReceipts.claims" :key="claim.id" class="receipt-item" :data-testid="`claim-record-${claim.id}`">
          <span class="receipt-title">总结 #{{ claim.debriefId }} · 清单 #{{ claim.listId }}</span>
          <span class="receipt-meta">
            领用 {{ claim.claimedAt }} · 状态 {{ claim.status }}
            <template v-if="claim.decision"> · {{ claim.decision === 'use-prior' ? '采用先前清单' : '须重新核查' }}</template>
          </span>
        </div>
      </div>
      <div v-if="handoffReceipts.ledger.length" class="receipt-ledger">
        <h4>办理流水</h4>
        <div v-for="entry in handoffReceipts.ledger" :key="entry.id" class="receipt-meta" :data-testid="`ledger-${entry.id}`">
          {{ entry.at }} · {{ entry.kind }} · {{ entry.detail }}
        </div>
      </div>
    </section>

    <div class="stat-row">
      <article v-for="item in stats" :key="item.label" class="stat-card">
        <span class="stat-label">{{ item.label }}</span>
        <strong class="stat-value">{{ item.value }}</strong>
      </article>
    </div>

    <p class="status-legend">
      <span v-for="item in statusSummary" :key="item.status" class="legend-item">
        {{ item.status }}：{{ item.count }}
      </span>
    </p>

    <form class="filter-bar" @submit.prevent="reload">
      <label v-for="field in filterFields" :key="field" class="filter-item">
        <span>{{ field }}</span>
        <input v-model="filters[field]" :data-testid="`filter-${field}`" :placeholder="`按${field}检索`" />
      </label>
      <button class="btn" data-testid="query" type="submit">查询</button>
      <button class="btn ghost" data-testid="reset" type="button" @click="resetFilters">重置条件</button>
    </form>

    <div class="table-scroll"><table class="data-table">
      <thead>
        <tr>
          <th v-for="column in meta.fields" :key="column">{{ column }}</th>
          <th>当前状态</th>
          <th>可执行动作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="String(row.id)" :data-testid="`row-${row.id}`" :data-status="String(row.status)">
          <td v-for="column in meta.fields" :key="column">{{ row[column] ?? '—' }}</td>
          <td>{{ row.status }}</td>
          <td class="row-actions">
            <button
              v-for="action in meta.actions"
              :key="action.name"
              class="link"
              type="button"
              :data-testid="`action-${row.id}-${action.name}`"
              @click="runAction(action.name, row)"
            >
              {{ action.name }}
            </button>
            <button
              v-for="action in extraRowActions(row)"
              :key="action.key"
              class="link"
              type="button"
              :data-testid="`action-${row.id}-${action.name}`"
              @click="runExtraAction(action.key, row)"
            >
              {{ action.name }}
            </button>
          </td>
        </tr>
        <tr v-if="!rows.length">
          <td :colspan="meta.fields.length + 2" class="empty-state">
            暂无{{ meta.name }}数据，可先登记{{ meta.entity }}
          </td>
        </tr>
      </tbody>
    </table></div>

    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal">
      <form class="modal" @submit.prevent="submitCreate">
        <h3>登记{{ meta.entity }}</h3>
        <label v-for="field in meta.fields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input v-model="createValues[field]" :data-testid="`create-${field}`" :required="meta.fields.slice(0, 3).includes(field)" />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="showCreate = false">取消</button>
          <button class="btn primary" data-testid="submit-create" type="submit" :disabled="creating">
            {{ creating ? '提交中…' : '确认登记' }}
          </button>
        </div>
      </form>
    </div>
    <div v-if="showReason" class="modal-backdrop" data-testid="reason-modal">
      <form class="modal" @submit.prevent="submitReason">
        <h3>补记收队总结</h3>
        <p class="page-desc">{{ reasonHint }}</p>
        <label class="create-field">
          <span>补记理由</span>
          <input v-model="reasonValue" data-testid="reason-input" required />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="showReason = false">取消</button>
          <button class="btn primary" data-testid="submit-reason" type="submit">办理补记</button>
        </div>
      </form>
    </div>

    <footer class="page-foot">
      <span>共 {{ total }} 条{{ meta.name }}记录</span>
      <span v-if="errorMessage" class="error-text">{{ errorMessage }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import {
  addendumDebrief,
  claimDrillList,
  createEntry,
  decideDebriefClaim,
  deliverCsvToFileApp,
  downloadEntries,
  exportDebriefEvidence,
  exportEntries,
  handoffDrillList,
  listEntries,
  loadHandoffReceipts,
  moduleMeta,
  resendDebriefList,
  runAction as applyAction,
} from '@/api/local-service'
import { DEBRIEF_EXTRA_ACTIONS } from '@/domain/debrief-actions'
import type { DebriefActionKey, DebriefActionDefinition } from '@/domain/debrief-actions'
import type { LedgerEntry, HandoffClaim, HandoffList } from '@/domain/handoff'
import type { EntryRow } from '@/data/types'

const props = defineProps<{ moduleKey: string }>()
const meta = moduleMeta(props.moduleKey)
const isDrill = props.moduleKey === 'drill'
const isDebrief = props.moduleKey === 'debrief'
const rows = ref<EntryRow[]>([])
const total = ref(0)
const errorMessage = ref('')
const filters = ref<Record<string, string>>({})
const filterFields = meta.fields.slice(0, 3)
const showCreate = ref(false)
const creating = ref(false)
const createValues = ref<Record<string, string>>({})
const showReason = ref(false)
const reasonValue = ref('')
const reasonHint = ref('')
const reasonTarget = ref<EntryRow | null>(null)
const handoffReceipts = ref<{ lists: HandoffList[]; claims: HandoffClaim[]; ledger: LedgerEntry[] }>({
  lists: [],
  claims: [],
  ledger: [],
})
const claimTargets = ref<Record<number, number>>({})
const stats = computed(() => [
  { label: meta.metrics[0], value: total.value },
  { label: meta.metrics[1], value: rows.value.filter((row) => row.status === meta.statuses[1]).length },
  {
    label: meta.metrics[2],
    value: rows.value.filter((row) => row.status === (meta.statuses.includes('已确认') ? '已确认' : meta.statuses[meta.statuses.length - 1])).length,
  },
])
const statusSummary = computed(() =>
  meta.statuses.map((status) => ({
    status,
    count: rows.value.filter((row) => String(row.status) === status).length,
  })),
)

function resetFilters() {
  filters.value = {}
  void reload()
}

async function exportRows() {
  errorMessage.value = ''
  try {
    await downloadEntries(meta.key, filters.value)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出失败'
  }
}

function openCreate() {
  createValues.value = Object.fromEntries(meta.fields.map((field) => [field, '']))
  errorMessage.value = ''
  showCreate.value = true
}

async function submitCreate() {
  creating.value = true
  errorMessage.value = ''
  try {
    const result = await createEntry(meta.key, createValues.value)
    if (!result.ok) throw new Error(result.message)
    showCreate.value = false
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '登记失败'
  } finally {
    creating.value = false
  }
}

async function runAction(action: string, row: EntryRow) {
  errorMessage.value = ''
  try {
    const result = await applyAction(meta.key, Number(row.id), action)
    if (!result.ok) throw new Error(result.message)
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
  }
  await refreshReceipts()
}

/** 收队工作台在标准动作之外，按业务分组补充的清单凭据入口。 */
function extraRowActions(row: EntryRow): DebriefActionDefinition[] {
  if (!isDebrief) return []
  const confirmed = String(row.status) === '已确认'
  const hasClaim =
    Boolean(row.proofListId) ||
    handoffReceipts.value.claims.some((claim) => claim.debriefId === Number(row.id))
  return DEBRIEF_EXTRA_ACTIONS.filter((action) => {
    if (action.group === 'claim') return false
    if (action.group === 'decision') return hasClaim && !confirmed
    if (action.key === 'resend') return hasClaim && confirmed
    if (action.key === 'addendum') return confirmed
    if (action.key === 'evidence') return hasClaim || confirmed
    return true
  })
}

async function runExtraAction(key: DebriefActionKey, row: EntryRow) {
  errorMessage.value = ''
  try {
    if (key === 'use-prior' || key === 'reverify') {
      const result = await decideDebriefClaim(Number(row.id), key === 'use-prior' ? 'use-prior' : 'reverify')
      if (!result.ok) throw new Error(result.message)
    } else if (key === 'resend') {
      const result = await resendDebriefList(Number(row.id))
      if (!result.ok) throw new Error(result.message)
    } else if (key === 'addendum') {
      openReason(row)
      return
    } else if (key === 'evidence') {
      const evidence = exportDebriefEvidence(Number(row.id))
      if (!evidence) throw new Error('没有找到该总结的凭据')
      deliverCsvToFileApp(evidence.filename, evidence.content)
      for (const item of evidence.addenda) deliverCsvToFileApp(item.filename, item.content)
    }
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
  }
}

function openReason(row: EntryRow) {
  reasonTarget.value = row
  reasonValue.value = ''
  reasonHint.value = `原总结 #${row.id}（${row['总结编号']}）保持原结论，补记将单独新增一条。`
  showReason.value = true
}

async function submitReason() {
  if (!reasonTarget.value) return
  errorMessage.value = ''
  try {
    const result = await addendumDebrief(Number(reasonTarget.value.id), reasonValue.value)
    if (!result.ok) throw new Error(result.message)
    showReason.value = false
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '补记失败'
  }
}

/** 演练：导出并实际交给系统文件应用后，才生成已交出的清单回执。 */
async function handoffList() {
  errorMessage.value = ''
  try {
    const preview = exportEntries('drill', filters.value)
    deliverCsvToFileApp(preview.filename, preview.content)
    const result = handoffDrillList(filters.value)
    if (!result.ok) throw new Error(result.message)
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '清单交出失败'
  }
  await refreshReceipts()
}

async function claimList(listId: number) {
  const debriefId = Number(claimTargets.value[listId] ?? 0)
  errorMessage.value = ''
  try {
    if (!debriefId) throw new Error('请先选择要领取该清单的收队总结')
    const result = await claimDrillList(debriefId, listId)
    if (!result.ok) throw new Error(result.message)
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '领用失败'
  }
  await refreshReceipts()
}

function refreshReceipts() {
  handoffReceipts.value = loadHandoffReceipts()
}

let requestNumber = 0
async function reload() {
  const current = ++requestNumber
  errorMessage.value = ''
  try {
    const payload = await listEntries(meta.key, filters.value)
    if (current !== requestNumber) return
    rows.value = payload.items
    total.value = payload.total
  } catch (error) {
    if (current === requestNumber) errorMessage.value = error instanceof Error ? error.message : '业务列表读取失败'
  }
}

onMounted(() => {
  refreshReceipts()
  void reload()
})
</script>
