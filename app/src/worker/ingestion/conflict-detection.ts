// A common client name or document prefix is not evidence of a rule change.
function statements(text: string) {
  const lines = text.split(/[。；;！？\n]/).map((s) => s.trim()).filter(Boolean)
  return new Map(lines.map((line) => [normalize(line), line]))
}

function normalize(sentence: string) {
  return sentence.toLowerCase().replace(/\s+|(?<=\d),(?=\d{3}(?:\D|$))/g, '')
}

function rule(sentence: string) {
  const action = sentence.match(/不再支持|不支持|不允许|不得|禁止|允许|支持|必须|需要|无需|取消|启用|禁用/)
  if (!action) return null
  const subject = sentence.replace(action[0], '').replace(/[，,：:]/g, '')
  const negative = /^(不|禁止|无需|取消|禁用)/.test(action[0])
  return { subject, negative }
}

export function conflictEvidence(oldText: string, newText: string): string | null {
  const oldLines = statements(oldText)
  const newLines = statements(newText)
  const numbers = /\d+(?:\.\d+)?/g
  const template = (s: string) => s.replace(/调整为|改为|设为|变为/g, '为').replace(numbers, '#')
  for (const [b, next] of newLines) {
    if (oldLines.has(b)) continue
    for (const [a, previous] of oldLines) {
      if (newLines.has(a)) continue
      const left = rule(a)
      const right = rule(b)
      const opposite = left && right && left.subject.length >= 3 &&
        left.subject === right.subject && left.negative !== right.negative
      const threshold = /阈值|额度|上限|下限|时限|至少|最多|不少于|超过|低于|不得|必须|仅|审批|周期|频率/.test(a) &&
        template(a) === template(b) && a.match(numbers)?.join() !== b.match(numbers)?.join()
      if (opposite || threshold) {
        const reason = opposite ? '同一操作的要求可能相反' : '同一规则的数值可能有变'
        return `${reason}。旧版写的是「${previous}」，候选新版写的是「${next}」。请核对生效时间和适用范围。`
      }
    }
  }
  return null
}
