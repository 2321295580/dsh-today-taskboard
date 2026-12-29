import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { pathToFileURL } from 'node:url'

const work = path.join(import.meta.dirname, '.work')
const home = path.join(work, 'doing-host-test-home')
fs.rmSync(home, { recursive: true, force: true })
fs.mkdirSync(home, { recursive: true })
process.env.DSH_HOME = home
const hostFile = path.resolve(import.meta.dirname, '..', 'index.js')
const mod = await import(pathToFileURL(hostFile).href + '?test=' + Date.now())
let pass = 0
function check(name, cond) { if (!cond) throw new Error('FAIL ' + name); pass += 1; console.log('PASS ' + name) }
const tl = (id, status, since, time = '09:00') => ({
  id, time, title: id, content: '正文-' + id, status, doingSince: since ?? null, progress: 0,
  result: '', userNote: '', keanNote: '', displayWindow: '主窗口',
})

const now = 1_800_000_000_000
const plan = { version: 2, activeDate: '2026-12-19', days: { '2026-12-19': { version: 1, date: '2026-12-19', day: { actual: '', spent: '' }, tasks: [
  tl('old', 'doing', now - 10 * 60000), tl('fresh', 'doing', now - 9 * 60000), tl('nostamp', 'doing'),
  tl('done-old', 'done', now - 99 * 60000), tl('open-old', 'open', now - 99 * 60000),
] } } }
const settled = mod.settleDoingTasks(plan, { doingQuestionMinutes: 10 }, now)
const ts = plan.days['2026-12-19'].tasks
check('old doing → question', ts[0].status === 'question' && ts[0].doingSince === null)
check('fresh doing stays', ts[1].status === 'doing' && ts[1].doingSince === now - 9 * 60000)
check('missing doingSince is stamped, not moved yet', ts[2].status === 'doing' && ts[2].doingSince === now)
check('done is untouched', ts[3].status === 'done' && ts[3].doingSince === now - 99 * 60000)
check('open is untouched', ts[4].status === 'open')
check('other fields survive the move', ts[0].title === 'old' && ts[0].content === '正文-old' && ts[0].displayWindow === '主窗口')
check('moved list names the old task', settled.moved.length === 1 && settled.moved[0].taskId === 'old')
check('parse valid minutes', mod.parseDoingMinutes('25') === 25 && mod.parseDoingMinutes(1440) === 1440)
check('reject invalid minutes', [0, 1441, '', null, 'abc'].every((v) => { try { mod.parseDoingMinutes(v); return false } catch (e) { return e.status === 400 } }))

const server = http.createServer(mod.createHandler())
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const base = 'http://127.0.0.1:' + server.address().port + mod.API_PREFIX
let resp = await fetch(base + '/settings')
let j = await resp.json()
check('GET settings default 30', j.ok && j.settings.doingQuestionMinutes === 30)
resp = await fetch(base + '/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ doingQuestionMinutes: 45 }) })
j = await resp.json()
check('POST settings 45 responds with settings+planner+reminder', j.ok && j.settings.doingQuestionMinutes === 45 && j.planner && j.reminder)
check('settings.json stores 45', JSON.parse(fs.readFileSync(path.join(home, 'today-taskboard', 'settings.json'), 'utf8')).doingQuestionMinutes === 45)
resp = await fetch(base + '/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ doingQuestionMinutes: 0 }) })
j = await resp.json()
check('invalid minutes rejected via HTTP', resp.status === 400 && j.ok === false)

const t = Date.now()
const planner = { version: 2, activeDate: '2026-12-19', days: { '2026-12-19': { date: '2026-12-19', day: { actual: '', spent: '' }, tasks: [
  tl('doing-old', 'doing', t - 46 * 60000, '04:00'),
  tl('doing-new', 'doing', t - 5 * 60000, '04:00'),
  tl('done', 'done', null, '04:00'),
] } } }
resp = await fetch(base + '/state', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ planner }) })
j = await resp.json()
const savedTasks = j.planner?.days?.['2026-12-19']?.tasks || []
check('POST state ok and returns settings', j.ok === true && j.settings.doingQuestionMinutes === 45)
check('POST auto-moves old doing to question', savedTasks.find((x) => x.id === 'doing-old')?.status === 'question' && savedTasks.find((x) => x.id === 'doing-old')?.doingSince === null)
check('fresh doing stays doing with since', savedTasks.find((x) => x.id === 'doing-new')?.status === 'doing' && savedTasks.find((x) => x.id === 'doing-new')?.doingSince === t - 5 * 60000)
check('done untouched by timeout', savedTasks.find((x) => x.id === 'done')?.status === 'done')
const saved = JSON.parse(fs.readFileSync(path.join(home, 'today-taskboard', 'board.json'), 'utf8'))
check('board.json also has the auto-moved task', saved.days['2026-12-19'].tasks[0].status === 'question' && saved.days['2026-12-19'].tasks[0].doingSince === null)

const due = { version: 2, activeDate: '2026-12-19', days: { '2026-12-19': { tasks: [tl('due-doing', 'doing', t, '04:00'), tl('due-done', 'done', t, '04:00')] } } }
const localDue = new Date(2026, 11, 19, 4, 0, 0, 0).getTime() + 30000
const reminderState = { version: 1, enabled: true, fired: {} }
const events = mod.collectDueReminders(due, reminderState, localDue)
check('reminder includes doing task but not done', events.length === 1 && events[0].taskId === 'due-doing')

server.close()
console.log('ALL PASS (' + pass + ')')
