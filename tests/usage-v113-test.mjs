import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tbk-usage-v113-'))
process.env.DSH_HOME = temp
const dir = path.join(temp, 'storages', 'session_projcache', 'sessions')
fs.mkdirSync(dir, { recursive: true })
function usageFile(id, { uncached = 0, hit = 0, out = 0, write = 0, model = 'deepseek-flash' } = {}) {
  fs.writeFileSync(path.join(dir, id + '.json'), JSON.stringify({ version: 7, record: { rows: {
    tokenUsage: { val: { totals: { uncachedInputTokens: uncached, cacheReadTokens: hit, cacheWriteTokens: write, outputTokens: out } } },
    modelSelection: { val: { lastUsed: { provider: 'deepseek-account', model } } },
  } } }))
}
usageFile('session-a', { uncached: 1000 })
const mod = await import(pathToFileURL(path.resolve(import.meta.dirname, '..', 'index.js')).href + '?v=' + Date.now())
const T0 = Date.parse('2026-12-20T05:00:00+08:00') // Sunday = off-peak
const planner = { version: 2, activeDate: '2026-12-20', days: { '2026-12-20': { tasks: [
  { id: 'a', status: 'doing', responsibleSessionId: 'session-a' },
  { id: 'b', status: 'open', responsibleSessionId: 'session-a' },
  { id: 'c', status: 'doing', responsibleSessionId: 'session-c' },
] } } }
try {
  // Only tasks in "doing" enter metering. Assigned but not started = absent.
  mod.ensureUsageBaselines(planner, T0)
  let snap = mod.usageSnapshot(planner, T0)
  assert.equal(snap.a.tokens.total, 0)
  assert.equal(snap.a.active, true)
  assert.equal(snap.b, undefined)
  assert.equal(snap.c.tokens.total, 0) // missing projection file is treated as zero so far
  assert.deepEqual(Object.keys(snap).sort(), ['a', 'c'])

  // A is working; same session already has B assigned, B must not inherit A's usage.
  usageFile('session-a', { uncached: 101000, hit: 0, out: 0 })
  snap = mod.usageSnapshot(planner, T0 + 1000)
  assert.equal(snap.a.tokens.total, 100000)
  assert.equal(snap.a.tokens.uncachedInputTokens, 100000)
  assert.equal(snap.b, undefined)
  assert.equal(snap.a.costCny, mod.usageCostCny({ uncachedInputTokens: 100000 }, 'deepseek-flash', T0 + 1000))

  // B starts later: it begins from the current session total, not from A's start.
  planner.days['2026-12-20'].tasks[1].status = 'doing'
  mod.ensureUsageBaselines(planner, T0 + 2000)
  usageFile('session-a', { uncached: 101000, hit: 1000000, out: 1000 })
  snap = mod.usageSnapshot(planner, T0 + 3000)
  assert.equal(snap.a.tokens.total, 1101000)
  assert.equal(snap.b.tokens.total, 1001000)
  assert.notEqual(snap.a.tokens.total, snap.b.tokens.total)
  assert.ok(snap.a.costCny > snap.b.costCny)

  // A stops: its number is settled and frozen; new usage goes only to B.
  planner.days['2026-12-20'].tasks[0].status = 'done'
  mod.ensureUsageBaselines(planner, T0 + 4000)
  const frozen = mod.usageSnapshot(planner, T0 + 4000).a
  assert.equal(frozen.active, false)
  usageFile('session-a', { uncached: 101500, hit: 1000000, out: 1000 })
  snap = mod.usageSnapshot(planner, T0 + 5000)
  assert.deepEqual(snap.a.tokens, frozen.tokens)
  assert.equal(snap.a.costCny, frozen.costCny)
  assert.equal(snap.b.tokens.total, 1001500)

  // A resumes: a fresh interval opens, previous balance kept and new usage added.
  planner.days['2026-12-20'].tasks[0].status = 'doing'
  mod.ensureUsageBaselines(planner, T0 + 6000)
  usageFile('session-a', { uncached: 101500, hit: 1000200, out: 1000 })
  snap = mod.usageSnapshot(planner, T0 + 7000)
  assert.equal(snap.a.tokens.total, 1101200)
  assert.equal(snap.a.tokens.cacheReadTokens, 1000200)
  assert.equal(snap.b.tokens.total, 1001700)

  // Changing B's responsible session resets B's own accumulator only.
  planner.days['2026-12-20'].tasks[1].responsibleSessionId = 'session-c'
  mod.ensureUsageBaselines(planner, T0 + 8000)
  snap = mod.usageSnapshot(planner, T0 + 8000)
  assert.equal(snap.b.tokens.total, 0)
  assert.equal(snap.b.sessionId, 'session-c')
  assert.equal(snap.a.tokens.total, 1101200)

  // Clearing a task's session removes its metering record.
  planner.days['2026-12-20'].tasks[0].responsibleSessionId = ''
  mod.ensureUsageBaselines(planner, T0 + 9000)
  assert.equal(mod.usageSnapshot(planner, T0 + 9000).a, undefined)
  const saved = JSON.parse(fs.readFileSync(mod.usageFile(), 'utf8'))
  assert.equal(saved.version, 2)
  assert.equal(saved.tasks.a, undefined)
  assert.ok(saved.tasks.b)
  console.log('USAGE v2 TEST PASSED: A', frozen.tokens.total, 'tok / ¥' + frozen.costCny, '· B was', 1001700, 'tok separately')
} finally {
  try { fs.rmSync(temp, { recursive: true, force: true }) } catch {}
}
