import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const work = path.join(import.meta.dirname, '.work')
const home = path.join(work, 'index-host-test-home')
fs.rmSync(home, { recursive: true, force: true })
fs.mkdirSync(home, { recursive: true })
process.env.DSH_HOME = home
const hostFile = path.resolve(import.meta.dirname, '..', 'index.js')
const mod = await import(pathToFileURL(hostFile).href + '?test=' + Date.now())
let pass = 0
function check(name, cond) {
  if (!cond) throw new Error('FAIL ' + name)
  pass += 1
  console.log('PASS ' + name)
}

const raw = {
  date: '2026-12-19',
  day: { actual: '', spent: '' },
  tasks: [
    { id: 'a', status: 'open', time: '09:00', index: 7, responsibleSession: '  QQ 群 538636591  ' },
    { id: 'b', status: 'open', time: '10:00' },
    { id: 'c', status: 'doing', doingSince: 12345, time: '11:00', index: 3, responsibleSession: '   ' },
    { id: 'd', status: 'question', time: '12:00', index: 99999, responsibleSession: '会'.repeat(180) },
    { id: 'e', status: 'done', time: '13:00', index: 0, responsibleSession: null },
    { id: 'f', status: 'open', time: '14:00', index: '5', responsibleSession: 42 },
  ],
}
const out = mod.sanitizeBoard(raw)
check('old task keeps valid index', out.tasks[0].index === 7)
check('responsibleSession is trimmed', out.tasks[0].responsibleSession === 'QQ 群 538636591')
check('missing index defaults by position', out.tasks[1].index === 2)
check('missing responsibleSession defaults to 当前会话', out.tasks[1].responsibleSession === '当前会话')
check('blank responsibleSession defaults to 当前会话', out.tasks[2].responsibleSession === '当前会话')
check('index clamps to 9999', out.tasks[3].index === 9999)
check('responsibleSession clamps to 120', out.tasks[3].responsibleSession.length === 120)
check('index 0 falls back to position', out.tasks[4].index === 5)
check('numeric string index accepted', out.tasks[5].index === 5)
check('doingSince and status preserved', out.tasks[2].status === 'doing' && out.tasks[2].doingSince === 12345)
check('user notes, result and display window still survive', mod.sanitizeBoard({ tasks: [{ id: 'x', title: 't', content: 'c', result: 'r', userNote: 'u', keanNote: 'k', displayWindow: '副窗口', responsibleSession: '会话甲' }] }).tasks[0].responsibleSession === '会话甲')

const plan = mod.sanitizePlanner({ version: 2, activeDate: '2026-12-19', days: { '2026-12-19': raw } })
check('planner keeps the new task fields', plan.days['2026-12-19'].tasks[0].index === 7 && plan.days['2026-12-19'].tasks[0].responsibleSession === 'QQ 群 538636591')
console.log('ALL PASSED ' + pass)
