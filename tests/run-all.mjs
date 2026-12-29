// Zero-dependency test runner: `node tests/run-all.mjs` (also `npm test`).
import { readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'

const here = import.meta.dirname
const files = readdirSync(here)
  .filter((name) => name.endsWith('.mjs') && name !== 'run-all.mjs')
  .sort()

let failed = 0
for (const name of files) {
  console.log('\n── ' + name + ' ──')
  const result = spawnSync(process.execPath, [path.join(here, name)], {
    cwd: path.resolve(here, '..'),
    stdio: 'inherit',
    env: process.env,
  })
  if (result.status !== 0) {
    failed += 1
    console.error('FAILED: ' + name + ' (exit ' + (result.status ?? result.signal ?? 'unknown') + ')')
  }
}
console.log('\n' + (files.length - failed) + '/' + files.length + ' test files passed')
if (failed) process.exit(1)
