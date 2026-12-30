import fs from 'fs'
import os from 'os'
import path from 'path'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import { afterEach, describe, expect, it } from 'vitest'
import { IPC_CHANNELS } from '../../src/shared/ipc/channels'
import type {
  CatalogedFile,
  Deliverable,
  DocumentPreviewPayload,
  DynamicCanvasSpec,
  KnowledgeCard,
  PromptSuggestionResponse,
  TodoItem
} from '../../src/shared/types/domain'
import { ZhixuCoreService } from '../../src/worker/core-service'
import { decodeTextBufferSmart } from '../../src/worker/ingestion/parsers'
import { buildDocumentRichPreview } from '../../src/worker/ingestion/parsers/preview'
import { curateSelectedFiles, syncDataSource } from '../../src/worker/ingestion/scanner'

const tempDirs: string[] = []
let service: ZhixuCoreService | null = null

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  service?.dispose()
  service = null
  while (tempDirs.length) {
    const d = tempDirs.pop()!
    fs.rmSync(d, { recursive: true, force: true })
  }
})

describe('Integration: Incremental Folder Scan, Snapshot Immutability, Exports & ppt-master', () => {
  it('uses two-stage selective curation (catalog_only -> curated key docs), runs 2nd incremental sync in <3s, and preserves deliverable snapshots after file deletion', async () => {
    const dataDir = makeTempDir('zhixu-data-')
    const docsDir = makeTempDir('zhixu-docs-')

    for (let i = 1; i <= 55; i++) {
      const ext = i % 5 === 0 ? '.py' : i % 4 === 0 ? '.csv' : i % 3 === 0 ? '.txt' : '.md'
      const body =
        ext === '.csv'
          ? `编号,规则,说明\nR${i},业务规则${i},支持批量规则校验与导出\nR${i}B,测试数据,10002`
          : ext === '.py'
            ? `def calc_rule_${i}(item_id: str) -> int:\n    """策略计算函数 ${i}"""\n    return 42\n`
            : `# 需求规格说明书 PRD-${String(i).padStart(2, '0')}\n## 核心业务规则\n本规则说明核心业务边界条件，编号 REQ-${String(i).padStart(3, '0')}，必须支持跨仓联动与规则校验。\n## 待确认事项\n待确认：夜间批量任务窗口是否允许调整为 02:00 执行。`
      const fileName =
        ext === '.md'
          ? `需求规格PRD_${String(i).padStart(2, '0')}.md`
          : `doc_${String(i).padStart(2, '0')}${ext}`
      fs.writeFileSync(path.join(docsDir, fileName), body, 'utf8')
    }

    service = new ZhixuCoreService(
      dataDir,
      () => {},
      async (p) => p,
      async (e) => e,
      '0.2.0',
      false
    )

    const proj = service.repos.projects.createProject({ name: '集成测试项目', line: '交付实施' })
    const src = service.repos.kb.createSource({
      name: '集成测试文档目录',
      rootPath: docsDir,
      tier: 'project',
      projectId: proj.id,
      recursive: true,
      watchMode: 'manual',
      autoApproveThreshold: 80
    })

    // Stage 1: Default catalog_only scan classifies files without flooding cards
    const first = await syncDataSource(service.repos, null, src, { useLlm: false })
    expect(first.totalScanned).toBe(55)
    expect(first.parsedFiles).toBe(55)
    expect(first.createdCards).toBe(0)
    expect(first.keyFilesCount).toBeGreaterThan(0)
    expect(first.noiseFilesCount).toBeGreaterThan(0)

    const cataloged = (await service.handleRpc(IPC_CHANNELS.SOURCE_LIST_FILES, {
      sourceId: src.id
    })) as CatalogedFile[]
    expect(cataloged.length).toBe(55)
    const doc01File = cataloged.find((f) => f.relPath === '需求规格PRD_01.md')!
    const csvFile = cataloged.find((f) => f.relPath.endsWith('.csv'))!
    expect(doc01File.docRole).toBe('key')
    expect(csvFile.docRole).toBe('noise')

    // Key documents hub: semantic categorization, in-app preview, and doc-focused Q&A
    const keyDocs = (await service.handleRpc(IPC_CHANNELS.SOURCE_LIST_KEY_DOCS, {
      projectId: proj.id
    })) as CatalogedFile[]
    expect(keyDocs.length).toBeGreaterThan(0)
    expect(keyDocs.some((d) => d.id === doc01File.id && d.docCategory === '需求规格')).toBe(true)

    const preview = (await service.handleRpc(IPC_CHANNELS.SOURCE_GET_FILE_CONTENT, {
      rawFileId: doc01File.id
    })) as DocumentPreviewPayload
    expect(preview.chunks.length).toBeGreaterThan(0)
    expect(preview.fullText).toContain('REQ-001')

    const docQa = (await service.handleRpc(IPC_CHANNELS.ASSISTANT_SEND_STREAM, {
      mode: 'qa',
      scope: 'project',
      projectId: proj.id,
      focusRawFileId: doc01File.id,
      question: '这篇需求规格里待确认的夜间批量任务是什么？',
      useLlm: false
    })) as { assistantMessage: { content: string; citations: Array<{ origin: string }> } }
    expect(docQa.assistantMessage.content).toContain('需求规格PRD_01.md')
    expect(docQa.assistantMessage.citations[0].origin).toContain('需求规格PRD_01.md')

    // Second incremental sync (zero files modified -> must complete in < 3000ms and skip all 55)
    const second = await syncDataSource(service.repos, null, src, { useLlm: false })
    expect(second.skippedUnchanged).toBe(55)
    expect(second.parsedFiles).toBe(0)
    expect(second.durationMs).toBeLessThan(3000)

    // Stage 2: Curate only selected key file(s)
    const curateReport = await curateSelectedFiles(service.repos, null, src, [doc01File.id], {
      useLlm: false
    })
    expect(curateReport.processedFiles).toBe(1)
    expect(curateReport.createdCards).toBeGreaterThanOrEqual(1)
    expect(curateReport.createdCards).toBeLessThanOrEqual(2)

    const activeCards = service.repos.kb.listCards({ projectId: proj.id, status: 'active' })
    const doc01Card = activeCards.find((c) => c.originLabel.includes('需求规格PRD_01.md'))!
    expect(doc01Card).toBeDefined()

    const tpl = service.repos.templates.getTemplate('spec')!
    const createdDeliv = service.repos.deliverables.createDeliverable({
      projectId: proj.id,
      templateId: tpl.id,
      templateVersionId: tpl.currentVersionId,
      title: '快照不可变验证文档',
      mode: 'doc',
      modelUsed: 'test',
      inputs: {},
      content: { sections: [{ title: '项目背景与目标', body: '基于规则 [1]' }] },
      citations: [
        {
          index: 1,
          cardId: doc01Card.id,
          tier: doc01Card.tier,
          title: doc01Card.title,
          content: doc01Card.content,
          origin: doc01Card.originLabel,
          version: doc01Card.versionLabel
        }
      ]
    })

    fs.unlinkSync(path.join(docsDir, '需求规格PRD_01.md'))
    const third = await syncDataSource(service.repos, null, src, { useLlm: false })
    expect(third.removedFiles).toBe(1)
    expect(service.repos.kb.getCard(doc01Card.id)?.status).toBe('source_removed')

    const reloaded = service.repos.deliverables.getDeliverable(createdDeliv.id)!
    expect(reloaded.citations.length).toBe(1)
    expect(reloaded.citations[0].content).toBe(doc01Card.content)
  })

  it('supports confirming 待确认项 cards, converting cards to todos, archiving cards, and batch-rejecting the queue', async () => {
    const dataDir = makeTempDir('zhixu-card-actions-')
    service = new ZhixuCoreService(
      dataDir,
      () => {},
      async (p) => p,
      async (e) => e,
      '0.2.0',
      false
    )

    const proj = service.repos.projects.createProject({ name: '卡片流转测试项目', line: '交付实施' })
    const openCard = service.repos.kb.createCard({
      tier: 'project',
      projectId: proj.id,
      cardType: '待确认项',
      title: '夜间批处理窗口时间',
      content: '需与客户运维确认夜间同步任务是否固定在 02:00 执行。',
      originLabel: '调研纪要.md',
      status: 'active',
      confidence: 90
    })

    // 1. Convert card to todo
    const todo = (await service.handleRpc(IPC_CHANNELS.KB_CARD_TO_TODO, {
      id: openCard.id,
      dueDate: '2026-12-31'
    })) as TodoItem
    expect(todo.projectId).toBe(proj.id)
    expect(todo.title).toContain('夜间批处理窗口时间')

    // 2. Confirm 待确认项 -> 关键决策 with resolution text
    const confirmed = (await service.handleRpc(IPC_CHANNELS.KB_CONFIRM_CARD, {
      id: openCard.id,
      targetType: '关键决策',
      confirmer: '客户运维负责人',
      resolution: '拍板固定在每日 02:00-04:00 执行，超时触发告警。'
    })) as KnowledgeCard
    expect(confirmed.cardType).toBe('关键决策')
    expect(confirmed.versionLabel).toContain('已确认')
    expect(confirmed.content).toContain('客户运维负责人')
    expect(confirmed.content).toContain('02:00-04:00')

    // 3. Archive card removes it from active list
    const archived = (await service.handleRpc(IPC_CHANNELS.KB_ARCHIVE_CARD, {
      id: openCard.id
    })) as KnowledgeCard
    expect(archived.status).toBe('archived')
    expect(service.repos.kb.listCards({ projectId: proj.id, status: 'active' }).length).toBe(0)

    // 4. Batch reject pending queue items
    const q1 = service.repos.kb.createCard({
      tier: 'project',
      projectId: proj.id,
      cardType: '业务规则',
      title: '噪音切片 1',
      content: '原始CSV行数据',
      originLabel: 'data.csv',
      status: 'pending_review',
      confidence: 55
    })
    service.repos.kb.createCard({
      tier: 'project',
      projectId: proj.id,
      cardType: '业务规则',
      title: '噪音切片 2',
      content: '原始CSV行数据 2',
      originLabel: 'data.csv',
      status: 'pending_review',
      confidence: 55
    })
    expect(service.repos.kb.listQueue().length).toBe(2)

    const partial = (await service.handleRpc(IPC_CHANNELS.KB_BATCH_REJECT_QUEUE, {
      ids: [q1.id]
    })) as { rejected: number }
    expect(partial.rejected).toBe(1)
    expect(service.repos.kb.listQueue().length).toBe(1)

    const cleared = (await service.handleRpc(IPC_CHANNELS.KB_BATCH_REJECT_QUEUE, {})) as {
      rejected: number
    }
    expect(cleared.rejected).toBe(1)
    expect(service.repos.kb.listQueue().length).toBe(0)

    // 5. Batch confirm, batch to-todo, and batch archive on active cards
    const b1 = service.repos.kb.createCard({
      tier: 'project',
      projectId: proj.id,
      cardType: '待确认项',
      title: '批量确认项 A',
      content: '规则待确认 A',
      originLabel: 'a.md',
      status: 'active',
      confidence: 88
    })
    const b2 = service.repos.kb.createCard({
      tier: 'project',
      projectId: proj.id,
      cardType: '待确认项',
      title: '批量确认项 B',
      content: '规则待确认 B',
      originLabel: 'b.md',
      status: 'active',
      confidence: 89
    })
    const batchConf = (await service.handleRpc(IPC_CHANNELS.KB_BATCH_CONFIRM_CARDS, {
      ids: [b1.id, b2.id],
      targetType: '业务规则',
      confirmer: '评审会',
      resolution: '批量评审通过'
    })) as { confirmed: number }
    expect(batchConf.confirmed).toBe(2)
    expect(service.repos.kb.getCard(b1.id)?.cardType).toBe('业务规则')
    expect(service.repos.kb.getCard(b2.id)?.content).toContain('批量评审通过')

    const batchTodos = (await service.handleRpc(IPC_CHANNELS.KB_BATCH_CARDS_TO_TODO, {
      ids: [b1.id, b2.id]
    })) as { created: number }
    expect(batchTodos.created).toBe(2)

    const batchArch = (await service.handleRpc(IPC_CHANNELS.KB_BATCH_ARCHIVE_CARDS, {
      ids: [b1.id, b2.id]
    })) as { archived: number }
    expect(batchArch.archived).toBe(2)
    expect(service.repos.kb.listCards({ projectId: proj.id, status: 'active' }).length).toBe(0)
  })

  it('exports real .xlsx with live Excel formulas, .docx, and natively editable ppt-master .pptx with speaker notes', async () => {
    const dataDir = makeTempDir('zhixu-export-data-')
    const outDir = makeTempDir('zhixu-export-out-')

    service = new ZhixuCoreService(
      dataDir,
      () => {},
      async (p) => p,
      async (e) => e,
      '0.2.0',
      false
    )

    const proj = service.repos.projects.createProject({ name: '导出验证项目', line: '售前' })
    const tplEst = service.repos.templates.getTemplate('estimate')!
    const tplSpec = service.repos.templates.getTemplate('spec')!
    const tplBp = service.repos.templates.getTemplate('blueprint')!

    const estDoc = service.repos.deliverables.createDeliverable({
      projectId: proj.id,
      templateId: tplEst.id,
      templateVersionId: tplEst.currentVersionId,
      title: '测试工作量评估表',
      mode: 'table',
      modelUsed: 'test',
      inputs: {},
      citations: [],
      content: {
        tableMeta: { type: 'estimate', riskPct: 15 },
        rows: [
          { name: '核心配置项', kind: '参数配置', pm: 2, dev: 3, qa: 1, price: 2000, note: '标准配置假设' }
        ]
      }
    })

    const specDoc = service.repos.deliverables.createDeliverable({
      projectId: proj.id,
      templateId: tplSpec.id,
      templateVersionId: tplSpec.currentVersionId,
      title: '测试规格说明书',
      mode: 'doc',
      modelUsed: 'test',
      inputs: {},
      citations: [],
      content: {
        sections: [
          { title: '项目背景与目标', body: '验证本地 Word 导出与转 PPT 能力。' },
          { title: '核心业务规则', body: '保持数据一致性与边界隔离。' }
        ]
      }
    })

    const pptDoc = service.repos.deliverables.createDeliverable({
      projectId: proj.id,
      templateId: tplBp.id,
      templateVersionId: tplBp.currentVersionId,
      title: '测试项目蓝图汇报',
      mode: 'ppt',
      modelUsed: 'ppt-master',
      inputs: {},
      citations: [],
      content: {
        pptTheme: 'navy',
        slides: [
          {
            title: '测试项目蓝图汇报',
            layout: 'cover',
            sub: '16:9 原生 DrawingML 导出验证',
            bullets: ['目标一：原生可编辑', '目标二：附带演讲备注'],
            note: '测试演讲者备注内容校验'
          }
        ]
      }
    })

    // 1. Export Workload Estimate .xlsx and verify real Excel formulas
    const estRes = (await service.handleRpc(IPC_CHANNELS.EXPORT_DELIVERABLE, {
      id: estDoc.id,
      format: 'xlsx',
      targetDir: outDir
    })) as { filePath: string }
    expect(fs.existsSync(estRes.filePath)).toBe(true)

    const wb = new ExcelJS.Workbook()
    await wb.xlsx.readFile(estRes.filePath)
    const sheet = wb.worksheets[0]
    const row2DaysCell = sheet.getRow(2).getCell(6).value as { formula?: string; result?: number }
    const row2CostCell = sheet.getRow(2).getCell(8).value as { formula?: string; result?: number }
    expect(row2DaysCell.formula).toBe('SUM(C2:E2)')
    expect(row2CostCell.formula).toBe('F2*G2')

    // 2. Export Word .docx
    const docxRes = (await service.handleRpc(IPC_CHANNELS.EXPORT_DELIVERABLE, {
      id: specDoc.id,
      format: 'docx',
      targetDir: outDir
    })) as { filePath: string }
    expect(fs.existsSync(docxRes.filePath)).toBe(true)
    const docxZip = await JSZip.loadAsync(fs.readFileSync(docxRes.filePath))
    expect(docxZip.file('word/document.xml')).not.toBeNull()

    // 3. Export ppt-master .pptx and verify native DrawingML slides + speaker notes
    const pptxRes = (await service.handleRpc(IPC_CHANNELS.EXPORT_DELIVERABLE, {
      id: pptDoc.id,
      format: 'pptx',
      targetDir: outDir
    })) as { filePath: string }
    expect(fs.existsSync(pptxRes.filePath)).toBe(true)
    const pptxZip = await JSZip.loadAsync(fs.readFileSync(pptxRes.filePath))
    const slide1Xml = await pptxZip.file('ppt/slides/slide1.xml')?.async('string')
    const notes1Xml = await pptxZip.file('ppt/notesSlides/notesSlide1.xml')?.async('string')
    expect(slide1Xml).toContain('测试项目蓝图汇报')
    expect(notes1Xml).toContain('测试演讲者备注内容校验')

    // 4. Sample Template Parsing
    const parsedTpl = (await service.handleRpc(IPC_CHANNELS.TEMPLATE_PARSE_SAMPLE, {
      fileName: '标准测试用例表.xlsx',
      rawText: '用例编号 | 模块 | 关联需求 | 步骤 | 预期结果\nTC-001 | 核心 | REQ-001 | 操作 | 通过'
    })) as { mode: string; sections: Array<{ title: string }> }
    expect(parsedTpl.mode).toBe('table')
    expect(parsedTpl.sections.length).toBe(5)

    // 5. Convert doc deliverable to ppt via ppt-master
    const converted = (await service.handleRpc(IPC_CHANNELS.PPT_CONVERT_FROM_DELIVERABLE, {
      deliverableId: specDoc.id
    })) as Deliverable
    expect(converted.mode).toBe('ppt')
    expect((converted.content.slides || []).length).toBe(3)

    // 6. Verify rich preview payloads for standard formats (.docx, .xlsx, .pptx, .md)
    const docxPrev = await buildDocumentRichPreview(docxRes.filePath)
    expect(docxPrev.kind).toBe('docx')
    if (docxPrev.kind === 'docx') {
      expect(docxPrev.binaryBase64.length).toBeGreaterThan(100)
    }

    const xlsxPrev = await buildDocumentRichPreview(estRes.filePath)
    expect(xlsxPrev.kind).toBe('spreadsheet')
    if (xlsxPrev.kind === 'spreadsheet') {
      expect(xlsxPrev.sheets.length).toBeGreaterThanOrEqual(1)
      expect(xlsxPrev.sheets[0].rows.length).toBeGreaterThanOrEqual(2)
    }

    const pptxPrev = await buildDocumentRichPreview(pptxRes.filePath)
    expect(pptxPrev.kind).toBe('pptx')
    if (pptxPrev.kind === 'pptx') {
      expect(pptxPrev.slides.length).toBeGreaterThanOrEqual(1)
      expect(pptxPrev.slides[0].notes).toContain('测试演讲者备注内容校验')
    }

    const mdPath = path.join(outDir, 'guide.md')
    fs.writeFileSync(mdPath, '# 架构蓝图\n\n| 模块 | 说明 |\n| --- | --- |\n| 补货 | 智能预测 |\n', 'utf-8')
    const mdPrev = await buildDocumentRichPreview(mdPath)
    expect(mdPrev.kind).toBe('markdown')
    if (mdPrev.kind === 'markdown') {
      expect(mdPrev.text).toContain('# 架构蓝图')
    }
  })

  it('decodes GBK/GB18030 Chinese CSV and UTF-16LE TXT files without garbled U+FFFD characters', () => {
    // GBK bytes for "装机验证数据,件号,站点"
    const gbkCsv = Buffer.from([
      0xd7, 0xb0, 0xbb, 0xfa, 0xd1, 0xe9, 0xd6, 0xa4, 0xca, 0xfd, 0xbe, 0xdd, 0x2c,
      0xbc, 0xfe, 0xba, 0xc5, 0x2c, 0xd5, 0xbe, 0xb5, 0xe3
    ])
    const decodedGbk = decodeTextBufferSmart(gbkCsv)
    expect(decodedGbk).toBe('装机验证数据,件号,站点')
    expect(decodedGbk).not.toContain('\uFFFD')

    // UTF-16LE with BOM for "中文需求文档"
    const utf16Bom = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('中文需求文档', 'utf16le')])
    expect(decodeTextBufferSmart(utf16Bom)).toBe('中文需求文档')
  })

  it('generates context-aware prompt suggestions adapted to active page, project data, and recent actions', async () => {
    const dataDir = makeTempDir('zhixu-suggest-')
    service = new ZhixuCoreService(
      dataDir,
      () => {},
      async (p) => p,
      async (e) => e,
      '0.3.0',
      false
    )

    const proj = service.repos.projects.createProject({ name: '航空航材交付项目', line: '交付实施' })
    service.repos.kb.createCard({
      tier: 'project',
      projectId: proj.id,
      cardType: '待确认项',
      title: 'AOG 加急补货审批时效口径',
      content: '需确认 AOG 紧急单是否跳过常规二级审批直接生效。',
      originLabel: '航材调研纪要.docx',
      status: 'active',
      confidence: 92
    })
    const tpl = service.repos.templates.getTemplate('spec')!
    const deliv = service.repos.deliverables.createDeliverable({
      projectId: proj.id,
      templateId: tpl.id,
      templateVersionId: tpl.currentVersionId,
      title: '航材补货规格说明书',
      mode: 'doc',
      modelUsed: 'test',
      inputs: {},
      content: { sections: [{ title: '1. 背景', body: '内容' }] },
      citations: [],
      openItems: [{ id: 'o1', text: '确认夜间批处理窗口', converted: false }]
    })

    // 1. On KB page with pending confirm card + recent curation action
    const kbRes = (await service.handleRpc(IPC_CHANNELS.ASSISTANT_SUGGEST_PROMPTS, {
      activePage: 'kb',
      kbTab: 'cards',
      activeProjectId: proj.id,
      recentActions: [{ ts: new Date().toISOString(), action: '执行核心文档 AI 知识整理提炼' }],
      useLlm: false
    })) as PromptSuggestionResponse
    expect(kbRes.suggestions.length).toBe(4)
    expect(kbRes.suggestions.some((s) => s.prompt.includes('AOG') || s.label.includes('待确认'))).toBe(
      true
    )

    // 2. On Studio page editing a specific deliverable
    const studioRes = (await service.handleRpc(IPC_CHANNELS.ASSISTANT_SUGGEST_PROMPTS, {
      activePage: 'studio',
      activeProjectId: proj.id,
      activeDeliverableId: deliv.id,
      recentActions: [{ ts: new Date().toISOString(), action: '打开交付物工作室：《航材补货规格说明书》' }],
      useLlm: false
    })) as PromptSuggestionResponse
    expect(studioRes.suggestions.length).toBe(4)
    expect(studioRes.contextLabel).toContain('航材补货规格说明书')
    expect(studioRes.suggestions.some((s) => s.prompt.includes('航材补货规格说明书'))).toBe(true)

    // 3. Dynamic Canvas Blueprints assembled by intent (review / draft / compare)
    const reviewCanvas = (await service.handleRpc(IPC_CHANNELS.ASSISTANT_BUILD_CANVAS, {
      prompt: '盘点航空航材交付项目当前的待确认项与风险',
      activePage: 'project',
      activeProjectId: proj.id,
      useLlm: false
    })) as DynamicCanvasSpec
    expect(reviewCanvas.canvasKind).toBe('review')
    expect(reviewCanvas.primaryBlocks.some((b) => b.type === 'metrics')).toBe(true)
    const actBlk = reviewCanvas.primaryBlocks.find((b) => b.type === 'actionList')
    expect(actBlk && actBlk.type === 'actionList' && actBlk.items.some((i) => i.actionKind === 'confirmCard')).toBe(
      true
    )

    const draftCanvas = (await service.handleRpc(IPC_CHANNELS.ASSISTANT_BUILD_CANVAS, {
      prompt: '帮我起草航空航材交付项目的详细设计文档',
      activePage: 'deliverables',
      activeProjectId: proj.id,
      useLlm: false
    })) as DynamicCanvasSpec
    expect(draftCanvas.canvasKind).toBe('draft')
    expect(draftCanvas.primaryBlocks.some((b) => b.type === 'clarify')).toBe(true)
    expect(draftCanvas.secondaryBlocks.some((b) => b.type === 'outline')).toBe(true)
    expect(draftCanvas.secondaryBlocks.some((b) => b.type === 'evidence')).toBe(true)

    const compareCanvas = (await service.handleRpc(IPC_CHANNELS.ASSISTANT_BUILD_CANVAS, {
      prompt: '对比当前方案与旧规则的差异',
      activePage: 'kb',
      activeProjectId: proj.id,
      useLlm: false
    })) as DynamicCanvasSpec
    expect(compareCanvas.canvasKind).toBe('compare')
    expect(compareCanvas.primaryBlocks.some((b) => b.type === 'comparison')).toBe(true)

    // 4. Batch page operation commands via assistant (clearly tagged as non-agent LLM batch execution)
    service.repos.kb.createCard({
      tier: 'project',
      projectId: proj.id,
      cardType: '业务规则',
      title: '乱码\uFFFD数据',
      content: '原始CSV行\uFFFD',
      originLabel: '装机验证数据.csv',
      status: 'active',
      confidence: 60
    })
    service.repos.kb.createCard({
      tier: 'project',
      projectId: proj.id,
      cardType: '业务规则',
      title: '队列测试项',
      content: '待复核',
      originLabel: 'test.csv',
      status: 'pending_review',
      confidence: 65
    })

    const archiveRes = (await service.handleRpc(IPC_CHANNELS.ASSISTANT_SEND_STREAM, {
      mode: 'qa',
      scope: 'project',
      projectId: proj.id,
      question: '帮我批量归档所有乱码卡片',
      useLlm: false
    })) as { assistantMessage: { content: string } }
    expect(archiveRes.assistantMessage.content).toContain('[[LLM_NON_AGENT:batch:')
    expect(archiveRes.assistantMessage.content).toContain('1')

    const todoRes = (await service.handleRpc(IPC_CHANNELS.ASSISTANT_SEND_STREAM, {
      mode: 'qa',
      scope: 'project',
      projectId: proj.id,
      question: '把所有待确认项全部转为待办',
      useLlm: false
    })) as { assistantMessage: { content: string } }
    expect(todoRes.assistantMessage.content).toContain('[[LLM_NON_AGENT:batch:')
    expect(service.repos.plan.listTodos({ projectId: proj.id }).length).toBeGreaterThanOrEqual(1)

    const clearQueueRes = (await service.handleRpc(IPC_CHANNELS.ASSISTANT_SEND_STREAM, {
      mode: 'qa',
      scope: 'project',
      projectId: proj.id,
      question: '清空全部提炼队列',
      useLlm: false
    })) as { assistantMessage: { content: string } }
    expect(clearQueueRes.assistantMessage.content).toContain('[[LLM_NON_AGENT:batch:')
    expect(service.repos.kb.listQueue().length).toBe(0)

    // 4b. Negation filter on versionLabel ("把所有不是冲突裁决生效的都归档")
    const keepCard = service.repos.kb.createCard({
      tier: 'project',
      projectId: proj.id,
      cardType: '接口与数据',
      title: '库存查询快照字段口径',
      content: '已通过冲突裁决生效',
      originLabel: '库存查询-0612备份.xlsx',
      versionLabel: '冲突裁决生效',
      status: 'active',
      confidence: 95
    })
    const dropCard = service.repos.kb.createCard({
      tier: 'project',
      projectId: proj.id,
      cardType: '业务规则',
      title: '临时运行记录规则',
      content: '普通自动采纳记录',
      originLabel: '0424运行记录.xlsx',
      versionLabel: '自动采纳',
      status: 'active',
      confidence: 88
    })
    const negRes = (await service.handleRpc(IPC_CHANNELS.ASSISTANT_SEND_STREAM, {
      mode: 'qa',
      scope: 'project',
      projectId: proj.id,
      activePage: 'project',
      question: '把所有不是冲突裁决生效的都归档',
      useLlm: false
    })) as { assistantMessage: { content: string } }
    expect(negRes.assistantMessage.content).toContain('[[LLM_NON_AGENT:batch:')
    expect(service.repos.kb.getCard(keepCard.id)?.status).toBe('active')
    expect(service.repos.kb.getCard(dropCard.id)?.status).toBe('archived')

    // 5. Out-of-scope general question carries explicit non-agent general LLM marker
    const generalRes = (await service.handleRpc(IPC_CHANNELS.ASSISTANT_SEND_STREAM, {
      mode: 'qa',
      scope: 'project',
      projectId: proj.id,
      question: '请解释一下什么是布隆过滤器以及它的时间复杂度',
      useLlm: false
    })) as { assistantMessage: { content: string } }
    expect(generalRes.assistantMessage.content).toContain('[[LLM_NON_AGENT:general:')
  })

  it('supports multiple assistant sessions with creation, isolation, auto-naming, context snapshot, and deletion', async () => {
    const dataDir = makeTempDir('zhixu-sessions-')
    service = new ZhixuCoreService(
      dataDir,
      () => {},
      async (p) => p,
      async (e) => e,
      '0.3.0',
      false
    )
    const boot = (await service.handleRpc(IPC_CHANNELS.APP_GET_BOOTSTRAP, {})) as {
      assistantSessions: Array<{ id: string; title: string; messageCount: number }>
    }
    expect(boot.assistantSessions.length).toBeGreaterThanOrEqual(1)

    const s1 = (await service.handleRpc(IPC_CHANNELS.ASSISTANT_CREATE_SESSION, {
      mode: 'qa',
      scope: 'all',
      contextPage: 'plan'
    })) as { id: string; title: string; contextPage: string | null }
    const s2 = (await service.handleRpc(IPC_CHANNELS.ASSISTANT_CREATE_SESSION, {
      mode: 'debug',
      scope: 'project',
      contextPage: 'kb',
      contextKbTab: 'review'
    })) as { id: string; title: string; contextPage: string | null; contextKbTab: string | null }

    expect(s1.id).not.toBe(s2.id)
    expect(s1.contextPage).toBe('plan')
    expect(s2.contextKbTab).toBe('review')

    // Send messages to s1 and s2 separately
    await service.handleRpc(IPC_CHANNELS.ASSISTANT_SEND_STREAM, {
      sessionId: s1.id,
      mode: 'qa',
      scope: 'all',
      activePage: 'plan',
      question: '梳理本周项目计划与延期风险',
      useLlm: false
    })
    await service.handleRpc(IPC_CHANNELS.ASSISTANT_SEND_STREAM, {
      sessionId: s2.id,
      mode: 'debug',
      scope: 'all',
      activePage: 'kb',
      kbTab: 'review',
      question: '排查冲突裁决后的规则生效异常',
      useLlm: false
    })

    const sessions = (await service.handleRpc(IPC_CHANNELS.ASSISTANT_LIST_SESSIONS, {})) as Array<{
      id: string
      title: string
      messageCount: number
      contextPage: string | null
      contextKbTab: string | null
    }>
    const updatedS1 = sessions.find((s) => s.id === s1.id)
    const updatedS2 = sessions.find((s) => s.id === s2.id)
    expect(updatedS1?.title).toContain('梳理本周项目计划')
    expect(updatedS1?.messageCount).toBe(2)
    expect(updatedS2?.title).toContain('排查冲突裁决')
    expect(updatedS2?.messageCount).toBe(2)

    // Message isolation per session
    const s1Msgs = (await service.handleRpc(IPC_CHANNELS.ASSISTANT_LIST_MESSAGES, {
      sessionId: s1.id
    })) as Array<{ sessionId: string }>
    const s2Msgs = (await service.handleRpc(IPC_CHANNELS.ASSISTANT_LIST_MESSAGES, {
      sessionId: s2.id
    })) as Array<{ sessionId: string }>
    expect(s1Msgs.length).toBe(2)
    expect(s2Msgs.length).toBe(2)
    expect(s1Msgs.every((m) => m.sessionId === s1.id)).toBe(true)
    expect(s2Msgs.every((m) => m.sessionId === s2.id)).toBe(true)

    // Clearing s1 does not affect s2
    await service.handleRpc(IPC_CHANNELS.ASSISTANT_CLEAR_HISTORY, { sessionId: s1.id })
    const afterClearS1 = (await service.handleRpc(IPC_CHANNELS.ASSISTANT_LIST_MESSAGES, {
      sessionId: s1.id
    })) as unknown[]
    const afterClearS2 = (await service.handleRpc(IPC_CHANNELS.ASSISTANT_LIST_MESSAGES, {
      sessionId: s2.id
    })) as unknown[]
    expect(afterClearS1.length).toBe(0)
    expect(afterClearS2.length).toBe(2)

    // Delete s1
    await service.handleRpc(IPC_CHANNELS.ASSISTANT_DELETE_SESSION, { id: s1.id })
    const afterDel = (await service.handleRpc(IPC_CHANNELS.ASSISTANT_LIST_SESSIONS, {})) as Array<{
      id: string
    }>
    expect(afterDel.some((s) => s.id === s1.id)).toBe(false)
    expect(afterDel.some((s) => s.id === s2.id)).toBe(true)
  })
})
