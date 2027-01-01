const { spawnSync } = require('node:child_process')
const path = require('node:path')
const electron = require('electron')
const vitest = path.join(path.dirname(require.resolve('vitest/package.json')), 'vitest.mjs')

// Use Electron's Node runtime, matching the app's native dependencies.
const result = spawnSync(electron, [vitest, ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
if (result.error) console.error(result.error)
process.exitCode = result.status ?? 1