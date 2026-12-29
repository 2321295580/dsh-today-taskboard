import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { pathToFileURL } from 'node:url'

const work = path.join(import.meta.dirname, '.work')
const home = path.join(work, 'v114-host-test-home')
fs.rmSync(home, { recursive: true, force: true })
fs.mkdirSync(home, { recursive: true })
process.env.DSH_HOME = home
const hostFile = path.resolve(import.meta.dirname, '..', 'index.js')
const mod = await import(pathToFileURL(hostFile).href + '?test=' + Date.now())
let pass = 0
const check = (name, cond, extra = '') => { if (!cond) throw new Error('FAIL ' + name + ' ' + extra); pass += 1; console.log('PASS ' + name) }

const now = Date.now()
const mk = (title) => ({ id: 't1', index: 1, time: '09:00', title, content: '内容', status: 'open', progress: 0, weight: 1, report: '', reportAt: null, result: '', userNote: '', keanNote: '', displayWindow: '主窗口', responsibleSession: '', responsibleSessionId: '', isBig: false, parentId: '', collapsed: false })
const planner = { version: 2, activeDate: '2026-12-21', days: { '2026-12-21': { version: 1, date: '2026-12-21', day: { actual: '', spent: '' }, tasks: [mk('初始')] } } }

const server = http.createServer(mod.createHandler())
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const base = 'http://127.0.0.1:' + server.address().port + mod.API_PREFIX
let resp = await fetch(base + '/state')
let j = await resp.json()
check('GET state has revision', j.ok && Number.isInteger(j.planner.revision))
const rev0 = j.planner.revision

// SSE handshake
const controller = new AbortController()
const sse = await fetch(base + '/events', { signal: controller.signal })
check('SSE content type', (sse.headers.get('content-type') || '').includes('text/event-stream'))
const reader = sse.body.getReader()
const decoder = new TextDecoder()
let buf = ''
async function readUntil(needle, tries = 8) {
  for (let i = 0; i < tries && !buf.includes(needle); i++) {
    const { value, done } = await Promise.race([
      reader.read(),
      new Promise((resolve) => setTimeout(() => resolve({ value: undefined, done: false }), 1200)),
    ])
    if (done) break
    if (value) buf += decoder.decode(value, { stream: true })
  }
  return buf.includes(needle)
}
check('SSE hello event arrives', await readUntil('event: hello'))

// First save with correct baseRevision -> revision increments
const p1 = { ...planner, days: { ...planner.days, '2026-12-21': { ...planner.days['2026-12-21'], tasks: [{ ...mk('第一次保存'), title: '第一次保存' }] } } }
resp = await fetch(base + '/state', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ planner: p1, baseRevision: rev0 }) })
j = await resp.json()
check('fresh revision saves', resp.status === 200 && j.ok && j.planner.revision === rev0 + 1, JSON.stringify({ status: resp.status, j }))
check('SSE board event after save', await readUntil('event: board'))
controller.abort()

// Stale revision should conflict and return current planner, not overwrite title
const before = JSON.parse(fs.readFileSync(path.join(home, 'today-taskboard', 'board.json'), 'utf8'))
const p2 = { ...p1, days: { ...p1.days, '2026-12-21': { ...p1.days['2026-12-21'], tasks: [{ ...mk('过期覆盖'), title: '过期覆盖' }] } } }
resp = await fetch(base + '/state', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ planner: p2, baseRevision: rev0 }) })
j = await resp.json()
const after = JSON.parse(fs.readFileSync(path.join(home, 'today-taskboard', 'board.json'), 'utf8'))
check('stale save gets 409 conflict', resp.status === 409 && j.code === 'conflict' && j.planner?.revision === rev0 + 1)
check('conflict did not overwrite board', after.days['2026-12-21'].tasks[0].title === before.days['2026-12-21'].tasks[0].title)
check('backup exists for today', fs.existsSync(path.join(home, 'today-taskboard', 'backups', 'board-' + new Date().toLocaleDateString('sv-SE') + '.json')) || fs.readdirSync(path.join(home, 'today-taskboard', 'backups')).some((n) => /^board-\d{4}-\d{2}-\d{2}\.json$/.test(n)))

// Snooze
resp = await fetch(base + '/reminder', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'snooze', taskId: 't1', minutes: 10 }) })
j = await resp.json()
check('snooze accepted and scheduled', resp.ok && j.ok && j.scheduled && j.scheduled.taskId === 't1' && j.scheduled.dueAt > now)
check('reminder payload lists scheduled', Array.isArray(j.reminder.scheduled) && j.reminder.scheduled.length === 1)
const state = JSON.parse(fs.readFileSync(path.join(home, 'today-taskboard', 'reminder-state.json'), 'utf8'))
check('snooze persisted', Array.isArray(state.scheduled) && state.scheduled.length === 1)

// collectDueReminders marks late when beyond normal window
const due = { version: 2, activeDate: '2026-12-21', days: { '2026-12-21': { tasks: [{ ...mk('迟到'), time: '01:00', title: '迟到' }] } } }
const localNow = new Date(2026, 11, 21, 3, 0, 0).getTime()
const ev = mod.collectDueReminders(due, { enabled: true, fired: {} }, localNow, 24 * 60 * 60 * 1000)
check('catch-up reminder marks late', ev.length === 1 && ev[0].late === true)
const evNormal = mod.collectDueReminders(due, { enabled: true, fired: {} }, localNow)
check('default window still skips very late task', evNormal.length === 0)

server.close()
console.log('V1.14 HOST TESTS PASSED (' + pass + ')')
