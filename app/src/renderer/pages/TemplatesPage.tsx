import React, { useState } from 'react'
import { Plus, Sparkles, Upload } from 'lucide-react'
import type { DeliverableMode, TemplateGroup } from '@shared/types/domain'
import { useAppStore } from '../stores/appStore'

const modeLabel = (m: DeliverableMode) =>
  m === 'table' ? '表格' : m === 'proto' ? '原型' : m === 'gantt' ? '甘特' : m === 'ppt' ? 'PPT演示' : '文档'
const modePill = (m: DeliverableMode) =>
  m === 'table' ? 'green' : m === 'proto' ? 'purple' : m === 'gantt' ? 'amber' : m === 'ppt' ? 'cyan' : 'blue'

export const TemplatesPage: React.FC = () => {
  const { templates, deliverables, setPage, setModal } = useAppStore()
  const [groupTab, setGroupTab] = useState<'全部' | TemplateGroup>('全部')

  const groups: Array<'全部' | TemplateGroup> = ['全部', '产品', '售前', '交付实施', '通用能力']
  const list = templates.filter((t) => groupTab === '全部' || t.groupLine === groupTab)

  return (
    <div>
      <div className="page-head">
        <div className="row wrap gap10">
          <h1>创作与模板</h1>
          <div className="tabs">
            <button onClick={() => setPage('deliverables')}>
              交付物工作台 ({deliverables.length})
            </button>
            <button className="on" onClick={() => setPage('templates')}>
              六要素模板中心 ({templates.length})
            </button>
          </div>
        </div>
        <div className="row wrap gap8">
          <button className="btn purple" onClick={() => setModal({ type: 'sampleImport' })}>
            <Upload size={14} /> 导入样例 AI 解析
          </button>
          <button className="btn soft" onClick={() => setModal({ type: 'habitOptimize' })}>
            <Sparkles size={14} /> 习惯优化
          </button>
          <button className="btn solid" onClick={() => setModal({ type: 'tplEditor' })}>
            <Plus size={14} /> 新建六要素模板
          </button>
        </div>
      </div>

      <div className="notice blue between wrap" style={{ marginBottom: 14 }}>
        <span>
          <strong>快速建模板：</strong>
          导入任意 1 份标杆文档（Word / Excel / PDF / MD / TXT）或粘贴样例，自动拆解章节/列、动态字段、写作规则与质检项，并可绑定原文件为导出样式母版。
        </span>
        <button className="btn solid sm" onClick={() => setModal({ type: 'sampleImport' })}>
          <Upload size={13} /> 导入样例
        </button>
      </div>

      <div className="tabs" style={{ marginBottom: 14 }}>
        {groups.map((g) => (
          <button key={g} className={groupTab === g ? 'on' : ''} onClick={() => setGroupTab(g)}>
            {g}
          </button>
        ))}
      </div>

      <div className="grid3">
        {list.map((t) => (
          <div key={t.id} className="card card-pad stack gap10">
            <div className="between">
              <div className="row gap6">
                <strong>{t.name}</strong>
                <span className={`pill ${modePill(t.mode)}`}>{modeLabel(t.mode)}</span>
              </div>
              <span className="subtle">V{t.versionNum}</span>
            </div>
            <p className="muted" style={{ fontSize: 12.5, flex: 1 }}>
              {t.description}
            </p>
            <div className="row wrap gap4">
              <span className="pill">
                {t.sections.length} {t.mode === 'table' ? '列' : '章'}
              </span>
              <span className="pill">{t.fields.length} 动态字段</span>
              <span className="pill green">
                {t.formatConfig.formats.map((x) => x.toUpperCase()).join('/')}
              </span>
            </div>
            <div className="between" style={{ paddingTop: 10, borderTop: '1px solid var(--border)' }}>
              <button className="btn sm" onClick={() => setModal({ type: 'tplEditor', templateId: t.id })}>
                六要素配置
              </button>
              <button className="btn soft sm" onClick={() => setModal({ type: 'wizard', templateId: t.id })}>
                使用此模板
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
