import { describe, expect, it } from 'vitest'
import { BUILTIN_TEMPLATES } from '../../src/shared/constants/templates'
import type { ModelProvider, Template } from '../../src/shared/types/domain'
import { runDeterministicQaCheck } from '../../src/worker/generation/qa-checker'
import { CodexProviderAdapter } from '../../src/worker/models/providers/codex'

function makeTemplate(code: string): Template {
  const def = BUILTIN_TEMPLATES.find((t) => t.code === code)!
  return {
    id: `tpl_${code}`,
    code: def.code,
    name: def.name,
    groupLine: def.groupLine,
    mode: def.mode,
    isBuiltin: true,
    currentVersionId: 'v1',
    versionNum: 1,
    description: def.description,
    sections: def.sections,
    fields: def.fields,
    rulesText: def.rulesText,
    sampleText: def.sampleText,
    formatConfig: def.formatConfig,
    checks: def.checks,
    masterFilePath: null,
    createdAt: '',
    updatedAt: ''
  }
}

describe('Deterministic QA Checker & Codex Security Guard', () => {
  it('flags out-of-bounds citation numbers, missing sections, and cross-project client leaks', () => {
    const tpl = makeTemplate('spec')
    const { qaResult, openItems } = runDeterministicQaCheck({
      mode: 'doc',
      template: tpl,
      content: {
        sections: [
          {
            title: '项目背景与目标',
            body: '引用了不存在的编号 [9] 并意外提到了宏远制造，还有【待确认：补货点重算时机】。'
          }
        ]
      },
      citations: [
        {
          index: 1,
          cardId: 'k1',
          tier: 'project',
          title: '规则',
          content: '内容',
          origin: 'a.docx',
          version: 'V1'
        }
      ],
      otherProjectClients: ['宏远制造']
    })

    expect(qaResult.score).toBeLessThan(60)
    expect(qaResult.items.some((i) => !i.ok && i.text.includes('越界引用编号'))).toBe(true)
    expect(qaResult.items.some((i) => !i.ok && i.text.includes('跨项目敏感词预警'))).toBe(true)
    expect(qaResult.items.some((i) => !i.ok && i.text.includes('缺少必填章节'))).toBe(true)
    expect(openItems.some((o) => o.text.includes('补货点重算时机'))).toBe(true)
  })

  it('always enforces --sandbox read-only on Codex CLI even if config contains unsafe flags', () => {
    const prov: ModelProvider = {
      id: 'codex',
      name: 'Codex',
      type: 'codex',
      config: {
        binPath: 'codex',
        args: 'exec --full-auto --sandbox danger-full-access --dangerously-bypass-approvals-and-sandbox -'
      },
      hasApiKey: false,
      isDefault: false,
      maskEnabled: false,
      status: 'ready',
      createdAt: '',
      updatedAt: ''
    }
    const adapter = new CodexProviderAdapter(prov)
    const args = adapter.buildSafeArgs()

    expect(args).toContain('--sandbox')
    expect(args).toContain('read-only')
    expect(args).toContain('--skip-git-repo-check')
    expect(args).not.toContain('danger-full-access')
    expect(args).not.toContain('--full-auto')
    expect(args).not.toContain('--dangerously-bypass-approvals-and-sandbox')
  })
})
