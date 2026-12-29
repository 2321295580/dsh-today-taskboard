import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { pathToFileURL } from 'node:url'

const work = path.join(import.meta.dirname, '.work')
const home = path.join(work, 'session-prefs-test-home')
fs.rmSync(home, { recursive: true, force: true })
fs.mkdirSync(home, { recursive: true })
process.env.DSH_HOME = home
const hostFile = path.resolve(import.meta.dirname, '..', 'index.js')
const mod = await import(pathToFileURL(hostFile).href + '?test=' + Date.now())
let pass = 0
const check = (name, cond, extra = '') => { if (!cond) throw new Error('FAIL ' + name + ' ' + extra); pass += 1; console.log('PASS ' + name) }

const server = http.createServer(mod.createHandler())
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const base = 'http://127.0.0.1:' + server.address().port + mod.API_PREFIX
const post = (body) => fetch(base + '/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

let j = await (await fetch(base + '/settings')).json()
check('defaults expose empty favorites + recents', j.ok && Array.isArray(j.settings.sessionFavorites) && j.settings.sessionFavorites.length === 0 && Array.isArray(j.settings.sessionRecents) && j.settings.sessionRecents.length === 0)

let r = await post({ sessionFavorites: ['s1', 's2', 's1', '', '   ', '__legacy__', '__new__', 42, 's3'], sessionRecents: ['s2', 's4', 's2', '', 'legacy:abc'] })
j = await r.json()
check('prefs save accepted', r.ok && j.ok)
check('favorites cleaned, deduped, order preserved', JSON.stringify(j.settings.sessionFavorites) === JSON.stringify(['s1', 's2', 's3']), JSON.stringify(j.settings.sessionFavorites))
check('recents cleaned, deduped, order preserved', JSON.stringify(j.settings.sessionRecents) === JSON.stringify(['s2', 's4', 'legacy:abc']), JSON.stringify(j.settings.sessionRecents))
let onDisk = JSON.parse(fs.readFileSync(path.join(home, 'today-taskboard', 'settings.json'), 'utf8'))
check('prefs written to settings.json', JSON.stringify(onDisk.sessionFavorites) === JSON.stringify(['s1', 's2', 's3']) && JSON.stringify(onDisk.sessionRecents) === JSON.stringify(['s2', 's4', 'legacy:abc']))

r = await post({ sessionFavorites: Array.from({ length: 90 }, (_, i) => 'fav-' + i), sessionRecents: Array.from({ length: 20 }, (_, i) => 'rec-' + i) })
j = await r.json()
check('favorites capped at 80', j.settings.sessionFavorites.length === 80)
check('recents capped at 12', j.settings.sessionRecents.length === 12)
check('capped favorites keep first ids', j.settings.sessionFavorites[0] === 'fav-0' && j.settings.sessionFavorites[79] === 'fav-79')
check('capped recents keep first ids', j.settings.sessionRecents[0] === 'rec-0' && j.settings.sessionRecents[11] === 'rec-11')

r = await post({ sessionFavorites: ['only-fav'] })
j = await r.json()
check('updating favorites keeps recents', r.ok && JSON.stringify(j.settings.sessionFavorites) === JSON.stringify(['only-fav']) && j.settings.sessionRecents.length === 12)
r = await post({ autoReport: false })
j = await r.json()
check('updating another setting keeps session prefs', r.ok && j.settings.autoReport === false && JSON.stringify(j.settings.sessionFavorites) === JSON.stringify(['only-fav']))
r = await post({ sessionFavorites: 'not-an-array' })
check('invalid favorites type rejected', r.status === 400)
r = await post({ autoReport: true })
r = await post({ sessionRecents: [] })
j = await r.json()
check('recents can be cleared', r.ok && Array.isArray(j.settings.sessionRecents) && j.settings.sessionRecents.length === 0)

const planner = { version: 2, activeDate: '2026-12-21', days: { '2026-12-21': { version: 1, date: '2026-12-21', day: { actual: '', spent: '' }, tasks: [] } } }
r = await fetch(base + '/state', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ planner, baseRevision: 0 }) })
j = await r.json()
check('state response carries session prefs', r.ok && JSON.stringify(j.settings.sessionFavorites) === JSON.stringify(['only-fav']))

server.close()
onDisk = JSON.parse(fs.readFileSync(path.join(home, 'today-taskboard', 'settings.json'), 'utf8'))
check('saved session prefs persisted after clear + board save', JSON.stringify(onDisk.sessionFavorites) === JSON.stringify(['only-fav']) && Array.isArray(onDisk.sessionRecents) && onDisk.sessionRecents.length === 0)
console.log('SESSION PREFS TESTS PASSED (' + pass + ')')
