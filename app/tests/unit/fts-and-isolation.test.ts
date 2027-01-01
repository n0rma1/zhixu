import { afterEach, describe, expect, it } from 'vitest'
import { openDatabase, type ZhixuDbContext } from '../../src/worker/db/connection'
import { tokenizeCjkForFts } from '../../src/worker/db/fts'
import { createRepositories, ensureBaseDefaults } from '../../src/worker/db/seed'
import { buildPromotePreview, confirmPromoteCard } from '../../src/worker/ingestion/promote'

let ctx: ZhixuDbContext | null = null

afterEach(() => {
  ctx?.close()
  ctx = null
})

describe('CJK FTS5 + Strict 3-Tier Knowledge Isolation & Desensitized Promotion', () => {
  it('boots completely clean with zero prototype sample projects or cards', () => {
    ctx = openDatabase('/tmp/zhixu-test-clean', true)
    const repos = createRepositories(ctx.db, '/tmp/zhixu-test-clean')
    ensureBaseDefaults(repos, '/tmp/zhixu-test-clean')

    expect(repos.projects.listProjects(true)).toHaveLength(0)
    expect(repos.kb.listCards({ status: 'active' })).toHaveLength(0)
    expect(repos.deliverables.listDeliverables()).toHaveLength(0)
    expect(repos.templates.listTemplates().length).toBe(16)
    expect(repos.settings.listProviders().map(p => p.type).sort()).toEqual(['ccr', 'codex', 'ollama'])
    expect(repos.settings.getTaskRoutes().find(t => t.taskType === 'template')?.providerId).toBe('ccr')
  })

  it('tokenizes Chinese phrases into bigrams for accurate FTS5 matching', () => {
    const tokens = tokenizeCjkForFts('安全库存配置 policy_engine')
    expect(tokens).toContain('安全')
    expect(tokens).toContain('库存')
    expect(tokens).toContain('policy_engine')
  })

  it('strictly isolates Project A cards from Project B searches (Redline R2)', () => {
    ctx = openDatabase('/tmp/zhixu-test-mem', true)
    const repos = createRepositories(ctx.db, '/tmp/zhixu-test-mem')
    ensureBaseDefaults(repos, '/tmp/zhixu-test-mem')

    const prod = repos.projects.createProduct({ name: '测试产品线A' })
    const p1 = repos.projects.createProject({ name: '项目Alpha', line: '交付实施', productId: prod.id })
    const p2 = repos.projects.createProject({ name: '项目Beta', line: '售前', productId: prod.id })

    const kA = repos.kb.createCard({
      tier: 'project',
      projectId: p1.id,
      cardType: '业务规则',
      status: 'active',
      title: 'Alpha专属审批边界规则',
      content: '仅适用于项目Alpha的多级审批触发阈值与回滚策略。',
      originLabel: 'alpha_spec.docx · §2.1'
    })
    const kB = repos.kb.createCard({
      tier: 'project',
      projectId: p2.id,
      cardType: '关键决策',
      status: 'active',
      title: 'Beta专属招标核心要求',
      content: '仅适用于项目Beta的供应商比价评审规则。',
      originLabel: 'beta_rfp.pdf · P5'
    })

    const p1Cards = repos.kb.listCardsForScope({ scope: 'project', projectId: p1.id, productId: prod.id })
    const p2Cards = repos.kb.listCardsForScope({ scope: 'project', projectId: p2.id, productId: prod.id })

    expect(p1Cards.some((c) => c.id === kA.id)).toBe(true)
    expect(p1Cards.some((c) => c.id === kB.id)).toBe(false)
    expect(p2Cards.some((c) => c.id === kB.id)).toBe(true)
    expect(p2Cards.some((c) => c.id === kA.id)).toBe(false)

    // FTS5 scoped search for Alpha's exclusive keyword from Beta MUST NOT return Alpha's card
    const crossSearch = repos.kb.searchCardsScoped({
      query: '审批边界',
      scope: 'project',
      projectId: p2.id,
      productId: prod.id
    })
    expect(crossSearch.every((h) => h.card.projectId !== p1.id)).toBe(true)
  })

  it('promotes a project card to personal tier only after desensitization preview & confirmation', () => {
    ctx = openDatabase('/tmp/zhixu-test-mem', true)
    const repos = createRepositories(ctx.db, '/tmp/zhixu-test-mem')
    ensureBaseDefaults(repos, '/tmp/zhixu-test-mem')

    const p1 = repos.projects.createProject({
      name: '测试客户甲 · 交付',
      line: '交付实施',
      profile: { client: '测试客户甲' }
    })
    const p2 = repos.projects.createProject({ name: '测试客户乙 · 售前', line: '售前' })

    const card = repos.kb.createCard({
      tier: 'project',
      projectId: p1.id,
      cardType: '案例经验',
      status: 'active',
      title: '测试客户甲接口联调经验',
      content: '测试客户甲的王总监（13800138000）确认接口联调需预留两轮回归。',
      originLabel: 'meeting.md · L12'
    })

    const preview = buildPromotePreview(repos, card.id)
    expect(preview.entities.length).toBeGreaterThan(0)
    expect(preview.previewContent).not.toContain('测试客户甲')
    expect(preview.previewContent).not.toContain('王总监')
    expect(preview.previewContent).not.toContain('13800138000')

    const promoted = confirmPromoteCard(repos, {
      sourceCardId: card.id,
      title: preview.previewTitle,
      content: preview.previewContent
    })

    expect(promoted.tier).toBe('personal')
    expect(promoted.projectId).toBeNull()

    const p2Visible = repos.kb.listCardsForScope({ scope: 'project', projectId: p2.id })
    expect(p2Visible.some((c) => c.id === promoted.id)).toBe(true)
  })

  it('resolves knowledge conflicts via replace without silent overwrites', () => {
    ctx = openDatabase('/tmp/zhixu-test-mem', true)
    const repos = createRepositories(ctx.db, '/tmp/zhixu-test-mem')
    ensureBaseDefaults(repos, '/tmp/zhixu-test-mem')

    const p1 = repos.projects.createProject({ name: '冲突测试项目', line: '交付实施' })
    const oldCard = repos.kb.createCard({
      tier: 'project',
      projectId: p1.id,
      cardType: '业务规则',
      status: 'active',
      title: '旧口径规则',
      content: '旧版本参数仅支持 3 项。',
      originLabel: 'v1.docx'
    })
    const newCard = repos.kb.createCard({
      tier: 'project',
      projectId: p1.id,
      cardType: '业务规则',
      status: 'pending_review',
      title: '新口径规则',
      content: '新版本参数扩展至 4 项。',
      originLabel: 'v2.docx'
    })
    const cf = repos.kb.createConflict({
      tier: 'project',
      projectId: p1.id,
      businessObject: '计算参数',
      oldCardId: oldCard.id,
      newCardId: newCard.id,
      aiAdvice: '请核对新旧差异'
    })

    const resolved = repos.kb.resolveConflict(cf.id, 'replace', '按新版口径执行')
    expect(resolved.status).toBe('resolved_replace')
    expect(repos.kb.getCard(oldCard.id)?.status).toBe('archived')
    expect(repos.kb.getCard(newCard.id)?.status).toBe('active')
  })
})
