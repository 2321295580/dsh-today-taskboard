// Runs with plain Node (no DSH runtime needed). CI: node tests/v116.test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const root = path.resolve(import.meta.dirname, '..')
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tbk-v116-'))
process.env.DSH_HOME = home
fs.mkdirSync(path.join(home, 'today-taskboard'), { recursive: true })
const DATE = '2026-12-29'
const TASK = {
  id: 'quiet-test-task', index: 1, time: '23:30', title: '免打扰测试',
  content: '安静时段不响，结束后补一次', status: 'open', progress: 0, weight: 3,
  report: '', reportAt: null, result: '', userNote: '', keanNote: '', displayWindow: '主窗口',
  responsibleSession: '', responsibleSessionId: '', isBig: false, parentId: '', collapsed: false,
}
fs.writeFileSync(path.join(home, 'today-taskboard', 'board.json'), JSON.stringify({
  version: 2, activeDate: DATE, revision: 1,
  days: { [DATE]: { version: 1, date: DATE, day: { actual: '', spent: '' }, tasks: [TASK] } },
}))
const mod = await import(pathToFileURL(path.join(root, 'index.js')).href)
let passed = 0
const check = (name, cond, extra = '') => {
  if (!cond) throw new Error('FAIL ' + name + (extra ? ' — ' + extra : ''))
  passed += 1
  console.log('PASS ' + name)
}

// ── quiet hours: pure rules ──────────────────────────────────────────────
check('clock accepts H:mm and normalizes', mod.normalizeQuietClock('7:05') === '07:05')
check('clock accepts full-width colon', mod.normalizeQuietClock('23：30') === '23:30')
check('clock rejects invalid values', mod.normalizeQuietClock('24:00') === null && mod.normalizeQuietClock('abc') === null)
const at = (h, m) => new Date(2026, 11, 29, h, m, 0, 0).getTime()
const night = { quietEnabled: true, quietStart: '23:00', quietEnd: '07:00' }
check('cross-midnight quiet starts at 23:00', mod.isQuietTime(at(23, 0), night) === true)
check('cross-midnight quiet is active after midnight', mod.isQuietTime(at(3, 15), night) === true)
check('cross-midnight quiet ends at 07:00', mod.isQuietTime(at(7, 0), night) === false)
check('daytime is outside night quiet', mod.isQuietTime(at(15, 0), night) === false)
const noon = { quietEnabled: true, quietStart: '12:00', quietEnd: '14:00' }
check('same-day quiet is inclusive at start, exclusive at end', mod.isQuietTime(at(12, 0), noon) === true && mod.isQuietTime(at(13, 59), noon) === true && mod.isQuietTime(at(14, 0), noon) === false)
check('quiet switch off is never active', mod.isQuietTime(at(23, 30), { ...night, quietEnabled: false }) === false)
check('equal start/end is treated as off', mod.isQuietTime(at(23, 30), { ...night, quietEnd: '23:00' }) === false)

// ── stale-reminder guard ───────────────────────────────────────────────
const task = (over = {}) => ({ id: 'a', time: '09:00', status: 'open', ...over })
const planner = { days: { d: { tasks: [task(), task({ id: 'done', status: 'done' })] } } }
const ev = (over = {}) => ({ dateKey: 'd', taskId: 'a', time: '09:00', ...over })
check('open task at its time is relevant', mod.reminderEventIsRelevant(planner, ev()) === true)
check('completed task is stale before retry', mod.reminderEventIsRelevant(planner, ev({ taskId: 'done' })) === false)
check('deleted task is stale', mod.reminderEventIsRelevant(planner, ev({ taskId: 'gone' })) === false)
check('rescheduled task makes the old reminder stale', mod.reminderEventIsRelevant(planner, ev({ time: '08:00' })) === false)
check('snoozed reminder follows the live task', mod.reminderEventIsRelevant(planner, ev({ snoozed: true })) === true)
check('manual reminder stays intentional', mod.reminderEventIsRelevant(planner, ev({ manual: true, taskId: 'done' })) === true)

// ── settings API: validation + persistence ──────────────────────────────
const server = http.createServer(mod.createHandler())
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const base = 'http://127.0.0.1:' + server.address().port + mod.API_PREFIX
const post = (body) => fetch(base + '/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
try {
  let r = await (await fetch(base + '/settings')).json()
  check('quiet settings have defaults', r.settings.quietEnabled === false && r.settings.quietStart === '23:00' && r.settings.quietEnd === '07:00')
  const reminder = await (await fetch(base + '/reminder')).json()
  check('reminder payload reports quiet state fields', reminder.reminder.quiet && typeof reminder.reminder.quiet.active === 'boolean')
  const invalidEnabled = await post({ quietEnabled: 'yes' })
  check('non-boolean quiet switch rejected', invalidEnabled.status === 400)
  const invalidStart = await post({ quietStart: '25:99' })
  check('invalid quiet start rejected', invalidStart.status === 400)
  const invalidEnd = await post({ quietEnd: '' })
  check('empty quiet end rejected', invalidEnd.status === 400)

  let resp = await post({ quietEnabled: true, quietStart: '22:30', quietEnd: '6:45' })
  let data = await resp.json()
  check('valid quiet settings saved and normalized', resp.ok && data.ok && data.settings.quietEnabled === true && data.settings.quietStart === '22:30' && data.settings.quietEnd === '06:45', JSON.stringify(data.settings))
  let onDisk = JSON.parse(fs.readFileSync(path.join(home, 'today-taskboard', 'settings.json'), 'utf8'))
  check('quiet settings persisted to settings.json', onDisk.quietEnabled === true && onDisk.quietStart === '22:30' && onDisk.quietEnd === '06:45')
  resp = await post({ autoReport: false })
  data = await resp.json()
  check('unrelated setting keeps quiet settings', resp.ok && data.settings.autoReport === false && data.settings.quietEnabled === true && data.settings.quietEnd === '06:45')
  resp = await post({ quietStart: '23:00', quietEnd: '07:00' })
  data = await resp.json()
  check('quiet hours can be retimed without turning quiet off', resp.ok && data.settings.quietEnabled === true && data.settings.quietStart === '23:00' && data.settings.quietEnd === '07:00')

  // ── scheduler: quiet suppresses, then catches up; fired guard holds ────
  const duringQuiet = mod.checkReminders(at(23, 30))
  check('quiet hours suppress automatic reminder', duringQuiet.length === 0)
  const reminderStateFile = path.join(home, 'today-taskboard', 'reminder-state.json')
  let state = fs.existsSync(reminderStateFile) ? JSON.parse(fs.readFileSync(reminderStateFile, 'utf8')) : { fired: {} }
  check('suppressed reminder is not marked fired', Object.keys(state.fired || {}).length === 0)
  const afterQuiet = mod.checkReminders(new Date(2026, 11, 30, 7, 0, 0, 0).getTime())
  check('reminder catches up once quiet ends', afterQuiet.length === 1 && afterQuiet[0].taskId === 'quiet-test-task' && afterQuiet[0].late === true)
  const again = mod.checkReminders(new Date(2026, 11, 30, 7, 0, 2, 0).getTime())
  check('caught-up reminder fires only once', again.length === 0)
  resp = await post({ quietEnabled: false })
  data = await resp.json()
  check('quiet switch can be turned off', resp.ok && data.settings.quietEnabled === false)

  globalThis.__v116Server = server
} finally {
  server.close()
}
fs.rmSync(home, { recursive: true, force: true })
console.log('V116 TESTS PASSED (' + passed + ')')
