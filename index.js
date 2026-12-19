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
import { mkdirSync, readFileSync, writeFileSync, renameSync, unlinkSync, existsSync } from 'node:fs'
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
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/
const DESKTOP_WINDOW_FILES = Object.freeze({
  '': ['window.html', 'text/html; charset=utf-8'],
  'window.css': ['window.css', 'text/css; charset=utf-8'],
  'window.js': ['window.js', 'text/javascript; charset=utf-8'],
  'icon.svg': ['icon.svg', 'image/svg+xml; charset=utf-8'],
})
let desktopWindow = null
const REMINDER_WINDOW_MS = 15 * 60 * 1000
const REMINDER_REPEAT_MS = 60 * 1000
const REMINDER_CHECK_MS = 10 * 1000
const REMINDER_KEEP_MS = 14 * 24 * 60 * 60 * 1000
let reminderEvents = []
let reminderTimer = null
let autoStartTimer = null
let reminderCache = { file: '', state: null }
let doingSettingsCache = { file: '', settings: null }
let usageBaselineCache = { file: '', state: null }
let serviceCtx = null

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
    })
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
    return { version: 2, activeDate: board.date, days: { [board.date]: board } }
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
    return { version: 2, activeDate: board.date, days: { [board.date]: board } }
  }
  return { version: 2, activeDate, days }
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
  } catch (error) {
    try { unlinkSync(temporary) } catch {}
    throw error
  }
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

function freshUsageBaselineState() {
  return { version: 1, baselines: {} }
}

function loadUsageBaselineState() {
  const file = usageFile()
  if (usageBaselineCache.file === file && usageBaselineCache.state) return usageBaselineCache.state
  const state = freshUsageBaselineState()
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
    if (raw && typeof raw === 'object' && raw.baselines && typeof raw.baselines === 'object' && !Array.isArray(raw.baselines)) {
      let count = 0
      for (const [taskId, item] of Object.entries(raw.baselines)) {
        if (count >= MAX_TASKS * MAX_DAYS) break
        if (!item || typeof item !== 'object') continue
        const sessionId = text(item.sessionId, 200).trim()
        const at = Number(item.at)
        const totals = emptyUsageTotals()
        const source = item.totals && typeof item.totals === 'object' ? item.totals : {}
        for (const key of USAGE_BUCKETS) {
          const n = Number(source[key])
          totals[key] = Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
        }
        if (!sessionId || !/^[A-Za-z0-9._-]{1,200}$/.test(sessionId) || !Number.isFinite(at) || at <= 0) continue
        state.baselines[text(taskId, 140).trim()] = { sessionId, at: Math.round(at), totals, model: text(item.model, 80) }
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

/** Create or reset a task's start marker when it gets (or changes) a session. */
export function ensureUsageBaselines(planner, now = Date.now()) {
  const state = loadUsageBaselineState()
  const seen = new Set()
  let changed = false
  for (const task of iterPlannerTasks(planner)) {
    if (seen.has(task.id)) continue
    seen.add(task.id)
    const sessionId = text(task.responsibleSessionId, 200).trim()
    if (!sessionId) {
      if (state.baselines[task.id]) { delete state.baselines[task.id]; changed = true }
      continue
    }
    const baseline = state.baselines[task.id]
    if (!baseline || baseline.sessionId !== sessionId) {
      const current = readSessionUsage(sessionId)
      state.baselines[task.id] = {
        sessionId,
        at: Math.round(now),
        totals: current ? current.totals : emptyUsageTotals(),
        model: current ? current.model : '',
      }
      changed = true
    }
  }
  for (const id of Object.keys(state.baselines)) {
    if (!seen.has(id)) { delete state.baselines[id]; changed = true }
  }
  if (changed) saveUsageBaselineState(state)
  return changed
}

/**
 * Token and estimated CNY delta for every task with a responsible session.
 * Tasks without one are intentionally absent (the UI says "未计量").
 */
export function usageSnapshot(planner, now = Date.now()) {
  try { ensureUsageBaselines(planner, now) } catch {}
  const state = loadUsageBaselineState()
  const result = {}
  const cache = new Map()
  for (const task of iterPlannerTasks(planner)) {
    const sessionId = text(task.responsibleSessionId, 200).trim()
    if (!sessionId) continue
    const baseline = state.baselines[task.id]
    if (!baseline || baseline.sessionId !== sessionId) continue
    let current = cache.get(sessionId)
    if (current === undefined) {
      current = readSessionUsage(sessionId)
      cache.set(sessionId, current)
    }
    const tokens = emptyUsageTotals()
    let total = 0
    for (const key of USAGE_BUCKETS) {
      const diff = (current ? current.totals[key] : 0) - baseline.totals[key]
      tokens[key] = Math.max(0, diff)
      total += tokens[key]
    }
    const model = (current && current.model) || baseline.model || 'deepseek-flash'
    const cost = usageCostCny(tokens, model, now)
    result[task.id] = {
      sessionId,
      at: baseline.at,
      model,
      peak: isUsagePeak(now),
      tokens: { ...tokens, total },
      costCny: cost === null ? null : Math.round(cost * 1e6) / 1e6,
    }
  }
  return result
}

/** Reminder settings and fired-task marks live beside the board, never inside it. */
export function reminderFile() {
  return path.join(path.dirname(dataFile()), 'reminder-state.json')
}

function freshReminderState() {
  return { version: 1, enabled: true, fired: {} }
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
    }
  } catch {}
  reminderCache = { file, state }
  return state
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

function loadSettings() {
  const file = settingsFile()
  if (doingSettingsCache.file === file && doingSettingsCache.settings) return doingSettingsCache.settings
  const settings = {
    version: 1,
    doingQuestionMinutes: DOING_TIMEOUT_DEFAULT_MINUTES,
    autoReport: DEFAULT_AUTO_REPORT,
    autoStart: DEFAULT_AUTO_START,
  }
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'))
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      settings.doingQuestionMinutes = normalizeDoingMinutes(raw.doingQuestionMinutes)
      if (typeof raw.autoReport === 'boolean') settings.autoReport = raw.autoReport
      if (typeof raw.autoStart === 'boolean') settings.autoStart = raw.autoStart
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
    defaultAutoReport: DEFAULT_AUTO_REPORT,
    defaultAutoStart: DEFAULT_AUTO_START,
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
    try { savePlanner(planner) } catch {}
  }
  return result.moved
}

function setSettingsPatch(patch) {
  const body = patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {}
  const hasMinutes = Object.prototype.hasOwnProperty.call(body, 'doingQuestionMinutes')
  const hasAutoReport = Object.prototype.hasOwnProperty.call(body, 'autoReport')
  const hasAutoStart = Object.prototype.hasOwnProperty.call(body, 'autoStart')
  if (!hasMinutes && !hasAutoReport && !hasAutoStart) {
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
  try {
    saveSettings(next)
  } catch {
    throw Object.assign(new Error('设置没有保存成功'), { status: 500 })
  }
  if (hasMinutes) { try { checkReminders() } catch {} }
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
  return { enabled: state.enabled, events: pruneReminderEvents(now) }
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
  let planner
  try { planner = loadPlanner() } catch { return [] }
  let events = []
  try { events = collectDueReminders(planner, state, now) } catch { return [] }
  const pruned = pruneFiredReminders(state, now)
  if (events.length || pruned) {
    try { saveReminderState(state) } catch {}
  }
  if (events.length) {
    const liveUntil = now + REMINDER_REPEAT_MS
    const stored = events.map((event) => ({ ...event, expiresAt: liveUntil }))
    reminderEvents = [...pruneReminderEvents(now), ...stored].slice(-20)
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
  showSystemNotification(event).catch(() => {})
  if (event.responsibleSessionId) deliverReminderToSession(event).catch(() => {})
  return { event, reminder: currentReminderPayload(now) }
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

async function deliverReminderToSession(event) {
  const sessionId = String(event.responsibleSessionId || '').trim()
  if (!sessionId) return null
  const controller = getHostService('sessionController')
  const delivery = {
    sessionId,
    title: String(event.responsibleSession || '').slice(0, 120),
    at: Date.now(),
    ok: false,
  }
  if (!controller || typeof controller.prompt !== 'function') {
    delivery.error = 'DSH 会话服务暂时不可用'
    event.sessionDelivery = delivery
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
  return delivery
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
  if (!state || !state.server) return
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
        const planner = sanitizePlanner(body && (body.planner || body.board))
        savePlanner(planner)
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
  const state = { token: randomBytes(24).toString('hex'), server: null, url: '' }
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
      resolve()
    })
  })
}

async function openDesktopWindow() {
  const state = await ensureDesktopWindowServer()
  const browser = browserCandidates().find((candidate) => existsSync(candidate))
  if (browser) {
    try {
      const profileDir = path.join(path.dirname(dataFile()), 'desktop-window-profile')
      mkdirSync(profileDir, { recursive: true, mode: 0o700 })
      await spawnDetached(browser, [
        `--app=${state.url}`,
        `--user-data-dir=${profileDir}`,
        '--inprivate',
        '--window-size=500,840',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-sync',
      ], false)
      return { ok: true, windowed: true, browser: path.basename(browser) }
    } catch {}
  }
  try {
    // No app window available: a normal browser tab also runs the same page.
    await spawnDetached('cmd.exe', ['/c', 'start', '', state.url], true)
    return { ok: true, windowed: false }
  } catch (error) {
    throw Object.assign(new Error('没能打开桌面窗口：' + String((error && error.message) || error).slice(0, 160)), { status: 500 })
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
      if (!isState && !isPopout && !isReminder && !isSettings && !isSessions) {
        sendJson(res, 404, { ok: false, error: '没有这个任务栏接口' })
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
        const planner = sanitizePlanner(body && (body.planner || body.board))
        savePlanner(planner)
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

export function apply(ctx) {
  ctx.effect(() => {
    serviceCtx = ctx
    try { ensureUsageBaselines(loadPlanner()) } catch {}
    startReminderScheduler()
    const dispose = ctx.webServer.register({ kind: 'prefix', path: API_PREFIX, handler: createHandler() })
    scheduleAutoStartWindow(4500)
    return () => {
      if (typeof dispose === 'function') dispose()
      closeDesktopWindowServer()
      stopReminderScheduler()
      cancelAutoStartWindow()
      if (serviceCtx === ctx) serviceCtx = null
    }
  }, `${name}:http`)
}
