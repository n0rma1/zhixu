import ignore from 'ignore'
import { isArchiveFolder } from '../../shared/archive-folders'
import { DEFAULT_EXCLUDE_RULES, LEGACY_EXCLUDE_RULES } from '../../shared/source-exclusions'

function patterns(text: string) {
  return text.split(/[,，\r\n]+/).map(rule => rule.trim()).filter(Boolean)
}

// A custom list keeps the original scanner's basic exclusions. New exclusions
// are editable defaults, never silently appended to an existing custom list.
export function buildIgnoreFilter(excludeRules = DEFAULT_EXCLUDE_RULES, skipArchived = false) {
  const filter = ignore()
  if (!excludeRules.startsWith(LEGACY_EXCLUDE_RULES)) filter.add(patterns(LEGACY_EXCLUDE_RULES))
  filter.add(patterns(excludeRules))
  // Only segments followed by a slash are directories. Never classify an
  // identically named file (or the explicitly mounted root) as an archive.
  function reason(relativePath: string) {
    if (filter.ignores(relativePath)) return 'rule'
    if (skipArchived && relativePath.split('/').slice(0, -1).some(isArchiveFolder)) return 'archive'
  }
  return { reason, ignores: (relativePath: string) => Boolean(reason(relativePath)) }
}
