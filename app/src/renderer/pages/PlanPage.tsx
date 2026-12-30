import React, { useMemo, useState } from 'react'
import { Download, Edit3, ExternalLink, Plus, Sparkles } from 'lucide-react'
import { TODO_SOURCE_LABELS } from '@shared/constants/playbooks'
import { IPC_CHANNELS } from '@shared/ipc/channels'
import type { PlanPriority, PlanStatus, PlanTask } from '@shared/types/domain'
import { useAppStore } from '../stores/appStore'

const priColor = (p: PlanPriority) =>
  p.startsWith('P0') ? 'red' : p.startsWith('P1') ? 'amber' : p.startsWith('P2') ? 'blue' : ''
const statusColor = (s: PlanStatus) =>
  s === '已完成' ? 'green' : s === '有风险' ? 'red' : s === '已阻塞' ? 'amber' : s === '进行中' ? 'blue' : ''
const trackCls = (s: PlanStatus) =>
  s === '已完成' ? 'done' : s === '有风险' ? 'risk' : s === '已阻塞' ? 'blocked' : 'active'

function computeGanttBar(startDate: string, endDate: string): { left: number; width: number } {
  const base = new Date('2026-12-01').getTime()
  const s = new Date(startDate).getTime()
  const e = new Date(endDate).getTime()
  if (Number.isNaN(s) || Number.isNaN(e)) return { left: 10, width: 18 }
  const left = Math.max(0, Math.min(82, Math.round(((s - base) / 86400000) * 1.8)))
  const width = Math.max(8, Math.min(100 - left, Math.round(((e - s) / 86400000) * 1.8) || 12))
  return { left, width }
}

export const PlanPage: React.FC = () => {
  const {
    planTasks,
    todos,
    projects,
    setModal,
    openStudio,
    setKbTab,
    setPage,
    invoke,
    bootstrap,
    toast
  } = useAppStore()

  const [projFilter, setProjFilter] = useState('')
  const [priFilter, setPriFilter] = useState<'全部' | PlanPriority>('全部')
  const [statusFilter, setStatusFilter] = useState<'全部' | PlanStatus>('全部')
  const [search, setSearch] = useState('')
  const [view, setView] = useState<'gantt' | 'table'>('gantt')
  const [todoFilter, setTodoFilter] = useState<'全部' | '待完成' | '已完成'>('全部')
  const [todoProjFilter, setTodoProjFilter] = useState('')

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase()
    return planTasks.filter((t) => {
      if (projFilter && t.projectId !== projFilter) return false
      if (priFilter !== '全部' && t.priority !== priFilter) return false
      if (statusFilter !== '全部' && t.status !== statusFilter) return false
      if (q) {
        const pName = projects.find((p) => p.id === t.projectId)?.name || ''
        if (!(t.name + t.role + t.note + pName).toLowerCase().includes(q)) return false
      }
      return true
    })
  }, [planTasks, projects, projFilter, priFilter, statusFilter, search])

  const filteredTodos = useMemo(() => {
    return todos.filter((t) => {
      if (todoProjFilter && t.projectId !== todoProjFilter) return false
      if (todoFilter === '已完成' && !t.done) return false
      if (todoFilter === '待完成' && t.done) return false
      return true
    })
  }, [todos, todoProjFilter, todoFilter])

  const bumpPct = async (t: PlanTask) => {
    const nextPct = t.pct >= 100 ? 20 : Math.min(100, t.pct + 20)
    const nextStatus: PlanStatus = nextPct === 100 ? '已完成' : t.status === '有风险' ? '有风险' : '进行中'
    await invoke(IPC_CHANNELS.PLAN_UPSERT_TASK, {
      ...t,
      pct: nextPct,
      status: nextStatus
    })
    await bootstrap()
    toast(`已更新「${t.name}」进度至 ${nextPct}%`)
  }

  const toggleTodo = async (id: string) => {
    await invoke(IPC_CHANNELS.TODO_TOGGLE, { id })
    await bootstrap()
  }

  const openTodos = todos.filter((t) => !t.done).length

  return (
    <div>
      <div className="page-head">
        <div className="row wrap gap10">
          <h1>项目与计划</h1>
          <div className="tabs">
            <button onClick={() => setPage('projects')}>项目空间 ({projects.length})</button>
            <button className="on" onClick={() => setPage('plan')}>
              计划排期与待办 ({planTasks.length} 任务 · {openTodos} 待办)
            </button>
          </div>
        </div>
        <div className="row wrap gap8">
          <button className="btn" onClick={() => setModal({ type: 'planExport' })}>
            <Download size={14} /> 导出计划
          </button>
          <button
            className="btn soft"
            onClick={() => setModal({ type: 'weeklyReport', projectId: projFilter || projects[0]?.id })}
          >
            <Sparkles size={14} /> 一键周报
          </button>
          <button className="btn solid" onClick={() => setModal({ type: 'planTask' })}>
            <Plus size={14} /> 新建计划任务
          </button>
        </div>
      </div>

      {/* Multi-Dimensional Filter + Gantt/Table Switch */}
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-head wrap">
          <div className="row wrap gap8">
            <h3>项目计划排期（{filteredTasks.length} 项）</h3>
            <select
              value={projFilter}
              onChange={(e) => setProjFilter(e.target.value)}
              style={{ width: 'auto', maxWidth: 190, padding: '4px 8px', fontSize: 12.5 }}
            >
              <option value="">全部归属项目</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <select
              value={priFilter}
              onChange={(e) => setPriFilter(e.target.value as typeof priFilter)}
              style={{ width: 'auto', padding: '4px 8px', fontSize: 12.5 }}
            >
              {(['全部', 'P0 紧急', 'P1 高', 'P2 中', 'P3 低'] as const).map((pr) => (
                <option key={pr} value={pr}>
                  优先级：{pr}
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
              style={{ width: 'auto', padding: '4px 8px', fontSize: 12.5 }}
            >
              {(['全部', '未开始', '进行中', '有风险', '已阻塞', '已完成'] as const).map((st) => (
                <option key={st} value={st}>
                  状态：{st}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索任务名/负责人…"
              style={{ width: 165, padding: '4px 8px', fontSize: 12.5 }}
            />
          </div>
          <div className="tabs">
            <button className={view === 'gantt' ? 'on' : ''} onClick={() => setView('gantt')}>
              甘特视图
            </button>
            <button className={view === 'table' ? 'on' : ''} onClick={() => setView('table')}>
              计划表视图
            </button>
          </div>
        </div>

        {view === 'table' ? (
          <div className="tbl-wrap" style={{ border: 'none', borderRadius: 0 }}>
            <table>
              <thead>
                <tr>
                  <th>任务 / 里程碑</th>
                  <th>归属项目</th>
                  <th>优先级</th>
                  <th>状态</th>
                  <th>负责人</th>
                  <th>起止日期</th>
                  <th>进度</th>
                  <th>备注</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {filteredTasks.map((t) => {
                  const p = projects.find((x) => x.id === t.projectId)
                  return (
                    <tr key={t.id}>
                      <td>
                        <strong>
                          {t.isMilestone ? '◆ ' : ''}
                          {t.name}
                        </strong>
                      </td>
                      <td>
                        <span className="row gap6">
                          <span className="proj-dot" style={{ background: p?.color || '#999' }} />
                          <span className="ellipsis" style={{ maxWidth: 130 }}>
                            {p?.name || '未归属'}
                          </span>
                        </span>
                      </td>
                      <td>
                        <span className={`pill ${priColor(t.priority)}`}>{t.priority}</span>
                      </td>
                      <td>
                        <span className={`pill ${statusColor(t.status)}`}>{t.status}</span>
                      </td>
                      <td>{t.role}</td>
                      <td className="mono subtle">
                        {t.startDate} ~ {t.endDate}
                      </td>
                      <td>
                        <strong>{t.pct}%</strong>
                      </td>
                      <td className="subtle">{t.note || '—'}</td>
                      <td>
                        <button
                          className="btn ghost xs"
                          onClick={() => setModal({ type: 'planTask', taskId: t.id })}
                        >
                          <Edit3 size={12} /> 编辑
                        </button>
                      </td>
                    </tr>
                  )
                })}
                {filteredTasks.length === 0 && (
                  <tr>
                    <td colSpan={9} className="subtle" style={{ textAlign: 'center', padding: 20 }}>
                      当前筛选条件下暂无计划任务。
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div>
            <div className="gantt-row" style={{ background: '#f8faff', fontWeight: 600, color: 'var(--text-2)' }}>
              <div>任务 / 里程碑</div>
              <div>归属项目</div>
              <div>优先级</div>
              <div>状态</div>
              <div className="between subtle">
                <span>12月上旬</span>
                <span>12月中旬</span>
                <span>12月底(今日)</span>
                <span>1月中旬</span>
              </div>
              <div>进度</div>
              <div>操作</div>
            </div>
            {filteredTasks.map((t) => {
              const p = projects.find((x) => x.id === t.projectId)
              const bar = computeGanttBar(t.startDate, t.endDate)
              return (
                <div key={t.id} className="gantt-row">
                  <div className="col">
                    <strong className="ellipsis">
                      {t.isMilestone ? '◆ ' : ''}
                      {t.name}
                    </strong>
                    <span className="subtle">
                      {t.startDate.slice(5)} ~ {t.endDate.slice(5)} · {t.role}
                    </span>
                  </div>
                  <div className="row gap6" style={{ minWidth: 0 }}>
                    <span className="proj-dot" style={{ background: p?.color || '#999' }} />
                    <span className="ellipsis" title={p?.name}>
                      {(p?.name || '未归属').split(' · ')[0]}
                    </span>
                  </div>
                  <div>
                    <span className={`pill ${priColor(t.priority)}`}>{t.priority.split(' ')[0]}</span>
                  </div>
                  <div>
                    <span className={`pill ${statusColor(t.status)}`}>{t.status}</span>
                  </div>
                  <div
                    className="gantt-track"
                    style={{ cursor: 'pointer' }}
                    title="点击进度条推进 +20%"
                    onClick={() => bumpPct(t)}
                  >
                    <div className="gantt-today" style={{ left: '60%' }} />
                    <div
                      className={`gantt-bar ${trackCls(t.status)}`}
                      style={{ left: `${bar.left}%`, width: `${bar.width}%` }}
                    >
                      <div className="gantt-fill" style={{ width: `${t.pct}%` }} />
                    </div>
                    {t.isMilestone && (
                      <div className="milestone" style={{ left: `calc(${bar.left + bar.width}% - 7px)` }} />
                    )}
                  </div>
                  <div>
                    <strong
                      style={{
                        color:
                          t.status === '有风险'
                            ? 'var(--red)'
                            : t.pct === 100
                              ? 'var(--green)'
                              : 'var(--brand)'
                      }}
                    >
                      {t.pct}%
                    </strong>
                  </div>
                  <div>
                    <button
                      className="btn ghost xs"
                      onClick={() => setModal({ type: 'planTask', taskId: t.id })}
                      title="编辑任务"
                    >
                      <Edit3 size={13} />
                    </button>
                  </div>
                </div>
              )
            })}
            {filteredTasks.length === 0 && (
              <div className="card-pad subtle" style={{ textAlign: 'center' }}>
                当前筛选条件下暂无计划任务。
              </div>
            )}
          </div>
        )}
      </div>

      {/* Todos with Full Source Traceability */}
      <div className="card">
        <div className="card-head wrap">
          <div className="row gap10 wrap">
            <h3>全来源待办清单</h3>
            <div className="tabs">
              {(['全部', '待完成', '已完成'] as const).map((tab) => (
                <button key={tab} className={todoFilter === tab ? 'on' : ''} onClick={() => setTodoFilter(tab)}>
                  {tab}
                </button>
              ))}
            </div>
            <button className="btn soft xs" onClick={() => setModal({ type: 'newTodo' })}>
              <Plus size={12} /> 新建待办
            </button>
          </div>
          <select
            value={todoProjFilter}
            onChange={(e) => setTodoProjFilter(e.target.value)}
            style={{ maxWidth: 220 }}
          >
            <option value="">全部项目</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          {filteredTodos.map((t) => (
            <div key={t.id} className="lrow" style={{ opacity: t.done ? 0.62 : 1 }}>
              <input type="checkbox" checked={t.done} onChange={() => toggleTodo(t.id)} />
              <div className="col flex1">
                <span style={{ textDecoration: t.done ? 'line-through' : 'none' }}>
                  <strong>{t.title}</strong>
                </span>
                <span className="subtle">
                  {projects.find((p) => p.id === t.projectId)?.name || '通用'} · 截止：{t.dueDate || '未设'}
                </span>
              </div>
              <span
                className={`pill ${
                  t.sourceType === 'conflict'
                    ? 'red'
                    : t.sourceType === 'qa'
                      ? 'amber'
                      : t.sourceType === 'meeting'
                        ? 'purple'
                        : 'blue'
                }`}
              >
                来源：{TODO_SOURCE_LABELS[t.sourceType]}
              </span>
              {t.refType === 'deliverable' && t.refId && (
                <button className="btn ghost xs" onClick={() => openStudio(t.refId!)}>
                  <ExternalLink size={12} /> 追溯交付物
                </button>
              )}
              {t.refType === 'conflict' && (
                <button
                  className="btn ghost xs"
                  onClick={() => {
                    setKbTab('conflicts')
                    setPage('kb')
                  }}
                >
                  <ExternalLink size={12} /> 追溯冲突
                </button>
              )}
            </div>
          ))}
          {filteredTodos.length === 0 && <div className="card-pad subtle">当前筛选条件下暂无待办。</div>}
        </div>
      </div>
    </div>
  )
}
