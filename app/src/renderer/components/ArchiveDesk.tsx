import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronDown, FileText, FolderOpen, History, Loader2, Lock, Pause,
  Plus, RefreshCw, Settings2, Sparkles, Undo2, X
} from 'lucide-react'
import type { ArchiveReport, ArchiveRow, ArchiveSettings, Assignment, SpaceDraft } from '@shared/archive'
import {
  deskCounts, dirKey, groupPendingByDir, isDismissedRow, isFiledRow,
  isHighConfidenceAdoptable, isPendingRow, isSuggestedRow, type DirGroup
} from '@shared/archive-desk'
import type { Product, Project } from '@shared/types/domain'
import { DEFAULT_STAGES_BY_LINE } from '@shared/constants/playbooks'
import { CancelJobButton } from './CancelJobButton'
import { FloatingMenu } from './FloatingMenu'
import { isCancelling, useRunningJob } from '../stores/sourceJobs'
import { useArchive } from '../stores/archive'
import { useAppStore } from '../stores/appStore'
import '../styles/archive-desk.css'

// 状态视图收敛为动作导向：三个主视图 + 「更多状态」折叠入口（低频视图不占标签栏）。
const tabs = {
  pending: '待确认归属', suggested: '建议归属', filed: '已归属',
  potential: '持续观察', copies: '重复文件', reference: '引用关联', issues: '异常', dismissed: '已舍弃'
}
type Tab = keyof typeof tabs
const primaryTabs: Tab[] = ['pending', 'suggested', 'filed']
const moreTabs: Tab[] = ['potential', 'copies', 'reference', 'issues', 'dismissed']
const confidence = { high: '高', medium: '中', low: '低' }
const roleLabel = { key: '关键文档', reference: '辅助参考', noise: '低价值' }
type Mode = 'suggested' | 'assign' | 'create' | 'reference'
type Edit = {
  mode: Mode
  target?: string
  draft?: SpaceDraft
  lock?: boolean
  alias?: string
}
type State = {
  pane: 'files' | 'settings' | 'history'
  tab: Tab
  folder: string
  search: string
  selected: Set<string>
  edit: Edit
}

function selectable(r: ArchiveRow) {
  return !r.external && !r.issue && !!r.revision && r.kind !== 'dismissed'
}

function recommended(r: ArchiveRow) {
  return selectable(r) && !r.curated && !r.review && r.target !== 'personal' && r.role === 'key' &&
    r.kind === 'match' && r.confidence === 'high' && !!r.target && (!r.owner || r.owner === r.target)
}

function defaultTab(rows: ArchiveRow[]): Tab {
  return rows.some(isPendingRow) ? 'pending' : rows.some(isSuggestedRow) ? 'suggested' : 'filed'
}

function initial(rows: ArchiveRow[]): State {
  return { pane: 'files', tab: defaultTab(rows), folder: '', search: '',
    selected: new Set(rows.filter(recommended).map(r => r.id)), edit: { mode: 'suggested' } }
}

// Keep unsaved choices only while the same preview is in the queue.
let minimized: { sourceId: string; report: ArchiveReport; state: State } | undefined

function status(row: ArchiveRow) {
  if (row.external) return '独立挂载'
  if (row.issue) return '异常'
  if (!row.revision) return '待扫描'
  if (row.review) return '需重新确认'
  if (row.owner) return '已归属'
  if (row.kind === 'dismissed') return '已舍弃'
  if (row.kind === 'uncertain') return '待确认归属'
  if (row.kind === 'match') return '匹配已有空间'
  if (row.kind === 'new') return '建议新建空间'
  return '持续观察'
}

function duplicates(rows: ArchiveRow[]) {
  const files = new Map<string, ArchiveRow[]>()
  for (const row of rows) {
    if (!row.hash || !selectable(row)) continue
    if (!files.has(row.hash)) files.set(row.hash, [])
    files.get(row.hash)!.push(row)
  }
  for (const [key, list] of files) if (list.length === 1) files.delete(key)
  return files
}

function matchesTab(r: ArchiveRow, tab: Tab, copies: Map<string, ArchiveRow[]>) {
  if (tab === 'pending') return isPendingRow(r)
  if (tab === 'suggested') return isSuggestedRow(r)
  if (tab === 'filed') return isFiledRow(r)
  if (tab === 'dismissed') return isDismissedRow(r)
  if (tab === 'copies') return copies.has(r.hash) && selectable(r)
  if (tab === 'issues') return !!r.issue
  if (tab === 'reference') return r.external || !!r.references.length
  return !r.owner && !r.external && r.kind === tab
}

function assignments(rows: ArchiveRow[], edit: Edit): Assignment[] {
  return rows.map(r => ({
    id: r.id, revision: r.revision,
    ...(edit.mode === 'suggested' ? { target: r.owner || r.target } :
        edit.mode === 'create' ? { draft: edit.draft } : { target: edit.target }),
    reference: edit.mode === 'reference',
    lock: edit.mode === 'reference' ? undefined : edit.lock ?? r.locked,
    alias: edit.mode === 'assign' ? edit.alias?.trim() || undefined : undefined
  }))
}

function folders(rows: ArchiveRow[]) {
  const result = new Set<string>()
  for (const row of rows) {
    const parts = row.path.split('/').slice(0, -1)
    parts.forEach((_, i) => result.add(parts.slice(0, i + 1).join('/')))
  }
  return [...result].sort((a, b) => a.localeCompare(b, 'zh-CN'))
}

function grouped(rows: ArchiveRow[]) {
  const result = new Map<string, ArchiveRow[]>()
  for (const row of rows) {
    const key = JSON.stringify([status(row), row.owner || row.target, row.draft?.line, row.draft?.name, row.draft?.productId])
    if (!result.has(key)) result.set(key, [])
    result.get(key)!.push(row)
  }
  return [...result]
}

function BatchCheck({ rows, selected, label, onToggle }: {
  rows: ArchiveRow[]
  selected: Set<string>
  label: string
  onToggle: (rows: ArchiveRow[], checked: boolean) => void
}) {
  const available = rows.filter(selectable)
  const count = available.filter(r => selected.has(r.id)).length
  return <input type="checkbox" aria-label={label} disabled={!available.length}
    checked={!!count && count === available.length}
    ref={el => { if (el) el.indeterminate = !!count && count < available.length }}
    onChange={e => onToggle(available, e.target.checked)} />
}

interface FileRowProps {
  row: ArchiveRow
  copies: Map<string, ArchiveRow[]>
  names: Map<string, string>
  selected: Set<string>
  onToggle: (rows: ArchiveRow[], checked: boolean) => void
  edit: (rows: ArchiveRow[], edit: Edit) => void
}

function FileRow({ row: r, copies, names, selected, onToggle, edit }: FileRowProps) {
  return <div className="ad-file">
    <BatchCheck rows={[r]} selected={selected} label={'选择 ' + r.path} onToggle={onToggle} />
    <details className="flex1">
      <summary title="查看判断依据">
        <span>{r.path}</span>
        <span className="subtle">　{roleLabel[r.role]} · {confidence[r.confidence]}可信度
          {copies.has(r.hash) && selectable(r) && ' · 同内容 ' + copies.get(r.hash)!.length + ' 份'}{r.curated && ' · 已提炼'}{r.locked && ' · 已锁定'}{r.references.length > 0 && ' · 被引用'}</span>
      </summary>
      <div className="ad-evidence stack gap4">
        <strong>判断依据</strong>
        {r.reasons.map((reason, i) => <div key={i}>{reason}</div>)}
        {copies.has(r.hash) && selectable(r) && <div>相同内容的其他路径
          {copies.get(r.hash)!.filter(file => file.id !== r.id).map(file => <div key={file.id}>· {file.path}</div>)}
        </div>}
        {!!r.candidates?.length && <div>候选空间　{r.candidates.map(t => names.get(t) || '不可用空间').join('、')}</div>}
        {r.owner && r.target && r.owner !== r.target && <div>最新建议　{names.get(r.target) || '目标不可用'}（当前归属未变）</div>}
        {!!r.references.length && <div>引用项目　{r.references.map(t => names.get(t) || '不可用项目').join('、')}</div>}
        {selectable(r) && <button className="btn xs" onClick={() => edit([r], {
          mode: 'assign', target: r.owner || r.target
        })}>单独调整</button>}
      </div>
    </details>
    {r.locked && <Lock size={13} aria-label="已锁定" />}
    {!r.revision && !r.external && !r.issue && <div className="ad-issue">尚未分析，请重新扫描后再归档。</div>}
    {r.note && <div className="ad-issue">{r.note}</div>}
    {r.issue && <div className="ad-issue">{r.issue}</div>}
  </div>
}

interface GroupProps {
  rows: ArchiveRow[]
  copies: Map<string, ArchiveRow[]>
  names: Map<string, string>
  selected: Set<string>
  onToggle: (rows: ArchiveRow[], checked: boolean) => void
  edit: (rows: ArchiveRow[], edit: Edit) => void
}

function Group({ rows, copies, names, selected, onToggle, edit }: GroupProps) {
  const [open, setOpen] = useState(false)
  const [limit, setLimit] = useState(40)
  const first = rows[0]
  const draft = !first.owner && first.draft
  const name = names.get(first.owner || first.target || '') ||
    (draft ? draft.line + ' · ' + draft.name : first.external ? '由单独挂载的目录管理' : '未确定空间')
  const count = rows.filter(r => r.role === 'key').length
  const editable = rows.filter(selectable)
  return <section className="ad-group">
    <div className="ad-title">
      <BatchCheck rows={rows} selected={selected} label={'选择整组 ' + name} onToggle={onToggle} />
      <button className="ad-expand" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChevronDown size={15} />
        <div className="col">
          <strong>{name}</strong>
          <span className="subtle">{rows.length} 份文件 · {count} 份关键文档 · 已选 {rows.filter(r => selected.has(r.id)).length}</span>
        </div>
      </button>
      <span className={'pill ' + (first.issue || first.review ? 'amber' : first.owner ? 'green' : first.kind === 'match' ? 'blue' : 'amber')}>{status(first)}</span>
      {!!editable.length && <button className="btn sm" onClick={() => {
        setOpen(true)
        edit(editable, draft ? { mode: 'create', draft } : { mode: 'assign', target: first.owner || first.target })
      }}>{draft ? '预览档案' : '调整归属'}</button>}
    </div>
    {open && <>
      {rows.slice(0, limit).map(r => <FileRow key={r.id} row={r} copies={copies} names={names}
        selected={selected} onToggle={onToggle} edit={edit} />)}
      {rows.length > limit && <button className="btn ghost xs" onClick={() => setLimit(limit + 40)}>继续显示 · 还剩 {rows.length - limit} 份</button>}
    </>}
  </section>
}

/** 待确认归属视图的首层子目录分组行：整目录指定归属 / 舍弃，可展开核对文件。 */
function DirGroupRow({ group, copies, names, selected, onToggle, edit, dismiss }: Omit<GroupProps, 'rows'> & {
  group: DirGroup
  dismiss: (rows: ArchiveRow[]) => void
}) {
  const [open, setOpen] = useState(false)
  const [limit, setLimit] = useState(40)
  const label = group.dir || '（根目录）'
  const editable = group.rows.filter(selectable)
  const sample = group.rows[0]
  return <section className="ad-group ad-dir">
    <div className="ad-title">
      <BatchCheck rows={group.rows} selected={selected} label={'选择整组 ' + label} onToggle={onToggle} />
      <button className="ad-expand" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChevronDown size={15} />
        <div className="col">
          <strong><FolderOpen size={14} /> {label}</strong>
          <span className="subtle">{group.rows.length} 份文件 · {group.keyCount} 份关键文档 · 已选 {group.rows.filter(r => selected.has(r.id)).length}
            {sample && ' · 示例：' + sample.path}</span>
        </div>
      </button>
      {!!editable.length && <>
        <button className="btn sm" onClick={() => { setOpen(true); edit(editable, { mode: 'assign' }) }}>指定归属</button>
        <button className="btn sm danger" title="舍弃后不再作为待确认建议复现，可在「更多状态 → 已舍弃」中恢复"
          onClick={() => dismiss(editable)}>舍弃</button>
      </>}
    </div>
    {open && <>
      {group.rows.slice(0, limit).map(r => <FileRow key={r.id} row={r} copies={copies} names={names}
        selected={selected} onToggle={onToggle} edit={edit} />)}
      {group.rows.length > limit && <button className="btn ghost xs" onClick={() => setLimit(limit + 40)}>继续显示 · 还剩 {group.rows.length - limit} 份</button>}
    </>}
  </section>
}

function DraftEditor({ value, products, projects, update }: {
  value: SpaceDraft
  products: Product[]
  projects: Project[]
  update: (draft: SpaceDraft) => void
}) {
  const patch = (changes: Partial<SpaceDraft>) => update({ ...value, ...changes })
  return <>
    <label className="field"><span>新空间名称 *</span>
      <input type="text" value={value.name} maxLength={120} onChange={e => patch({ name: e.target.value })} />
    </label>
    <div className="grid2">
      <label className="field"><span>工作类型</span>
        <select value={value.line} onChange={e => patch({ line: e.target.value as SpaceDraft['line'],
          handoffId: undefined, stage: '', productId: undefined, client: '' })}>
          <option>交付实施</option><option>售前</option><option>产品</option>
        </select>
      </label>
      <label className="field"><span>阶段</span>
        <select value={value.stage || DEFAULT_STAGES_BY_LINE[value.line][0]} onChange={e => patch({ stage: e.target.value })}>
          {DEFAULT_STAGES_BY_LINE[value.line].map(s => <option key={s}>{s}</option>)}
        </select>
      </label>
    </div>
    <label className="field"><span>关联产品</span>
      <select value={value.productId || ''} onChange={e => patch({ productId: e.target.value || undefined, handoffId: undefined })}>
        <option value="">{value.line === '产品' ? '创建同名产品' : '暂不关联'}</option>
        {products.map(p => <option value={p.id} key={p.id}>{p.name}</option>)}
      </select>
    </label>
    {value.line === '产品' ? <div className="notice amber">所选文件归入产品标准层。请排除客户专属资料。</div> : <>
      <label className="field"><span>所属客户</span>
        <input type="text" value={value.client} onChange={e => patch({ client: e.target.value })} />
      </label>
      {value.line === '交付实施' && <label className="field"><span>承接售前项目</span>
        <select value={value.handoffId || ''} onChange={e => patch({ handoffId: e.target.value || undefined })}>
          <option value="">无明确中标或签约依据，暂不关联</option>
          {projects.filter(p => p.line === '售前' && (!value.productId || !p.productId || p.productId === value.productId))
            .map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>}
    </>}
    {([['scope', '建设范围'], ['status', '项目状态'], ['risks', '风险与待确认']] as const).map(([key, label]) =>
      <label className="field" key={key}><span>{label}</span>
        <textarea rows={2} value={value[key]} onChange={e => patch({ [key]: e.target.value })} />
      </label>)}
  </>
}

function Editor({ rows, names, value, change }: {
  rows: ArchiveRow[]
  names: Map<string, string>
  value: Edit
  change: (value: Edit) => void
}) {
  const { products, projects } = useAppStore()
  const first = rows[0]
  if (!first) return <div className="ad-empty">
    <FolderOpen size={30} />
    <strong>选择要整理的资料</strong>
    <p>勾选左侧目录或分组，可批量指定归属空间、舍弃无用目录，或直接确认并提炼知识卡片。</p>
  </div>
  const owner = first.owner
  const refs = owner?.startsWith('product:') && rows.every(r => r.owner === owner && !r.review) ?
    projects.filter(p => 'product:' + p.productId === owner && rows.every(r => !r.references.includes('project:' + p.id))) : []
  const locked = rows.some(r => r.locked)
  const targets = new Set(rows.map(r => r.owner || r.target))
  const draft = rows.find(r => r.draft)?.draft
  // 整目录新建时，默认以子目录名作为空间名，减少手动输入。
  const commonDir = !draft && rows.length > 1 && rows.every(r => dirKey(r.path) === dirKey(first.path)) ?
    dirKey(first.path) : ''
  const target = targets.size === 1 ? owner || first.target : undefined
  const recommendedIds = new Set(rows.flatMap(r => r.candidates || []))
  const modes: [Mode, string][] = [['suggested', '各自归档'], ['assign', '指定空间'], ['create', '新建空间'], ['reference', '仅引用']]
  const setMode = (mode: Mode) => {
    if (mode === value.mode) return
    if (mode === 'create') change({
      mode, draft: draft || { name: commonDir, line: '交付实施', client: '', scope: '', stage: '', status: '', risks: '' }
    })
    else change({ mode, target: mode === 'assign' ? target : undefined })
  }
  const destinations = value.mode === 'reference' ? refs.map(p => 'project:' + p.id) : [...names.keys()]
  const moving = value.mode === 'assign' && value.target && rows.some(r => r.owner && r.owner !== value.target)
    || value.mode === 'create' && rows.some(r => r.owner)
  return <div className="stack gap10">
    <strong>批量处理 · {rows.length} 份</strong>
    <div className="ad-modes">{modes.map(([id, label]) =>
      <button key={id} className={'btn sm ' + (value.mode === id ? 'soft' : '')} aria-pressed={value.mode === id}
        onClick={() => setMode(id)}>{label}</button>)}</div>
    {value.mode === 'suggested' && <>
      <span className="muted">已有归属的资料保留原空间，其余按已有空间匹配结果归档。新空间须先核对档案。</span>
      {target && <strong>{names.get(target)}</strong>}
      {!!draft && <button className="btn sm soft" onClick={() => setMode('create')}><Plus size={14}/>按草稿新建空间</button>}
    </>}
    {value.mode === 'create' && value.draft &&
      <DraftEditor value={value.draft} products={products} projects={projects}
        update={next => change({ ...value, draft: next })} />}
    {value.mode === 'reference' && <div className="notice">
      仅允许关联产品下的项目引用产品标准资料。主归属保持不变，不复制文件，也不重复提炼。
      {!refs.length && <p>请选择同一产品已归档的资料，并确保有关联且未引用这些资料的项目。</p>}
    </div>}
    {(value.mode === 'assign' || value.mode === 'reference') && !!destinations.length && <>
      <label className="field"><span>{value.mode === 'assign' ? '归入已有空间' : '引用项目'}</span>
        <select value={value.target || ''} onChange={e => change({ ...value, target: e.target.value || undefined, alias: '' })}>
          <option value="">请选择目标空间</option>
          {destinations.map(id => <option key={id} value={id}>{recommendedIds.has(id) ? '推荐 · ' : ''}{names.get(id)}</option>)}
        </select>
      </label>
      {value.mode === 'assign' && value.target === 'personal' &&
        <div className="notice amber">个人知识可跨项目使用。请确认资料不含客户专属信息。</div>}
      {value.mode === 'assign' && value.target?.startsWith('product:') &&
        <div className="notice amber">产品标准可供关联项目使用。请排除客户定制和售前承诺。</div>}
      {value.mode === 'assign' && value.target && value.target !== 'personal' &&
        <label className="field"><span>记住该空间的别名（可选）</span>
          <input type="text" maxLength={40} value={value.alias || ''} placeholder="输入唯一的项目或产品简称"
            onChange={e => change({ ...value, alias: e.target.value })} />
        </label>}
    </>}
    {value.mode !== 'reference' && <>
      <label className="field"><span>归属锁定</span>
        <select value={value.lock === undefined ? '' : String(value.lock)} onChange={e => change({
          ...value, lock: e.target.value === '' ? undefined : e.target.value === 'true'
        })}>
          <option value="">保持当前状态</option>
          <option value="true">锁定所选归属</option>
          <option value="false">解除所选锁定</option>
        </select>
      </label>
      {locked && <span className="muted">锁定的资料须先保留原空间并解除锁定，确认后再改派。</span>}
      {moving && <div className="notice amber">改派后，旧空间中没有其他来源的卡片将标记为来源移除。未裁决的冲突请先处理。</div>}
    </>}
    {first.reasons.length > 0 && <section className="ad-evidence stack gap4">
      <strong>{rows.length > 1 ? '首份资料判断依据' : '判断依据'}</strong>
      <div>{first.path}</div>
      {first.reasons.map((text, i) => <span key={i}>{text}</span>)}
    </section>}
  </div>
}

const settingsLabels: [keyof ArchiveSettings, string, string][] = [
  ['useAi', 'AI 辅助识别与提炼', '识别会向所配模型发送相对路径和摘要，提炼会发送正文。关闭后使用本地规则和摘录。'],
  ['autoMatch', '自动归入已有空间', '仅自动接受高可信的匹配，其余保留供核对。'],
  ['autoCreate', '允许自动创建空间', '仅建议为可信目录开启。身份明确且内容充分的高可信资料可自动创建空间。'],
  ['autoExtract', '自动提炼关键文档', '归属确认后，按所在空间查重并检查知识冲突。'],
  ['pptOcr', '启用本地 PPT 图片文字识别', '依赖本机 OCR 工具。图片较多时，编目时间可能增加。']
]

function Settings({ report, sourceId, names }: { report: ArchiveReport; sourceId: string; names: Map<string,string> }) {
  const { run } = useArchive()
  const [settings, set] = useState(report.settings)
  const aliases = Object.entries(report.aliases)
  return <div className="ad-options">
    <div className="stack">
      <strong>本目录的处理策略</strong>
      {settingsLabels.map(([key, label, hint]) => <label key={key} className="row">
        <input type="checkbox" checked={settings[key]} onChange={e => set({ ...settings, [key]: e.target.checked })} />
        <div className="col">{label}<span className="subtle">{hint}</span></div>
      </label>)}
      <div><button className="btn solid" onClick={() => run(sourceId, { action: 'settings', settings })}>保存设置</button></div>
    </div>
    <div className="stack">
      <strong>跨目录共享别名 · {aliases.length}</strong>
      {!aliases.length && <p className="muted">为所选资料指定已有空间时，可以填写别名，帮助匹配后续资料。</p>}
      {aliases.map(([alias, target]) => <div className="between" key={alias}>
        <div className="col"><strong>{alias}</strong><span className="subtle">{names.get(target) || '空间已不可用'}</span></div>
        <button className="btn sm" onClick={() => run(sourceId, { action: 'forget', alias })}>移除</button>
      </div>)}
    </div>
  </div>
}

function ArchiveHistory({ sourceId, history }: { sourceId: string; history: ArchiveReport['history'] }) {
  const [confirming, set] = useState('')
  const { run } = useArchive()
  return <div className="stack">
    <p className="notice">撤销会恢复原归属，保留已经创建的空间。本地原件始终保留在原位置。</p>
    {!history.length && <span className="subtle">这个目录还没有整理记录。</span>}
    {history.map(item => <div key={item.id} className="between sub-panel ad-log">
      <div className="col"><strong>{item.summary}</strong><span className="subtle">{new Date(item.time).toLocaleString('zh-CN')}</span></div>
      {item.canUndo && (confirming === item.id ? <div className="row">
        <button className="btn sm" onClick={() => set('')}>取消</button>
        <button className="btn danger sm" onClick={async () => {
          if (await run(sourceId, { action: 'undo', id: item.id })) set('')
        }}>确认撤销</button>
      </div> : <button className="btn sm" onClick={() => set(item.id)}><Undo2 size={14} />撤销</button>)}
    </div>)}
  </div>
}

export function ArchiveDesk({ sourceId }: { sourceId: string }) {
  const { report: current, progress: latest, busy: pending, action, run, minimize, finish, sourceId: activeId, error } = useArchive()
  const { projects, products, sources, toast } = useAppStore()
  const job = useRunningJob(sourceId)
  const busy = pending || !!job
  const source = sources.find(s => s.id === sourceId)
  const report = activeId === sourceId ? current : null
  const rows = report?.rows || []
  const [review, setReview] = useState<State>(() =>
    minimized?.sourceId === sourceId && minimized.report === report ? minimized.state : initial(rows))
  const [moreOpen, setMoreOpen] = useState(false)
  const moreAnchor = useRef<HTMLDivElement>(null)
  const [loaded, setLoaded] = useState(report)
  if (loaded !== report) {
    setLoaded(report)
    setReview({ ...initial(rows), pane: review.pane })
  }
  const { search, tab, pane, folder, selected, edit } = review
  const change = (patch: Partial<State>) => setReview(s => ({ ...s, ...patch }))
  const filter = (patch: Partial<State>) => change({ ...patch, selected: new Set(), edit: { mode: 'suggested' } })
  const adjust = (list: ArchiveRow[], edit: Edit) => change({ selected: new Set(list.map(r => r.id)), edit })
  const toggle = (list: ArchiveRow[], checked: boolean) => {
    const result = new Set(selected)
    for (const r of list) checked ? result.add(r.id) : result.delete(r.id)
    change({ selected: result, edit: result.size ? edit : { mode: 'suggested' } })
  }
  const names = useMemo(() => {
    const map = new Map<string, string>()
    for (const p of products) map.set('product:' + p.id, '产品标准 · ' + p.name)
    for (const p of projects) map.set('project:' + p.id, p.line + ' · ' + p.name)
    map.set('personal', '个人通用层')
    return map
  }, [products, projects])
  const counts = useMemo(() => deskCounts(rows), [rows])
  const copies = useMemo(() => duplicates(rows), [rows])
  const foldersList = useMemo(() => folders(rows), [rows])
  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase()
    return rows.filter(r => (!folder || r.path.startsWith(folder + '/')) && (!term ||
      [r.path, names.get(r.owner || r.target || ''), r.draft?.name, ...r.reasons].join(' ').toLowerCase().includes(term)))
  }, [rows, folder, search, names])
  const visible = useMemo(() => filtered.filter(r => matchesTab(r, tab, copies)), [filtered, tab, copies])
  const dirGroups = useMemo(() => groupPendingByDir(visible), [visible])
  const groups = useMemo(() => grouped(visible), [visible])
  const picked = visible.filter(r => selected.has(r.id) && selectable(r))
  const changes = assignments(picked, edit)
  const issue = !picked.length ? '请先选择资料' :
    edit.mode === 'create' && !edit.draft?.name.trim() ? '请填写新空间名称' :
    edit.mode === 'reference' && picked.some(r => r.review || !r.owner?.startsWith('product:') ||
      r.references.includes(edit.target || '') ||
      !projects.some(p => 'project:' + p.id === edit.target && 'product:' + p.productId === r.owner)) ?
      '请选择已确认的产品资料和关联项目' :
    edit.mode === 'suggested' && picked.some(r => r.review) ? '文件已有变化，请重新指定空间' :
    edit.mode !== 'create' && changes.some(x => !x.target || !names.has(x.target)) ? '请指定已有空间或核对新空间档案' :
    edit.mode !== 'reference' && changes.some((x, i) => picked[i].locked && picked[i].owner !== x.target) ?
      '须先解除锁定才能改派' : ''
  const inProgress = !!job || (pending && activeId === sourceId && action !== 'cancel' && action !== 'list')
  const progress = job || (inProgress && latest?.sourceId === sourceId ? latest : null)
  const cancelling = action === 'cancel' || (job && isCancelling(job))
  useEffect(() => {
    const state = useArchive.getState()
    if (!state.busy && (state.sourceId !== sourceId || !state.report)) void state.run(sourceId, { action: 'list' })
  }, [sourceId])
  const apply = (extract: boolean) => {
    if (!issue && !busy) void run(sourceId, { action: 'apply', extract, rows: changes })
  }
  // 一键采纳：直接按建议空间确认全部高置信匹配（不提炼），随后提示结果。
  const adopt = async () => {
    const targets = visible.filter(isHighConfidenceAdoptable)
    if (!targets.length || busy) return
    const result = await run(sourceId, { action: 'apply', extract: false, rows: assignments(targets, { mode: 'suggested' }) })
    if (result) toast(`已一键采纳 ${targets.length} 份高置信建议，可在「已归属」中查看或继续提炼`)
  }
  const dismissRows = async (list: ArchiveRow[], restore = false) => {
    if (!list.length || busy) return
    const result = await run(sourceId, { action: 'dismiss', ids: list.map(r => r.id), restore })
    if (result) toast(restore ? `已恢复 ${list.length} 份资料，请重新确认归属` :
      `已舍弃 ${list.length} 份资料，后续扫描不再提示`)
  }
  const referenceOnly = edit.mode === 'reference'
  const canExtract = changes.some((x, i) => picked[i].role !== 'noise' && (!picked[i].curated || picked[i].owner !== x.target))
  const archiveOnly = referenceOnly || !canExtract
  return <div className="modal-backdrop">
    <div className="modal-box ad-desk" role="dialog" aria-label="整理与提炼" aria-modal="true">
      <header className="m-head">
        <div className="col">
          <h2 className="ellipsis">整理与提炼 · {source?.name || '混合工作目录'}</h2>
          <span className="subtle ellipsis" title={source?.rootPath}>{source?.rootPath}</span>
        </div>
        <div className="row gap6">
          <div className="tabs">
            {([['files', '归属与提炼', FileText], ['settings', '设置', Settings2], ['history', '记录', History]] as const)
              .map(([key, label, Icon]) => <button key={key} className={pane === key ? 'on' : ''} aria-pressed={pane === key}
                onClick={() => change({ pane: key })}><Icon size={14} />{label}</button>)}
          </div>
          <button className="btn ghost sm" onClick={() => {
            minimized = report ? { sourceId, report, state: review } : undefined
            minimize()
          }}><ChevronDown size={15} />收起</button>
          {!busy && <button className="btn ghost sm" aria-label="关闭整理与提炼" title="关闭并放弃未提交的调整"
            onClick={() => { minimized = undefined; finish() }}><X size={16} /></button>}
        </div>
      </header>
      {error && <div role="alert" className="notice red ad-alert">{error}</div>}
      {report?.warning && <div role="alert" className="notice amber ad-alert">{report.warning}</div>}
      {report?.message && !busy && <div role="status" className="notice blue ad-alert">{report.message}</div>}
      {(inProgress || report?.paused) && <div className="ad-progress row" aria-live="polite">
        {inProgress && <Loader2 size={16} className="spin" />}
        <strong>{cancelling ? '正在取消' : inProgress ? '正在处理' : '已暂停'}</strong>
        {progress && <span className="ellipsis flex1">{progress.total ? `第 ${progress.current} / ${progress.total} 份　` : ''}{progress.file}</span>}
        <button className="btn sm right" disabled={cancelling || (!inProgress && busy)}
          onClick={() => run(sourceId, { action: inProgress ? 'pause' : 'resume' })}>
          {inProgress && <Pause size={12} />}{inProgress ? '暂停' : '继续处理 / 重试'}
        </button>
        {job ? <CancelJobButton job={job} /> : !inProgress && report?.paused &&
          <button className="btn danger sm" disabled={busy} onClick={() => run(sourceId, { action: 'cancel' })}>
            {cancelling ? '取消中…' : '取消扫描'}
          </button>}
      </div>}
      {!report ? <div className="ad-empty">{busy ? '可收起窗口，稍后在右下角查看进度。' :
        <button className="btn" onClick={() => run(sourceId, { action: 'list' })}>重新加载</button>}</div> :
        <fieldset className="ad-body" disabled={busy}>
          {pane === 'files' && <>
            <section className="ad-filters stack gap8">
              <div className="ad-banner">
                <strong>第 1 步：按目录确认归属或舍弃无用目录 → 第 2 步：对已归属的关键文档提炼知识</strong>
                <span className="subtle">高置信建议 {counts.highConfidence} 份 · 待确认归属 {counts.pending} 份（分布在 {counts.pendingDirs} 个子目录）· 已归属 {counts.filed} 份</span>
              </div>
              <div className="row">
                <span className="ad-stats">{rows.length} 份资料　{rows.filter(r => r.role === 'key').length} 份关键文档　{rows.filter(r => /\.pptx?$/i.test(r.path)).length} 份 PPT</span>
                <button className="btn ghost sm right" onClick={() => run(sourceId, { action: 'list' })}>刷新结果</button>
                <button className="btn sm" onClick={() => run(sourceId, { action: 'scan' })}><RefreshCw size={13} />重新扫描</button>
              </div>
              <div className="row">
                <input type="text" aria-label="搜索文件或空间" placeholder="搜索文件、空间或判断依据" value={search}
                  onChange={e => filter({ search: e.target.value })} />
                <select aria-label="筛选子目录" value={folder} onChange={e => filter({ folder: e.target.value })}>
                  <option value="">全部子目录</option>
                  {foldersList.map(f => <option key={f} value={f}>{f}</option>)}
                </select>
              </div>
              <div className="row wrap gap4">
                {primaryTabs.map(t => <button key={t} aria-pressed={tab === t}
                  className={'btn xs ' + (tab === t ? 'soft' : 'ghost')} onClick={() => filter({ tab: t })}>
                  {tabs[t]} {filtered.filter(r => matchesTab(r, t, copies)).length}
                </button>)}
                <div className="ad-more-wrap" ref={moreAnchor}>
                  <button aria-haspopup="menu" aria-expanded={moreOpen}
                    className={'btn xs ' + (moreTabs.includes(tab) ? 'soft' : 'ghost')}
                    onClick={() => setMoreOpen(!moreOpen)}>更多状态 <ChevronDown size={12} /></button>
                  <FloatingMenu anchorRef={moreAnchor} open={moreOpen} onClose={() => setMoreOpen(false)} minWidth={150} zIndex={1100}>
                    <div className="ad-more-menu" role="menu">
                      {moreTabs.map(t => <button key={t} role="menuitemradio" aria-checked={tab === t}
                        className={'ad-more-item' + (tab === t ? ' on' : '')}
                        onClick={() => { setMoreOpen(false); filter({ tab: t }) }}>
                        <span>{tabs[t]}</span><span className="subtle">{filtered.filter(r => matchesTab(r, t, copies)).length}</span>
                      </button>)}
                    </div>
                  </FloatingMenu>
                </div>
              </div>
            </section>
            <div className="ad-split">
              <section className="ad-list">
                <div className="ad-select row">
                  <BatchCheck rows={visible} label="全选当前筛选" onToggle={toggle} selected={selected} />
                  <span>全选当前筛选（{visible.filter(selectable).length}）</span>
                  {tab === 'suggested' &&
                    <button className="btn xs solid" disabled={!visible.some(isHighConfidenceAdoptable) || busy}
                      title="将全部「匹配已有空间 · 高可信」的资料按建议空间确认归属（暂不提炼）"
                      onClick={() => void adopt()}>
                      一键采纳高置信建议 {visible.filter(isHighConfidenceAdoptable).length}
                    </button>}
                  {tab === 'pending' &&
                    <button className="btn xs danger" disabled={!visible.some(selectable) || busy}
                      title="舍弃当前筛选下的全部待确认目录与文件"
                      onClick={() => void dismissRows(visible.filter(selectable))}>
                      批量舍弃
                    </button>}
                  <button className="btn ghost xs" disabled={!selected.size} onClick={() => filter({})}>清空</button>
                </div>
                {tab === 'pending' && <>
                  {!rows.length ? null : <p className="notice">待确认资料已按子目录聚合。可整目录「指定归属」或「舍弃」，也可展开核对单个文件；多选目录后可批量处理。</p>}
                  {dirGroups.map(g => <DirGroupRow key={g.dir} group={g} copies={copies} names={names}
                    selected={selected} onToggle={toggle} edit={adjust} dismiss={list => void dismissRows(list)} />)}
                </>}
                {tab === 'dismissed' && <>
                  {!!visible.length && <p className="notice">已舍弃的资料不会出现在待确认归属中，也不会参与后续扫描建议；需要时可在此恢复。</p>}
                  {visible.map(r => <div className="ad-file ad-dismissed" key={r.id}>
                    <details className="flex1">
                      <summary title="查看舍弃原因">
                        <span>{r.path}</span>
                        <span className="subtle">　{r.reasons[0] || '已舍弃'}</span>
                      </summary>
                      <div className="ad-evidence stack gap4">
                        <strong>舍弃依据</strong>
                        {r.reasons.map((reason, i) => <div key={i}>{reason}</div>)}
                      </div>
                    </details>
                    <button className="btn sm" onClick={() => void dismissRows([r], true)}><Undo2 size={13} />恢复</button>
                  </div>)}
                </>}
                {tab !== 'pending' && tab !== 'dismissed' && <>
                  {tab === 'copies' && groups.length > 0 && <p className="notice">按文件内容识别相同副本，在同一空间内复用提炼结果。展开文件可核对其他路径。</p>}
                  {groups.map(([id, list]) => <Group key={id} rows={list} copies={copies} names={names} selected={selected} onToggle={toggle} edit={adjust} />)}
                </>}
                {!groups.length && !dirGroups.length && !visible.length && <div className="ad-empty">
                  <FolderOpen size={30} /><strong>{rows.length ? '当前筛选下没有资料' : '暂未发现待整理的文件'}</strong>
                  {rows.length ? <button className="btn sm" onClick={() => filter({ search: '', folder: '', tab: defaultTab(rows) })}>重置筛选</button> :
                    <p>检查目录是否可访问、是否有受支持的文件，然后重新扫描。</p>}
                </div>}
              </section>
              <aside className="ad-editor">
                <Editor rows={picked} names={names} value={edit} change={edit => change({ edit })} />
              </aside>
            </div>
          </>}
          {pane === 'settings' && <div className="m-body"><Settings sourceId={sourceId} names={names} report={report} /></div>}
          {pane === 'history' && <div className="m-body"><ArchiveHistory sourceId={sourceId} history={report.history} /></div>}
        </fieldset>}
      {report && pane === 'files' && <footer className="m-foot">
        <div className="col flex1" role="status">
          <strong>已选 {picked.length} 份 · 关键文档 {picked.filter(r => r.role === 'key').length} 份</strong>
          <span className="subtle">{issue || (referenceOnly ? '仅建立引用关系' : '原件不移动。可提炼手动勾选的参考资料，跳过低价值文件。')}</span>
        </div>
        <button className={'btn' + (archiveOnly ? ' solid' : '')} onClick={() => apply(false)} disabled={busy || report.paused || !!issue}>
          {referenceOnly ? '确认引用' : '仅确认归属'}
        </button>
        {!archiveOnly && <button className="btn solid" onClick={() => apply(true)} disabled={busy || report.paused || !!issue}>
          <Sparkles size={14} />确认并提炼知识
        </button>}
      </footer>}
    </div>
  </div>
}
