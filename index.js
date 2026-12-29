/**
 * Host half: the plugin's private, local JSON store and its same-origin API.
 * No other plugin's files, sessions, records or profile configuration are read.
 *
 * v1.2 stores a little planner: one active date plus a map of day boards
 * (each day owns its tasks and its actual/spent record). v1 single-day files
 * are migrated on read without touching the file until the next save.
 */
import path from 'node:path'
import os from 'node:os'
import { mkdirSync, readFileSync, writeFileSync, renameSync, unlinkSync, existsSync, readdirSync } from 'node:fs'
import { createServer } from 'node:http'
import { randomBytes, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { createSeedBoard } from './seed.js'

export const name = '@dsh-local/view-26c325e0-8b34-487c-bc19-72e8fb511475'
export const inject = ['webServer']

export const API_PREFIX = '/api/today-taskboard-26c325e0'
const MAX_BODY = 4 * 1024 * 1024
const MAX_TASKS = 500
const MAX_DAYS = 366
const STATUSES = new Set(['done', 'open', 'doing', 'question'])
const DOING_TIMEOUT_DEFAULT_MINUTES = 30
const DOING_TIMEOUT_MIN_MINUTES = 1
const DOING_TIMEOUT_MAX_MINUTES = 24 * 60
const WEIGHT_MIN = 1
const WEIGHT_MAX = 5
const DEFAULT_AUTO_REPORT = true
const DEFAULT_AUTO_START = true
const DEFAULT_QUIET_ENABLED = false
const DEFAULT_QUIET_START = '23:00'
const DEFAULT_QUIET_END = '07:00'
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/
const DESKTOP_WINDOW_FILES = Object.freeze({
  '': ['window.html', 'text/html; charset=utf-8'],
  'window.css': ['window.css', 'text/css; charset=utf-8'],
  'window.js': ['window.js', 'text/javascript; charset=utf-8'],
  'icon.svg': ['icon.svg', 'image/svg+xml; charset=utf-8'],
})
let desktopWindow = null
let desktopWindowOpening = null
const REMINDER_WINDOW_MS = 15 * 60 * 1000
const REMINDER_REPEAT_MS = 60 * 1000
const REMINDER_CHECK_MS = 10 * 1000
const REMINDER_KEEP_MS = 14 * 24 * 60 * 60 * 1000
const REMINDER_CATCHUP_MS = 24 * 60 * 60 * 1000
let reminderEvents = []
let reminderTimer = null
let autoStartTimer = null
let reminderCache = { file: '', state: null }
let doingSettingsCache = { file: '', settings: null }
let usageBaselineCache = { file: '', state: null }
let serviceCtx = null
const boardEventClients = new Set()
let boardEventSeq = 0

const USAGE_BUCKETS = ['uncachedInputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens']
/** DeepSeek official list prices, CNY per million tokens: [valley, peak]. */
const USAGE_PRICES = {
  flash: { hit: [0.02, 0.04], miss: [1, 2], out: [4, 8] },
  pro: { hit: [0.15, 0.30], miss: [4.5, 9], out: [13.5, 27] },
}
// Chinese statutory holidays are all-day valley time for DeepSeek API pricing.
const USAGE_HOLIDAYS = new Set((
  '2026-01-01,2026-01-02,2026-01-03,2026-02-15,2026-02-16,2026-02-17,2026-02-18,2026-02-19,2026-02-20,2026-02-21,2026-02-22,2026-02-23,' +
  '2026-04-04,2026-04-05,2026-04-06,2026-05-01,2026-05-02,2026-05-03,2026-05-04,2026-05-05,2026-06-19,2026-06-20,2026-06-21,' +
  '2026-09-25,2026-09-26,2026-09-27,2026-10-01,2026-10-02,2026-10-03,2026-10-04,2026-10-05,2026-10-06,2026-10-07,' +
  '2027-01-01,2027-01-02,2027-01-03,2027-02-05,2027-02-06,2027-02-07,2027-02-08,2027-02-09,2027-02-10,2027-02-11,2027-02-12,2027-02-13,' +
  '2027-04-03,2027-04-04,2027-04-05,2027-05-01,2027-05-02,2027-05-03,2027-05-04,2027-05-05,2027-06-09,2027-09-15,' +
  '2027-10-01,2027-10-02,2027-10-03,2027-10-04,2027-10-05,2027-10-06,2027-10-07'
).split(','))

function text(value, max) {
  return typeof value === 'string' ? value.slice(0, max) : ''
}

function validDateKey(value) {
  if (typeof value !== 'string' || !DATE_KEY.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(year, month - 1, day)
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
}

export function dataFile() {
  const configured = typeof process.env.DSH_HOME === 'string' ? process.env.DSH_HOME.trim() : ''
  const home = configured || path.join(os.homedir(), '.dsh')
  return path.join(home, 'today-taskboard', 'board.json')
}

function dshHome() {
  const configured = typeof process.env.DSH_HOME === 'string' ? process.env.DSH_HOME.trim() : ''
  return configured || path.join(os.homedir(), '.dsh')
}

/**
 * The same sections and archived set the DSH sidebar uses. This only reads the
 * workspace bookkeeping file; it never writes to it or to any session.
 */
function readWorkspaceLayout() {
  const result = { archived: new Set(), sections: [], assignment: new Map() }
  try {
    const file = path.join(dshHome(), 'storages', 'workspace.json')
    const data = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
    const archived = Array.isArray(data && data.global && data.global.archivedSessionIds)
      ? data.global.archivedSessionIds : []
    for (const id of archived) if (typeof id === 'string' && id) result.archived.add(id)
    const table = data && data.tables && data.tables.workspaces
    if (!table || typeof table !== 'object' || Array.isArray(table)) return result
    const ordered = Array.isArray(data.global && data.global.workspaceIds) ? data.global.workspaceIds : []
    const seen = new Set()
    for (const id of [...ordered, ...Object.keys(table)]) {
      if (seen.has(id)) continue
      seen.add(id)
      const workspace = table[id]
      if (!workspace || typeof workspace !== 'object') continue
      const rawTitle = typeof workspace.title === 'string' ? workspace.title.trim() : ''
      const pathName = typeof workspace.path === 'string' ? path.basename(workspace.path) : ''
      const isDefault = id === (data.global && data.global.defaultWorkspaceId) || rawTitle === 'default-workspace'
      const title = isDefault ? '默认工作区' : (rawTitle || pathName || '工作区')
      const section = { id: 'ws:' + id, title: text(title, 80) }
      result.sections.push(section)
      if (Array.isArray(workspace.sessionIds)) {
        for (const sessionId of workspace.sessionIds) {
          if (typeof sessionId === 'string' && !result.assignment.has(sessionId)) result.assignment.set(sessionId, section.id)
        }
      }
    }
  } catch {}
  return result
}

/** Keep every user-entered field, while bounding what an accidental payload can write. */
export function sanitizeBoard(input, forcedDate) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw Object.assign(new Error('任务栏数据格式不对'), { status: 400 })
  }
  const seed = createSeedBoard()
  const tasks = Array.isArray(input.tasks) ? input.tasks.slice(0, MAX_TASKS) : seed.tasks
  const ids = new Set()
  const cleanTasks = []
  for (let position = 0; position < tasks.length; position += 1) {
    const source = tasks[position]
    if (!source || typeof source !== 'object' || Array.isArray(source)) continue
    let id = text(source.id, 140).trim()
    if (!id || ids.has(id)) {
      let serial = position + 1
      do { id = `task-${serial}`; serial += 1 } while (ids.has(id))
    }
    ids.add(id)
    const rawProgress = Number(source.progress)
    const progress = Number.isFinite(rawProgress) ? Math.min(100, Math.max(0, Math.round(rawProgress))) : 0
    const displayWindow = text(source.displayWindow, 80).trim() || '主窗口'
    const rawIndex = Math.floor(Number(source.index))
    const index = Number.isFinite(rawIndex) && rawIndex >= 1 ? Math.min(9999, rawIndex) : position + 1
    const rawWeight = Math.floor(Number(source.weight))
    const weight = Number.isFinite(rawWeight) && rawWeight >= WEIGHT_MIN && rawWeight <= WEIGHT_MAX ? rawWeight : WEIGHT_MIN
    const rawReportAt = Number(source.reportAt)
    const reportAt = Number.isFinite(rawReportAt) && rawReportAt > 0 ? Math.round(rawReportAt) : null
    const responsibleSession = text(source.responsibleSession, 120).trim() || '当前会话'
    const status = STATUSES.has(source.status) ? source.status : 'open'
    const rawDoingSince = Number(source.doingSince)
    const doingSince = status === 'doing' && Number.isFinite(rawDoingSince) && rawDoingSince > 0
      ? Math.round(rawDoingSince) : null
    const repeat = source.repeat === 'daily' || source.repeat === 'weekly' ? source.repeat : ''
    const rawRepeatWeekday = Number(source.repeatWeekday)
    const repeatWeekday = repeat === 'weekly' && Number.isInteger(rawRepeatWeekday) && rawRepeatWeekday >= 0 && rawRepeatWeekday <= 6
      ? rawRepeatWeekday : null
    cleanTasks.push({
      id,
      index,
      time: text(source.time, 16),
      title: text(source.title, 300),
      content: text(source.content, 8000),
      status,
      doingSince,
      progress,
      weight,
      report: text(source.report, 20000),
      reportAt,
      result: text(source.result, 8000),
      userNote: text(source.userNote, 8000),
      keanNote: text(source.keanNote, 8000),
      displayWindow,
      responsibleSession,
      responsibleSessionId: text(source.responsibleSessionId, 200).trim(),
      isBig: source.isBig === true,
      parentId: text(source.parentId, 140).trim(),
      collapsed: source.collapsed === true,
      repeat,
      repeatWeekday,
      repeatFromId: text(source.repeatFromId, 140).trim(),
    })
  }
  // One level only: a big task is a top-level container; a subtask has no children.
  // Any task that is itself referenced as a parent cannot also have a parent.
  const parentIds = new Set(cleanTasks.map((task) => task.parentId).filter(Boolean))
  const byId = new Map(cleanTasks.map((task) => [task.id, task]))
  for (const task of cleanTasks) {
    if (task.parentId && (parentIds.has(task.id) || task.parentId === task.id)) task.parentId = ''
  }
  for (const task of cleanTasks) {
    if (!task.parentId) continue
    const parent = byId.get(task.parentId)
    if (!parent || parent.id === task.id) {
      task.parentId = ''
    } else {
      parent.isBig = true
    }
  }
  const day = input.day && typeof input.day === 'object' ? input.day : {}
  return {
    version: 1,
    date: validDateKey(forcedDate) ? forcedDate : (text(input.date, 32).trim() || seed.date),
    day: { actual: text(day.actual, 20000), spent: text(day.spent, 400) },
    tasks: cleanTasks,
  }
}

/**
 * v2 planner: { version: 2, activeDate, days: { 'YYYY-MM-DD': board } }.
 * A v1 board is accepted too and becomes a one-day planner.
 */
export function sanitizePlanner(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw Object.assign(new Error('任务栏数据格式不对'), { status: 400 })
  }
  const hasDays = input.days && typeof input.days === 'object' && !Array.isArray(input.days)
  if (!hasDays) {
    const board = sanitizeBoard(input)
    return { version: 2, revision: 0, updatedAt: 0, activeDate: board.date, days: { [board.date]: board } }
  }

  const days = {}
  const entries = Object.entries(input.days).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  for (const [key, raw] of entries) {
    if (Object.keys(days).length >= MAX_DAYS) break
    if (!validDateKey(key) || !raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    // A missing task list inside an existing day means that day is empty; never
    // copy the seed tasks into every date.
    days[key] = sanitizeBoard({ ...raw, tasks: Array.isArray(raw.tasks) ? raw.tasks : [] }, key)
  }

  let activeDate = validDateKey(input.activeDate) ? input.activeDate : ''
  if (activeDate && !days[activeDate]) {
    days[activeDate] = sanitizeBoard({ date: activeDate, day: {}, tasks: [] }, activeDate)
  }
  if (!activeDate) activeDate = Object.keys(days)[0] || ''
  if (!activeDate || !days[activeDate]) {
    const board = sanitizeBoard(createSeedBoard())
    return { version: 2, revision: 0, updatedAt: 0, activeDate: board.date, days: { [board.date]: board } }
  }
  const revision = Number.isSafeInteger(input.revision) && input.revision >= 0 ? input.revision : 0
  const updatedAt = Number.isFinite(Number(input.updatedAt)) && Number(input.updatedAt) > 0 ? Math.round(Number(input.updatedAt)) : 0
  return { version: 2, revision, updatedAt, activeDate, days }
}

function loadPlanner() {
  const file = dataFile()
  try {
    return sanitizePlanner(JSON.parse(readFileSync(file, 'utf8')))
  } catch (error) {
    if (error && error.code === 'ENOENT') return sanitizePlanner(createSeedBoard())
    if (error && (error.status === 400 || error instanceof SyntaxError)) {
      throw Object.assign(new Error('本机任务栏记录无法读取，原文件没有被覆盖'), { status: 500 })
    }
    throw error
  }
}

function savePlanner(planner) {
  const file = dataFile()
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`
  try {
    writeFileSync(temporary, JSON.stringify(planner, null, 2), { encoding: 'utf8', mode: 0o600 })
    renameSync(temporary, file)
    writeDailyBackup(planner)
  } catch (error) {
    try { unlinkSync(temporary) } catch {}
    throw error
  }
}

export function backupsDir() {
  return path.join(path.dirname(dataFile()), 'backups')
}

function localDayKey(now = Date.now()) {
  const d = new Date(now)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** One JSON snapshot per calendar day; the file always stays inside our data dir. */
function writeDailyBackup(planner, now = Date.now()) {
  try {
    const dir = backupsDir()
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const file = path.join(dir, `board-${localDayKey(now)}.json`)
    const temporary = `${file}.${process.pid}.${Date.now()}.tmp`
    writeFileSync(temporary, JSON.stringify(planner, null, 2), { encoding: 'utf8', mode: 0o600 })
    renameSync(temporary, file)
    // Retain the most recent 30 daily copies.
    for (const name of readdirSync(dir).filter((n) => /^board-\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort()) {
      if (readdirSync(dir).filter((n) => /^board-\d{4}-\d{2}-\d{2}\.json$/.test(n)).length <= 30) break
      if (name === `board-${localDayKey(now)}.json`) continue
      try { unlinkSync(path.join(dir, name)) } catch {}
    }
  } catch {}
}

function conflictError(current) {
  return Object.assign(new Error('任务栏已在另一个窗口更新，请先合并再保存'), {
    status: 409, code: 'conflict', planner: current,
  })
}

/** Revision-checked commit: never silently overwrite a newer save from the other window. */
function commitPlanner(incoming, baseRevision, options = {}) {
  const current = options.current || (() => { try { return loadPlanner() } catch { return null } })()
  const expected = Number.isSafeInteger(Number(baseRevision)) ? Number(baseRevision) : Number(incoming.revision) || 0
  if (!options.force && current && expected !== (Number(current.revision) || 0)) throw conflictError(current)
  const next = sanitizePlanner(incoming)
  next.revision = current ? (Number(current.revision) || 0) + 1 : 1
  next.updatedAt = Date.now()
  savePlanner(next)
  broadcastBoardChange(next.revision)
  return next
}

function sendBoardEvent(res, event, payload) {
  try {
    res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`)
    return true
  } catch { return false }
}

function broadcastBoardChange(revision) {
  boardEventSeq += 1
  const payload = { revision, seq: boardEventSeq, at: Date.now() }
  for (const client of [...boardEventClients]) {
    if (!sendBoardEvent(client, 'board', payload)) { boardEventClients.delete(client); try { client.end() } catch {} }
  }
}

function openBoardEvents(req, res, kind) {
  if (req.method !== 'GET') {
    res.setHeader('allow', 'GET')
    res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('Method not allowed')
    return
  }
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    'connection': 'keep-alive',
    'x-accel-buffering': 'no',
  })
  sendBoardEvent(res, 'hello', { at: Date.now(), kind })
  boardEventClients.add(res)
  const heartbeat = setInterval(() => { try { res.write(': ping\n\n') } catch {} }, 15000)
  if (typeof heartbeat.unref === 'function') heartbeat.unref()
  const cleanup = () => { clearInterval(heartbeat); boardEventClients.delete(res) }
  req.on('close', cleanup)
  req.on('error', cleanup)
  res.on('close', cleanup)
}

/* ----------------------------------------------------------------------------
 * Per-task usage accounting.
 *
 * DSH records cumulative token buckets in its projection cache. We store only
 * a per-task start marker here; the displayed usage is (current - start). No
 * DSH session file is ever changed. Money is an estimate at DeepSeek's public
 * list prices (CNY), not a card/billing charge.
 * ------------------------------------------------------------------------- */
export function usageFile() {
  return path.join(path.dirname(dataFile()), 'usage-baselines.json')
}

function emptyUsageTotals() {
  return { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
}

function cleanUsageTotals(source) {
  const totals = emptyUsageTotals()
  if (!source || typeof source !== 'object') return totals
  for (const key of USAGE_BUCKETS) {
    const n = Number(source[key])
    totals[key] = Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
  }
  return totals
}

function addUsageTotals(a, b) {
  const totals = emptyUsageTotals()
  for (const key of USAGE_BUCKETS) totals[key] = (Number(a && a[key]) || 0) + (Number(b && b[key]) || 0)
  return totals
}

function diffUsageTotals(current, baseline) {
  const totals = emptyUsageTotals()
  for (const key of USAGE_BUCKETS) {
    const diff = (Number(current && current[key]) || 0) - (Number(baseline && baseline[key]) || 0)
    totals[key] = Math.max(0, diff)
  }
  return totals
}

function roundMoney(value) {
  return Math.round((Number(value) || 0) * 1e6) / 1e6
}

function creditUsageModel(entry, modelName, delta, cost) {
  const name = text(modelName, 80) || 'unknown'
  if (!entry.models || typeof entry.models !== 'object' || Array.isArray(entry.models)) entry.models = {}
  let item = entry.models[name]
  if (!item || typeof item !== 'object') item = entry.models[name] = { totals: emptyUsageTotals(), costCny: 0, costUnknown: false }
  item.totals = addUsageTotals(item.totals, delta)
  if (cost === null) item.costUnknown = true
  else item.costCny = roundMoney((Number(item.costCny) || 0) + Number(cost))
  return item
}

/**
 * v2: each task owns its own accumulated usage.
 * entry = { sessionId, totals, costCny, costUnknown, model, startedAt, lastAt,
 *           active: null | { at, totals, model } }
 * `active` is the baseline of the current "任务进行中" interval. Nothing is
 * charged to a task while it is merely assigned / open / done.
 */
function freshUsageBaselineState() {
  return { version: 2, tasks: {} }
}

function normalizeUsageEntry(item) {
  if (!item || typeof item !== 'object') return null
  const sessionId = text(item.sessionId, 200).trim()
  if (!sessionId || !/^[A-Za-z0-9._-]{1,200}$/.test(sessionId)) return null
  const rawStarted = Number(item.startedAt !== undefined ? item.startedAt : item.at)
  if (!Number.isFinite(rawStarted) || rawStarted <= 0) return null
  const toStamp = (value, fallback) => {
    const n = Number(value)
    return Number.isFinite(n) && n > 0 ? Math.round(n) : fallback
  }
  const startedAt = Math.round(rawStarted)
  const lastAt = toStamp(item.lastAt, startedAt)
  const model = text(item.model, 80) || 'deepseek-flash'
  const entry = {
    sessionId,
    totals: cleanUsageTotals(item.totals),
    costCny: Number.isFinite(Number(item.costCny)) && Number(item.costCny) > 0 ? Number(item.costCny) : 0,
    costUnknown: item.costUnknown === true,
    model,
    startedAt,
    lastAt,
    active: null,
    models: {},
  }
  if (item.models && typeof item.models === 'object' && !Array.isArray(item.models)) {
    for (const [name, raw] of Object.entries(item.models).slice(0, 20)) {
      const cleanName = text(name, 80)
      if (!cleanName || !raw || typeof raw !== 'object') continue
      entry.models[cleanName] = {
        totals: cleanUsageTotals(raw.totals),
        costCny: Number.isFinite(Number(raw.costCny)) && Number(raw.costCny) > 0 ? roundMoney(Number(raw.costCny)) : 0,
        costUnknown: raw.costUnknown === true,
      }
    }
  }
  if (!Object.keys(entry.models).length) {
    entry.models[model] = { totals: { ...entry.totals }, costCny: roundMoney(entry.costCny), costUnknown: entry.costUnknown }
  }
  if (item.active && typeof item.active === 'object') {
    const rawAt = Number(item.active.at)
    if (Number.isFinite(rawAt) && rawAt > 0) {
      entry.active = {
        at: Math.round(rawAt),
        totals: cleanUsageTotals(item.active.totals),
        model: text(item.active.model, 80) || model,
      }
    }
  }
  return entry
}

function loadUsageBaselineState() {
  const file = usageFile()
  if (usageBaselineCache.file === file && usageBaselineCache.state) return usageBaselineCache.state
  const state = freshUsageBaselineState()
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
    // v1 measured everything since the session was assigned, which made every
    // task sharing that session report exactly the same amount. Those buckets
    // cannot be split retroactively, so v1 is intentionally not carried over.
    if (raw && raw.version === 2 && raw.tasks && typeof raw.tasks === 'object' && !Array.isArray(raw.tasks)) {
      let count = 0
      for (const [taskId, item] of Object.entries(raw.tasks)) {
        if (count >= MAX_TASKS * MAX_DAYS) break
        const entry = normalizeUsageEntry(item)
        const id = text(taskId, 140).trim()
        if (!id || !entry) continue
        state.tasks[id] = entry
        count += 1
      }
    }
  } catch {}
  usageBaselineCache = { file, state }
  return state
}

function saveUsageBaselineState(state) {
  const file = usageFile()
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`
  try {
    writeFileSync(temporary, JSON.stringify(state, null, 2), { encoding: 'utf8', mode: 0o600 })
    renameSync(temporary, file)
    usageBaselineCache = { file, state }
  } catch (error) {
    try { unlinkSync(temporary) } catch {}
    throw error
  }
}

/** Read one session's cumulative token buckets from DSH's projection cache. */
export function readSessionUsage(sessionId) {
  const id = text(sessionId, 200).trim()
  if (!id || !/^[A-Za-z0-9._-]{1,200}$/.test(id) || id === '.' || id === '..') return null
  try {
    const file = path.join(dshHome(), 'storages', 'session_projcache', 'sessions', `${id}.json`)
    const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
    const rows = raw && raw.record && raw.record.rows
    const source = rows && rows.tokenUsage && rows.tokenUsage.val && rows.tokenUsage.val.totals
    if (!source || typeof source !== 'object') return null
    const totals = emptyUsageTotals()
    for (const key of USAGE_BUCKETS) {
      const n = Number(source[key])
      totals[key] = Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
    }
    const lastUsed = rows && rows.modelSelection && rows.modelSelection.val && rows.modelSelection.val.lastUsed
    return {
      totals,
      model: (lastUsed && typeof lastUsed.model === 'string' && lastUsed.model) || 'deepseek-flash',
      provider: (lastUsed && typeof lastUsed.provider === 'string') ? lastUsed.provider : '',
    }
  } catch {
    return null
  }
}

/** DeepSeek's published peak hours in Beijing time (workdays, excluding holidays). */
export function isUsagePeak(now = Date.now()) {
  const seconds = Number(now) / 1000
  if (!Number.isFinite(seconds)) return false
  const bj = new Date(seconds * 1000 + 8 * 3600 * 1000)
  const dow = bj.getUTCDay()
  if (dow === 0 || dow === 6) return false
  if (USAGE_HOLIDAYS.has(bj.toISOString().slice(0, 10))) return false
  const hour = bj.getUTCHours()
  return (hour >= 9 && hour < 12) || (hour >= 14 && hour < 18)
}

/** Official list-price estimate in CNY for a bucket delta at the given time. */
export function usageCostCny(totals, model, now = Date.now()) {
  const name = String(model || '').toLowerCase()
  let price = null
  if (name.includes('deepseek') || name.includes('v4-flash') || name.includes('v4-pro')) {
    price = (name.includes('pro')) ? USAGE_PRICES.pro : USAGE_PRICES.flash
  }
  if (!price || !totals || typeof totals !== 'object') return null
  const level = isUsagePeak(now) ? 1 : 0
  const num = (value) => {
    const n = Number(value)
    return Number.isFinite(n) && n > 0 ? n : 0
  }
  const hit = num(totals.cacheReadTokens)
  const miss = num(totals.uncachedInputTokens) + num(totals.cacheWriteTokens)
  const out = num(totals.outputTokens)
  return (hit * price.hit[level] + miss * price.miss[level] + out * price.out[level]) / 1e6
}

function iterPlannerTasks(planner) {
  const list = []
  if (!planner || !planner.days || typeof planner.days !== 'object') return list
  for (const board of Object.values(planner.days)) {
    if (!board || !Array.isArray(board.tasks)) continue
    for (const task of board.tasks) if (task && typeof task === 'object' && typeof task.id === 'string') list.push(task)
  }
  return list
}

/**
 * Keep per-task usage in step with the board.
 *
 * - A task starts a metering interval only when its status becomes `doing`.
 * - Leaving `doing` (done/open/question or doing timeout) closes and banks the
 *   interval. Resuming starts a fresh baseline, so every task accumulates only
 *   what was used during its own "进行中" periods.
 * - Changing/removing the responsible session resets that task's accumulator.
 *   The JSON file is ours; DSH session files are only ever read.
 */
export function ensureUsageBaselines(planner, now = Date.now()) {
  const state = loadUsageBaselineState()
  const seen = new Set()
  const cache = new Map()
  const readCached = (sessionId) => {
    if (!cache.has(sessionId)) cache.set(sessionId, readSessionUsage(sessionId))
    return cache.get(sessionId)
  }
  let changed = false
  for (const task of iterPlannerTasks(planner)) {
    if (seen.has(task.id)) continue
    seen.add(task.id)
    const sessionId = text(task.responsibleSessionId, 200).trim()
    let entry = state.tasks[task.id]
    if (!sessionId) {
      if (entry) { delete state.tasks[task.id]; changed = true }
      continue
    }
    if (entry && entry.sessionId !== sessionId) {
      delete state.tasks[task.id]
      entry = undefined
      changed = true
    }
    const doing = task.status === 'doing'
    if (doing) {
      if (!entry) {
        const current = readCached(sessionId)
        const model = (current && current.model) || 'deepseek-flash'
        state.tasks[task.id] = {
          sessionId,
          totals: emptyUsageTotals(),
          costCny: 0,
          costUnknown: false,
          model,
          startedAt: Math.round(now),
          lastAt: Math.round(now),
          active: { at: Math.round(now), totals: current ? { ...current.totals } : emptyUsageTotals(), model },
          models: {},
        }
        changed = true
      } else if (!entry.active) {
        const current = readCached(sessionId)
        const model = (current && current.model) || entry.model || 'deepseek-flash'
        entry.active = { at: Math.round(now), totals: current ? { ...current.totals } : emptyUsageTotals(), model }
        entry.model = model
        changed = true
      } else {
        // A mid-run model switch: bank what the old model used, then start the
        // new model's own counter. This produces a real per-model split.
        const current = readCached(sessionId)
        if (current && current.model && current.model !== entry.active.model) {
          const delta = diffUsageTotals(current.totals, entry.active.totals)
          const segmentCost = usageCostCny(delta, entry.active.model, now)
          creditUsageModel(entry, entry.active.model, delta, segmentCost)
          entry.totals = addUsageTotals(entry.totals, delta)
          if (segmentCost === null) entry.costUnknown = true
          else entry.costCny = roundMoney((entry.costCny || 0) + segmentCost)
          entry.model = current.model
          entry.active = { at: Math.round(now), totals: { ...current.totals }, model: current.model }
          changed = true
        }
      }
    } else if (entry && entry.active) {
      const active = entry.active
      const current = readCached(sessionId)
      const delta = current ? diffUsageTotals(current.totals, active.totals) : emptyUsageTotals()
      entry.totals = addUsageTotals(entry.totals, delta)
      const segmentCost = usageCostCny(delta, active.model || entry.model, now)
      creditUsageModel(entry, active.model || entry.model, delta, segmentCost)
      if (segmentCost === null) entry.costUnknown = true
      else entry.costCny = roundMoney((entry.costCny || 0) + segmentCost)
      entry.model = (current && current.model) || active.model || entry.model || 'deepseek-flash'
      entry.active = null
      entry.lastAt = Math.round(now)
      changed = true
    }
  }
  for (const id of Object.keys(state.tasks)) {
    if (!seen.has(id)) { delete state.tasks[id]; changed = true }
  }
  if (changed) saveUsageBaselineState(state)
  return changed
}

/**
 * Per-task tokens and estimated CNY. A task is present once it has started a
 * "进行中" interval at least once. Tasks still open/done without any interval
 * are intentionally absent (the UI says "未开始计量").
 */
export function usageSnapshot(planner, now = Date.now()) {
  try { ensureUsageBaselines(planner, now) } catch {}
  const state = loadUsageBaselineState()
  const result = {}
  const cache = new Map()
  const readCached = (sessionId) => {
    if (!cache.has(sessionId)) cache.set(sessionId, readSessionUsage(sessionId))
    return cache.get(sessionId)
  }
  for (const task of iterPlannerTasks(planner)) {
    const sessionId = text(task.responsibleSessionId, 200).trim()
    if (!sessionId) continue
    const entry = state.tasks[task.id]
    if (!entry || entry.sessionId !== sessionId) continue
    let totals = { ...entry.totals }
    let costCny = Number(entry.costCny) || 0
    let costKnown = entry.costUnknown !== true
    let model = entry.model || 'deepseek-flash'
    const modelMap = {}
    for (const [name, item] of Object.entries(entry.models || {})) {
      modelMap[name] = { totals: { ...item.totals }, costCny: Number(item.costCny) || 0, costUnknown: item.costUnknown === true }
    }
    let at = entry.startedAt
    let updatedAt = entry.lastAt || entry.startedAt
    const active = !!entry.active
    if (entry.active) {
      const current = readCached(sessionId)
      const delta = diffUsageTotals(current ? current.totals : emptyUsageTotals(), entry.active.totals)
      totals = addUsageTotals(totals, delta)
      const activeModel = entry.active.model || (current && current.model) || model
      model = activeModel
      const segmentCost = usageCostCny(delta, activeModel, now)
      if (segmentCost === null) costKnown = false
      else costCny += segmentCost
      if (!modelMap[activeModel]) modelMap[activeModel] = { totals: emptyUsageTotals(), costCny: 0, costUnknown: false }
      modelMap[activeModel].totals = addUsageTotals(modelMap[activeModel].totals, delta)
      if (segmentCost === null) modelMap[activeModel].costUnknown = true
      else modelMap[activeModel].costCny = roundMoney(modelMap[activeModel].costCny + segmentCost)
      at = entry.active.at
      updatedAt = Math.round(now)
    }
    let total = 0
    for (const key of USAGE_BUCKETS) total += totals[key]
    result[task.id] = {
      sessionId,
      at,
      startedAt: entry.startedAt,
      updatedAt,
      active,
      model,
      peak: isUsagePeak(now),
      tokens: { ...totals, total },
      costCny: costKnown ? roundMoney(costCny) : null,
      models: Object.entries(modelMap).map(([name, item]) => {
        let count = 0
        for (const key of USAGE_BUCKETS) count += Number(item.totals[key]) || 0
        return {
          model: name,
          tokens: { ...item.totals, total: count },
          costCny: item.costUnknown ? null : roundMoney(item.costCny),
        }
      }).filter((item) => item.tokens.total > 0),
    }
  }
  return result
}

/** Reminder settings and fired-task marks live beside the board, never inside it. */
export function reminderFile() {
  return path.join(path.dirname(dataFile()), 'reminder-state.json')
}

function freshReminderState() {
  return { version: 2, enabled: true, fired: {}, deliveries: {}, scheduled: [] }
}

function loadReminderState() {
  const file = reminderFile()
  if (reminderCache.file === file && reminderCache.state) return reminderCache.state
  const state = freshReminderState()
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'))
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      state.enabled = raw.enabled !== false
      if (raw.fired && typeof raw.fired === 'object' && !Array.isArray(raw.fired)) {
        let count = 0
        for (const [key, value] of Object.entries(raw.fired)) {
          if (count >= 5000) break
          const stamp = Number(value)
          if (Number.isFinite(stamp)) {
            state.fired[String(key).slice(0, 240)] = stamp
            count += 1
          }
        }
      }
      if (raw.deliveries && typeof raw.deliveries === 'object' && !Array.isArray(raw.deliveries)) {
        for (const [key, value] of Object.entries(raw.deliveries)) {
          if (value && typeof value === 'object') state.deliveries[String(key).slice(0, 240)] = value
        }
      }
      if (Array.isArray(raw.scheduled)) {
        state.scheduled = raw.scheduled.filter((item) => item && typeof item === 'object' && typeof item.taskId === 'string' && Number.isFinite(Number(item.dueAt))).slice(-500)
      }
    }
  } catch {}
  reminderCache = { file, state }
  return state
}

function setReminderDelivery(eventId, patch) {
  try {
    const state = loadReminderState()
    const previous = state.deliveries[eventId] || {}
    state.deliveries[eventId] = { ...previous, ...patch, updatedAt: Date.now() }
    const keys = Object.keys(state.deliveries)
    if (keys.length > 500) {
      for (const key of keys.slice(0, keys.length - 500)) delete state.deliveries[key]
    }
    saveReminderState(state)
  } catch {}
}

function saveReminderState(state) {
  const file = reminderFile()
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`
  try {
    writeFileSync(temporary, JSON.stringify(state, null, 2), { encoding: 'utf8', mode: 0o600 })
    renameSync(temporary, file)
  } catch (error) {
    try { unlinkSync(temporary) } catch {}
    throw error
  }
}

/** A small, separate settings file for the "doing" timeout (minutes). */
export function settingsFile() {
  return path.join(path.dirname(dataFile()), 'settings.json')
}

function normalizeDoingMinutes(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return DOING_TIMEOUT_DEFAULT_MINUTES
  return Math.min(DOING_TIMEOUT_MAX_MINUTES, Math.max(DOING_TIMEOUT_MIN_MINUTES, Math.round(number)))
}

export function parseDoingMinutes(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') {
    throw Object.assign(new Error(`进行中超过多久转疑问要填 ${DOING_TIMEOUT_MIN_MINUTES} 到 ${DOING_TIMEOUT_MAX_MINUTES} 分钟`), { status: 400 })
  }
  const number = Number(value)
  if (!Number.isFinite(number) || number < DOING_TIMEOUT_MIN_MINUTES || number > DOING_TIMEOUT_MAX_MINUTES) {
    throw Object.assign(new Error(`进行中超过多久转疑问要填 ${DOING_TIMEOUT_MIN_MINUTES} 到 ${DOING_TIMEOUT_MAX_MINUTES} 分钟`), { status: 400 })
  }
  return Math.round(number)
}

/** Clean a stored list of responsible-session ids (favorites/recent history). */
export function normalizeSessionPreferenceIds(value, limit = 80) {
  if (!Array.isArray(value)) return []
  const result = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const id = item.trim()
    if (!id || id === '__legacy__' || id === '__new__' || result.includes(id)) continue
    result.push(id)
    if (result.length >= limit) break
  }
  return result
}

export function normalizeQuietClock(value) {
  const match = /^([01]?\d|2[0-3])\s*[:：]\s*([0-5]\d)$/.exec(String(value == null ? '' : value).trim())
  if (!match) return null
  return `${match[1].padStart(2, '0')}:${match[2]}`
}

/** True only inside the user's configured quiet window (local clock). */
export function isQuietTime(now, settings) {
  if (!settings || settings.quietEnabled !== true) return false
  const start = normalizeQuietClock(settings.quietStart)
  const end = normalizeQuietClock(settings.quietEnd)
  if (!start || !end || start === end) return false
  const date = new Date(now)
  const minute = date.getHours() * 60 + date.getMinutes()
  const startMinute = Number(start.slice(0, 2)) * 60 + Number(start.slice(3))
  const endMinute = Number(end.slice(0, 2)) * 60 + Number(end.slice(3))
  return startMinute < endMinute ? minute >= startMinute && minute < endMinute : minute >= startMinute || minute < endMinute
}

/**
 * A queued automatic reminder is stale once the task was completed/deleted
 * or its scheduled time was changed. Thus a retry can never wake a session
 * for an item that is already done. Manual "remind now" stays intentional.
 */
export function reminderEventIsRelevant(planner, event) {
  if (!event || event.manual) return true
  const board = planner && planner.days && planner.days[event.dateKey]
  const task = board && Array.isArray(board.tasks) ? board.tasks.find((item) => item && item.id === event.taskId) : null
  if (!task || task.status === 'done') return false
  if (event.snoozed) return true
  return String(task.time || '').trim() === String(event.time || '').trim()
}

function loadSettings() {
  const file = settingsFile()
  if (doingSettingsCache.file === file && doingSettingsCache.settings) return doingSettingsCache.settings
  const settings = {
    version: 1,
    doingQuestionMinutes: DOING_TIMEOUT_DEFAULT_MINUTES,
    autoReport: DEFAULT_AUTO_REPORT,
    autoStart: DEFAULT_AUTO_START,
    quietEnabled: DEFAULT_QUIET_ENABLED,
    quietStart: DEFAULT_QUIET_START,
    quietEnd: DEFAULT_QUIET_END,
    sessionFavorites: [],
    sessionRecents: [],
  }
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'))
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      settings.doingQuestionMinutes = normalizeDoingMinutes(raw.doingQuestionMinutes)
      if (typeof raw.autoReport === 'boolean') settings.autoReport = raw.autoReport
      if (typeof raw.autoStart === 'boolean') settings.autoStart = raw.autoStart
      if (typeof raw.quietEnabled === 'boolean') settings.quietEnabled = raw.quietEnabled
      const quietStart = normalizeQuietClock(raw.quietStart)
      const quietEnd = normalizeQuietClock(raw.quietEnd)
      if (quietStart) settings.quietStart = quietStart
      if (quietEnd) settings.quietEnd = quietEnd
      settings.sessionFavorites = normalizeSessionPreferenceIds(raw.sessionFavorites, 80)
      settings.sessionRecents = normalizeSessionPreferenceIds(raw.sessionRecents, 12)
    }
  } catch {}
  doingSettingsCache = { file, settings }
  return settings
}

function saveSettings(settings) {
  const file = settingsFile()
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`
  try {
    writeFileSync(temporary, JSON.stringify(settings, null, 2), { encoding: 'utf8', mode: 0o600 })
    renameSync(temporary, file)
    doingSettingsCache = { file, settings }
  } catch (error) {
    try { unlinkSync(temporary) } catch {}
    throw error
  }
}

export function settingsPayload() {
  return {
    doingQuestionMinutes: loadSettings().doingQuestionMinutes,
    autoReport: loadSettings().autoReport,
    autoStart: loadSettings().autoStart,
    quietEnabled: loadSettings().quietEnabled,
    quietStart: loadSettings().quietStart,
    quietEnd: loadSettings().quietEnd,
    sessionFavorites: loadSettings().sessionFavorites,
    sessionRecents: loadSettings().sessionRecents,
    defaultAutoReport: DEFAULT_AUTO_REPORT,
    defaultAutoStart: DEFAULT_AUTO_START,
    defaultQuietEnabled: DEFAULT_QUIET_ENABLED,
    defaultQuietStart: DEFAULT_QUIET_START,
    defaultQuietEnd: DEFAULT_QUIET_END,
    doingQuestionDefaultMinutes: DOING_TIMEOUT_DEFAULT_MINUTES,
    doingQuestionMinMinutes: DOING_TIMEOUT_MIN_MINUTES,
    doingQuestionMaxMinutes: DOING_TIMEOUT_MAX_MINUTES,
  }
}

/**
 * Pure "doing" timeout pass: stamps doingSince if a task has none, and moves
 * a task to the question group once it has been doing for too long.
 */
export function settleDoingTasks(planner, settings, now = Date.now()) {
  const limitMs = normalizeDoingMinutes(settings && settings.doingQuestionMinutes) * 60 * 1000
  const moved = []
  let changed = false
  if (!planner || !planner.days) return { planner, changed, moved }
  for (const [dateKey, board] of Object.entries(planner.days)) {
    if (!board || !Array.isArray(board.tasks)) continue
    for (const task of board.tasks) {
      if (!task || task.status !== 'doing') continue
      const since = Number(task.doingSince)
      if (!Number.isFinite(since) || since <= 0) {
        task.doingSince = now
        changed = true
        continue
      }
      if (now - since >= limitMs) {
        task.status = 'question'
        task.doingSince = null
        changed = true
        moved.push({ dateKey, taskId: task.id, title: String(task.title || '').trim() || '未命名任务', doingSince: since, at: now })
      }
    }
  }
  return { planner, changed, moved }
}

function checkDoingTimeouts(now = Date.now()) {
  let planner
  try { planner = loadPlanner() } catch { return [] }
  let result
  try { result = settleDoingTasks(planner, loadSettings(), now) } catch { return [] }
  if (result.changed) {
    try {
      planner.revision = (Number(planner.revision) || 0) + 1
      planner.updatedAt = now
      savePlanner(sanitizePlanner(planner))
      broadcastBoardChange(planner.revision)
    } catch {}
  }
  return result.moved
}

function setSettingsPatch(patch) {
  const body = patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {}
  const hasMinutes = Object.prototype.hasOwnProperty.call(body, 'doingQuestionMinutes')
  const hasAutoReport = Object.prototype.hasOwnProperty.call(body, 'autoReport')
  const hasAutoStart = Object.prototype.hasOwnProperty.call(body, 'autoStart')
  const hasQuietEnabled = Object.prototype.hasOwnProperty.call(body, 'quietEnabled')
  const hasQuietStart = Object.prototype.hasOwnProperty.call(body, 'quietStart')
  const hasQuietEnd = Object.prototype.hasOwnProperty.call(body, 'quietEnd')
  const hasFavorites = Object.prototype.hasOwnProperty.call(body, 'sessionFavorites')
  const hasRecents = Object.prototype.hasOwnProperty.call(body, 'sessionRecents')
  if (!hasMinutes && !hasAutoReport && !hasAutoStart && !hasQuietEnabled && !hasQuietStart && !hasQuietEnd && !hasFavorites && !hasRecents) {
    throw Object.assign(new Error('没有可保存的设置'), { status: 400 })
  }
  const next = { ...loadSettings() }
  if (hasMinutes) next.doingQuestionMinutes = parseDoingMinutes(body.doingQuestionMinutes)
  if (hasAutoReport) {
    if (typeof body.autoReport !== 'boolean') {
      throw Object.assign(new Error('完成时自动生成报告开关参数不对'), { status: 400 })
    }
    next.autoReport = body.autoReport
  }
  if (hasAutoStart) {
    if (typeof body.autoStart !== 'boolean') {
      throw Object.assign(new Error('自启动开关参数不对'), { status: 400 })
    }
    next.autoStart = body.autoStart
  }
  if (hasQuietEnabled) {
    if (typeof body.quietEnabled !== 'boolean') {
      throw Object.assign(new Error('免打扰开关参数不对'), { status: 400 })
    }
    next.quietEnabled = body.quietEnabled
  }
  if (hasQuietStart) {
    const quietStart = normalizeQuietClock(body.quietStart)
    if (!quietStart) throw Object.assign(new Error('免打扰开始时间要是 HH:MM，例如 23:00'), { status: 400 })
    next.quietStart = quietStart
  }
  if (hasQuietEnd) {
    const quietEnd = normalizeQuietClock(body.quietEnd)
    if (!quietEnd) throw Object.assign(new Error('免打扰结束时间要是 HH:MM，例如 07:00'), { status: 400 })
    next.quietEnd = quietEnd
  }
  if (hasFavorites) {
    if (!Array.isArray(body.sessionFavorites)) {
      throw Object.assign(new Error('收藏的会话列表参数不对'), { status: 400 })
    }
    next.sessionFavorites = normalizeSessionPreferenceIds(body.sessionFavorites, 80)
  }
  if (hasRecents) {
    if (!Array.isArray(body.sessionRecents)) {
      throw Object.assign(new Error('最近使用的会话列表参数不对'), { status: 400 })
    }
    next.sessionRecents = normalizeSessionPreferenceIds(body.sessionRecents, 12)
  }
  try {
    saveSettings(next)
  } catch {
    throw Object.assign(new Error('设置没有保存成功'), { status: 500 })
  }
  if (hasMinutes) { try { checkReminders() } catch {} }
  if (hasQuietEnabled || hasQuietStart || hasQuietEnd) { try { checkReminders() } catch {} }
  if (hasAutoStart) {
    if (next.autoStart) {
      if (!desktopWindow) scheduleAutoStartWindow(600)
    } else {
      cancelAutoStartWindow()
    }
  }
  return settingsPayload()
}

function setDoingQuestionMinutes(value) {
  return setSettingsPatch({ doingQuestionMinutes: value })
}

function cancelAutoStartWindow() {
  if (autoStartTimer !== null) {
    clearTimeout(autoStartTimer)
    autoStartTimer = null
  }
}

function scheduleAutoStartWindow(delay = 4500) {
  cancelAutoStartWindow()
  try {
    if (loadSettings().autoStart !== true) return
    let deferred = null
    deferred = setTimeout(() => {
      if (autoStartTimer === deferred) autoStartTimer = null
      if (!loadSettings().autoStart) return
      openDesktopWindow().catch(() => {})
    }, Math.max(0, Number(delay) || 0))
    if (typeof deferred.unref === 'function') deferred.unref()
    autoStartTimer = deferred
  } catch {}
}

function taskDueAt(dateKey, timeText) {
  if (!validDateKey(dateKey)) return null
  const match = /^\s*(\d{1,2})\s*[:：]\s*(\d{1,2})\s*$/.exec(String(timeText == null ? '' : timeText))
  if (!match) return null
  const hours = Number(match[1])
  const minutes = Number(match[2])
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null
  const [year, month, day] = dateKey.split('-').map(Number)
  return new Date(year, month - 1, day, hours, minutes, 0, 0).getTime()
}

/**
 * Pure due-task collector. A task rings at its own minute; if the app was asleep
 * it can still ring during a short grace window. A fired key is date + task + time,
 * so changing a future task's time re-arms it, while completed tasks stay quiet.
 */
export function collectDueReminders(planner, state, now, graceMs = REMINDER_WINDOW_MS) {
  const events = []
  if (!state.enabled || !planner || !planner.days) return events
  for (const [dateKey, board] of Object.entries(planner.days)) {
    if (!board || !Array.isArray(board.tasks)) continue
    for (const task of board.tasks) {
      if (!task || task.status === 'done') continue
      const due = taskDueAt(dateKey, task.time)
      if (due == null) continue
      const late = now - due
      if (late < 0 || late > graceMs) continue
      const key = `${dateKey}|${task.id}|${String(task.time || '').trim()}`
      if (state.fired[key]) continue
      state.fired[key] = now
      const title = String(task.title || '').trim() || '任务到点了'
      const content = String(task.content || '').trim()
      events.push({
        id: key,
        dateKey,
        taskId: task.id,
        index: task.index,
        time: String(task.time || '').trim(),
        title,
        content: content.slice(0, 500),
        responsibleSession: String(task.responsibleSession || '').trim(),
        responsibleSessionId: String(task.responsibleSessionId || '').trim(),
        dueAt: due,
        late: late > REMINDER_WINDOW_MS,
        createdAt: now,
      })
    }
  }
  return events
}

function pruneFiredReminders(state, now) {
  let changed = false
  for (const [key, stamp] of Object.entries(state.fired)) {
    if (!Number.isFinite(stamp) || now - stamp > REMINDER_KEEP_MS) {
      delete state.fired[key]
      changed = true
    }
  }
  return changed
}

function pruneReminderEvents(now) {
  reminderEvents = reminderEvents.filter((event) => event.expiresAt > now)
  return reminderEvents
}

export function currentReminderPayload(now = Date.now()) {
  const state = loadReminderState()
  const settings = loadSettings()
  return {
    enabled: state.enabled,
    quiet: {
      enabled: settings.quietEnabled,
      start: settings.quietStart,
      end: settings.quietEnd,
      active: isQuietTime(now, settings),
    },
    events: pruneReminderEvents(now).map((event) => ({ ...event, delivery: state.deliveries[event.id] || event.sessionDelivery || null })),
    deliveries: state.deliveries,
    scheduled: (state.scheduled || []).filter((item) => Number(item.dueAt) > now),
  }
}

async function showSystemNotification(event) {
  try {
    const electron = await import('electron')
    const NotificationClass = electron && (electron.Notification || (electron.default && electron.default.Notification))
    if (typeof NotificationClass !== 'function') return false
    if (typeof NotificationClass.isSupported === 'function' && !NotificationClass.isSupported()) return false
    const notice = new NotificationClass({
      title: `⏰ ${event.title}`,
      body: `${event.time} 到点了 · ${event.content || '该做这件事了'}`.slice(0, 200),
    })
    if (notice && typeof notice.on === 'function') {
      notice.on('click', () => { openDesktopWindow().catch(() => {}) })
    }
    if (notice && typeof notice.show === 'function') notice.show()
    return true
  } catch {
    return false
  }
}

export function checkReminders(now = Date.now()) {
  // "Doing" timeouts run even while reminders are switched off.
  try { checkDoingTimeouts(now) } catch {}
  let state
  try { state = loadReminderState() } catch { return [] }
  if (!state.enabled) return []
  let settings
  try { settings = loadSettings() } catch { settings = null }
  // Quiet hours suppress automatic reminders without marking them as fired.
  // When the window ends, the normal catch-up window still finds unfinished
  // tasks that came due during the night (or the user's chosen quiet time).
  if (isQuietTime(now, settings)) return []
  let planner
  try { planner = loadPlanner() } catch { return [] }
  let events = []
  try { events = collectDueReminders(planner, state, now, REMINDER_CATCHUP_MS) } catch { return [] }
  try {
    const dueScheduled = (state.scheduled || []).filter((item) => Number(item.dueAt) <= now && now - Number(item.dueAt) <= REMINDER_CATCHUP_MS)
    if (dueScheduled.length) {
      const ids = new Set(dueScheduled.map((item) => item.id))
      state.scheduled = (state.scheduled || []).filter((item) => !ids.has(item.id))
      for (const item of dueScheduled) {
        const task = planner.days[item.dateKey]?.tasks?.find((entry) => entry && entry.id === item.taskId)
        if (!task || task.status === 'done') continue
        events.push({ ...item, time: String(task.time || item.time || '').trim(), title: String(task.title || '').trim() || '任务到点了', content: String(task.content || '').trim().slice(0, 500), index: task.index, snoozed: true, late: false, createdAt: now })
      }
    }
  } catch {}
  events = events.filter((event) => {
    try { return reminderEventIsRelevant(planner, event) } catch { return true }
  })
  const pruned = pruneFiredReminders(state, now)
  if (events.length || pruned) {
    try { saveReminderState(state) } catch {}
  }
  if (events.length) {
    const liveUntil = now + REMINDER_REPEAT_MS
    const stored = events.map((event) => ({ ...event, expiresAt: liveUntil }))
    reminderEvents = [...pruneReminderEvents(now), ...stored].slice(-20)
    for (const event of stored) {
      state.deliveries[event.id] = { status: event.responsibleSessionId ? 'queued' : 'local', attempts: 0, at: now, updatedAt: now }
    }
    try { saveReminderState(state) } catch {}
    for (const event of stored) {
      showSystemNotification(event).catch(() => {})
      if (event.responsibleSessionId) deliverReminderToSession(event).catch(() => {})
    }
  }
  return events
}

function setReminderEnabled(enabled) {
  const state = loadReminderState()
  state.enabled = Boolean(enabled)
  try {
    saveReminderState(state)
  } catch {
    throw Object.assign(new Error('提醒开关没有保存成功'), { status: 500 })
  }
  reminderEvents = []
  if (state.enabled) {
    try { checkReminders() } catch {}
  }
  return currentReminderPayload()
}

function triggerManualReminder(dateKey, taskId) {
  const wantedId = text(taskId, 140).trim()
  if (!wantedId) throw Object.assign(new Error('找不到要提醒的任务'), { status: 400 })
  let planner
  try { planner = loadPlanner() } catch {
    throw Object.assign(new Error('任务栏数据暂时读不出来'), { status: 500 })
  }
  let foundDay = ''
  let task = null
  const preferred = text(dateKey, 20)
  if (planner.days[preferred] && Array.isArray(planner.days[preferred].tasks)) {
    task = planner.days[preferred].tasks.find((item) => item && item.id === wantedId) || null
    if (task) foundDay = preferred
  }
  if (!task) {
    for (const [dayKey, board] of Object.entries(planner.days)) {
      if (!board || !Array.isArray(board.tasks)) continue
      task = board.tasks.find((item) => item && item.id === wantedId) || null
      if (task) { foundDay = dayKey; break }
    }
  }
  if (!task) throw Object.assign(new Error('任务栏里已经找不到这条任务了'), { status: 404 })
  const now = Date.now()
  const title = String(task.title || '').trim() || '手动提醒'
  const content = String(task.content || '').trim().slice(0, 500)
  const event = {
    id: `manual|${task.id}|${now}`,
    dateKey: foundDay,
    taskId: task.id,
    index: task.index,
    time: String(task.time || '').trim(),
    title,
    content,
    responsibleSession: String(task.responsibleSession || '').trim(),
    responsibleSessionId: String(task.responsibleSessionId || '').trim(),
    createdAt: now,
    manual: true,
    expiresAt: now + REMINDER_REPEAT_MS,
  }
  reminderEvents = [...pruneReminderEvents(now), event].slice(-20)
  try {
    const state = loadReminderState()
    state.deliveries[event.id] = { status: event.responsibleSessionId ? 'queued' : 'local', attempts: 0, at: now, updatedAt: now, manual: true }
    saveReminderState(state)
  } catch {}
  showSystemNotification(event).catch(() => {})
  if (event.responsibleSessionId) deliverReminderToSession(event).catch(() => {})
  return { event, reminder: currentReminderPayload(now) }
}

function snoozeReminder(taskId, minutes, dateKey = '') {
  const wantedId = text(taskId, 140).trim()
  const mins = Number(minutes)
  if (!wantedId || !Number.isFinite(mins) || mins < 1 || mins > 14 * 24 * 60) {
    throw Object.assign(new Error('稍后提醒的时间不对'), { status: 400 })
  }
  let planner
  try { planner = loadPlanner() } catch { throw Object.assign(new Error('任务栏数据暂时读不出来'), { status: 500 }) }
  let foundDay = text(dateKey, 20)
  let task = planner.days[foundDay]?.tasks?.find((item) => item && item.id === wantedId) || null
  if (!task) {
    for (const [dayKey, board] of Object.entries(planner.days)) {
      if (!board || !Array.isArray(board.tasks)) continue
      task = board.tasks.find((item) => item && item.id === wantedId) || null
      if (task) { foundDay = dayKey; break }
    }
  }
  if (!task) throw Object.assign(new Error('任务栏里已经找不到这条任务了'), { status: 404 })
  const now = Date.now()
  const state = loadReminderState()
  state.scheduled = (state.scheduled || []).filter((item) => item.taskId !== task.id)
  const item = {
    id: `snooze|${task.id}|${now}`,
    taskId: task.id,
    dateKey: foundDay,
    index: task.index,
    time: String(task.time || '').trim(),
    title: String(task.title || '').trim() || '任务到点了',
    content: String(task.content || '').trim().slice(0, 500),
    responsibleSession: String(task.responsibleSession || '').trim(),
    responsibleSessionId: String(task.responsibleSessionId || '').trim(),
    dueAt: now + Math.round(mins * 60000),
    createdAt: now,
    snoozed: true,
  }
  state.scheduled.push(item)
  saveReminderState(state)
  reminderEvents = pruneReminderEvents(now).filter((event) => event.taskId !== task.id)
  return { scheduled: item, reminder: currentReminderPayload(now) }
}

async function handleReminderRequest(req, res) {
  try {
    if (req.method === 'GET') {
      sendJson(res, 200, { ok: true, reminder: currentReminderPayload() })
      return
    }
    if (req.method === 'POST') {
      const body = await readBody(req)
      if (body && typeof body === 'object' && body.action === 'remind') {
        const result = triggerManualReminder(body.dateKey, body.taskId)
        sendJson(res, 200, { ok: true, ...result })
        return
      }
      if (body && typeof body === 'object' && body.action === 'snooze') {
        const result = snoozeReminder(body.taskId, body.minutes, body.dateKey)
        sendJson(res, 200, { ok: true, ...result })
        return
      }
      if (!body || typeof body !== 'object' || typeof body.enabled !== 'boolean') {
        sendJson(res, 400, { ok: false, error: '提醒开关参数不对' })
        return
      }
      sendJson(res, 200, { ok: true, reminder: setReminderEnabled(body.enabled) })
      return
    }
    res.setHeader('allow', 'GET, POST')
    sendJson(res, 405, { ok: false, error: '提醒接口只接受读取和开关' })
  } catch (error) {
    const status = Number.isInteger(error && error.status) ? error.status : 500
    const message = error && error.status ? error.message : '提醒设置读写失败'
    try { sendJson(res, status, { ok: false, error: message }) } catch {}
  }
}

async function handleSettingsRequest(req, res) {
  try {
    if (req.method === 'GET') {
      sendJson(res, 200, { ok: true, settings: settingsPayload() })
      return
    }
    if (req.method === 'POST') {
      const body = await readBody(req)
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        sendJson(res, 400, { ok: false, error: '超时设置参数不对' })
        return
      }
      const settings = setSettingsPatch(body)
      let planner = null
      try { planner = loadPlanner() } catch {}
      sendJson(res, 200, { ok: true, settings, planner, reminder: currentReminderPayload() })
      return
    }
    res.setHeader('allow', 'GET, POST')
    sendJson(res, 405, { ok: false, error: '设置接口只接受读取和保存' })
  } catch (error) {
    const status = Number.isInteger(error && error.status) ? error.status : 500
    const message = error && error.status ? error.message : '超时设置读写失败'
    try { sendJson(res, status, { ok: false, error: message }) } catch {}
  }
}

function getHostService(key) {
  if (!serviceCtx) return undefined
  try {
    return typeof serviceCtx.get === 'function' ? serviceCtx.get(key) : serviceCtx[key]
  } catch {
    return undefined
  }
}

function shortSessionError(error) {
  return String((error && error.message) || error || '未知错误').replace(/\s+/g, ' ').slice(0, 180)
}

function sessionAbort(ms) {
  const controller = new AbortController()
  const timer = setTimeout(() => { try { controller.abort() } catch {} }, ms)
  try { if (typeof timer.unref === 'function') timer.unref() } catch {}
  return { signal: controller.signal, done() { clearTimeout(timer) } }
}

async function readSessionTitles(ids, signal) {
  const titles = new Map()
  if (!ids.length) return titles
  const query = getHostService('sessionQuery')
  if (!query) return titles
  try {
    if (typeof query.readTitleSnapshots === 'function') {
      const results = await query.readTitleSnapshots(ids, signal)
      for (const result of Array.isArray(results) ? results : []) {
        if (!result || result.status !== 'fulfilled') continue
        const snapshot = result.value && result.value.title
        const title = snapshot && typeof snapshot.title === 'string' ? snapshot.title.trim() : ''
        if (title) titles.set(String(result.sessionId), title)
      }
    } else if (typeof query.readTitle === 'function') {
      for (const id of ids) {
        try {
          const snapshot = await query.readTitle(id, signal)
          const title = snapshot && typeof snapshot.title === 'string' ? snapshot.title.trim() : ''
          if (title) titles.set(String(id), title)
        } catch {}
      }
    }
  } catch {}
  return titles
}

async function listSessionsForBoard() {
  const controller = getHostService('sessionController')
  if (!controller || typeof controller.list !== 'function') {
    throw Object.assign(new Error('暂时读不到 DSH 的会话列表'), { status: 503 })
  }
  const guard = sessionAbort(8000)
  try {
    const value = await controller.list({}, guard.signal)
    const items = value && Array.isArray(value.items) ? value.items : []
    const layout = readWorkspaceLayout()
    let archivedHidden = 0
    const visible = items.filter((item) => {
      if (!item || typeof item.sessionId !== 'string' || item.origin === 'subagent') return false
      if (layout.archived.has(item.sessionId)) { archivedHidden += 1; return false }
      return true
    })
    const titles = await readSessionTitles(visible.map((item) => item.sessionId), guard.signal)
    const sectionMap = new Map(layout.sections.map((section) => [section.id, section]))
    const ungrouped = { id: 'ungrouped', title: '未分组' }
    const sessions = visible.map((item) => {
      const id = String(item.sessionId)
      const sectionId = layout.assignment.get(id) || ungrouped.id
      const section = sectionMap.get(sectionId) || ungrouped
      return {
        id,
        title: titles.get(id) || (item.blank ? '新会话' : '未命名会话'),
        updatedAt: Number(item.updatedAt) || 0,
        running: item.running === true,
        blank: item.blank === true,
        cwd: text(item.cwd, 300),
        section: sectionId,
        sectionTitle: section.title,
      }
    })
    sessions.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    const sections = []
    for (const section of [...layout.sections, ungrouped]) {
      const count = sessions.filter((item) => item.section === section.id).length
      if (count > 0) sections.push({ id: section.id, title: section.title, count })
    }
    return { ok: true, count: sessions.length, sessions, sections, archivedHidden, detectedAt: Date.now() }
  } catch (error) {
    throw Object.assign(new Error('暂时读不到 DSH 的会话列表：' + shortSessionError(error)), { status: 502 })
  } finally {
    guard.done()
  }
}

async function createSessionForBoard(inputTitle) {
  const controller = getHostService('sessionController')
  if (!controller || typeof controller.create !== 'function') {
    throw Object.assign(new Error('暂时不能新建会话'), { status: 503 })
  }
  const guard = sessionAbort(12000)
  let created
  try {
    created = await controller.create({})
  } catch (error) {
    throw Object.assign(new Error('新建会话失败：' + shortSessionError(error)), { status: 502 })
  } finally {
    guard.done()
  }
  const sessionId = created && created.sessionId ? String(created.sessionId) : ''
  if (!sessionId) throw Object.assign(new Error('DSH 没有返回新会话'), { status: 502 })
  let title = text(inputTitle, 80).trim() || '新任务会话'
  if (typeof controller.rename === 'function') {
    const renameGuard = sessionAbort(6000)
    try {
      const renamed = await controller.rename({ sessionId, title })
      if (renamed && typeof renamed.title === 'string' && renamed.title.trim()) title = renamed.title.trim()
    } catch {} finally {
      renameGuard.done()
    }
  }
  return {
    ok: true,
    session: {
      id: sessionId, title, updatedAt: Date.now(), running: false, blank: true, cwd: '',
      section: 'ungrouped', sectionTitle: '未分组',
    },
  }
}

function reminderPromptText(event) {
  const lines = [event && event.manual ? '⏰ 可安任务栏 · 手动提醒' : '⏰ 可安任务栏 · 到点提醒']
  if (event.time) lines.push(`时间：${event.time}`)
  const number = Number.isFinite(Number(event.index)) && Number(event.index) > 0 ? ` #${Number(event.index)}` : ''
  lines.push(`任务${number}：${event.title}`)
  const content = String(event.content || '').trim()
  if (content && content !== event.title) lines.push(`内容：${content}`)
  lines.push('', '你是这条任务的负责会话。请开始处理；如果已经在做，就接着做，并把进展、结果或卡点写回任务栏。')
  return lines.join('\n')
}

async function deliverReminderToSession(event, attempt = 1) {
  const sessionId = String(event.responsibleSessionId || '').trim()
  if (!sessionId) return null
  let relevant = true
  try { relevant = reminderEventIsRelevant(loadPlanner(), event) } catch {}
  if (!relevant) {
    setReminderDelivery(event.id, {
      status: 'skipped', attempts: attempt, sessionId,
      error: '任务已完成、已删除或时间已改，已取消这条过时提醒',
    })
    return { ok: false, skipped: true, error: 'stale reminder' }
  }
  const controller = getHostService('sessionController')
  const delivery = {
    sessionId,
    title: String(event.responsibleSession || '').slice(0, 120),
    at: Date.now(),
    ok: false,
  }
  setReminderDelivery(event.id, { status: 'sending', attempts: attempt, sessionId, title: String(event.responsibleSession || '').slice(0, 120), error: '' })
  if (!controller || typeof controller.prompt !== 'function') {
    delivery.error = 'DSH 会话服务暂时不可用'
    event.sessionDelivery = delivery
    setReminderDelivery(event.id, { status: 'failed', attempts: attempt, error: delivery.error })
    scheduleReminderRetry(event, attempt)
    return delivery
  }
  const guard = sessionAbort(15000)
  try {
    const response = await controller.prompt({
      requestId: randomUUID(),
      sessionId,
      mode: 'queue',
      content: [{ type: 'text', text: reminderPromptText(event) }],
      clientTimeZone: 'Asia/Shanghai',
    }, guard.signal)
    if (response && response.accepted === true) delivery.ok = true
    else delivery.error = 'DSH 没有接收这条提醒'
  } catch (error) {
    delivery.error = shortSessionError(error)
  } finally {
    guard.done()
  }
  delivery.finishedAt = Date.now()
  event.sessionDelivery = delivery
  if (delivery.ok) {
    setReminderDelivery(event.id, { status: 'sent', attempts: attempt, at: delivery.finishedAt, error: '' })
  } else {
    setReminderDelivery(event.id, { status: 'failed', attempts: attempt, error: delivery.error || '送达失败' })
    scheduleReminderRetry(event, attempt)
  }
  return delivery
}

function scheduleReminderRetry(event, attempt) {
  if (attempt >= 3) return
  const delay = attempt === 1 ? 10000 : 30000
  const timer = setTimeout(() => { deliverReminderToSession(event, attempt + 1).catch(() => {}) }, delay)
  if (typeof timer.unref === 'function') timer.unref()
}

async function handleSessionsRequest(req, res) {
  try {
    if (req.method === 'GET') {
      const result = await listSessionsForBoard()
      sendJson(res, 200, result)
      return
    }
    if (req.method === 'POST') {
      const body = await readBody(req)
      if (!body || typeof body !== 'object' || body.action !== 'create') {
        sendJson(res, 400, { ok: false, error: '会话接口只支持新建会话' })
        return
      }
      const result = await createSessionForBoard(body.title)
      sendJson(res, 200, result)
      return
    }
    res.setHeader('allow', 'GET, POST')
    sendJson(res, 405, { ok: false, error: '会话接口只接受查询和新建' })
  } catch (error) {
    const status = Number.isInteger(error && error.status) ? error.status : 500
    const message = error && error.status ? error.message : '会话列表读写失败'
    try { sendJson(res, status, { ok: false, error: message }) } catch {}
  }
}

function stopReminderScheduler() {
  if (reminderTimer) {
    clearInterval(reminderTimer)
    reminderTimer = null
  }
  reminderEvents = []
}

function startReminderScheduler() {
  stopReminderScheduler()
  const tick = () => { try { checkReminders() } catch {} }
  tick()
  reminderTimer = setInterval(tick, REMINDER_CHECK_MS)
  try { if (typeof reminderTimer.unref === 'function') reminderTimer.unref() } catch {}
}

function sendJson(res, status, payload) {
  const bytes = Buffer.from(JSON.stringify(payload), 'utf8')
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(bytes.length),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(bytes)
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY) {
        req.destroy()
        reject(Object.assign(new Error('保存内容太大'), { status: 413 }))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8')
        resolve(raw.trim() === '' ? null : JSON.parse(raw))
      } catch {
        reject(Object.assign(new Error('保存内容不是合法 JSON'), { status: 400 }))
      }
    })
    req.on('error', reject)
  })
}

function closeDesktopWindowServer() {
  const state = desktopWindow
  desktopWindow = null
  desktopWindowOpening = null
  if (!state || !state.server) return
  // This child belongs to this plugin instance. Close it while unloading so
  // a hot reload never leaves a stale (and duplicate) taskboard window.
  if (state.child && state.child.exitCode === null) {
    try { state.child.kill() } catch {}
  }
  try { if (typeof state.server.closeAllConnections === 'function') state.server.closeAllConnections() } catch {}
  try { state.server.close() } catch {}
}

function sendWindowText(res, status, message, headers) {
  const bytes = Buffer.from(message, 'utf8')
  res.writeHead(status, {
    'content-type': 'text/plain; charset=utf-8',
    'content-length': String(bytes.length),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...(headers || {}),
  })
  res.end(bytes)
}

async function handleDesktopWindowRequest(state, req, res) {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    const base = `/${state.token}/`
    if (!url.pathname.startsWith(base)) {
      sendWindowText(res, 404, 'Not found')
      return
    }
    state.lastSeenAt = Date.now()
    const relative = url.pathname.slice(base.length)
    if (relative === 'reminder') {
      await handleReminderRequest(req, res)
      return
    }
    if (relative === 'settings') {
      await handleSettingsRequest(req, res)
      return
    }
    if (relative === 'sessions') {
      await handleSessionsRequest(req, res)
      return
    }
    if (relative === 'events') {
      openBoardEvents(req, res, 'desktop')
      return
    }
    if (relative === 'state') {
      if (req.method === 'GET') {
        try { checkReminders() } catch {}
        const planner = loadPlanner()
        const usage = usageSnapshot(planner)
        sendJson(res, 200, { ok: true, planner, reminder: currentReminderPayload(), settings: settingsPayload(), usage })
        return
      }
      if (req.method === 'POST') {
        const body = await readBody(req)
        let current = null
        try { current = loadPlanner() } catch {}
        let planner
        try {
          planner = commitPlanner(body && (body.planner || body.board), Object.prototype.hasOwnProperty.call(body || {}, 'baseRevision') ? body.baseRevision : undefined, { current })
        } catch (error) {
          if (error && error.code === 'conflict') {
            sendJson(res, 409, { ok: false, code: 'conflict', error: error.message, planner: error.planner, usage: usageSnapshot(error.planner) })
            return
          }
          throw error
        }
        try { ensureUsageBaselines(planner) } catch {}
        try { checkReminders() } catch {}
        let latest = planner
        try { latest = loadPlanner() } catch {}
        const usage = usageSnapshot(latest)
        sendJson(res, 200, { ok: true, planner: latest, reminder: currentReminderPayload(), settings: settingsPayload(), usage })
        return
      }
      sendJson(res, 405, { ok: false, error: '桌面窗只接受读取和保存' })
      return
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendWindowText(res, 405, 'Method not allowed', { allow: 'GET, HEAD' })
      return
    }
    const entry = Object.prototype.hasOwnProperty.call(DESKTOP_WINDOW_FILES, relative) ? DESKTOP_WINDOW_FILES[relative] : null
    if (!entry) {
      sendWindowText(res, 404, 'Not found')
      return
    }
    let bytes
    try {
      bytes = readFileSync(new URL(`./${entry[0]}`, import.meta.url))
    } catch {
      sendWindowText(res, 404, '这个桌面窗文件还没有装好')
      return
    }
    res.writeHead(200, {
      'content-type': entry[1],
      'content-length': String(bytes.length),
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
    })
    res.end(req.method === 'HEAD' ? undefined : bytes)
  } catch (error) {
    if (res.headersSent) { try { res.end() } catch {} ; return }
    const status = Number.isInteger(error && error.status) ? error.status : 500
    const message = error && error.status ? error.message : '本机任务栏记录读写失败，原来的记录没有被删除'
    sendJson(res, status, { ok: false, error: message })
  }
}

async function ensureDesktopWindowServer() {
  if (desktopWindow && desktopWindow.server && desktopWindow.server.listening) return desktopWindow
  const state = {
    token: randomBytes(24).toString('hex'), server: null, url: '',
    child: null, browser: '', launchedAt: 0, lastSeenAt: 0,
  }
  const server = createServer((req, res) => { handleDesktopWindowRequest(state, req, res) })
  await new Promise((resolve, reject) => {
    const onError = (error) => { server.removeListener('listening', onListening); reject(error) }
    const onListening = () => { server.removeListener('error', onError); resolve() }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(0, '127.0.0.1')
  })
  const address = server.address()
  const port = address && typeof address === 'object' ? address.port : 0
  if (!port) { try { server.close() } catch {} ; throw Object.assign(new Error('桌面窗的本机服务没有拿到端口'), { status: 500 }) }
  state.server = server
  state.url = `http://127.0.0.1:${port}/${state.token}/`
  server.on('close', () => { if (desktopWindow === state) desktopWindow = null })
  server.on('error', () => {
    if (desktopWindow === state) desktopWindow = null
    try { server.close() } catch {}
  })
  server.unref()
  desktopWindow = state
  return state
}

function browserCandidates() {
  const env = process.env
  const candidates = []
  if (env['ProgramFiles(x86)']) {
    candidates.push(path.join(env['ProgramFiles(x86)'], 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
    candidates.push(path.join(env['ProgramFiles(x86)'], 'Google', 'Chrome', 'Application', 'chrome.exe'))
  }
  if (env.ProgramFiles) {
    candidates.push(path.join(env.ProgramFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
    candidates.push(path.join(env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'))
  }
  if (env.LOCALAPPDATA) {
    candidates.push(path.join(env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'))
    candidates.push(path.join(env.LOCALAPPDATA, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
  }
  candidates.push(
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  )
  return [...new Set(candidates)]
}

function spawnDetached(command, args, windowsHide) {
  return new Promise((resolve, reject) => {
    let child
    try {
      child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: Boolean(windowsHide) })
    } catch (error) { reject(error); return }
    let settled = false
    child.once('error', (error) => { if (settled) return; settled = true; reject(error) })
    child.once('spawn', () => {
      if (settled) return
      settled = true
      try { child.unref() } catch {}
      resolve(child)
    })
  })
}

function desktopWindowIsOpen(state) {
  if (!state) return false
  if (state.child) return state.child.exitCode === null
  // Fallback browser tabs keep polling /state; a recent poll means one is open.
  return Date.now() - (Number(state.lastSeenAt) || 0) < 9000
}

function focusDesktopWindow(pid) {
  if (process.platform !== 'win32' || !Number.isInteger(pid) || pid <= 0) return
  try {
    const helper = spawn('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      `$ws = New-Object -ComObject WScript.Shell; [void] $ws.AppActivate(${pid})`,
    ], { detached: true, stdio: 'ignore', windowsHide: true })
    helper.on('error', () => {})
    helper.unref()
  } catch {}
}

async function launchDesktopWindow() {
  const state = await ensureDesktopWindowServer()
  const browser = browserCandidates().find((candidate) => existsSync(candidate))
  if (browser) {
    try {
      const profileDir = path.join(path.dirname(dataFile()), 'desktop-window-profile')
      mkdirSync(profileDir, { recursive: true, mode: 0o700 })
      const child = await spawnDetached(browser, [
        `--app=${state.url}`,
        `--user-data-dir=${profileDir}`,
        '--inprivate',
        '--window-size=500,840',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-sync',
      ], false)
      if (desktopWindow !== state) {
        // Plugin was unloaded while the browser was starting.
        try { child.kill() } catch {}
        throw Object.assign(new Error('任务栏已卸载'), { disposed: true })
      } else {
        state.child = child
        state.browser = path.basename(browser)
        state.launchedAt = Date.now()
        state.lastSeenAt = state.launchedAt
        child.once('exit', () => {
          if (state.child === child) {
            state.child = null
            state.lastSeenAt = 0
          }
        })
        return { ok: true, windowed: true, reused: false, browser: state.browser }
      }
    } catch (error) {
      if (error && error.disposed) throw error
    }
  }
  try {
    // No app window available: a normal browser tab also runs the same page.
    await spawnDetached('cmd.exe', ['/c', 'start', '', state.url], true)
    state.launchedAt = Date.now()
    state.lastSeenAt = state.launchedAt
    return { ok: true, windowed: false, reused: false }
  } catch (error) {
    throw Object.assign(new Error('没能打开桌面窗口：' + String((error && error.message) || error).slice(0, 160)), { status: 500 })
  }
}

async function openDesktopWindow() {
  // One desktop window per task board. The DSH overlay is a separate inline
  // view, not another pop-out; repeated pop-out clicks reuse the same window.
  if (desktopWindow && desktopWindowIsOpen(desktopWindow)) {
    focusDesktopWindow(desktopWindow.child && desktopWindow.child.pid)
    return { ok: true, windowed: true, reused: true, browser: desktopWindow.browser || '' }
  }
  if (desktopWindowOpening) return desktopWindowOpening
  const opening = launchDesktopWindow()
  desktopWindowOpening = opening
  try {
    return await opening
  } finally {
    if (desktopWindowOpening === opening) desktopWindowOpening = null
  }
}

export function createHandler() {
  return async function handler(req, res) {
    try {
      const url = new URL(req.url || '/', 'http://localhost')
      const isState = url.pathname === `${API_PREFIX}/state`
      const isPopout = url.pathname === `${API_PREFIX}/popout`
      const isReminder = url.pathname === `${API_PREFIX}/reminder`
      const isSettings = url.pathname === `${API_PREFIX}/settings`
      const isSessions = url.pathname === `${API_PREFIX}/sessions`
      const isEvents = url.pathname === `${API_PREFIX}/events`
      if (!isState && !isPopout && !isReminder && !isSettings && !isSessions && !isEvents) {
        sendJson(res, 404, { ok: false, error: '没有这个任务栏接口' })
        return
      }
      if (isEvents) {
        openBoardEvents(req, res, 'dsh')
        return
      }
      if (isReminder) {
        await handleReminderRequest(req, res)
        return
      }
      if (isSettings) {
        await handleSettingsRequest(req, res)
        return
      }
      if (isSessions) {
        await handleSessionsRequest(req, res)
        return
      }
      if (isPopout) {
        if (req.method !== 'POST') {
          res.setHeader('allow', 'POST')
          sendJson(res, 405, { ok: false, error: '这个接口只接受 POST' })
          return
        }
        req.resume()
        const result = await openDesktopWindow()
        sendJson(res, 200, result)
        return
      }
      if (req.method === 'GET') {
        try { checkReminders() } catch {}
        const planner = loadPlanner()
        const usage = usageSnapshot(planner)
        sendJson(res, 200, { ok: true, planner, board: planner.days[planner.activeDate], reminder: currentReminderPayload(), settings: settingsPayload(), usage })
        return
      }
      if (req.method === 'POST') {
        const body = await readBody(req)
        let current = null
        try { current = loadPlanner() } catch {}
        let planner
        try {
          planner = commitPlanner(body && (body.planner || body.board), body && body.baseRevision, { current })
        } catch (error) {
          if (error && error.code === 'conflict') {
            sendJson(res, 409, { ok: false, code: 'conflict', error: error.message, planner: error.planner, usage: usageSnapshot(error.planner) })
            return
          }
          throw error
        }
        try { ensureUsageBaselines(planner) } catch {}
        try { checkReminders() } catch {}
        let latest = planner
        try { latest = loadPlanner() } catch {}
        const usage = usageSnapshot(latest)
        sendJson(res, 200, { ok: true, planner: latest, board: latest.days[latest.activeDate], reminder: currentReminderPayload(), settings: settingsPayload(), usage })
        return
      }
      res.setHeader('allow', 'GET, POST')
      sendJson(res, 405, { ok: false, error: '这个任务栏接口只接受读取和保存' })
    } catch (error) {
      const status = Number.isInteger(error && error.status) ? error.status : 500
      const message = error && error.status ? error.message : '本机任务栏记录读写失败，原来的记录没有被删除'
      try { sendJson(res, status, { ok: false, error: message }) } catch {}
    }
  }
}

/* ----------------------------------------------------------------------------
 * Agent workflow: a global instruction section + one tool to maintain the board.
 *
 * The UI alone can't make an AI remember the board when another user installs
 * the plugin. This section is injected into every agent's system prompt, and
 * `today_taskboard` is the only tool an AI needs to list, create, start,
 * update, complete or question a task. It writes the same board.json as the UI.
 * ------------------------------------------------------------------------- */
const TASKBOARD_TOOL_NAME = 'today_taskboard'
const TASKBOARD_STATUS_LABEL = {
  done: '已完成', open: '未完成', doing: '任务进行中', question: '任务有疑问',
}
const TASKBOARD_WEIGHT_LABEL = {
  1: '1级 · 简单做完就行',
  2: '2级 · 需要认真做完',
  3: '3级 · 需要持续跟进',
  4: '4级 · 优先级较高·持续跟进',
  5: '5级 · 最高优先级·持续跟进',
}
const TASKBOARD_WORKFLOW_PROMPT = [
  '## 今日任务栏：接任务的固定流程（插件自动写入）',
  '当「可安的今日任务栏」插件启用时，用户交给你一项需要实际动手完成的任务，或要求你持续推进一件事，必须用 `today_taskboard` 工具在任务栏留痕。纯聊天、简单问答、确认信息不需要建任务。',
  '1. 接到任务，先调用 `today_taskboard({action:"add", title, content, time, weight})` 创建任务。默认归到今天，负责会话自动绑定当前会话；不要绕过工具直接改 board.json。',
  '   - title 简明；content 写清交付物、约束和验收标准。',
  '   - time 是提醒时间，格式 HH:mm：用户约定了时间就照填；没说就选一个合理的后续时间（不要填当前或过去时间，除非用户明确要求马上提醒）；未填时工具默认一小时后。',
  '   - weight 按用户对优先级的说明选 1–5：1 简单做完就行；2 需要认真做完；3 需要持续跟进；4 优先级较高、持续跟进；5 最高优先级、持续跟进。',
  '   - 大任务（可收起展开的容器）先 `add` 时带 `isBig:true`；其子任务 `add` 时带 `parentId:"大任务id"`。只支持一层：子任务不能再当父任务；大任务整体也能 update/complete。',
  '2. 开始处理时调用 `action:"start"`（用 add 返回的 id 或 list 里的 id/index），任务进入「任务进行中」，可同时带 progress。',
  '3. 过程中在里程碑调用 `action:"update"` 更新 progress / result / keanNote。用户备注只记录用户本人提出的要求，不要替用户写。',
  '4. 完成时调用 `action:"complete"`，必须带 result（做了什么、结果如何），并尽量带 keanNote（过程、验证、遗留）。别只口头说完成而不写任务栏。',
  '5. 卡住或需求不清时调用 `action:"question"`，用 keanNote 写清卡点和要问用户什么；它会归入「任务有疑问」，不能归为已完成，有疑问时不要写已完成。',
  '6. 用户临时加要求或方向变了：用 `action:"update"` 改 title/content/weight 等；新任务另 add。收到任务栏提醒时，先 list 查看对应任务再继续，不要重复新建。',
  '7. 负责会话已指向别的会话时不要擅自改派；要改派先问用户。不要虚构没做过的进展或结果，工具失败时如实说明。',
].join('\n')

const TASKBOARD_TOOL_OUTPUT = {
  schema: { type: 'object', properties: {}, additionalProperties: true },
  render: (_args, value) => [{
    type: 'text',
    text: typeof value === 'string' ? value : JSON.stringify(value, null, 2),
  }],
}

const TASKBOARD_TOOL_SPEC = {
  name: TASKBOARD_TOOL_NAME,
  description: '维护「可安的今日任务栏」：list 看任务；add 接到任务先登记（负责会话默认=当前会话；可带 isBig:true 建大任务、parentId 挂子任务）；start 开始做→任务进行中（此期间才单独计量 token/花费）；update 改字段；complete 完成→已完成（要填 result）；question 卡住或要问用户→任务有疑问（keanNote 写清问题）。这是持久化到任务栏的唯一入口。',
  parameters: {
    type: 'object',
    properties: {
      action: {
        type: 'string', enum: ['list', 'add', 'start', 'update', 'complete', 'question'],
        description: 'list 查看；add 接到任务先建；start 开始做；update 改字段；complete 完成并写结果；question 有卡点放疑问并写清问题',
      },
      id: { type: 'string', description: '任务 id（add/list 会返回）。add 以外的更新优先用它定位任务' },
      index: { type: 'integer', description: '任务当天的编号；没有 id 时用它定位' },
      date: { type: 'string', description: '日期 YYYY-MM-DD；省略=任务栏当前选中的日期' },
      title: { type: 'string', description: '任务标题（add 必填）' },
      content: { type: 'string', description: '任务内容：交付物、约束、验收标准' },
      time: { type: 'string', description: '提醒时间 HH:mm；add 不填默认一小时后' },
      weight: {
        type: 'integer',
        description: '权重：1 简单做完就行，2 需要认真做完，3 需要持续跟进，4 优先级较高，5 最高优先级',
      },
      status: { type: 'string', enum: ['open', 'doing', 'done', 'question'], description: 'update 时可改状态；一般流程用 start / complete / question 更清楚' },
      progress: { type: 'integer', description: '进度百分比 0–100' },
      result: { type: 'string', description: '结果：做了什么、结果如何。complete 必填' },
      keanNote: { type: 'string', description: '可安备注：过程、验证、卡点、结论；question 必填' },
      userNote: { type: 'string', description: '用户备注：只记用户本人提出的要求或偏好' },
      report: { type: 'string', description: '完成报告正文；省略时如果开启“完成时自动生成报告”会自动生成' },
      responsibleSessionId: { type: 'string', description: '负责会话 id；空字符串=不指派；add 时省略=绑定当前会话' },
      responsibleSession: { type: 'string', description: '负责会话标题（一般不用传；传 responsibleSessionId 会自动取标题）' },
      displayWindow: { type: 'string', description: '在哪个窗口显示，默认“主窗口”' },
      isBig: { type: 'boolean', description: '是否大任务（可挂子任务的容器）。先 add 大任务时传 true；普通任务不传' },
      parentId: { type: 'string', description: '上级大任务的 id。子任务 add 时传大任务 id；update 时传空字符串可改成独立任务' },
      collapsed: { type: 'boolean', description: '大任务时是否收起（true=收起子任务，false=展开）；普通任务忽略' },
      repeat: { type: 'string', enum: ['', 'daily', 'weekly'], description: '重复：空=不重复，daily=每天，weekly=每周（配合 repeatWeekday）' },
      repeatWeekday: { type: 'integer', description: '每周重复的星期：0=周日、1=周一…6=周六' },
    },
    required: ['action'],
    additionalProperties: false,
  },
  output: TASKBOARD_TOOL_OUTPUT,
  timeoutMs: 20000,
  async execute(args, exec) {
    return executeTaskboardTool(args, exec)
  },
}

function taskboardLocalDate(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0')
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate())
}

function taskboardLocalClock(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0')
  return pad(date.getHours()) + ':' + pad(date.getMinutes())
}

function taskboardDefaultTime(now = Date.now()) {
  const date = new Date(now + 60 * 60 * 1000)
  return taskboardLocalClock(date)
}

function taskboardReportStamp(ms) {
  const date = new Date(ms || Date.now())
  const pad = (value) => String(value).padStart(2, '0')
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) +
    ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes())
}

function taskboardWeightLabel(weight) {
  const number = Math.min(WEIGHT_MAX, Math.max(WEIGHT_MIN, Math.round(Number(weight) || 1)))
  return TASKBOARD_WEIGHT_LABEL[number]
}

function composeTaskboardReport(task, dateKey, now = Date.now()) {
  const source = task && typeof task === 'object' ? task : {}
  const title = String(source.title || '').trim() || '未命名任务'
  const index = source.index === undefined || source.index === null || source.index === '' ? '' : ' #' + source.index
  const trim = (value, max) => String(value || '').trim().slice(0, max)
  const progress = Math.max(0, Math.min(100, Math.round(Number(source.progress) || 0)))
  const lines = [
    '# 完成报告' + index + ' · ' + title,
    '',
    '- 日期：' + (dateKey || '') + (source.time ? ' ' + source.time : ''),
    '- 权重：' + taskboardWeightLabel(source.weight),
    '- 进度：' + progress + '%',
    '- 结果：' + (trim(source.result, 4000) || '（还没有填写结果）'),
  ]
  const content = trim(source.content, 3000)
  if (content) lines.push('', '## 任务内容', content)
  const keanNote = trim(source.keanNote, 4000)
  if (keanNote) lines.push('', '## 可安备注', keanNote)
  const userNote = trim(source.userNote, 4000)
  if (userNote) lines.push('', '## 用户备注', userNote)
  lines.push('', '---', '生成时间：' + taskboardReportStamp(now))
  return lines.join('\n')
}

function normalizeTaskboardStatus(value) {
  const key = String(value === undefined || value === null ? '' : value).trim()
  if (STATUSES.has(key)) return key
  const aliases = {
    '已完成': 'done', '未完成': 'open', '任务进行中': 'doing', '进行中': 'doing', '任务有疑问': 'question', '有疑问': 'question', '疑问': 'question',
  }
  return aliases[key] || ''
}

function clampTaskboardProgress(value, fallback = 0) {
  const number = Number(value)
  return Number.isFinite(number) ? Math.min(100, Math.max(0, Math.round(number))) : fallback
}

function clampTaskboardWeight(value, fallback = 1) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(WEIGHT_MAX, Math.max(WEIGHT_MIN, Math.round(number)))
}

function nextTaskboardIndex(tasks) {
  const used = new Set((Array.isArray(tasks) ? tasks : []).map((task) => Number(task && task.index)).filter((n) => Number.isInteger(n) && n > 0))
  for (let n = 1; n <= 9999; n += 1) if (!used.has(n)) return n
  throw new Error('任务编号满了，请先删掉一些旧任务')
}

function taskboardDateFor(planner, value) {
  const key = typeof value === 'string' ? value.trim() : ''
  if (key && !validDateKey(key)) throw new Error('date 必须是 YYYY-MM-DD')
  return key || planner.activeDate
}

function taskboardTaskView(task) {
  return {
    id: task.id,
    index: task.index,
    time: task.time,
    title: task.title,
    content: task.content,
    status: task.status,
    statusLabel: TASKBOARD_STATUS_LABEL[task.status] || task.status,
    progress: task.progress,
    weight: task.weight,
    weightLabel: taskboardWeightLabel(task.weight),
    result: task.result,
    keanNote: task.keanNote,
    userNote: task.userNote,
    report: task.report,
    reportAt: task.reportAt,
    doingSince: task.doingSince,
    responsibleSession: task.responsibleSession || '',
    responsibleSessionId: task.responsibleSessionId || '',
    displayWindow: task.displayWindow,
    isBig: task.isBig === true,
    parentId: task.parentId || '',
    collapsed: task.collapsed === true,
    repeat: task.repeat || '',
    repeatWeekday: task.repeatWeekday === null || task.repeatWeekday === undefined ? null : task.repeatWeekday,
    repeatFromId: task.repeatFromId || '',
  }
}

function taskboardSummary(planner, dateKey) {
  const board = planner.days[dateKey] || { day: { actual: '', spent: '' }, tasks: [] }
  const tasks = [...board.tasks].sort((a, b) => a.index - b.index)
  const counts = { done: 0, open: 0, doing: 0, question: 0 }
  for (const task of tasks) counts[task.status] = (counts[task.status] || 0) + 1
  const taskIds = new Set(tasks.map((task) => task.id))
  const rootCounts = { done: 0, open: 0, doing: 0, question: 0 }
  for (const task of tasks) {
    if (task.parentId && taskIds.has(task.parentId)) continue
    rootCounts[task.status] = (rootCounts[task.status] || 0) + 1
  }
  return {
    ok: true,
    date: dateKey,
    activeDate: planner.activeDate,
    days: Object.keys(planner.days).sort(),
    counts,
    rootCounts,
    actual: board.day.actual,
    spent: board.day.spent,
    tasks: tasks.map(taskboardTaskView),
  }
}

function findTaskboardTask(planner, args) {
  const explicitDate = typeof args.date === 'string' && args.date.trim() ? taskboardDateFor(planner, args.date) : ''
  const id = args.id === undefined || args.id === null ? '' : String(args.id).trim()
  if (id) {
    const keys = explicitDate ? [explicitDate] : [planner.activeDate, ...Object.keys(planner.days).filter((key) => key !== planner.activeDate)]
    for (const key of keys) {
      const task = planner.days[key] && planner.days[key].tasks.find((item) => item.id === id)
      if (task) return { dateKey: key, task }
    }
    throw new Error('找不到 id=' + id + ' 的任务；先调用 list 看看任务 id')
  }
  const index = Number(args.index)
  const dateKey = explicitDate || planner.activeDate
  if (!Number.isInteger(index) || index < 1) throw new Error('需要用 id 或 index 指定任务；不知道就先调用 list')
  const task = planner.days[dateKey] && planner.days[dateKey].tasks.find((item) => item.index === index)
  if (!task) throw new Error('在 ' + dateKey + ' 找不到编号 #' + index + ' 的任务；先调用 list 看看')
  return { dateKey, task }
}

function taskboardCallerSessionId(exec) {
  const candidates = [
    exec && exec.agent && exec.agent.id,
    exec && exec.agent && exec.agent.sessionId,
    exec && exec.session && exec.session.id,
    exec && exec.sessionId,
    exec && exec.agentId,
  ]
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim()
  }
  return ''
}

async function taskboardSessions() {
  try {
    const result = await listSessionsForBoard()
    return Array.isArray(result.sessions) ? result.sessions : []
  } catch {
    return []
  }
}

async function taskboardSessionPatch(args, sessions) {
  if (Object.prototype.hasOwnProperty.call(args, 'responsibleSessionId')) {
    const id = typeof args.responsibleSessionId === 'string' ? args.responsibleSessionId.trim() : ''
    if (!id) return { responsibleSession: '', responsibleSessionId: '' }
    const found = sessions.find((session) => session.id === id)
    if (found) return { responsibleSession: found.title, responsibleSessionId: found.id }
    const suppliedTitle = typeof args.responsibleSession === 'string' ? args.responsibleSession.trim().slice(0, 120) : ''
    if (sessions.length && !suppliedTitle) throw new Error('找不到负责会话 id=' + id + '；先看 list 里的 responsibleSessionId，或省略让它绑定当前会话')
    return { responsibleSession: suppliedTitle || '当前会话', responsibleSessionId: id.slice(0, 200) }
  }
  if (Object.prototype.hasOwnProperty.call(args, 'responsibleSession')) {
    const title = typeof args.responsibleSession === 'string' ? args.responsibleSession.trim() : ''
    if (!title || title === '当前会话' || title === '未指定' || title === '未指定（只在任务栏提醒）') {
      return { responsibleSession: '', responsibleSessionId: '' }
    }
    const found = sessions.find((session) => session.title === title)
    if (found) return { responsibleSession: found.title, responsibleSessionId: found.id }
    return { responsibleSession: title.slice(0, 120), responsibleSessionId: '' }
  }
  return null
}

function defaultTaskboardSession(exec, sessions) {
  const callerId = taskboardCallerSessionId(exec)
  if (!callerId) return { responsibleSession: '', responsibleSessionId: '' }
  const found = sessions.find((session) => session.id === callerId)
  return { responsibleSession: found ? found.title : '当前会话', responsibleSessionId: callerId }
}

function applyTaskboardPatch(task, patch, dateKey, settings, now) {
  const previousStatus = task.status
  const next = { ...task }
  for (const key of ['title', 'content', 'time', 'result', 'keanNote', 'userNote', 'displayWindow']) {
    if (patch[key] !== undefined) next[key] = String(patch[key]).trim().slice(0, key === 'time' ? 16 : 8000)
  }
  if (patch.responsibleSession !== undefined) next.responsibleSession = String(patch.responsibleSession).trim().slice(0, 120)
  if (patch.responsibleSessionId !== undefined) next.responsibleSessionId = String(patch.responsibleSessionId).trim().slice(0, 200)
  if (patch.isBig !== undefined) next.isBig = patch.isBig === true
  if (patch.parentId !== undefined) next.parentId = String(patch.parentId || '').trim().slice(0, 140)
  if (patch.collapsed !== undefined) next.collapsed = patch.collapsed === true
  if (patch.repeat !== undefined) {
    next.repeat = patch.repeat === 'daily' || patch.repeat === 'weekly' ? patch.repeat : ''
    if (next.repeat !== 'weekly') next.repeatWeekday = null
  }
  if (patch.repeatWeekday !== undefined) {
    const weekday = Number(patch.repeatWeekday)
    next.repeatWeekday = next.repeat === 'weekly' && Number.isInteger(weekday) && weekday >= 0 && weekday <= 6 ? weekday : null
  }
  if (patch.weight !== undefined) next.weight = clampTaskboardWeight(patch.weight, next.weight)
  if (patch.progress !== undefined) next.progress = clampTaskboardProgress(patch.progress, next.progress)
  if (patch.status !== undefined) {
    const status = normalizeTaskboardStatus(patch.status)
    if (!status) throw new Error('status 只能是 open、doing、done、question')
    next.status = status
    if (status === 'doing') {
      if (previousStatus !== 'doing' || !Number.isFinite(Number(next.doingSince)) || Number(next.doingSince) <= 0) next.doingSince = now
    } else {
      next.doingSince = null
    }
    if (status === 'done' && previousStatus !== 'done' && patch.progress === undefined) next.progress = 100
  }
  if (patch.report !== undefined) {
    next.report = String(patch.report).slice(0, 20000)
    next.reportAt = next.report.trim() ? now : null
  }
  if (next.status === 'done' && previousStatus !== 'done' && patch.report === undefined && settings && settings.autoReport) {
    next.report = composeTaskboardReport(next, dateKey, now)
    next.reportAt = now
  }
  return next
}

/**
 * Exported so the behaviour can be tested without registering a live tool.
 * `exec.agent.id` is the calling session, used as the default responsible
 * session for newly created tasks.
 */
export async function executeTaskboardTool(input, exec) {
  const args = input && typeof input === 'object' ? input : {}
  const action = String(args.action || '').trim()
  const allowed = new Set(['list', 'add', 'start', 'update', 'complete', 'question'])
  if (!allowed.has(action)) throw new Error('action 只能是 list、add、start、update、complete、question')
  const now = Date.now()
  const planner = sanitizePlanner(loadPlanner())
  if (action === 'list') {
    return taskboardSummary(planner, taskboardDateFor(planner, args.date))
  }
  const sessions = await taskboardSessions()
  const settings = loadSettings()

  if (action === 'add') {
    const dateKey = taskboardDateFor(planner, args.date)
    const title = typeof args.title === 'string' ? args.title.trim().slice(0, 300) : ''
    if (!title) throw new Error('add 需要 title：先写清要给用户完成什么')
    if (!planner.days[dateKey]) {
      planner.days[dateKey] = sanitizeBoard({ date: dateKey, day: {}, tasks: [] }, dateKey)
    }
    const board = planner.days[dateKey]
    const wantsBig = args.isBig === true
    const parentId = typeof args.parentId === 'string' ? args.parentId.trim().slice(0, 140) : ''
    let parentTask = null
    if (parentId) {
      if (wantsBig) throw new Error('大任务不能再挂到另一个任务下面；只支持一级子任务')
      parentTask = board.tasks.find((item) => item.id === parentId)
      if (!parentTask) throw new Error('找不到 parentId=' + parentId + ' 的大任务；先 list 看看任务 id')
      if (parentTask.parentId) throw new Error('只能把子任务挂到一级大任务下面，不能挂到别的子任务下')
    }
    const status = args.status === undefined ? 'open' : normalizeTaskboardStatus(args.status)
    if (!status) throw new Error('status 只能是 open、doing、done、question')
    const task = {
      id: randomUUID(),
      index: nextTaskboardIndex(board.tasks),
      time: typeof args.time === 'string' && args.time.trim() ? args.time.trim().slice(0, 16) : taskboardDefaultTime(now),
      title,
      content: typeof args.content === 'string' ? args.content.trim().slice(0, 8000) : '',
      status,
      doingSince: status === 'doing' ? now : null,
      progress: args.progress === undefined ? (status === 'done' ? 100 : 0) : clampTaskboardProgress(args.progress),
      weight: clampTaskboardWeight(args.weight, 1),
      report: typeof args.report === 'string' ? args.report.slice(0, 20000) : '',
      reportAt: null,
      result: typeof args.result === 'string' ? args.result.trim().slice(0, 8000) : '',
      userNote: typeof args.userNote === 'string' ? args.userNote.trim().slice(0, 8000) : '',
      keanNote: typeof args.keanNote === 'string' ? args.keanNote.trim().slice(0, 8000) : '',
      displayWindow: typeof args.displayWindow === 'string' && args.displayWindow.trim() ? args.displayWindow.trim().slice(0, 80) : '主窗口',
      responsibleSession: '',
      responsibleSessionId: '',
      isBig: wantsBig,
      parentId,
      collapsed: false,
      repeat: args.repeat === 'daily' || args.repeat === 'weekly' ? args.repeat : '',
      repeatWeekday: Number.isInteger(Number(args.repeatWeekday)) && Number(args.repeatWeekday) >= 0 && Number(args.repeatWeekday) <= 6 ? Number(args.repeatWeekday) : null,
      repeatFromId: '',
    }
    if (status === 'done' && !task.result) throw new Error('创建时如果要直接归已完成，需要 result 写清结果')
    if (status === 'question' && !task.keanNote) throw new Error('创建时如果要直接归任务有疑问，需要用 keanNote 写清卡点')
    const addArgs = { ...args }
    if (!Object.prototype.hasOwnProperty.call(addArgs, 'responsibleSessionId') && typeof addArgs.responsibleSession === 'string'
      && ['当前会话', '未指定', '未指定（只在任务栏提醒）'].includes(addArgs.responsibleSession.trim())) {
      delete addArgs.responsibleSession
    }
    const sessionChoice = (await taskboardSessionPatch(addArgs, sessions)) || defaultTaskboardSession(exec, sessions)
    Object.assign(task, sessionChoice)
    if (parentTask) {
      parentTask.isBig = true
      parentTask.collapsed = false
      if (parentTask.status === 'done' && status !== 'done') {
        parentTask.status = 'open'
        parentTask.doingSince = null
      }
    }
    if (task.report.trim()) task.reportAt = now
    if (task.status === 'done' && settings.autoReport && !task.report.trim()) {
      task.report = composeTaskboardReport(task, dateKey, now)
      task.reportAt = now
    }
    board.tasks.push(task)
    planner.revision = (Number(planner.revision) || 0) + 1
    planner.updatedAt = now
    const saved = sanitizePlanner(planner)
    savePlanner(saved)
    broadcastBoardChange(saved.revision)
    try { ensureUsageBaselines(saved) } catch {}
    const stored = saved.days[dateKey].tasks.find((item) => item.id === task.id) || task
    const summary = taskboardSummary(saved, dateKey)
    return {
      ok: true,
      message: '已记入今日任务栏 #' + stored.index + '：' + stored.title + '（' + TASKBOARD_STATUS_LABEL[stored.status] + '）',
      date: dateKey,
      task: taskboardTaskView(stored),
      counts: summary.counts,
    }
  }

  const found = findTaskboardTask(planner, args)
  const { dateKey } = found
  const current = found.task
  const patch = {}
  for (const key of ['title', 'content', 'time', 'result', 'keanNote', 'userNote', 'report', 'displayWindow']) {
    if (Object.prototype.hasOwnProperty.call(args, key) && args[key] !== undefined) patch[key] = args[key]
  }
  if (args.weight !== undefined) patch.weight = args.weight
  if (args.repeat !== undefined) patch.repeat = args.repeat
  if (args.repeatWeekday !== undefined) patch.repeatWeekday = args.repeatWeekday
  if (args.progress !== undefined) patch.progress = args.progress
  if (args.status !== undefined && action === 'update') patch.status = args.status
  const sessionChoice = await taskboardSessionPatch(args, sessions)
  if (sessionChoice) Object.assign(patch, sessionChoice)
  const boardNow = planner.days[dateKey]
  if (args.collapsed !== undefined) {
    if (typeof args.collapsed !== 'boolean') throw new Error('collapsed 只能是 true 或 false')
    patch.collapsed = args.collapsed
  }
  if (args.isBig !== undefined) {
    if (typeof args.isBig !== 'boolean') throw new Error('isBig 只能是 true 或 false')
    patch.isBig = args.isBig
  }
  if (Object.prototype.hasOwnProperty.call(args, 'parentId')) {
    const pid = typeof args.parentId === 'string' ? args.parentId.trim().slice(0, 140) : ''
    if (pid && pid === current.id) throw new Error('任务不能把自己当作上级大任务')
    if (pid) {
      if (current.isBig || patch.isBig === true) throw new Error('大任务不能挂到另一个任务下面；只支持一级子任务')
      if (args.isBig === true) throw new Error('大任务不能再挂到另一个任务下面；只支持一级子任务')
      const parent = boardNow.tasks.find((item) => item.id === pid)
      if (!parent) throw new Error('找不到 parentId=' + pid + ' 的大任务；先 list 看看任务 id')
      if (parent.parentId) throw new Error('只能把子任务挂到一级大任务下面，不能挂到别的子任务下')
      parent.isBig = true
      parent.collapsed = false
      if (parent.status === 'done') {
        parent.status = 'open'
        parent.doingSince = null
      }
    }
    patch.parentId = pid
  }
  if (patch.isBig === true && current.parentId && !Object.prototype.hasOwnProperty.call(args, 'parentId')) {
    throw new Error('子任务不能直接改成大任务；请先把 parentId 设为空字符串')
  }
  if (patch.isBig === false && boardNow.tasks.some((item) => item.parentId === current.id)) {
    throw new Error('这个大任务下面还有子任务，不能取消大任务')
  }

  if (action === 'start') patch.status = 'doing'
  if (action === 'complete') {
    patch.status = 'done'
    if (!String(args.result || '').trim()) throw new Error('complete 必须带 result：写清做了什么、结果如何')
    if (args.progress === undefined && current.progress < 100) patch.progress = 100
    if (args.report === undefined && current.report && current.status !== 'done') patch.report = ''
  }
  if (action === 'question') {
    patch.status = 'question'
    if (!String(args.keanNote || '').trim()) throw new Error('question 必须带 keanNote：写清为什么有疑问、卡在哪、要问用户什么')
    if (patch.progress === undefined) {
      const currentProgress = Number(current.progress) || 0
      if (currentProgress >= 100) patch.progress = 0
    }
  }
  const next = applyTaskboardPatch(current, patch, dateKey, settings, now)
  if (!String(next.title || '').trim()) throw new Error('任务标题不能为空')
  if (next.status === 'done' && current.status !== 'done' && !String(next.result || '').trim()) {
    throw new Error('改为「已完成」需要 result：写清做了什么、结果如何')
  }
  if (next.status === 'question' && current.status !== 'question' && !String(next.keanNote || '').trim()) {
    throw new Error('改为「任务有疑问」需要 keanNote：写清卡在哪、要问用户什么')
  }
  const index = planner.days[dateKey].tasks.indexOf(current)
  if (index < 0) throw new Error('任务状态已经变化，请先 list 再重试')
  planner.days[dateKey].tasks[index] = next
  planner.revision = (Number(planner.revision) || 0) + 1
  planner.updatedAt = now
  const saved = sanitizePlanner(planner)
  savePlanner(saved)
  broadcastBoardChange(saved.revision)
  if (next.status === 'doing' || current.status !== next.status) {
    try { ensureUsageBaselines(saved) } catch {}
  }
  const stored = saved.days[dateKey].tasks[index]
  const summary = taskboardSummary(saved, dateKey)
  const labels = {
    start: '已开始', update: '已更新', complete: '已完成', question: '已归入「任务有疑问」',
  }
  let message = labels[action] + ' #' + stored.index + '：' + stored.title + '（' + TASKBOARD_STATUS_LABEL[stored.status] + '，' + stored.progress + '%）'
  if (action === 'complete' && stored.reportAt) message += '；完成报告已生成'
  return {
    ok: true,
    message,
    date: dateKey,
    task: taskboardTaskView(stored),
    counts: summary.counts,
  }
}

export function apply(ctx) {
  ctx.effect(() => {
    serviceCtx = ctx
    try { ensureUsageBaselines(loadPlanner()) } catch {}
    startReminderScheduler()
    // The API mutates local task data, so require the DSH owner session on
    // every route this plugin registers. The separate desktop-window server
    // keeps its own unguessable token URL and does not use this route.
    const dispose = ctx.webServer.register({ kind: 'prefix', path: API_PREFIX, handler: createHandler(), auth: 'required' })
    scheduleAutoStartWindow(4500)
    return () => {
      if (typeof dispose === 'function') dispose()
      closeDesktopWindowServer()
      stopReminderScheduler()
      cancelAutoStartWindow()
      if (serviceCtx === ctx) serviceCtx = null
    }
  }, `${name}:http`)
  ctx.inject(['tools'], (toolCtx) => {
    // Keep the registration in the injected scope, exactly like other tool
    // plugins: the registry owns the effect and removes it when the scope ends.
    toolCtx.tools.register(TASKBOARD_TOOL_SPEC)
  })
  ctx.inject(['systemPrompt'], (promptCtx) => {
    promptCtx.effect(() => {
      const dispose = promptCtx.systemPrompt.section({
        name: 'today-taskboard:workflow',
        order: 620,
        text: TASKBOARD_WORKFLOW_PROMPT,
      })
      return () => { if (typeof dispose === 'function') dispose() }
    }, `${name}:workflow-prompt`)
  })
}
