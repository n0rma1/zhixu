import type { KnowledgeCard } from './types/domain'

type Rule = Pick<KnowledgeCard, 'content' | 'applicableCondition'>

// Preserve case, signs, decimal points, unit names and word boundaries in codes.
function normalize(sentence: string) {
  return sentence.replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0))
    .replace(/，/g, ',').replace(/：/g, ':').replace(/％/g, '%')
    .replace(/(?<=\d),(?=\d{3}(?:\D|$))/g, '')
    .replace(/\s+/g, ' ').trim()
    .replace(/(?<=[\u3400-\u9fff,:]) | (?=[\u3400-\u9fff,:])/g, '')
}

function statements(text: string) {
  const lines = text.split(/[。；;！？\n]/).map((s) => s.trim()).filter(Boolean)
  return new Map(lines.map((line) => [normalize(line), line]))
}

function condition(rule: Rule) {
  return normalize(rule.applicableCondition || '')
}

export function knowledgeKey(rule: Rule) {
  const content = rule.content.trim().replace(/[。；;]+$/g, '').replace(/[；;]/g, '。')
  return JSON.stringify([condition(rule), normalize(content)])
}

function action(sentence: string) {
  const verb = sentence.match(/不再支持|不支持|不允许|不可|不能|不得|禁止|允许|支持|必须|需要|无需|取消|启用|禁用/)
  if (!verb) return null
  const subject = sentence.replace(verb[0], '').replace(/[,:]/g, '')
  const negative = /^(不|禁止|无需|取消|禁用)/.test(verb[0])
  // Optional is not the opposite of allowed.
  if (verb[0] === '无需') return { subject, negative, optional: true, required: false }
  return { subject, negative, optional: false, required: /必须|需要/.test(verb[0]) }
}

const amount = /[-+]?\d+(?:\.\d+)?(?=元|万|亿|天|日|小时|分钟|秒|周|月|年|次|件|个|单|箱|套|台|包|吨|千克|公斤|米|%|$|[,，])/g
function template(s: string) {
  return s.replace(/调整为|改为|设为|变为|[:=]/g, '为').replace(amount, '#').replace(/为#/g, '#')
}

export function conflictEvidence(oldText: string, newText: string): string | null {
  const oldLines = statements(oldText)
  const newLines = statements(newText)
  for (const [b, next] of newLines) {
    if (oldLines.has(b)) continue
    for (const [a, previous] of oldLines) {
      if (newLines.has(a)) continue
      const left = action(a)
      const right = action(b)
      const opposite = left && right && left.subject.length >= 2 &&
        left.subject === right.subject && left.negative !== right.negative &&
        (!left.optional || right.required) && (!right.optional || left.required)
      const threshold = /阈值|额度|上限|下限|时限|至少|最多|不少于|超过|低于|不得|必须|仅|审批|周期|频率|安全库存|保质期|有效期|提前期/.test(a) &&
        template(a) === template(b) && a.match(amount)?.join() !== b.match(amount)?.join()
      if (opposite || threshold) {
        const reason = opposite ? '同一操作的要求可能相反' : '同一规则的数值可能有变'
        return `${reason}。旧版写的是「${previous}」，候选新版写的是「${next}」。请核对生效时间和适用范围。`
      }
    }
  }
  return null
}

// Callers supply one knowledge scope. An exact duplicate takes precedence over a
// conflict with a third card (e.g. a previous pending candidate or coexistence).
export function compareKnowledge<T extends Rule & { status: string }>(cards: T[], candidate: Rule) {
  const key = knowledgeKey(candidate)
  const duplicate = cards.find((c) => knowledgeKey(c) === key)
  if (duplicate) return { kind: 'duplicate' as const, card: duplicate }
  for (const card of cards) {
    if (card.status !== 'active' || condition(card) !== condition(candidate)) continue
    const evidence = conflictEvidence(card.content, candidate.content)
    if (evidence) return { kind: 'conflict' as const, card, evidence }
  }
  return { kind: 'new' as const }
}
