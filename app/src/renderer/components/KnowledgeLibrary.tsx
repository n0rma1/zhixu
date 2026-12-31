import { categoryKeywords, prefixes, validPath } from '@shared/knowledge-taxonomy'
import { createPortal } from 'react-dom'
import { useMemo, useState } from 'react'
import {
  ChevronDown, ChevronRight, FileText, Folder, FolderPlus, Layers,
  Pencil, Search, Sparkles, Star, X
} from 'lucide-react'
import { TIER_LABELS } from '@shared/constants/playbooks'
import { IPC_CHANNELS as IPC } from '@shared/ipc/channels'
import {
  duplicateGroups, inferPlacement, normalizePath, scopeOf, shortTitle, type Composition
} from '@shared/knowledge-library'
import type { KnowledgeCard, Project } from '@shared/types/domain'
import { useAppStore } from '../stores/appStore'
import { useOrganization } from '../stores/organization'
import { ExtractPersonalButton } from './PersonalKnowledge'
import '../styles/knowledge-library.css'

type Card = KnowledgeCard
type Editor = { action: 'folder' | 'move'; path: string; scope: string; previous?: string; ids?: string[]; stage?: string; tags?: string }
const views = ['知识卡片', '知识综述', '关联文档', '产品差异', '历史变更', '重复与整合'] as const
const domain = (s: string) => s.split('/').slice(0, 2).join('/')
const unique = (names: string[]) => [...new Set(names)].sort((a, b) => a.localeCompare(b, 'zh-CN'))
const excerpt = (s: string) => s.replace(/[#*|>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 155)
const label = (c: Card) => c.tier === 'product' ? 'cyan' : c.tier === 'personal' ? 'purple' : 'blue'

export function KnowledgeLibrary({ pool, project, tier = 'all' }: { pool: Card[]; project?: Project; tier?: Card['tier'] | 'all' }) {
  const { cards, projects, products, library, setModal, invoke, bootstrap, toast, setPage, setKbTab } = useAppStore()
  const organize = useOrganization((s) => s.open)
  const hasJob = useOrganization((s) => !!s.job)
  const [view, setView] = useState<typeof views[number]>('知识卡片')
  const [byStage, setByStage] = useState(false)
  const [folder, setFolder] = useState('')
  const [opened, setOpened] = useState<string[]>([])
  const [scope, setScope] = useState('')
  const [query, setQuery] = useState('')
  const [type, setType] = useState('')
  const [tag, setTag] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const [editor, setEditor] = useState<Editor | null>(null)
  const [expanded, setExpanded] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [drop, setDrop] = useState('')
  const meta = (c: Card) => library.byId[c.id] || inferPlacement(c)
  const owner = (c: Card) => c.tier === 'project' ? projects.find((p) => p.id === c.projectId)?.name :
    c.tier === 'product' ? products.find((p) => p.id === c.productId)?.name : '个人通用层'
  const scopeOptions = new Map(pool.map((c) => [scopeOf(c), owner(c) || TIER_LABELS[c.tier]]))
  if (project) {
    scopeOptions.set('project:' + project.id, project.name)
    if (project.line === '产品' && project.productId) scopeOptions.set('product:' + project.productId, project.productName || '产品标准层')
  } else {
    if (tier === 'all' || tier === 'personal') scopeOptions.set('personal', '个人通用层')
    if (tier === 'all' || tier === 'product') for (const p of products) scopeOptions.set('product:' + p.id, p.name)
    if (tier === 'all' || tier === 'project') for (const p of projects) scopeOptions.set('project:' + p.id, p.name)
  }
  const folderScopes = (key?: string) => [...scopeOptions].filter(([id]) => {
    if (scope && id !== scope) return false
    if (!key) return true
    const match = (path: string) => path === key || path.startsWith(key + '/')
    return pool.some((c) => scopeOf(c) === id && match(meta(c).path)) ||
      library.folders.some((f) => f.scope === id && match(f.path))
  })
  const scoped = pool.filter((c) => !scope || (!c.projectReference && scopeOf(c) === scope))
  const current = project || projects.find((p) => scope === 'project:' + p.id)
  const paths = unique([
    ...scoped.map((c) => meta(c).path),
    ...library.folders.filter((f) => scope ? f.scope === scope : scopeOptions.has(f.scope)).map((f) => f.path)
  ])
  const inherited = current?.productId ? cards.filter((c) => !c.projectReference && c.tier === 'product' && c.productId === current.productId) : []
  const suggestions = unique([...paths, ...inherited.map((c) => meta(c).path),
    ...library.folders.filter((f) => f.scope === 'product:' + current?.productId).map((f) => f.path)].flatMap(prefixes))
  const trail = (c: Card) => byStage ? meta(c).stage : meta(c).path
  const names = byStage ? unique(scoped.map(trail)) : [...new Set(paths.flatMap(prefixes))]
  const parents = new Set(names.filter(k => k.includes('/')).map(k => k.slice(0, k.lastIndexOf('/'))))
  const pending = (c: Card) => c.cardType === '待确认项' || meta(c).tags.includes('待确认')
  const matches = (c: Card, key: string) => key === '' || (key === '#star' ? meta(c).favorite :
    key === '#pending' ? pending(c) : trail(c) === key || trail(c).startsWith(key + '/'))
  const visible = scoped.filter((c) => matches(c, folder) && (!type || c.cardType === type)
    && (!tag || meta(c).tags.includes(tag)) && [c.title, c.content, c.originLabel, meta(c).summary, owner(c),
      meta(c).path, categoryKeywords(meta(c).path), meta(c).stage, ...meta(c).tags].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  const selectable = visible.filter(c => !c.projectReference)
  const checked = selectable.filter((c) => picked.includes(c.id))
  const selected = new Set(checked.map((c) => c.id))
  const target = checked.length ? checked : selectable
  const productSpace = project?.line === '产品' && !!project.productId
  const productCount = pool.filter((c) => c.tier === 'product').length
  const heading = project ? productSpace ? '产品空间知识卡片' : '本项目专属知识卡片' : '知识目录'
  const groups = useMemo(() => {
    const result = new Map<string, Card[]>()
    for (const c of visible) {
      const key = byStage ? trail(c) : domain(trail(c))
      if (!result.has(key)) result.set(key, [])
      result.get(key)!.push(c)
    }
    return [...result]
  }, [visible, byStage])
  const toggle = (prev: string[], id: string) => prev.includes(id) ? prev.filter((k) => k !== id) : [...prev, id]
  const choose = (key: string) => {
    setFolder(key)
    setPicked([])
    if (key && !byStage) setOpened(prev => [...new Set([...prev, ...prefixes(key)])])
  }
  const reset = () => { choose(''); setQuery(''); setType(''); setTag('') }
  const mutate = async (payload: unknown, message: string, channel: string = IPC.KB_LIBRARY_CHANGE) => {
    setBusy(true)
    const result = await invoke(channel, payload)
    if (result) {
      await bootstrap()
      setEditor(null)
      if (message) toast(message)
    }
    setBusy(false)
    return !!result
  }
  const move = (list: Card[]) => {
    const c = list[0]
    setEditor({ action: 'move', ids: list.map((x) => x.id), scope: scopeOf(c), path: meta(c).path,
      ...(list.length === 1 ? { tags: meta(c).tags.join('，'), stage: meta(c).stage } : {}) })
  }
  const manage = (previous?: string) => {
    const preferred = scope || (productSpace ? 'product:' + project.productId : project ? 'project:' + project.id : scopeOptions.keys().next().value)
    const choices = folderScopes(previous)
    const parent = folder && !folder.startsWith('#') && folder !== '未分类' && prefixes(folder).length < 3
    setEditor({
      action: 'folder', previous,
      scope: choices.find(([id]) => id === preferred)?.[0] || choices[0]?.[0] || 'personal',
      path: previous || (parent ? folder + '/' : '')
    })
  }
  const commitEdit = async (remove = false) => {
    if (!editor) return
    const path = normalizePath(editor.path)
    if (!remove && !validPath(path)) return toast('请填写大类/领域/专题，最多三级、80 字，不能以 # 开头')
    const payload = remove ? { action: 'remove', scope: editor.scope, path: editor.previous } :
      { ...editor, path, tags: editor.tags?.split(/[,，、]/).map((s) => s.trim()).filter(Boolean) }
    if (await mutate(payload, remove ? '已移至未分类，保留全部卡片' : '已保存分类')) {
      setPicked([])
      if (editor.action === 'folder') { reset(); setByStage(false); choose(remove ? '' : path) }
    }
  }
  const compose = (kind: Composition['kind'], list: Card[]) => {
    if (list.some(c => c.projectReference)) return toast('实施资料请在对应项目中整理')
    if (kind !== 'compare' && new Set(list.map(scopeOf)).size !== 1) return toast('请选择同一个产品、项目或个人层的卡片')
    if (kind === 'merge' && (list.length < 2 || list.length > 16)) return toast('每次可整合 2 至 16 张卡片')
    setModal({ type: 'compose', ids: list.map((c) => c.id), kind })
  }
  const batch = async (channel: string, message: string) => {
    if (await mutate({ ids: [...selected], projectId: project?.id }, message, channel)) setPicked([])
  }
  const node = (key: string, title: string, level = 0, parent = false) => {
    const count = scoped.filter((c) => matches(c, key)).length
    const droppable = !byStage && !key.startsWith('#') && !!key
    return <div key={key} className={`kl-node ${folder === key ? 'active' : ''} ${level ? 'child' : ''} ${drop === key && key ? 'drop' : ''}`}
      style={{ paddingLeft: level * 16 }}
      onDragOver={(e) => { if (droppable) { e.preventDefault(); setDrop(key) } }}
      onDragLeave={() => setDrop('')}
      onDrop={async (e) => {
        e.preventDefault()
        setDrop('')
        const id = e.dataTransfer.getData('application/x-zhixu-card')
        if (!droppable || !visible.some((c) => c.id === id)) return
        const ids = selected.has(id) ? [...selected] : [id]
        if (await mutate({ action: 'move', ids, path: key }, `已将 ${ids.length} 张卡片移至「${key}」`)) setPicked([])
      }}>
      {parent && <button className="kl-toggle" aria-label={`展开或收起${title}`} aria-expanded={opened.includes(key)}
        onClick={() => setOpened(toggle(opened, key))}>{opened.includes(key) ? <ChevronDown size={14}/> : <ChevronRight size={14}/>}</button>}
      <button className="kl-name" aria-pressed={folder === key} onClick={() => choose(key)} title={title}>
        {!parent && !level && (key === '#star' ? <Star size={14}/> : !key ? <Layers size={14}/> : <Folder size={14}/>)}
        <span className="ellipsis">{title}</span><small>{count}</small>
      </button>
    </div>
  }
  const origin = (c: Card) => {
    const links = library.sources?.[c.id]
    const current = links?.find(f => f.id === c.rawFileId) || links?.[0]
    const rawFileId = current?.id || c.rawFileId
    if (!rawFileId) return <span className="subtle">{c.originLabel}</span>
    const anchor = current?.anchor || c.originAnchor || undefined
    const label = current ? [current.path.split('/').pop(), anchor].filter(Boolean).join(' · ') : c.originLabel
    return <button className="btn ghost xs kl-origin" title={label} onClick={() => setModal({ type: 'docViewer', rawFileId, anchor })}>
      <FileText size={13}/><span className="ellipsis">{label}</span>
    </button>
  }

  const row = (c: Card) => {
    const m = meta(c)
    const open = expanded.includes(c.id)
    const linked = c.tier === 'project' && c.projectId && projects.find((p) => p.id === c.projectId)?.productId
    return <article key={c.id} className={`kl-row ${selected.has(c.id) ? 'picked' : ''}`}
      draggable={!open} onDragStart={(e) => e.dataTransfer.setData('application/x-zhixu-card', c.id)} onDragEnd={() => setDrop('')}>
      <input type="checkbox" disabled={!!c.projectReference} aria-label={`选择${shortTitle(c)}`} checked={selected.has(c.id)} onChange={() => setPicked(toggle([...selected], c.id))}/>
      <div className="kl-copy">
        <div className="row wrap gap6">
          <span className={`pill ${label(c)}`}>{c.projectReference ? '项目引用' : project && c.tier === 'project' ? '项目专属' : TIER_LABELS[c.tier]}</span>
          <span className="kl-path">{m.path.split('/').join('  /  ')}</span>
          <span className="subtle">{c.cardType} · {m.stage}</span>
          {!project && c.tier !== 'personal' && <span className="subtle">{owner(c)}</span>}
          {m.tags.map((t) => <button key={t} className="pill amber" onClick={() => { setPicked([]); setTag(t) }}>{t}</button>)}
        </div>
        <button className="kl-title" onClick={() => setExpanded(toggle(expanded, c.id))} aria-expanded={open}>
          {shortTitle(c)}{open ? <ChevronDown size={14}/> : <ChevronRight size={14}/>}
        </button>
        <p className={open ? 'kl-full' : 'kl-preview'}>{open ? c.content : m.summary || excerpt(c.content)}</p>
        {open && (library.sources?.[c.id]?.length || 0) > 1 && <details>
          <summary>全部来源（{library.sources![c.id].length}）</summary>
          {library.sources![c.id].map(f => <div key={f.id}><button className="btn ghost xs" onClick={() => setModal({ type: 'docViewer', rawFileId: f.id, anchor: f.anchor })}>{f.path} · {f.anchor}</button></div>)}
        </details>}
        {open && c.applicableCondition && <div className="notice">适用条件 · {c.applicableCondition}</div>}
        <div className="row wrap gap6">{origin(c)}<span className="subtle">{c.versionLabel} · 引用 {c.usedCount} 次</span></div>
        {open && c.projectReference && <div className="notice">仅供历史查阅 · {c.projectReference.name}。不参与产品基线检索或自动提炼。</div>}
        {open && !c.projectReference && <div className="row wrap gap6">
          <button className="btn xs" onClick={() => setModal({ type: 'editCard', cardId: c.id })}>编辑</button>
          <button className="btn xs" onClick={() => move([c])}>分类与标签</button>
          {c.cardType === '待确认项' && <button className="btn soft xs" onClick={() => setModal({ type: 'confirmCard', cardId: c.id })}>确认结论</button>}
          <button className="btn xs" onClick={() => mutate({ id: c.id, projectId: project?.id }, '已转待办', IPC.KB_CARD_TO_TODO)}>转待办</button>
          {c.tier !== 'personal' && <button className="btn purple xs" onClick={() => setModal({ type: 'promote', cardId: c.id })}>沉淀至个人层</button>}
          {linked && c.cardType !== '待确认项' && <button className="btn soft xs" onClick={() => compose('product', [c])}>沉淀至产品层</button>}
          <button className="btn ghost xs" onClick={() => mutate({ id: c.id }, '已归档该卡片', IPC.KB_ARCHIVE_CARD)}>归档</button>
        </div>}
      </div>
      <button className="btn ghost xs" title={m.favorite ? '取消收藏' : '收藏'} aria-pressed={m.favorite}
        onClick={() => mutate({ action: 'favorite', id: c.id }, '')}>
        <Star size={15} color={m.favorite ? 'var(--amber)' : 'var(--text-3)'} fill={m.favorite ? 'var(--amber)' : 'none'}/>
      </button>
    </article>
  }

  const renderView = () => {
    if (!visible.length && view !== '产品差异') return <p className="card-pad subtle">当前条件下没有卡片。可切换分类或清除筛选。</p>
    if (view === '知识卡片') return visible.map(row)
    if (view === '关联文档') {
      const docs = new Map<string, Card[]>()
      for (const c of visible) {
        const prior = library.history[c.id] || []
        for (const d of [c, ...prior]) {
          if (prior.length && !d.rawFileId && d === c) continue
          for (const source of library.sources?.[d.id] || []) {
            if (source.id === d.rawFileId) continue
            docs.set(source.id, [...(docs.get(source.id) || []), { ...d, rawFileId: source.id, originLabel: source.path }])
          }
          const key = d.rawFileId || d.originLabel
          docs.set(key, [...(docs.get(key) || []), d])
        }
      }
      return [...docs].map(([k, list]) => <div key={k} className="kl-block">{origin(list[0])}
        <p className="subtle">{list.map(shortTitle).join(' · ')}</p></div>)
    }
    if (view === '历史变更') {
      const history = visible.filter((c) => library.history[c.id]?.length || meta(c).tags.includes('版本演进'))
      return history.length ? history.map((c) => <div key={c.id} className="kl-block">
        <strong>{shortTitle(c)}</strong> · {c.versionLabel}
        <p className="kl-full">{c.content}</p>
        {(library.history[c.id] || []).map((v) => <details key={v.id}>
          <summary>归档版本 · {shortTitle(v)} · {v.updatedAt.slice(0, 10)}</summary>
          <p className="kl-full">{v.content}</p>{origin(v)}
        </details>)}
      </div>) : <p className="card-pad subtle">当前分类暂无整合、替代或版本演进记录。</p>
    }
    if (view === '重复与整合') {
      const pairs = new Map<string, { list: Card[]; reason: string }>()
      for (const list of duplicateGroups(selectable)) pairs.set(list.map((c) => c.id).sort().join('|'), { list, reason: '正文相同 · 请复核出处及适用条件' })
      for (const c of selectable) {
        const list = [c, ...selectable.filter((v) => meta(c).related?.includes(v.id) && scopeOf(c) === scopeOf(v))]
        const key = list.map((v) => v.id).sort().join('|')
        if (list.length > 1 && !pairs.has(key)) pairs.set(key, { list, reason: meta(c).reason || 'AI 建议整合' })
      }
      return pairs.size ? [...pairs].map(([key, { list, reason }]) => <section className="kl-block" key={key}>
        <div className="between"><strong>{reason}</strong><button className="btn soft sm" onClick={() => compose('merge', list)}>预览整合</button></div>
        {list.map((c) => <p key={c.id}>{shortTitle(c)} · {origin(c)}</p>)}
      </section>) : <p className="card-pad subtle">当前范围没有重复或关联建议。可用 AI 智能整理查找互补内容，或勾选同一空间的多张卡片整合。</p>
    }
    if (view === '产品差异') {
      if (!current?.productId) return <p className="card-pad subtle">请选择已关联产品的具体项目，再对照客户方案与产品标准。</p>
      const own = visible.filter((c) => c.tier === 'project' && c.projectId === current.id)
      const base = inherited.filter((c) => !meta(c).tags.includes('实施案例') && c.versionLabel !== '产品化建议' &&
        (!folder || byStage || folder.startsWith('#') || meta(c).path === domain(folder) || meta(c).path.startsWith(domain(folder) + '/')))
      return <div className="kl-block">
        <div className="between wrap gap8"><span className="subtle">同主题对照，定制差异不自动判为冲突。已排除实施案例和待评估建议。</span>
          <button className="btn soft sm" disabled={!base.length || !own.length} onClick={() => compose('compare', [...own, ...base])}>AI 分析差异</button>
        </div>
        <div className="grid2">{[base, own].map((list, i) => <div key={i} className="stack gap8">
          <strong>{i ? '项目方案 · ' + current.name : '产品基线 · ' + current.productName}（{list.length}）</strong>
          {!list.length && <span className="subtle">当前范围暂无对应卡片</span>}
          {list.map((c) => <details className="sub-panel" key={c.id}>
            <summary>{shortTitle(c)}</summary><p className="kl-full">{c.content}</p>{origin(c)}
          </details>)}
        </div>)}</div>
      </div>
    }
    return groups.map(([name, list]) => <div className="kl-block" key={name}>
      <div className="between wrap gap8"><strong>{name} · {list.length} 张</strong>
        {unique(list.map(scopeOf)).map((s) => {
          const entries = list.filter((c) => !c.projectReference && scopeOf(c) === s)
          if (!entries.length) return null
          return <button key={s} className="btn soft xs" onClick={() => compose('overview', entries)}>
            <Sparkles size={12}/> AI 综述 · {owner(entries[0])}
          </button>
        })}
      </div>
      {list.map((c) => <details key={c.id}><summary><b>{shortTitle(c)}</b> · {meta(c).summary || excerpt(c.content)}</summary>
        <p className="kl-full">{c.content}</p>{origin(c)}</details>)}
    </div>)
  }

  return <section className="card knowledge-library">
    <div className="card-head wrap">
      <div className="row wrap gap8">
        <h3>{heading}（{pool.length} 张）</h3>
        {productSpace && <><span className="pill cyan">产品标准层 {productCount}</span><span className="pill blue">项目专属 {pool.length - productCount}</span></>}
        {project && <button className="btn ghost xs" onClick={() => { setPage('kb'); setKbTab('cards') }}>进入三层知识库 →</button>}
      </div>
      <div className="row gap6 wrap">
        <ExtractPersonalButton visible={visible} selected={selected}/>
        <button className="btn solid sm" disabled={!hasJob && !target.length} onClick={() => organize(target)}>
          <Sparkles size={14}/>{hasJob ? '查看整理任务' : `AI 智能整理（${target.length}）`}
        </button>
      </div>
    </div>
    <div className="kl-layout">
      <aside>
        <div className="tabs">
          {['知识分类', '项目阶段'].map((t, i) => <button key={t} className={byStage === !!i ? 'on' : ''}
            onClick={() => { setByStage(!!i); choose(''); setOpened([]) }}>{t}</button>)}
        </div>
        {node('', '全部知识')}
        {node('#star', '我的收藏')}
        {node('#pending', '待确认')}
        <div className="between kl-caption">
          <span>{byStage ? '按阶段浏览' : '分类目录'}</span>
          {!byStage && <div className="row">
            {folder && !folder.startsWith('#') && folder !== '未分类' &&
              <button className="btn ghost xs" title="管理当前分类" onClick={() => manage(folder)}><Pencil size={13}/></button>}
            <button className="btn ghost xs" title="新建分类" disabled={!scopeOptions.size} onClick={() => manage()}><FolderPlus size={15}/></button>
          </div>}
        </div>
        {names.map(key => {
          if (byStage) return node(key, key)
          const ancestors = prefixes(key).slice(0, -1)
          if (ancestors.some(parent => !opened.includes(parent))) return null
          return node(key, key.split('/').pop()!, ancestors.length, parents.has(key))
        })}
        {!byStage && !names.includes('未分类') && node('未分类', '未分类')}
        {!byStage && <p className="subtle kl-hint">可拖动卡片到目录中调整分类</p>}
      </aside>
      <div className="kl-main">
        <div className="kl-controls stack gap10">
          <div className="row wrap gap6">
            <label className="kl-search"><Search size={14}/><input type="text" value={query} placeholder="搜索标题、内容或来源"
              onChange={(e) => { setQuery(e.target.value); setPicked([]) }}/></label>
            <select aria-label="知识来源" value={scope} onChange={(e) => { reset(); setScope(e.target.value) }}>
              <option value="">全部来源</option>
              {[...scopeOptions].map(([k, name]) => <option key={k} value={k}>{name}</option>)}
            </select>
            <select aria-label="卡片类型" value={type} onChange={(e) => { setType(e.target.value); setPicked([]) }}>
              <option value="">全部类型</option>
              {unique(scoped.map((c) => c.cardType)).map((t) => <option key={t}>{t}</option>)}
            </select>
            <select aria-label="标签" value={tag} onChange={(e) => { setTag(e.target.value); setPicked([]) }}>
              <option value="">全部标签</option>
              {unique(scoped.flatMap((c) => meta(c).tags)).map((t) => <option key={t}>{t}</option>)}
            </select>
            {(query || tag || type || scope || folder) && <button className="btn ghost xs" onClick={() => { reset(); setScope('') }}>重置</button>}
          </div>
          <nav className="row wrap gap6">{views.map((v) => <button key={v} className={`rtag ${view === v ? 'active' : ''}`}
            onClick={() => { setView(v); setPicked([]) }}>{v}</button>)}</nav>
          {view === '知识卡片' && selectable.length > 0 && <div className="row wrap gap6">
            <label className="row gap6"><input type="checkbox" checked={selected.size === selectable.length}
              onChange={() => setPicked(selected.size === selectable.length ? [] : selectable.map((c) => c.id))}/>
              {selected.size ? `已选 ${selected.size} / ${selectable.length}` : `全选当前（${selectable.length}）`}
            </label>
            {selectable.some(pending) && <button className="btn ghost xs" onClick={() => setPicked(selectable.filter(pending).map((c) => c.id))}>仅选待确认</button>}
            {!!checked.length && <>
              <button className="btn xs" onClick={() => move(checked)}>移动分类</button>
              {checked.length > 1 && <button className="btn soft xs" onClick={() => compose('merge', checked)}>整合所选</button>}
              <button className="btn xs" onClick={() => { setModal({ type: 'batchConfirmCards', cardIds: [...selected] }); setPicked([]) }}>批量确认</button>
              <button className="btn xs" onClick={() => batch(IPC.KB_BATCH_CARDS_TO_TODO, '已转为待办')}>批量转待办</button>
              <button className="btn danger xs" disabled={busy} onClick={() => batch(IPC.KB_BATCH_ARCHIVE_CARDS, '已归档所选卡片')}>批量归档</button>
              <button className="btn ghost xs" onClick={() => setPicked([])}>清空勾选</button>
            </>}
          </div>}
        </div>
        <div className="kl-list" key={[view, query, type, tag, folder, scope].join('|')}>{renderView()}</div>
      </div>
    </div>
    {editor && createPortal(<div className="modal-backdrop"><div className="modal-box" role="dialog" style={{ maxWidth: 510 }}>
      <div className="m-head"><h2>{editor.previous ? '管理分类' : editor.ids ? '调整分类与标签' : '新建分类'}</h2>
        <button className="btn ghost sm" onClick={() => setEditor(null)}><X size={15}/></button></div>
      <div className="m-body stack">
        {editor.action === 'folder' && <label className="field"><span>适用空间</span>
          <select value={editor.scope} onChange={(e) => setEditor({ ...editor, scope: e.target.value })}>
            {folderScopes(editor.previous).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select></label>}
        <label className="field"><span>分类路径 · 大类/领域/专题（最多三级）</span>
          <input type="text" list="kl-paths" value={editor.path} onChange={(e) => setEditor({ ...editor, path: e.target.value })}/>
          <datalist id="kl-paths">{suggestions.map((p) => <option value={p} key={p}/>)}</datalist>
        </label>
        {editor.stage !== undefined && <>
          <label className="field"><span>阶段</span><input type="text" value={editor.stage} onChange={(e) => setEditor({ ...editor, stage: e.target.value })}/></label>
          <label className="field"><span>标签 · 以逗号分隔</span><input type="text" value={editor.tags} onChange={(e) => setEditor({ ...editor, tags: e.target.value })}/></label>
        </>}
        {editor.previous && <span className="subtle">更名会同时调整该空间的下级目录。移除后卡片进入「未分类」，保留原文。</span>}
      </div>
      <div className="m-foot">
        {editor.previous && <button className="btn danger" disabled={busy} onClick={() => commitEdit(true)}>移除分类</button>}
        <button className="btn" onClick={() => setEditor(null)}>取消</button>
        <button className="btn solid" disabled={busy || !editor.path.trim()} onClick={() => commitEdit()}>保存分类</button>
      </div>
    </div></div>, document.body)}
  </section>
}
