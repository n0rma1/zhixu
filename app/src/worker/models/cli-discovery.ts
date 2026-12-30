import fs from 'fs'
import os from 'os'
import path from 'path'

/**
 * Builds an enriched PATH so Electron GUI apps on macOS/Windows can find
 * user-installed CLIs (Homebrew, nvm, volta, npm-global, ~/.local/bin, etc.).
 */
export function getEnrichedEnv(): NodeJS.ProcessEnv {
  const home = os.homedir()
  const sep = process.platform === 'win32' ? ';' : ':'
  const currentPath = process.env.PATH || ''
  const extraDirs: string[] =
    process.platform === 'win32'
      ? [
          path.join(process.env.APPDATA || '', 'npm'),
          path.join(home, '.local', 'bin'),
          path.join(home, '.volta', 'bin')
        ]
      : [
          '/opt/homebrew/bin',
          '/opt/homebrew/sbin',
          '/usr/local/bin',
          path.join(home, '.local', 'bin'),
          path.join(home, '.npm-global', 'bin'),
          path.join(home, '.volta', 'bin'),
          path.join(home, '.bun', 'bin'),
          path.join(home, '.pnpm-global', 'bin')
        ]

  // Include active nvm node bin directories on macOS/Linux
  if (process.platform !== 'win32') {
    const nvmDir = path.join(home, '.nvm', 'versions', 'node')
    if (fs.existsSync(nvmDir)) {
      try {
        const versions = fs.readdirSync(nvmDir).sort().reverse()
        for (const v of versions.slice(0, 3)) {
          extraDirs.push(path.join(nvmDir, v, 'bin'))
        }
      } catch {
        // ignore
      }
    }
  }

  const merged = Array.from(
    new Set([...currentPath.split(sep).filter(Boolean), ...extraDirs.filter(Boolean)])
  ).join(sep)

  const env: NodeJS.ProcessEnv = { ...process.env, PATH: merged }
  // Prevent nested Claude Code session guard from blocking non-interactive CLI calls
  delete env.CLAUDECODE
  return env
}

function isExecutableFile(filePath: string): boolean {
  try {
    const stat = fs.statSync(filePath)
    if (!stat.isFile()) return false
    if (process.platform === 'win32') return true
    fs.accessSync(filePath, fs.constants.X_OK)
    return true
  } catch {
    return false
  }
}

export function findExecutableInEnvPath(cmdNames: string[]): string | null {
  const env = getEnrichedEnv()
  const sep = process.platform === 'win32' ? ';' : ':'
  const dirs = (env.PATH || '').split(sep).filter(Boolean)
  for (const name of cmdNames) {
    for (const dir of dirs) {
      const full = path.join(dir, name)
      if (isExecutableFile(full)) return full
    }
  }
  return null
}

function findInVsCodeExtensions(prefix: string, relativeSubpaths: string[]): string | null {
  const extRoot = path.join(os.homedir(), '.vscode', 'extensions')
  if (!fs.existsSync(extRoot)) return null
  try {
    const dirs = fs
      .readdirSync(extRoot)
      .filter((d) => d.startsWith(prefix))
      .sort()
      .reverse()
    for (const dir of dirs) {
      for (const rel of relativeSubpaths) {
        const candidate = path.join(extRoot, dir, rel)
        if (isExecutableFile(candidate)) return candidate
      }
    }
  } catch {
    // ignore
  }
  return null
}

/**
 * Discovers local Codex CLI binary across PATH, npm/nvm, official macOS ChatGPT/Codex apps,
 * VS Code extensions, and Windows install locations.
 */
export function discoverCodexBinary(configuredPath?: string): string | null {
  const trimmed = configuredPath?.trim()
  if (trimmed) {
    if (trimmed.includes(path.sep) || trimmed.includes('/')) {
      if (isExecutableFile(trimmed)) return trimmed
    } else {
      const inPath = findExecutableInEnvPath(
        process.platform === 'win32' ? [`${trimmed}.cmd`, `${trimmed}.exe`, trimmed] : [trimmed]
      )
      if (inPath) return inPath
    }
  }

  // 1. Check enriched PATH
  const pathHit = findExecutableInEnvPath(
    process.platform === 'win32' ? ['codex.cmd', 'codex.exe', 'codex'] : ['codex']
  )
  if (pathHit) return pathHit

  const home = os.homedir()
  const platformCandidates: string[] =
    process.platform === 'darwin'
      ? [
          '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex',
          path.join(
            home,
            'Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex'
          ),
          '/Applications/Codex.app/Contents/Resources/codex',
          path.join(home, 'Applications/Codex.app/Contents/Resources/codex')
        ]
      : process.platform === 'win32'
        ? [
            path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Codex', 'codex.exe'),
            path.join(process.env.APPDATA || '', 'npm', 'codex.cmd')
          ]
        : []

  for (const c of platformCandidates) {
    if (c && isExecutableFile(c)) return c
  }

  // 2. Check VS Code extension bundled codex
  const vsHit = findInVsCodeExtensions('openai.chatgpt-', [
    'bin/macos-aarch64/codex',
    'bin/macos-x86_64/codex',
    'bin/windows-x86_64/codex.exe',
    'bin/linux-x86_64/codex'
  ])
  if (vsHit) return vsHit

  return null
}

export interface DiscoveredClaudeCli {
  kind: 'ccr' | 'claude'
  binPath: string
}

/**
 * Discovers local CCR CLI (`ccr`) or Claude Code CLI (`claude` / `claude-haha` / VS Code native binary).
 */
export function discoverCcrOrClaudeCli(configuredCmd?: string): DiscoveredClaudeCli | null {
  const customFirst = configuredCmd?.trim().split(/\s+/)[0]
  if (customFirst && customFirst !== 'ccr') {
    if (isExecutableFile(customFirst)) {
      return { kind: customFirst.includes('ccr') ? 'ccr' : 'claude', binPath: customFirst }
    }
  }

  const ccrBin = findExecutableInEnvPath(
    process.platform === 'win32' ? ['ccr.cmd', 'ccr.exe', 'ccr'] : ['ccr']
  )
  if (ccrBin) return { kind: 'ccr', binPath: ccrBin }

  const claudeBin = findExecutableInEnvPath(
    process.platform === 'win32'
      ? ['claude.cmd', 'claude.exe', 'claude']
      : ['claude', 'claude-haha']
  )
  if (claudeBin) return { kind: 'claude', binPath: claudeBin }

  const vsClaude = findInVsCodeExtensions('anthropic.claude-code-', [
    'resources/native-binary/claude',
    'resources/native-binary/claude.exe'
  ])
  if (vsClaude) return { kind: 'claude', binPath: vsClaude }

  return null
}

/**
 * Reads optional ~/.claude-code-router/config.json to detect a user-configured CCR port.
 */
export function detectCcrConfigPort(): number | null {
  try {
    const cfgPath = path.join(os.homedir(), '.claude-code-router', 'config.json')
    if (!fs.existsSync(cfgPath)) return null
    const data = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { PORT?: number; port?: number }
    const port = Number(data.PORT ?? data.port)
    return Number.isFinite(port) && port > 0 ? port : null
  } catch {
    return null
  }
}
