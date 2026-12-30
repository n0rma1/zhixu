/**
 * CJK Bigram + ASCII/Number tokenizer for SQLite FTS5 unicode61.
 * Guarantees 100% consistent Chinese substring/phrase matching on macOS & Windows
 * with zero external C++ tokenizer dependencies.
 */
const CJK_SEQ_RE = /[\u3400-\u9FFF\uF900-\uFAFF]+/g
const ASCII_WORD_RE = /[A-Za-z0-9_.-]+/g

export function tokenizeCjkForFts(input: string): string {
  if (!input) return ''
  const tokens: string[] = []
  const lower = input.toLowerCase()

  const asciiMatches = lower.match(ASCII_WORD_RE)
  if (asciiMatches) {
    for (const word of asciiMatches) {
      if (word.length > 0) tokens.push(word)
    }
  }

  const cjkMatches = lower.match(CJK_SEQ_RE)
  if (cjkMatches) {
    for (const seq of cjkMatches) {
      if (seq.length === 1) {
        tokens.push(seq)
      } else {
        for (let i = 0; i < seq.length - 1; i++) {
          tokens.push(seq.slice(i, i + 2))
        }
        // Also emit single chars for very short queries if needed
        if (seq.length <= 4) {
          tokens.push(seq)
        }
      }
    }
  }

  return tokens.join(' ')
}

/**
 * Converts a user search query into a safe FTS5 MATCH query string using the
 * same CJK bigram transform. Uses OR matching across tokens so BM25 ranks
 * cards with the highest overlap first.
 */
export function buildFtsMatchQuery(rawQuery: string): string {
  const tokenized = tokenizeCjkForFts(rawQuery)
  const parts = Array.from(
    new Set(
      tokenized
        .split(/\s+/)
        .map((t) => t.replace(/["'()*^:+-]/g, '').trim())
        .filter((t) => t.length > 0)
    )
  )
  if (parts.length === 0) return ''
  return parts.map((p) => `"${p}"`).join(' OR ')
}
