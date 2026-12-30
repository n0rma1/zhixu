import React, { useState } from 'react'
import { Download, Plus, Sparkles } from 'lucide-react'
import { PLAYBOOKS, STATUS_LABELS } from '@shared/constants/playbooks'
import type { DeliverableMode, TemplateGroup } from '@shared/types/domain'
import { useAppStore } from '../stores/appStore'

const modeLabel = (m: DeliverableMode) =>
  m === 'table' ? '表格' : m === 'proto' ? '原型' : m === 'gantt' ? '甘特' : m === 'ppt' ? 'PPT演示' : '文档'
const modePill = (m: DeliverableMode) =>
  m === 'table' ? 'green' : m === 'proto' ? 'purple' : m === 'gantt' ? 'amber' : m === 'ppt' ? 'cyan' : 'blue'

export const DeliverablesPage: React.FC = () => {
  const {
    deliverables,
    projects,
    templates,
    activePlaybook,
    activeProjectId,
    setPlaybook,
    setPage,
    openDynamicCanvas,
    openStudio,
    setModal
  } = useAppStore()
  const [projFilter, setProjFilter] = useState('')
  const [search, setSearch] = useState('')

  const playbookLines: TemplateGroup[] = ['交付实施', '售前', '产品']
  const steps = PLAYBOOKS[activePlaybook] || PLAYBOOKS['交付实施']

  const list = deliverables.filter(
    (d) =>
      (!projFilter || d.projectId === projFilter) &&
      (!search.trim() ||
        (d.title + STATUS_LABELS[d.status] + d.modelUsed).toLowerCase().includes(search.trim().toLowerCase()))
  )

  return (
    <div className="stack gap14">
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div className="row wrap gap10">
          <h1>创作与模板</h1>
          <div className="tabs">
            <button className="on" onClick={() => setPage('deliverables')}>
              交付物工作台 ({deliverables.length})
            </button>
            <button onClick={() => setPage('templates')}>
              六要素模板中心 ({templates.length})
            </button>
          </div>
        </div>
        <div className="row wrap gap8">
          <button
            className="btn soft"
            onClick={() =>
              openDynamicCanvas('结合当前项目三层知识与已确认上游文档，起草一份核心交付物', {
                projectId: projFilter || activeProjectId || projects[0]?.id || undefined,
                templateId: templates[0]?.id || 'spec'
              })
            }
          >
            <Sparkles size={14} /> 意图快捷起草（免大表单）
          </button>
          <button className="btn solid" onClick={() => setModal({ type: 'wizard', templateId: 'spec' })}>
            <Plus size={15} /> 新建交付物（完整向导）
          </button>
        </div>
      </div>

      {/* V0.3 Three-Line Workflow Playbook Chain */}
      <div className="card card-pad stack gap10">
        <div className="between wrap">
          <div className="row wrap gap10">
            <h3 style={{ fontSize: 14 }}>三条工作流剧本</h3>
            <div className="tabs">
              {playbookLines.map((line) => (
                <button
                  key={line}
                  className={activePlaybook === line ? 'on' : ''}
                  onClick={() => setPlaybook(line)}
                >
                  {line}
                </button>
              ))}
            </div>
          </div>
          <span className="subtle">点击任意剧本节点，自动装配上游与三层知识启动可控创作</span>
        </div>
        <div className="chain">
          {steps.map((node, idx) => (
            <button
              key={node.id}
              className={`chain-node ${idx === 0 ? 'ready' : ''}`}
              onClick={() =>
                setModal({
                  type: 'wizard',
                  templateId: node.id,
                  projectId: projFilter || activeProjectId || undefined
                })
              }
            >
              <div className="between">
                <span className="mono subtle">0{idx + 1}</span>
                <span className={`pill ${modePill(node.mode)}`}>{modeLabel(node.mode)}</span>
              </div>
              <strong style={{ fontSize: 12.5 }}>{node.name}</strong>
              <span className="subtle" style={{ color: 'var(--brand-text)', fontWeight: 600 }}>
                点击启动生成 →
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Deliverables Table/List */}
      <div className="card">
        <div className="card-head wrap">
          <div className="row wrap gap8">
            <h3>全部交付物（{list.length}）</h3>
            <select
              value={projFilter}
              onChange={(e) => setProjFilter(e.target.value)}
              style={{ width: 'auto', maxWidth: 200, padding: '4px 8px', fontSize: 12 }}
            >
              <option value="">全部项目</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索交付物标题、状态或模型引擎…"
              style={{ width: 230, padding: '4px 8px', fontSize: 12 }}
            />
          </div>
          <span className="subtle">支持 Word / Excel(含公式) / PDF / PPTX / HTML / MD / TXT 全本地导出</span>
        </div>

        {list.length > 0 ? (
          <div className="tbl-wrap" style={{ border: 'none', borderRadius: 0 }}>
            <table>
              <thead>
                <tr>
                  <th>交付物标题</th>
                  <th>归属项目</th>
                  <th>形态</th>
                  <th>状态 / 版本</th>
                  <th>模板 / 引擎</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {list.map((d) => {
                  const proj = projects.find((p) => p.id === d.projectId)
                  const tpl = templates.find((t) => t.id === d.templateId)
                  return (
                    <tr key={d.id} style={{ cursor: 'pointer' }} onClick={() => openStudio(d.id)}>
                      <td>
                        <strong>{d.title}</strong>
                      </td>
                      <td>{proj?.name || '通用'}</td>
                      <td>
                        <span className={`pill ${modePill(d.mode)}`}>{modeLabel(d.mode)}</span>
                      </td>
                      <td>
                        <span className={`pill ${d.status === 'confirmed' ? 'green' : 'amber'}`}>
                          {STATUS_LABELS[d.status]} · V{d.currentVersionNum}
                        </span>
                      </td>
                      <td className="subtle">
                        {tpl?.name || '默认'} · {d.modelUsed}
                      </td>
                      <td>
                        <div className="row gap6" onClick={(e) => e.stopPropagation()}>
                          <button
                            className="btn xs"
                            onClick={() => setModal({ type: 'export', deliverableId: d.id })}
                          >
                            <Download size={12} /> 导出
                          </button>
                          <button className="btn solid xs" onClick={() => openStudio(d.id)}>
                            打开工作室
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="card-pad subtle">
            当前暂无交付物。点击上方剧本节点或「意图快捷起草」开始创作第一份文档、评估表或 16:9 PPT。
          </div>
        )}
      </div>
    </div>
  )
}
