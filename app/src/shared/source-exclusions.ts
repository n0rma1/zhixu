// Keep the original spelling for the exact-match migration of existing mounts.
export const LEGACY_EXCLUDE_RULES = 'node_modules/, .git/, ~$*, .DS_Store, dist/, build/'

export const DEFAULT_EXCLUDE_RULES = [
  LEGACY_EXCLUDE_RULES,
  '_tmp', '_tmp_*', '_tmp-*', '_tmp.*', '.tmp/',
  '.claude/', '.codex/', '.agent/', '.agents/', '.cursor/', '.gemini/', '.windsurf/',
  'CLAUDE.md', 'CLAUDE.local.md', '.claude.json', 'AGENTS.md', 'AGENTS.override.md',
  'GEMINI.md', '.cursorrules', '.windsurfrules', '**/.github/copilot-instructions.md'
].join(', ')
