import fs from 'node:fs'
import path from 'node:path'
import type Database from 'better-sqlite3'
import { z } from 'zod'
import type { ArchiveReport, ArchiveRow, ArchiveSettings, Assignment, DiscoveryFile, SpaceDraft, Suggestion } from '../../shared/archive'
import { dirKey } from '../../shared/archive-desk'
import { DEFAULT_STAGES_BY_LINE } from '../../shared/constants/playbooks'
import { scopeOf } from '../../shared/knowledge-library'
import { WorkLineSchema } from '../../shared/schemas'
import type { DataSource } from '../../shared/types/domain'
import { productBoundary } from '../db/project-boundary'
import { classifyDocumentCategory } from '../db/repositories/kb-repo'
import type { Repositories } from '../db/seed'
import { genId, nowIso } from '../db/utils'
import type { ModelGateway } from '../models/gateway'
import { checkpoint } from './abortable'
import { discover } from './discovery'
import { buildIgnoreFilter } from './source-exclusions'
import type { SourceJob, SourceJobs } from './source-jobs'
import { extractAndSaveCardsForFile, syncDataSource } from './scanner'

const text = z.string().trim().min(1)
const settingsSchema = z.object({
  autoMatch: z.boolean().default(true), autoCreate: z.boolean().default(false),
  autoExtract: z.boolean().default(false), useAi: z.boolean().default(true), pptOcr: z.boolean().default(false)
})
const draft = z.object({
  name: text.max(120), line: WorkLineSchema, client: z.string(), scope: z.string(), stage: z.string(),
  status: z.string(), risks: z.string(), productId: z.string().optional(), handoffId: z.string().optional()
})
const assignment = z.object({
  id: text, revision: text, target: z.string().optional(), draft: draft.optional(),
  reference: z.boolean().optional(), lock: z.boolean().optional(), alias: z.string().trim().max(80).optional()
})
const action = z.discriminatedUnion('action', [
  z.object({ action:z.literal('list') }),
  // `localOnly` marks background auto-triggered scans (watcher callback / timed
  // fallback): strictly zero-token — rule-based screening only, never drain.
  z.object({ action:z.literal('scan'), localOnly:z.boolean().optional() }),
  z.object({ action:z.literal('cancel') }), z.object({ action:z.literal('pause') }), z.object({ action:z.literal('resume') }),
  z.object({ action:z.literal('undo'), id:text }),
  z.object({ action:z.literal('settings'), settings:settingsSchema }),
  z.object({ action:z.literal('forget'), alias:text }),
  // 批量舍弃 / 恢复：仅改写建议状态，不动归属与原件。
  z.object({ action:z.literal('dismiss'), ids:z.array(text).min(1), restore:z.boolean().optional() }),
  z.object({ action:z.literal('apply'), rows:z.array(assignment).min(1), extract:z.boolean() })
])
type Config = { settings:string; paused:number; warning:string|null; message:string|null; pending:string; evidence:string }
type Route = { file_id:string; file_hash:string; revision:string; owner:string|null; locked:number; refs:string;
  suggestion:string|null; external:number; issue:string|null }
type Link = { card_id:string; file_hash:string; anchor:string }
type Change = { before:Route; after:string; curated:boolean; queued?:boolean; alias?:string; hidden:string[]; links:Link[] }
type Pending = { id:string; revision:string }
const uncertain = (id:string, reason:string):Suggestion => ({ id, confidence:'low', kind:'uncertain', reasons:[reason] })
const targetRoot = (f:string) => path.resolve(f) + path.sep

export class ArchiveService {
  private readonly stops = new Set<string>()
  constructor(private db: Database.Database, private repos:Repositories, private gateway:ModelGateway,
    private jobs:SourceJobs, private changed:()=>void) {}

  paused(id: string) {
    const config = this.config(id)
    return !!config.paused || (!this.jobs.forSource(id) && JSON.parse(config.pending).length > 0)
  }

  private files(source: DataSource) {
    const excluded = buildIgnoreFilter(source.excludeRules, source.skipArchived)
    return this.repos.kb.getRawFilesBySource(source.id).filter(f => !f.isRemoved && !excluded.ignores(f.relPath))
  }

  enable(source: DataSource, settings:unknown, existing = false) {
    const config = settingsSchema.parse(settings || {})
    this.db.transaction(() => {
      // Read the old product/project boundary before the source becomes a neutral catalog.
      const files = existing ? this.repos.kb.listCatalogedFiles(source.id) : []
      this.db.prepare('INSERT INTO archive_sources(source_id,settings) VALUES (?,?)').run(source.id, JSON.stringify(config))
      // Existing mounts retain their explicit assignments. Only newly discovered files start unassigned.
      if (existing && (source.tier === 'personal' || (source.tier === 'product' ? source.productId : source.projectId))) {
        const insert = this.db.prepare('INSERT INTO archive_files(file_id,file_hash,revision,owner) SELECT id,sha256,?,? FROM raw_files WHERE id=?')
        for (const f of files) if (!f.projectReference && f.parseStatus === 'parsed') insert.run(genId('rev'), scopeOf(source), f.id)
      }
    })()
  }

  private config(id:string) {
    const row = this.db.prepare('SELECT * FROM archive_sources WHERE source_id=?').get(id) as Config | undefined
    if (!row) throw new Error('该目录尚未开启整理与提炼')
    return row
  }

  private aliases() {
    const rows = this.db.prepare('SELECT alias,target FROM archive_aliases').all() as {alias:string;target:string}[]
    return Object.fromEntries(rows.map(r => [r.alias, r.target]))
  }

  private routes(id:string) {
    const rows = this.db.prepare('SELECT a.* FROM archive_files a JOIN raw_files r ON r.id=a.file_id WHERE r.source_id=? AND r.is_removed=0')
      .all(id) as Route[]
    return new Map(rows.map(r => [r.file_id, r]))
  }

  private list(source:DataSource):ArchiveReport {
    const id = source.id
    const config = this.config(id)
    const routes = this.routes(id)
    const rows:ArchiveRow[] = this.files(source).map(f => {
      const r = routes.get(f.id)
      const suggestion:Suggestion = r?.suggestion ? JSON.parse(r.suggestion) : uncertain(f.id,'等待分析')
      return { ...suggestion, id:f.id, path:f.relPath, hash:f.sha256, role:f.docRole, curated:f.curated,
        revision:r?.revision || '', owner:r?.owner || undefined, locked:!!r?.locked, references:JSON.parse(r?.refs || '[]'),
        note:/\.pptx?$/i.test(f.relPath) ? f.docReason : undefined,
        external:!!r?.external, review:!!r?.owner && r.file_hash !== f.sha256, issue:r?.issue || (f.parseStatus === 'parsed' ? undefined : f.docReason) }
    })
    const history = this.db.prepare('SELECT id,time,summary,undone FROM archive_actions WHERE source_id=? ORDER BY rowid DESC LIMIT 30')
      .all(id) as { id:string; time:string; summary:string; undone:number }[]
    return { settings:JSON.parse(config.settings), rows, aliases:this.aliases(), paused:this.paused(id),
      history:history.map(h => ({...h,canUndo:!h.undone})), warning:config.warning || undefined, message:config.message || undefined }
  }

  // Reconstruct an extraction context solely from a checked file assignment.
  private destination(source:DataSource, target:string):DataSource {
    if (target === 'personal') return {...source,tier:'personal',productId:null,projectId:null}
    if (target.startsWith('product:') && this.repos.projects.listProducts().some(p => 'product:'+p.id === target)) {
      return {...source,tier:'product',productId:target.slice(8),projectId:null}
    }
    if (target.startsWith('project:')) {
      const project = this.repos.projects.getProject(target.slice(8))
      if (project && !project.isArchived) return {...source,tier:'project',projectId:project.id,productId:null}
    }
    throw new Error('目标空间不存在或已归档，请重新选择')
  }

  private create(d: SpaceDraft) {
    const projects = this.repos.projects
    const products = projects.listProducts()
    let productId = d.productId || null
    if (productId && !products.some(p => p.id === productId)) throw new Error('关联产品不存在')
    if (projects.listProjects(true).some(p => p.name === d.name)) throw new Error('已有同名空间，请选择已有空间或更名')
    if (d.line === '产品' && !productId) {
      if (products.some(p => p.name === d.name)) throw new Error('已有同名产品，请选择已有产品')
      productId = projects.createProduct({name:d.name,description:d.scope}).id
    }
    const presales = d.handoffId ? projects.getProject(d.handoffId) : undefined
    if (d.handoffId && (!presales || presales.isArchived || presales.line !== '售前' || d.line !== '交付实施' ||
        (presales.productId && productId && presales.productId !== productId))) throw new Error('请检查售前承接关系及关联产品')
    const project = projects.createProject({
      name:d.name, line:d.line, productId:productId || presales?.productId,
      stageIdx:Math.max(0, DEFAULT_STAGES_BY_LINE[d.line].findIndex(stage => stage === d.stage)),
      description:[d.scope, presales && '承接售前项目《'+presales.name+'》'].filter(Boolean).join('\n'),
      profile:{ client:d.client || '待核实', status:d.status || '待核实', risks:d.risks || '待核实', scope:d.scope || '待核实' }
    })
    if (presales) this.db.prepare('INSERT INTO archive_handoffs(delivery_id,presales_id) VALUES (?,?)').run(project.id,presales.id)
    return d.line === '产品' ? 'product:'+productId : 'project:'+project.id
  }

  private async scan(source:DataSource, settings:ArchiveSettings, job:SourceJob, localOnly = false) {
    const { signal, onProgress } = job
    const id = source.id
    if (!fs.existsSync(source.rootPath)) throw new Error('找不到原目录，请检查挂载路径')
    const stop = () => this.stops.has(id)
    const report = await syncDataSource(this.repos, null, source, {
      extractMode:'catalog_only', signal, pptOcr:settings.pptOcr, stop,
      onProgress:(n,total,file) => onProgress(n,total,'编目 · '+file)
    })
    const config = this.config(id)
    const previous = this.routes(id)
    // 已舍弃目录规则：扫描前收集全部舍弃建议的首层目录前缀，
    // 之后落入这些目录的新文件自动沿用舍弃，不再作为待确认复现。
    const dismissedDirs = new Set<string>()
    for (const route of previous.values()) {
      if (route.owner || route.external) continue
      const prior: Suggestion | null = route.suggestion ? JSON.parse(route.suggestion) : null
      if (prior?.kind === 'dismissed') dismissedDirs.add(prior.dir || '')
    }
    const files = this.files(source)
    const roots = this.repos.kb.listSources().filter(s => s.id !== id && targetRoot(s.rootPath).startsWith(targetRoot(source.rootPath)))
      .sort((a,b) => b.rootPath.length-a.rootPath.length)
    const external = new Map<string,string>()
    const inputs:DiscoveryFile[] = []
    const suggestions = new Map<string,Suggestion>()
    for (const [index, file] of files.entries()) {
      if (index % 64 === 0) await checkpoint(signal)
      if (stop()) return report
      const nested = roots.find(s => path.resolve(file.absPath).startsWith(targetRoot(s.rootPath)))
      if (nested || file.parseStatus === 'skipped' && file.docReason.includes('项目资料')) {
        external.set(file.id,nested?.name || '项目引用')
        continue
      }
      const old = previous.get(file.id)
      // 舍弃状态优先：已舍弃的文件不进入建议引擎（0-Token），也不会因重新扫描而复现。
      const prior: Suggestion | null = old?.suggestion ? JSON.parse(old.suggestion) : null
      if (old && !old.owner && prior?.kind === 'dismissed') {
        suggestions.set(file.id, prior)
        continue
      }
      if (file.parseStatus !== 'parsed' || file.docRole === 'noise') continue
      if (old?.locked && old.owner) {
        suggestions.set(file.id,{id:file.id,kind:'match',confidence:'high',target:old.owner,reasons:['沿用人工锁定的空间']})
        continue
      }
      const chunks = this.repos.kb.getFileChunks(file.id)
      const ppt = /\.pptx?$/i.test(file.relPath)
      const summary = chunks.slice(0,200).map(c => c.originAnchor+' '+c.content.slice(0,ppt?160:900)).join('\n').slice(0,6000)
      inputs.push({id:file.id,path:file.relPath,text:summary,hash:file.sha256,key:file.docRole==='key',
        pages:ppt ? chunks.length : undefined,category:classifyDocumentCategory(file.relPath,file.docReason)})
    }
    onProgress(0,inputs.length,'核对已有空间与归档依据')
    const cache:Record<string,string> = JSON.parse(config.evidence)
    let result: Awaited<ReturnType<typeof discover>>
    try {
      result = await discover(inputs,this.repos.projects.listProjects(true),this.repos.projects.listProducts(),
        this.aliases(),settings.useAi ? this.gateway : undefined,cache,stop,job)
      await checkpoint(signal)
    } catch (error) {
      // Completed model batches can be reused even if a later request was cancelled.
      if (signal.aborted && this.db.open) {
        this.db.prepare('UPDATE archive_sources SET evidence=? WHERE source_id=?').run(JSON.stringify(cache), id)
      }
      throw error
    }
    this.db.prepare('UPDATE archive_sources SET evidence=?,warning=?,message=NULL WHERE source_id=?')
      .run(JSON.stringify(cache),result.warning || null,id)
    if (stop()) return report
    for (const row of result.rows) suggestions.set(row.id,row)
    const proposals:Assignment[] = []
    const extract:Pending[] = []
    const save = this.db.prepare('INSERT OR REPLACE INTO archive_files(file_id,file_hash,revision,owner,locked,refs,suggestion,external,issue) VALUES (?,?,?,?,?,?,?,?,?)')
    this.db.transaction(() => {
      for (const f of files) {
        const old = previous.get(f.id)
        const other = external.get(f.id)
        // 无路由的新文件若落在已舍弃目录前缀下，自动沿用整目录舍弃规则。
        const inherited = !old && !other && dismissedDirs.has(dirKey(f.relPath))
        const suggestion = inherited
          ? { id:f.id, kind:'dismissed', confidence:'low', dir:dirKey(f.relPath),
              reasons:['位于已舍弃的子目录 '+(dirKey(f.relPath) || '（根目录）')+'，自动沿用舍弃规则'] } as Suggestion
          : suggestions.get(f.id) || uncertain(f.id,other ? '独立挂载 · '+other : f.docReason || '未发现有效内容')
        const issue = f.parseStatus !== 'parsed' ? f.docReason : null
        const changed = !!old && old.file_hash !== f.sha256
        const revision = !old || changed || !!old.external !== !!other ? genId('rev') : old.revision
        // A changed document that no longer matches must not expose its new contents to the old space.
        const review = old?.owner && !old.locked && changed &&
          (suggestion.confidence !== 'high' || suggestion.target !== old.owner)
        if (review) suggestion.reasons.unshift('文件内容已变，需重新确认原归属')
        save.run(f.id,review ? old.file_hash : f.sha256,revision,old?.owner || null,old?.locked || 0,
          changed ? '[]' : old?.refs || '[]',JSON.stringify(suggestion),other ? 1 : 0,issue)
        if (other || issue || f.docRole === 'noise' || review) continue
        if (!old?.owner && suggestion.confidence === 'high') {
          if (settings.autoMatch && suggestion.kind === 'match' && suggestion.target && suggestion.target !== 'personal')
            proposals.push({id:f.id,revision,target:suggestion.target})
          if (settings.autoCreate && suggestion.kind === 'new' && suggestion.draft && !suggestion.draft.handoffId)
            proposals.push({id:f.id,revision,draft:suggestion.draft})
        } else if (!localOnly && old?.owner && settings.autoExtract && !f.curated && f.docRole === 'key') {
          extract.push({id:f.id,revision})
        }
      }
    })()
    if (proposals.length) this.assign(source,proposals,settings.autoExtract,true)
    if (extract.length) this.enqueue(id,extract)
    return report
  }

  private detach(id:string) {
    const links = this.db.prepare('SELECT card_id,file_hash,anchor FROM knowledge_card_sources WHERE raw_file_id=?').all(id) as Link[]
    const cards = this.db.prepare("SELECT id,status FROM knowledge_cards WHERE raw_file_id=? AND status IN ('active','pending_review')")
      .all(id) as {id:string;status:string}[]
    const hidden:string[] = []
    for (const c of cards) {
      if (c.status==='pending_review' || this.db.prepare("SELECT 1 FROM conflict_records WHERE old_card_id=? AND status='open'").get(c.id))
        throw new Error('存在待确认项或未裁决冲突，请先处理再调整归属')
      if (!this.repos.kb.retainOtherSource(c.id,id)) {
        this.db.prepare("UPDATE knowledge_cards SET status='source_removed' WHERE id=?").run(c.id)
        hidden.push(c.id)
      }
    }
    this.db.prepare('DELETE FROM knowledge_card_sources WHERE raw_file_id=?').run(id)
    this.db.prepare('UPDATE raw_files SET curated=0 WHERE id=?').run(id)
    return {hidden,links}
  }

  private enqueue(id:string, jobs:Pending[]) {
    const current:Pending[] = JSON.parse(this.config(id).pending)
    const queue = new Map([...current,...jobs].map(j => [j.id,j]))
    this.db.prepare('UPDATE archive_sources SET pending=? WHERE source_id=?').run(JSON.stringify([...queue.values()]),id)
  }

  // 批量舍弃 / 恢复：只改写建议状态并生成新 revision，不动归属与原件。
  // 舍弃记录首层目录前缀，后续扫描据此跳过这些文件并自动舍弃目录内新文件。
  private dismiss(source:DataSource, ids:string[], restore:boolean) {
    const id = source.id
    const routes = this.routes(id)
    const files = new Map(this.files(source).map(f=>[f.id,f]))
    const unique = [...new Set(ids)]
    this.db.transaction(() => {
      let count = 0
      for (const fileId of unique) {
        const before = routes.get(fileId)
        const f = files.get(fileId)
        if (!f) throw new Error('文件归属或状态已经变化，请刷新后再试')
        if (before?.owner) throw new Error('已归属的资料不能直接舍弃，请先撤销归属或改派')
        const dir = dirKey(f.relPath)
        const next:Suggestion = restore
          ? { id:fileId, kind:'uncertain', confidence:'low', reasons:['已从已舍弃恢复，等待重新确认归属'] }
          : { id:fileId, kind:'dismissed', confidence:'low', dir, reasons:['人工舍弃，不再建议归属'] }
        if (before) {
          this.db.prepare('UPDATE archive_files SET suggestion=?,revision=? WHERE file_id=?')
            .run(JSON.stringify(next),genId('rev'),fileId)
        } else {
          // 尚未扫描建档的文件也允许直接舍弃（补建一条仅含建议的路由）。
          this.db.prepare('INSERT INTO archive_files(file_id,file_hash,revision,owner,locked,refs,suggestion,external,issue) VALUES (?,?,?,NULL,0,"[]",?,0,NULL)')
            .run(fileId,f.sha256,genId('rev'),JSON.stringify(next))
        }
        count++
      }
      const summary = restore ? '已恢复 '+count+' 份资料，重新进入待确认归属' : '已舍弃 '+count+' 份资料，后续扫描不再提示'
      this.db.prepare('UPDATE archive_sources SET message=? WHERE source_id=?').run(summary,id)
    })()
  }

  private assign(source:DataSource, inputs:Assignment[], extract:boolean, automatic=false) {
    const id = source.id
    const byFile = new Map(this.files(source).map(f=>[f.id,f]))
    const created = new Map<string,string>()
    const jobs:Pending[] = []
    const changes:Change[] = []
    const aliases = this.aliases()
    const routes = this.routes(id)
    const nested = productBoundary(this.repos.kb.listSources())
    if (new Set(inputs.map(i=>i.id)).size !== inputs.length) throw new Error('请勿重复提交同一文件')
    this.db.transaction(() => {
      for (const item of inputs) {
        const f = byFile.get(item.id)
        const before = routes.get(item.id)
        if (!f || !before || before.revision !== item.revision || before.external || f.parseStatus !== 'parsed' ||
            nested(id, f.absPath, f.relPath)) {
          throw new Error('文件归属或状态已经变化，请刷新后再试')
        }
        if (JSON.parse(before.suggestion || 'null')?.kind === 'dismissed') {
          throw new Error('已舍弃的资料需先在「已舍弃」中恢复后再指定归属')
        }
        const stat = fs.statSync(f.absPath)
        if (stat.size !== f.fileSize || Math.floor(stat.mtimeMs) !== f.mtimeMs) throw new Error('原件已变化，请重新扫描后确认')
        if (!!item.target === !!item.draft) throw new Error('请选择一个已有空间或新建空间')
        let target = item.target
        if (item.draft) {
          const key = JSON.stringify(item.draft)
          if (!created.has(key)) created.set(key,this.create(item.draft))
          target = created.get(key)
        }
        if (!target) throw new Error('缺少归档目标')
        const destination = this.destination(source,target)
        const change:Change = {before,after:genId('rev'),curated:f.curated,links:[],hidden:[]}
        if (item.reference) {
          const project = destination.projectId && this.repos.projects.getProject(destination.projectId)
          if (!project || !project.productId || before.owner !== 'product:'+project.productId ||
              before.file_hash !== f.sha256 || item.draft || item.alias) throw new Error('只能在关联项目中引用已确认的产品标准文档')
          const refs = new Set<string>(JSON.parse(before.refs))
          refs.add(target)
          this.db.prepare('UPDATE archive_files SET refs=?,revision=? WHERE file_id=?')
            .run(JSON.stringify([...refs]),change.after,item.id)
        } else {
          const moving = before.owner && target !== before.owner
          if (moving && before.locked) throw new Error('请先解除原空间锁定')
          if (moving) Object.assign(change,this.detach(item.id))
          if (item.alias) {
            if (Object.hasOwn(aliases,item.alias) && aliases[item.alias] !== target) throw new Error('别名已关联其他空间，请核对')
            if (!Object.hasOwn(aliases,item.alias)) {
              this.db.prepare('INSERT INTO archive_aliases(alias,target,source_id) VALUES(?,?,?)').run(item.alias,target,id)
              change.alias = item.alias
              Object.defineProperty(aliases,item.alias,{value:target,enumerable:true})
            }
          }
          this.db.prepare('UPDATE archive_files SET owner=?,file_hash=?,locked=?,revision=?,refs=? WHERE file_id=?')
            .run(target,f.sha256,Number(item.lock ?? !!before.locked),change.after,moving ? '[]' : before.refs,item.id)
          if (extract && (!automatic || f.docRole==='key') && f.docRole !== 'noise' && (!f.curated || moving)) {
            change.queued = true
            jobs.push({id:f.id,revision:change.after})
          }
        }
        changes.push(change)
      }
      const summary = (automatic ? '自动' : '手动')+'归档 '+changes.length+' 份 · 新建 '+created.size+' 个空间 · 引用 '+inputs.filter(i=>i.reference).length+' 份'
      this.db.prepare('INSERT INTO archive_actions(id,source_id,time,summary,changes) VALUES(?,?,?,?,?)')
        .run(genId('arc'),id,nowIso(),summary,JSON.stringify(changes))
      this.db.prepare('UPDATE archive_sources SET message=? WHERE source_id=?').run(summary,id)
      this.enqueue(id,jobs)
    })()
  }

  private undo(id:string, actionId:string) {
    const entry = this.db.prepare('SELECT changes FROM archive_actions WHERE source_id=? AND id=? AND undone=0').pluck().get(id,actionId)
    if (!entry) throw new Error('没有可撤销的记录')
    const changes:Change[] = JSON.parse(String(entry))
    const routes = this.routes(id)
    const files = new Map(this.repos.kb.getRawFilesBySource(id).filter(f=>!f.isRemoved).map(f=>[f.id,f]))
    this.db.transaction(() => {
      for (const change of changes.reverse()) {
        const b = change.before
        const current = routes.get(b.file_id)
        const file = files.get(b.file_id)
        const stat = file && fs.statSync(file.absPath)
        if (!file || !stat || Math.floor(stat.mtimeMs)!==file.mtimeMs || stat.size!==file.fileSize ||
            file.sha256!==current?.file_hash || current?.revision !== change.after || current.external || current.file_hash !== b.file_hash) {
          throw new Error('文件或归属已变化，不能覆盖后续操作')
        }
        if (b.owner !== current.owner || (change.queued && !change.curated)) {
          this.detach(b.file_id)
          for (const card of change.hidden) {
            if (!this.db.prepare("UPDATE knowledge_cards SET status='active' WHERE id=? AND status='source_removed' AND raw_file_id=?")
              .run(card,b.file_id).changes) throw new Error('原卡状态已变化，无法撤销')
          }
          for (const link of change.links) this.repos.kb.linkCardSource(link.card_id,b.file_id,link.file_hash,link.anchor)
          this.db.prepare('UPDATE raw_files SET curated=? WHERE id=?').run(Number(change.curated),b.file_id)
        }
        this.db.prepare('UPDATE archive_files SET owner=?,locked=?,refs=?,revision=? WHERE file_id=?')
          .run(b.owner,b.locked,b.refs,b.revision,b.file_id)
        if (change.alias) this.db.prepare('DELETE FROM archive_aliases WHERE source_id=? AND alias=? AND target=?')
          .run(id,change.alias,current.owner)
      }
      const cancelled = new Set(changes.map(c=>c.before.file_id))
      const pending:Pending[] = JSON.parse(this.config(id).pending)
      this.db.prepare('UPDATE archive_sources SET pending=? WHERE source_id=?').run(JSON.stringify(pending.filter(j=>!cancelled.has(j.id))),id)
      this.db.prepare('UPDATE archive_actions SET undone=1 WHERE id=?').run(actionId)
      this.db.prepare("UPDATE archive_sources SET message='已撤销归档，保留已创建空间' WHERE source_id=?").run(id)
    })()
  }

  private async drain(source:DataSource, settings:ArchiveSettings, {signal,onProgress}:SourceJob) {
    const id = source.id
    const jobs:Pending[] = JSON.parse(this.config(id).pending)
    if (!jobs.length) return
    const files = new Map(this.files(source).map(f=>[f.id,f]))
    const routes = this.routes(id)
    let cards=0, duplicates=0, conflicts=0, skipped=0
    const failures:Pending[] = []
    let failure=''
    for (const [i,job] of jobs.entries()) {
      await checkpoint(signal)
      if (this.stops.has(id)) break
      const f = files.get(job.id)
      const route = routes.get(job.id)
      try {
        if (f && route?.owner && !route.external && route.file_hash===f.sha256 && route.revision===job.revision) {
          this.repos.kb.assertReadableVersion(f)
          onProgress(i+1,jobs.length,'提炼 · '+f.relPath)
          const target = this.destination(source,route.owner)
          const chunks = this.repos.kb.getFileChunks(f.id)
          if (!chunks.length) skipped++
          else {
            const result = await extractAndSaveCardsForFile(this.repos,this.gateway,target,f,chunks,settings.useAi,true,signal)
            cards += result.createdCards
            duplicates += result.decisions.filter(d=>d.kind==='duplicate').length
            conflicts += result.detectedConflicts
          }
        }
      } catch (error) {
        signal.throwIfAborted()
        failures.push(job)
        failure = (f?.relPath || '') + ' · ' + (error instanceof Error ? error.message.slice(0,120) : '提炼失败')
        // Pause on the first error so a missing provider cannot stall the entire directory.
        this.stops.add(id)
      }
      this.db.prepare('UPDATE archive_sources SET pending=? WHERE source_id=?')
        .run(JSON.stringify([...failures,...jobs.slice(i+1)]),id)
    }
    const summary = '新增 '+cards+' 条 · 重复 '+duplicates+' 条 · 待裁决 '+conflicts+' 条' +
      (skipped ? ' · '+skipped+' 份未读取到正文，请检查原稿或启用图片识别后再扫描' : '') +
      (failures.length ? ' · '+failures.length+' 份待重试，'+failure : '')
    this.db.prepare('UPDATE archive_sources SET message=? WHERE source_id=?').run(summary,id)
  }

  async curate(source:DataSource, ids:string[], useAi:boolean, { signal, onProgress }:SourceJob) {
    const routes = this.routes(source.id)
    const files = new Map(this.files(source).map(f=>[f.id,f]))
    const result:import('../../shared/types/domain').ExtractionReport = {
      processedFiles:0,usedLlmFiles:0,skippedLowSignal:0,createdCards:0,detectedConflicts:0,duplicateCards:0,skippedProjectFiles:0,decisions:[]
    }
    const selected = new Set(ids)
    for (const id of selected) {
      await checkpoint(signal)
      const f=files.get(id)
      const r=routes.get(id)
      if (!f || !r?.owner || r.external || f.sha256 !== r.file_hash || f.parseStatus !== 'parsed') throw new Error('请先确认文件归属')
      onProgress(result.processedFiles + 1, selected.size, f.relPath)
      this.repos.kb.assertReadableVersion(f)
      const target=this.destination(source,r.owner)
      const batch=await extractAndSaveCardsForFile(this.repos,this.gateway,target,f,this.repos.kb.getFileChunks(f.id),useAi,false,signal)
      result.processedFiles++
      result.createdCards+=batch.createdCards
      result.detectedConflicts+=batch.detectedConflicts
      result.usedLlmFiles+=Number(batch.usedLlm)
      result.decisions.push(...batch.decisions)
      result.duplicateCards+=batch.decisions.filter(d=>d.kind==='duplicate').length
      if (batch.llmError) result.lastLlmError=batch.llmError
    }
    return result
  }

  private cancelRemaining(id: string) {
    this.stops.delete(id)
    this.db.prepare(`UPDATE archive_sources SET paused=0, pending='[]', warning=NULL,
      message='本次扫描已取消，已保存的结果已保留。可重新扫描未完成的资料。' WHERE source_id=?`).run(id)
  }

  async run(source:DataSource, input:unknown): Promise<ArchiveReport> {
    const op = action.parse(input)
    const id = source.id
    const config = this.config(id)
    const settings: ArchiveSettings = JSON.parse(config.settings)
    if (op.action === 'list') return this.list(source)
    const active = this.jobs.forSource(id)
    if (op.action === 'pause') {
      if (active?.jobType === 'archive_scan' && active.status === 'running') {
        this.stops.add(id)
        this.db.prepare('UPDATE archive_sources SET paused=1 WHERE source_id=?').run(id)
      }
      return this.list(source)
    }
    if (active) throw new Error('该目录已有任务在执行，请等待结束或先取消')
    // Only a stopped queue can be cancelled by source. Live runs require the exact jobId.
    if (op.action === 'cancel') {
      if (this.paused(id)) this.cancelRemaining(id)
      return this.list(source)
    }
    if (op.action === 'apply' && this.paused(id)) throw new Error('请先恢复或取消暂停的归档任务')
    if (op.action === 'settings') {
      this.db.prepare('UPDATE archive_sources SET settings=? WHERE source_id=?').run(JSON.stringify(op.settings),id)
    } else if (op.action === 'forget') {
      this.db.prepare('DELETE FROM archive_aliases WHERE alias=?').run(op.alias)
    } else if (op.action === 'undo') {
      this.undo(id,op.id)
    } else if (op.action === 'dismiss') {
      this.dismiss(source,op.ids,op.restore === true)
    } else if (op.action === 'apply' && !op.extract) {
      this.assign(source,op.rows,false)
    } else {
      // Background auto-triggered scans (watcher / timed fallback) must never
      // burn model tokens: rule-based screening only and no silent extraction.
      const localOnly = op.action === 'scan' && op.localOnly === true
      const scanSettings: ArchiveSettings = localOnly ? { ...settings, useAi: false } : settings
      return this.jobs.run('archive_scan', source, async job => {
        this.stops.delete(id)
        try {
          if (op.action === 'apply') this.assign(source,op.rows,op.extract)
          else if (op.action === 'scan' || !JSON.parse(config.pending).length) {
            await this.scan(source, scanSettings, job, localOnly)
          }
          if (!this.stops.has(id) && !localOnly) await this.drain(source, settings, job)
          job.signal.throwIfAborted()
          this.db.prepare('UPDATE archive_sources SET paused=? WHERE source_id=?').run(Number(this.stops.has(id)),id)
          this.changed()
          return this.list(source)
        } catch (error) {
          if (job.signal.aborted) {
            if (this.db.open) this.cancelRemaining(id)
            throw job.signal.reason
          }
          if (this.stops.has(id)) return this.list(source)
          if (op.action === 'scan' || op.action === 'resume') {
            this.db.prepare("UPDATE archive_sources SET paused=1,warning='扫描中断，请检查目录并重试' WHERE source_id=?").run(id)
          }
          throw error
        } finally {
          this.stops.delete(id)
        }
      }, result => !!result.paused,
      // 本地 0-Token 扫描（后台自动触发或关闭 AI）静默：事件照发但不进右下角任务队列。
      { silent: localOnly || !settings.useAi })
    }
    this.changed()
    return this.list(source)
  }
}
