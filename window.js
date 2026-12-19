(() => {
  'use strict'

  const ALL = '*'
  const DEFAULT_WINDOW = '主窗口'
  const TABS = [
    { key: 'done', label: '已完成', tone: 'done' },
    { key: 'open', label: '未完成', tone: 'open' },
    { key: 'doing', label: '任务进行中', tone: 'doing' },
    { key: 'question', label: '任务有疑问', tone: 'question' },
  ]
  const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
  const CAL_HEAD = ['一', '二', '三', '四', '五', '六', '日']
  const REMINDER_SEEN_KEY = 'today-taskboard-reminder-seen-v1'
  const WEIGHTS = [
    { value: 1, label: '1级 · 简单做完就行' },
    { value: 2, label: '2级 · 需要认真做完' },
    { value: 3, label: '3级 · 需要持续跟进' },
    { value: 4, label: '4级 · 优先级较高·持续跟进' },
    { value: 5, label: '5级 · 最高优先级·持续跟进' },
  ]
  function weightOf(task) {
    const number = Math.round(Number(task && task.weight))
    return Number.isFinite(number) ? Math.min(5, Math.max(1, number)) : 1
  }
  function weightLabel(value) {
    const found = WEIGHTS.find((item) => item.value === weightOf({ weight: value }))
    return found ? found.label : WEIGHTS[0].label
  }
  function reportStamp(ms) {
    const date = new Date(ms || Date.now())
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate()) +
      ' ' + pad2(date.getHours()) + ':' + pad2(date.getMinutes())
  }
  function composeCompletionReport(task, dateKey, now = Date.now()) {
    const source = task && typeof task === 'object' ? task : {}
    const title = String(source.title || '').trim() || '未命名任务'
    const index = source.index === undefined || source.index === null || source.index === '' ? '' : ' #' + source.index
    const trim = (value, max) => String(value || '').trim().slice(0, max)
    const progress = Math.max(0, Math.min(100, Math.round(Number(source.progress) || 0)))
    const lines = [
      '# 完成报告' + index + ' · ' + title,
      '',
      '- 日期：' + (dateKey || '') + (source.time ? ' ' + source.time : ''),
      '- 权重：' + weightLabel(source.weight),
      '- 进度：' + progress + '%',
      '- 结果：' + (trim(source.result, 4000) || '（还没有填写结果）'),
    ]
    const content = trim(source.content, 3000)
    if (content) lines.push('', '## 任务内容', content)
    const keanNote = trim(source.keanNote, 4000)
    if (keanNote) lines.push('', '## 可安备注', keanNote)
    const userNote = trim(source.userNote, 4000)
    if (userNote) lines.push('', '## 用户备注', userNote)
    lines.push('', '---', '生成时间：' + reportStamp(now))
    return lines.join('\n')
  }
  function formatTokens(value) {
    const number = Math.max(0, Math.round(Number(value) || 0))
    return number.toLocaleString('en-US')
  }
  function formatCny(value) {
    const number = Number(value)
    if (value === null || value === undefined || !Number.isFinite(number)) return ''
    if (number === 0) return '¥0.00'
    if (number < 0.01) return '¥' + number.toFixed(4)
    return '¥' + number.toFixed(3)
  }
  function usageClock(ms) {
    const date = new Date(Number(ms) || 0)
    if (!Number.isFinite(date.getTime())) return ''
    return pad2(date.getHours()) + ':' + pad2(date.getMinutes())
  }
  function usageTitle(info) {
    const t = (info && info.tokens) || {}
    const parts = [
      '未缓存输入 ' + formatTokens(t.uncachedInputTokens) + ' tok',
      '缓存命中 ' + formatTokens(t.cacheReadTokens) + ' tok',
      '输出 ' + formatTokens(t.outputTokens) + ' tok',
    ]
    if (Number(t.cacheWriteTokens) > 0) parts.push('缓存写入 ' + formatTokens(t.cacheWriteTokens) + ' tok')
    parts.push('合计 ' + formatTokens(t.total) + ' tok')
    return parts.join(' · ') + (info && info.model ? ' · ' + info.model : '') +
      ' · 按 DeepSeek 官方价估算（人民币），不是账单金额'
  }

  const state = {
    planner: null,
    activeDate: '',
    tab: 'open',
    filter: ALL,
    calendarOpen: false,
    calYear: 2026,
    calMonth: 12,
    pendingDeleteId: null,
    openNotes: new Set(),
    revision: 0,
    savedRevision: 0,
    saveTimer: null,
    saving: false,
    savingPromise: null,
    saveAgain: false,
    toastTimer: null,
    fatal: null,
    reminderEnabled: true,
    doingMinutes: 30,
    doingDraft: '30',
    doingSaving: false,
    doingError: '',
    autoReport: true,
    autoStart: true,
    settingBusy: '',
    reminderSeen: new Set(),
    reminderDismissTimer: null,
    audioCtx: null,
    sessions: [],
    sessionSections: [],
    sessionsMeta: { loading: true, error: '', archivedHidden: 0 },
    sessionBusy: null,
    sessionNotice: '',
    remindingId: null,
    usage: {},
    dayOpen: false,
  }

  const $ = (id) => document.getElementById(id)
  const pad2 = (value) => String(value).padStart(2, '0')
  const shortError = (error) => {
    const text = (error && (error.message || String(error))) || '未知错误'
    return String(text).slice(0, 180)
  }

  function h(tag, attrs, ...children) {
    const node = document.createElement(tag)
    if (attrs) {
      for (const [key, value] of Object.entries(attrs)) {
        if (value === null || value === undefined || value === false) continue
        if (key === 'class') node.className = value
        else if (key === 'dataset') Object.assign(node.dataset, value)
        else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value)
        else if (['value', 'checked', 'disabled', 'selected', 'open', 'hidden', 'textContent'].includes(key)) node[key] = value
        else node.setAttribute(key, value === true ? '' : String(value))
      }
    }
    append(node, children)
    return node
  }

  function append(node, children) {
    for (const child of children.flat(Infinity)) {
      if (child === null || child === undefined || child === false) continue
      node.append(child.nodeType ? child : document.createTextNode(String(child)))
    }
  }

  function validKey(value) {
    if (typeof value !== 'string') return null
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
    if (!match) return null
    const year = Number(match[1])
    const month = Number(match[2])
    const date = Number(match[3])
    const test = new Date(year, month - 1, date)
    if (test.getFullYear() !== year || test.getMonth() !== month - 1 || test.getDate() !== date) return null
    return value
  }

  function todayKey() {
    const now = new Date()
    return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`
  }

  function parseKey(key) {
    const parts = key.split('-').map(Number)
    return new Date(parts[0], parts[1] - 1, parts[2])
  }

  function keyOf(year, month, date) {
    return `${year}-${pad2(month)}-${pad2(date)}`
  }

  function ensureDay(planner, key) {
    if (!planner.days[key] || typeof planner.days[key] !== 'object') {
      planner.days[key] = { date: key, day: { actual: '', spent: '' }, tasks: [] }
    }
    const entry = planner.days[key]
    if (!entry.day || typeof entry.day !== 'object') entry.day = { actual: '', spent: '' }
    if (typeof entry.day.actual !== 'string') entry.day.actual = ''
    if (typeof entry.day.spent !== 'string') entry.day.spent = ''
    if (!Array.isArray(entry.tasks)) entry.tasks = []
    return entry
  }

  function currentDay() {
    return ensureDay(state.planner, state.activeDate)
  }

  function collectWindows() {
    const windows = ['主窗口']
    for (const entry of Object.values(state.planner.days)) {
      for (const task of entry.tasks || []) {
        const name = task.displayWindow || DEFAULT_WINDOW
        if (!windows.includes(name)) windows.push(name)
      }
    }
    return windows
  }

  function setSaveState(kind, text) {
    const node = $('saveState')
    if (!node) return
    node.dataset.state = kind
    node.textContent = text
  }

  function showToast(text) {
    const node = $('toast')
    if (!node) return
    node.textContent = text
    node.hidden = false
    clearTimeout(state.toastTimer)
    state.toastTimer = setTimeout(() => { node.hidden = true }, 4200)
  }

  function loadSeenReminders() {
    try {
      const raw = JSON.parse(sessionStorage.getItem(REMINDER_SEEN_KEY) || '[]')
      if (Array.isArray(raw)) return new Set(raw.filter((item) => typeof item === 'string').slice(-100))
    } catch {}
    return new Set()
  }

  function rememberSeenReminder(id) {
    state.reminderSeen.add(id)
    try { sessionStorage.setItem(REMINDER_SEEN_KEY, JSON.stringify(Array.from(state.reminderSeen).slice(-100))) } catch {}
  }

  function dismissReminder() {
    const node = $('reminderBanner')
    if (node) node.hidden = true
    clearTimeout(state.reminderDismissTimer)
    state.reminderDismissTimer = null
  }

  function updateReminderToggle() {
    const button = $('reminderToggle')
    if (!button) return
    button.textContent = state.reminderEnabled ? '🔔 提醒：开' : '🔕 提醒：关'
    button.setAttribute('aria-pressed', state.reminderEnabled ? 'true' : 'false')
    button.title = state.reminderEnabled ? '任务到点会提醒；点一下关掉提醒' : '提醒已关闭；点一下打开提醒'
    const settingsButton = $('settingsReminder')
    if (settingsButton) {
      settingsButton.textContent = state.reminderEnabled ? '已开启' : '已关闭'
      settingsButton.setAttribute('aria-pressed', state.reminderEnabled ? 'true' : 'false')
    }
  }

  function syncSettingsPanel() {
    const button = $('settingsBtn')
    const panel = $('settingsPanel')
    if (!button || !panel) return
    const open = !panel.hidden
    button.textContent = open ? '⚙ 收起' : '⚙ 设置'
    button.setAttribute('aria-expanded', open ? 'true' : 'false')
    const input = $('settingsDoing')
    if (input && document.activeElement !== input) input.value = state.doingDraft
    const error = $('settingsDoingError')
    if (error) {
      const text = state.doingError || ''
      error.textContent = text
      error.hidden = !text
    }
    const saveButton = $('settingsDoingSave')
    if (saveButton) saveButton.disabled = state.doingSaving
    const autoReportButton = $('settingsAutoReport')
    if (autoReportButton) {
      autoReportButton.textContent = state.settingBusy === 'autoReport' ? '保存中…' : (state.autoReport ? '已开启' : '已关闭')
      autoReportButton.setAttribute('aria-pressed', state.autoReport ? 'true' : 'false')
      autoReportButton.disabled = state.settingBusy === 'autoReport'
    }
    const autoStartButton = $('settingsAutoStart')
    if (autoStartButton) {
      autoStartButton.textContent = state.settingBusy === 'autoStart' ? '保存中…' : (state.autoStart ? '已开启' : '已关闭')
      autoStartButton.setAttribute('aria-pressed', state.autoStart ? 'true' : 'false')
      autoStartButton.disabled = state.settingBusy === 'autoStart'
    }
  }

  function toggleSettingsPanel(open) {
    const panel = $('settingsPanel')
    if (!panel) return
    panel.hidden = typeof open === 'boolean' ? !open : !panel.hidden
    if (!panel.hidden && panel.scrollTo) panel.scrollTo(0, 0)
    syncSettingsPanel()
  }

  function playReminderChime() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext
      if (!Ctx) return
      state.audioCtx = state.audioCtx || new Ctx()
      const ctx = state.audioCtx
      if (ctx.state === 'suspended') ctx.resume().catch(() => {})
      const start = ctx.currentTime + 0.03
      ;[880, 1174.66].forEach((frequency, index) => {
        const oscillator = ctx.createOscillator()
        const gain = ctx.createGain()
        const at = start + index * 0.26
        oscillator.type = 'sine'
        oscillator.frequency.value = frequency
        gain.gain.setValueAtTime(0.0001, at)
        gain.gain.exponentialRampToValueAtTime(0.2, at + 0.02)
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.22)
        oscillator.connect(gain)
        gain.connect(ctx.destination)
        oscillator.start(at)
        oscillator.stop(at + 0.25)
      })
    } catch {}
  }

  function showReminder(event) {
    if (!event || typeof event.id !== 'string' || state.reminderSeen.has(event.id)) return
    rememberSeenReminder(event.id)
    const node = $('reminderBanner')
    if (!node) return
    node.replaceChildren(
      h('span', { class: 'reminder-mark', 'aria-hidden': 'true' }, '⏰'),
      h('div', { class: 'reminder-body' },
        h('div', { class: 'reminder-head' }, `${event.time || ''} · ${event.title || '任务到点了'}`),
        h('div', { class: 'reminder-text' }, event.content || '到点了，该做这件事了')),
      h('button', {
        type: 'button', class: 'reminder-close', title: '知道了，先收起', 'aria-label': '知道了，收起提醒',
        onClick: dismissReminder,
      }, '×'))
    node.hidden = false
    clearTimeout(state.reminderDismissTimer)
    state.reminderDismissTimer = setTimeout(() => { node.hidden = true }, 30000)
    playReminderChime()
  }

  function applyReminderPayload(reminder) {
    if (!reminder || typeof reminder !== 'object') return
    state.reminderEnabled = reminder.enabled !== false
    updateReminderToggle()
    if (Array.isArray(reminder.events)) for (const event of reminder.events) showReminder(event)
  }

  function applySettingsPayload(settings) {
    if (!settings || typeof settings !== 'object') return
    if (typeof settings.autoReport === 'boolean') state.autoReport = settings.autoReport
    if (typeof settings.autoStart === 'boolean') state.autoStart = settings.autoStart
    syncSettingsPanel()
    const minutes = Number(settings.doingQuestionMinutes)
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 1440) return
    state.doingMinutes = Math.round(minutes)
    const focused = document.activeElement
    if (!focused || (focused.id !== 'tbk-doing-minutes' && focused.id !== 'settingsDoing')) state.doingDraft = String(state.doingMinutes)
  }

  async function saveDoingMinutes() {
    if (state.doingSaving) return
    const raw = String(state.doingDraft).trim()
    if (!/^\d+$/.test(raw) || Number(raw) < 1 || Number(raw) > 1440) {
      state.doingError = '请输入 1–1440 之间的整数分钟'
      render(false)
      return
    }
    state.doingSaving = true
    state.doingError = ''
    render(false)
    try {
      const response = await fetch('settings', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ doingQuestionMinutes: Number(raw) }),
      })
      let data = null
      try { data = await response.json() } catch {}
      if (!response.ok || !data || data.ok !== true) throw new Error((data && data.error) || ('HTTP ' + response.status))
      state.doingSaving = false
      applySettingsPayload(data.settings)
      applyReminderPayload(data.reminder)
      if (data.planner && data.planner.days && typeof data.planner.days === 'object' &&
          JSON.stringify(data.planner) !== JSON.stringify(state.planner)) {
        applyPlanner(data.planner, false)
      }
      render(false)
      showToast(`已保存：进行中超过 ${state.doingMinutes} 分钟会自动转入「任务有疑问」`)
    } catch (error) {
      state.doingSaving = false
      state.doingError = '保存失败：' + shortError(error)
      render(false)
    }
  }

  async function updateSettingFlag(key, next, okText) {
    if (state.settingBusy) return
    state.settingBusy = key
    syncSettingsPanel()
    try {
      const response = await fetch('settings', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ [key]: next }),
      })
      let data = null
      try { data = await response.json() } catch {}
      if (!response.ok || !data || data.ok !== true) throw new Error((data && data.error) || ('HTTP ' + response.status))
      state.settingBusy = ''
      applySettingsPayload(data.settings)
      applyReminderPayload(data.reminder)
      if (data.planner && data.planner.days && typeof data.planner.days === 'object' &&
          JSON.stringify(data.planner) !== JSON.stringify(state.planner)) {
        applyPlanner(data.planner, false)
      }
      render(false)
      showToast(okText || '设置已保存')
    } catch (error) {
      state.settingBusy = ''
      syncSettingsPanel()
      showToast('设置没保存成功：' + shortError(error))
    }
  }

  async function toggleReminder() {
    const next = !state.reminderEnabled
    state.reminderEnabled = next
    updateReminderToggle()
    try {
      const response = await fetch('reminder', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: next }),
      })
      let data = null
      try { data = await response.json() } catch {}
      if (!response.ok || !data || data.ok !== true) throw new Error((data && data.error) || ('HTTP ' + response.status))
      applyReminderPayload(data.reminder)
      if (next) playReminderChime()
      showToast(next ? '到点提醒已打开' : '到点提醒已关闭')
    } catch (error) {
      state.reminderEnabled = !next
      updateReminderToggle()
      showToast('提醒开关没改成：' + shortError(error))
    }
  }

  function markDirty() {
    state.revision += 1
    setSaveState('saving', '正在保存…')
    if (state.saveTimer) clearTimeout(state.saveTimer)
    state.saveTimer = setTimeout(() => {
      state.saveTimer = null
      flushSave()
    }, 380)
  }

  async function flushSave() {
    if (state.saveTimer) { clearTimeout(state.saveTimer); state.saveTimer = null }
    if (!state.planner) return
    if (state.saving) { state.saveAgain = true; return state.savingPromise }
    state.saving = true
    state.saveAgain = false
    const sentRevision = state.revision
    const payload = JSON.stringify({ planner: state.planner })
    state.savingPromise = (async () => {
      try {
        const response = await fetch('state', {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: payload,
        })
        let data = null
        try { data = await response.json() } catch {}
        if (!response.ok || !data || data.ok !== true) {
          throw new Error((data && data.error) || ('HTTP ' + response.status))
        }
        applyReminderPayload(data.reminder)
        applySettingsPayload(data.settings)
        if (state.revision === sentRevision) {
          state.savedRevision = sentRevision
          setSaveState('saved', '已保存在本机')
        } else {
          state.saveAgain = true
        }
      } catch (error) {
        setSaveState('error', '保存失败 · 点刷新重试')
        showToast('保存失败：' + shortError(error))
        if (state.revision !== sentRevision) state.saveAgain = true
      } finally {
        state.saving = false
        state.savingPromise = null
        if (state.saveAgain) { state.saveAgain = false; flushSave() }
      }
    })()
    return state.savingPromise
  }

  function applyPlanner(incoming, initial) {
    state.planner = incoming
    if (initial) {
      state.activeDate = validKey(incoming.activeDate) || todayKey()
      const active = parseKey(state.activeDate)
      state.calYear = active.getFullYear()
      state.calMonth = active.getMonth() + 1
      state.tab = 'open'
      state.filter = ALL
      state.calendarOpen = false
      state.pendingDeleteId = null
      state.openNotes.clear()
    }
    ensureDay(state.planner, state.activeDate)
    if (state.filter !== ALL && !collectWindows().includes(state.filter)) state.filter = ALL
    const day = state.planner.days[state.activeDate]
    if (state.pendingDeleteId && !day.tasks.some((task) => task.id === state.pendingDeleteId)) state.pendingDeleteId = null
  }

  async function syncFromServer(initial, announce) {
    const response = await fetch('state', { cache: 'no-store' })
    let data = null
    try { data = await response.json() } catch {}
    if (!response.ok || !data || data.ok !== true || !data.planner) {
      throw new Error((data && data.error) || ('HTTP ' + response.status))
    }
    const incoming = data.planner
    if (!incoming.days || typeof incoming.days !== 'object') throw new Error('记录格式不对')
    applyReminderPayload(data.reminder)
    applySettingsPayload(data.settings)
    const beforeUsage = JSON.stringify(state.usage)
    if (data.usage && typeof data.usage === 'object') state.usage = data.usage
    const usageChanged = beforeUsage !== JSON.stringify(state.usage)
    const before = state.planner ? JSON.stringify(state.planner) : ''
    const after = JSON.stringify(incoming)
    if (initial) {
      applyPlanner(incoming, true)
      state.savedRevision = state.revision
      setSaveState('saved', '已保存在本机')
      render(true)
      return
    }
    if (state.revision !== state.savedRevision) return
    if (after !== before) {
      applyPlanner(incoming, false)
      render(false)
      if (announce) showToast('已刷新为最新记录')
    } else if (announce) {
      if (usageChanged) render(false)
      showToast('已经是最新记录')
    } else if (usageChanged) {
      render(false)
    }
    setSaveState('saved', '已保存在本机')
  }

  async function loadSessions(quiet, manual) {
    if (!quiet) state.sessionsMeta = { ...state.sessionsMeta, loading: true, error: '' }
    try {
      const response = await fetch('sessions', { cache: 'no-store' })
      let data = null
      try { data = await response.json() } catch {}
      if (!response.ok || !data || data.ok !== true) throw new Error((data && data.error) || ('HTTP ' + response.status))
      const next = Array.isArray(data.sessions) ? data.sessions : []
      const nextSections = Array.isArray(data.sections) ? data.sections : []
      const changed = JSON.stringify(next) !== JSON.stringify(state.sessions) ||
        JSON.stringify(nextSections) !== JSON.stringify(state.sessionSections)
      state.sessions = next
      state.sessionSections = nextSections
      const hidden = Number(data.archivedHidden) || 0
      state.sessionsMeta = { loading: false, error: '', archivedHidden: hidden }
      if (manual) {
        showToast('已重新扫描：' + next.length + ' 个可选会话' + (hidden ? '，已隐藏 ' + hidden + ' 条归档' : ''))
        if (state.planner) render(false)
      } else if (changed && state.planner) {
        const focused = document.activeElement
        const editing = focused && ['INPUT', 'TEXTAREA', 'SELECT'].includes(focused.tagName)
        if (!editing) render(false)
      }
    } catch (error) {
      state.sessionsMeta = { loading: false, error: shortError(error) }
      if (!quiet && state.planner) render(false)
    }
  }

  async function createSessionFor(task) {
    if (state.sessionBusy) return
    state.sessionBusy = task.id
    state.sessionNotice = ''
    render(false)
    try {
      const rawTitle = String(task.title || '').trim()
      const title = (rawTitle ? '任务：' + rawTitle : '新任务会话').slice(0, 60)
      const response = await fetch('sessions', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'create', title }),
      })
      let data = null
      try { data = await response.json() } catch {}
      if (!response.ok || !data || data.ok !== true || !data.session || !data.session.id) {
        throw new Error((data && data.error) || ('新建会话失败（HTTP ' + response.status + '）'))
      }
      const created = data.session
      state.sessions = [created, ...state.sessions.filter((item) => item.id !== created.id)]
      task.responsibleSessionId = created.id
      task.responsibleSession = created.title
      state.sessionBusy = null
      markDirty()
      render(false)
      showToast('已新建会话「' + created.title + '」，并设为这条任务的负责会话')
      void loadSessions(true)
    } catch (error) {
      state.sessionBusy = null
      state.sessionNotice = '新建会话没成功：' + shortError(error)
      render(false)
    }
  }

  async function remindNow(task) {
    if (!task || state.remindingId) return
    state.remindingId = task.id
    render(false)
    try {
      const response = await fetch('reminder', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'remind', dateKey: state.activeDate, taskId: task.id }),
      })
      let data = null
      try { data = await response.json() } catch {}
      if (!response.ok || !data || data.ok !== true) throw new Error((data && data.error) || ('手动提醒失败（HTTP ' + response.status + '）'))
      if (data.reminder) applyReminderPayload(data.reminder)
      else if (data.event) showToast('已手动提醒：' + data.event.title)
    } catch (error) {
      showToast('手动提醒没发出去：' + shortError(error))
    } finally {
      state.remindingId = null
      render(false)
    }
  }

  async function init() {
    state.fatal = null
    try {
      await syncFromServer(true, false)
      void loadSessions(true)
    } catch (error) {
      state.fatal = shortError(error)
      render()
    }
  }

  async function refreshNow() {
    try {
      if (state.revision > state.savedRevision) await flushSave()
      await syncFromServer(false, true)
    } catch (error) {
      showToast('刷新失败：' + shortError(error))
    }
  }

  async function poll() {
    if (document.hidden || state.fatal || !state.planner || state.saving || state.saveTimer) return
    if (state.revision !== state.savedRevision) return
    try {
      const response = await fetch('state', { cache: 'no-store' })
      if (!response.ok) return
      const data = await response.json()
      if (!data || data.ok !== true) return
      applyReminderPayload(data.reminder)
      applySettingsPayload(data.settings)
      if (!data.planner || state.revision !== state.savedRevision) return
      const focused = document.activeElement
      if (focused && ['INPUT', 'TEXTAREA', 'SELECT'].includes(focused.tagName)) return
      const incoming = data.planner
      const beforeUsage = JSON.stringify(state.usage)
      if (data.usage && typeof data.usage === 'object') state.usage = data.usage
      const usageChanged = beforeUsage !== JSON.stringify(state.usage)
      if (JSON.stringify(incoming) === JSON.stringify(state.planner)) {
        if (usageChanged) render(false)
        return
      }
      applyPlanner(incoming, false)
      render(false)
      setSaveState('saved', '已保存在本机')
    } catch {}
  }

  function setActiveDate(key) {
    key = validKey(key)
    if (!key || key === state.activeDate) return
    ensureDay(state.planner, key)
    state.planner.activeDate = key
    state.activeDate = key
    const date = parseKey(key)
    state.calYear = date.getFullYear()
    state.calMonth = date.getMonth() + 1
    state.pendingDeleteId = null
    state.openNotes.clear()
    markDirty()
    render(true)
  }

  function nextTaskIndex(tasks) {
    let highest = 0
    for (const task of tasks || []) {
      const value = Number(task.index)
      if (Number.isFinite(value) && value > highest) highest = value
    }
    return Math.min(9999, Math.floor(highest) + 1)
  }

  function addTask(parentId) {
    const entry = currentDay()
    const parent = parentId ? entry.tasks.find((item) => item.id === parentId && item.isBig && !item.parentId) : null
    const now = new Date()
    const id = (window.crypto && typeof window.crypto.randomUUID === 'function')
      ? window.crypto.randomUUID()
      : 'task-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)
    const initialStatus = parent ? 'open' : (TABS.some((item) => item.key === state.tab) ? state.tab : 'open')
    const task = {
      id,
      index: nextTaskIndex(entry.tasks),
      time: pad2(now.getHours()) + ':' + pad2(now.getMinutes()),
      title: '',
      content: '',
      status: initialStatus,
      doingSince: initialStatus === 'doing' ? Date.now() : null,
      progress: 0,
      weight: 1,
      isBig: false,
      parentId: parent ? parent.id : '',
      collapsed: false,
      report: '',
      reportAt: null,
      displayWindow: state.filter === ALL ? DEFAULT_WINDOW : state.filter,
      responsibleSession: '',
      responsibleSessionId: '',
      result: '',
      userNote: '',
      keanNote: '',
    }
    if (parent) {
      parent.collapsed = false
      if (parent.status === 'done' || parent.status === 'question') parent.status = 'open'
    }
    entry.tasks.push(task)
    state.planner.activeDate = state.activeDate
    markDirty()
    render(false)
    requestAnimationFrame(() => {
      const input = $('task-title-' + id)
      if (input) {
        input.scrollIntoView({ block: 'center' })
        input.focus()
      }
    })
  }

  function addBigTask() {
    const entry = currentDay()
    const now = new Date()
    const id = (window.crypto && typeof window.crypto.randomUUID === 'function')
      ? window.crypto.randomUUID()
      : 'task-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)
    const task = {
      id,
      index: nextTaskIndex(entry.tasks),
      time: pad2(now.getHours()) + ':' + pad2(now.getMinutes()),
      title: '',
      content: '',
      status: 'open',
      doingSince: null,
      progress: 0,
      weight: 1,
      isBig: true,
      parentId: '',
      collapsed: false,
      report: '',
      reportAt: null,
      displayWindow: state.filter === ALL ? DEFAULT_WINDOW : state.filter,
      responsibleSession: '',
      responsibleSessionId: '',
      result: '',
      userNote: '',
      keanNote: '',
    }
    entry.tasks.push(task)
    state.planner.activeDate = state.activeDate
    markDirty()
    render(false)
    requestAnimationFrame(() => {
      const input = $('task-title-' + id)
      if (input) { input.scrollIntoView({ block: 'center' }); input.focus() }
    })
  }

  function deleteTask(id) {
    const entry = currentDay()
    const index = entry.tasks.findIndex((task) => task.id === id)
    if (index < 0) { state.pendingDeleteId = null; render(false); return }
    const removing = new Set([id])
    let grew = true
    while (grew) {
      grew = false
      for (const task of entry.tasks) {
        if (!removing.has(task.id) && task.parentId && removing.has(task.parentId)) { removing.add(task.id); grew = true }
      }
    }
    entry.tasks = entry.tasks.filter((task) => !removing.has(task.id))
    state.pendingDeleteId = null
    for (const removedId of removing) state.openNotes.delete(removedId)
    markDirty()
    render(false)
    showToast(removing.size > 1 ? `已删除大任务和它的 ${removing.size - 1} 条子任务` : '已删除这条任务')
  }

  function noteCountText(task) {
    const count = ['result', 'userNote', 'keanNote'].filter((key) => String(task[key] || '').trim()).length
    return `已填 ${count}/3`
  }

  function render(resetScroll) {
    const board = $('board')
    const fatal = $('fatal')
    if (!board || !fatal) return
    if (state.fatal) {
      fatal.hidden = false
      board.hidden = true
      $('fatalText').textContent = state.fatal
      return
    }
    if (!state.planner) return
    fatal.hidden = true
    board.hidden = false
    const scrollTop = board.scrollTop
    board.replaceChildren(...boardChildren())
    board.scrollTop = resetScroll ? 0 : scrollTop
    updateReminderToggle()
    syncSettingsPanel()
  }

  function boardChildren() {
    const planner = state.planner
    const entry = currentDay()
    const allTasks = entry.tasks
    const rootTasks = allTasks.filter((task) => !task.parentId || !allTasks.some((parent) => parent.id === task.parentId))
    const counts = { done: 0, open: 0, doing: 0, question: 0 }
    for (const task of rootTasks) {
      if (counts[task.status] !== undefined) counts[task.status] += 1
    }
    const selectedDate = parseKey(state.activeDate)
    const windows = collectWindows()
    if (state.filter !== ALL && !windows.includes(state.filter)) state.filter = ALL
    const stack = h('div', { class: 'stack' })

    // Date and top actions
    const hero = h('section', { class: 'hero', 'aria-label': '当前日期' },
      h('div', { class: 'hero-top' },
        h('div', { class: 'hero-date' },
          h('h1', { class: 'date-big', id: 'dateTitle' }, state.activeDate),
          h('span', { class: 'weekday', id: 'weekday' }, WEEKDAYS[selectedDate.getDay()])),
        h('div', { class: 'hero-tools' },
          h('button', {
            type: 'button', class: 'pill-btn', id: 'calToggle', 'aria-expanded': state.calendarOpen ? 'true' : 'false',
            onClick: () => {
              state.calendarOpen = !state.calendarOpen
              if (state.calendarOpen) {
                const active = parseKey(state.activeDate)
                state.calYear = active.getFullYear()
                state.calMonth = active.getMonth() + 1
              }
              render(false)
            },
          }, '▦ 日历' + (state.calendarOpen ? ' ▴' : ' ▾')),
          h('button', {
            type: 'button', class: 'pill-btn', id: 'todayBtn',
            onClick: () => {
              const key = todayKey()
              const today = parseKey(key)
              state.calYear = today.getFullYear()
              state.calMonth = today.getMonth() + 1
              if (key === state.activeDate) {
                state.calendarOpen = false
                render(false)
              } else {
                setActiveDate(key)
              }
            },
          }, '今天'))),
      h('div', { class: 'hero-bottom' },
        h('span', { class: 'count-chip' }, `共 ${allTasks.length} 条`),
        h('button', {
          type: 'button', class: 'count-chip session-scan-chip', id: 'sessionCount', title: '点击手动重新扫描一次 DSH 会话（已隐藏归档）',
          disabled: state.sessionsMeta.loading,
          onClick: () => { if (!state.sessionsMeta.loading) void loadSessions(false, true) },
        }, state.sessionsMeta.loading ? '正在扫描会话…' : '↻ 扫描 · ' + state.sessions.length + ' 个会话' +
          (state.sessionsMeta.archivedHidden ? '（隐藏归档 ' + state.sessionsMeta.archivedHidden + '）' : '')),
        h('button', { type: 'button', class: 'pill-btn add-big-btn', id: 'addBigTaskBtn', onClick: addBigTask }, '＋ 大任务'),
        h('button', { type: 'button', class: 'primary-btn add-btn', id: 'addTaskBtn', onClick: addTask }, '＋ 新增任务')))
    stack.append(hero)

    if (state.calendarOpen) stack.append(buildCalendar())
    if (state.sessionNotice) {
      stack.append(h('div', { class: 'session-note', role: 'status' },
        h('span', null, state.sessionNotice),
        h('button', {
          type: 'button', class: 'reminder-close', title: '知道了', 'aria-label': '知道了，收起这条消息',
          onClick: () => { state.sessionNotice = ''; render(false) },
        }, '×')))
    }
    if (state.sessionsMeta.error) {
      stack.append(h('div', { class: 'session-note warn', role: 'status' },
        h('span', null, '会话列表没读到：' + state.sessionsMeta.error + ' '),
        h('button', { type: 'button', class: 'link-btn', onClick: () => { void loadSessions(false) } }, '重试')))
    }

    // Daily record
    const actual = h('textarea', {
      class: 'textarea', id: 'dayActual', rows: 3, placeholder: '还没记下。今天实际做了什么，写在这里…',
      'aria-label': '实际干了什么', value: entry.day.actual || '',
      onInput: (event) => { entry.day.actual = event.target.value; markDirty() },
    })
    const spent = h('input', {
      class: 'input', id: 'daySpent', type: 'text', maxLength: 120, placeholder: '还没记。比如：午饭 18 元',
      'aria-label': '花了多少钱', value: entry.day.spent || '',
      onInput: (event) => { entry.day.spent = event.target.value; markDirty() },
    })
    stack.append(h('details', {
      class: 'section record record--collapsible', open: state.dayOpen,
      onToggle: (event) => { state.dayOpen = Boolean(event.currentTarget.open) },
    },
      h('summary', { class: 'record-summary' },
        h('span', { class: 'record-title' }, '今日实录'),
        h('span', { class: 'hint' }, entry.day.actual || entry.day.spent ? '已填写 · 点开修改' : '手填 · 点开记录')),
      h('div', { class: 'record-grid' },
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, '实际干了什么'), actual),
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, '花了多少钱'), spent))))

    // Three status tabs (kept in the order 已完成 → 未完成 → 任务有疑问)
    const tabs = h('div', { class: 'tabs', role: 'tablist', 'aria-label': '任务分组' })
    for (const item of TABS) {
      tabs.append(h('button', {
        type: 'button', class: 'tab tone-' + item.tone + (state.tab === item.key ? ' is-active' : ''),
        role: 'tab', id: 'tbk-tab-' + item.key, 'aria-selected': state.tab === item.key ? 'true' : 'false',
        dataset: { tab: item.key },
        onClick: () => {
          if (state.tab === item.key) return
          state.tab = item.key
          state.pendingDeleteId = null
          render(true)
        },
      },
      h('span', { class: 'tab-label' }, item.label),
      h('span', { class: 'tab-count', id: 'tbk-count-' + item.key }, String(counts[item.key] || 0))))
    }
    stack.append(tabs)

    // Window filter chips
    const chipRow = h('div', { class: 'chips', role: 'group', 'aria-label': '按显示窗口筛选' })
    chipRow.append(h('button', {
      type: 'button', class: 'chip' + (state.filter === ALL ? ' is-active' : ''), dataset: { filter: ALL },
      'aria-pressed': state.filter === ALL ? 'true' : 'false',
      onClick: () => { state.filter = ALL; state.pendingDeleteId = null; render(false) },
    }, `全部 ${allTasks.length}`))
    for (const name of windows) {
      if (name === DEFAULT_WINDOW && !windows.includes(DEFAULT_WINDOW)) continue
      const count = allTasks.filter((task) => (task.displayWindow || DEFAULT_WINDOW) === name).length
      chipRow.append(h('button', {
        type: 'button', class: 'chip' + (state.filter === name ? ' is-active' : ''), dataset: { filter: name },
        'aria-pressed': state.filter === name ? 'true' : 'false',
        onClick: () => { state.filter = name; state.pendingDeleteId = null; render(false) },
      }, `${name} ${count}`))
    }
    stack.append(h('div', { class: 'filters filters--compact' },
      h('span', { class: 'filter-label' }, '显示窗口'), chipRow))

    const tabMeta = TABS.find((item) => item.key === state.tab) || TABS[1]
    const visible = rootTasks.filter((task) => task.status === state.tab &&
      (state.filter === ALL || (task.displayWindow || DEFAULT_WINDOW) === state.filter))
    stack.append(h('div', { class: 'group-title' },
      h('span', { class: 'group-dot' }),
      h('span', { class: 'group-name', id: 'tbk-group-name' }, tabMeta.label),
      h('span', { class: 'group-count', id: 'tbk-group-count' }, String(visible.length))))

    if (state.tab === 'doing') stack.append(buildDoingSettings())

    if (visible.length === 0) {
      const empty = h('div', { class: 'empty' },
        h('strong', null, '这一栏现在是空的'),
        state.tab === 'doing' ? '点上面的「新增任务」写一条进行中的事；超过设定时间会自动转入「任务有疑问」。'
          : (state.tab === 'open' ? '点上面的「新增任务」写一条；或者切换分组看看已完成、有疑问的任务。' : '这里还没有任务；可以用上面的「新增任务」或切换其他分组。'))
      stack.append(empty)
    } else {
      const list = h('div', { class: 'tasks', id: 'tbk-group-panel', role: 'tabpanel', 'aria-labelledby': 'tbk-tab-' + state.tab })
      for (const task of visible) list.append(buildTaskCard(task, allTasks))
      stack.append(list)
    }

    stack.append(h('datalist', { id: 'windowOptions' }, ...windows.map((name) => h('option', { value: name }))))
    return [stack]
  }

  function buildDoingSettings() {
    const row = h('div', { class: 'doing-row' },
      h('label', { class: 'doing-label', for: 'tbk-doing-minutes' }, '进行中超过'),
      h('input', {
        type: 'number', class: 'doing-input', id: 'tbk-doing-minutes', min: 1, max: 1440, step: 1,
        inputmode: 'numeric', value: state.doingDraft, 'aria-label': '进行中任务超过多少分钟自动转入任务有疑问',
        onInput: (event) => {
          state.doingDraft = event.target.value
          if (state.doingError) { state.doingError = ''; const err = $('tbk-doing-error'); if (err) err.remove() }
        },
        onKeyDown: (event) => { if (event.key === 'Enter') { event.preventDefault(); void saveDoingMinutes() } },
      }),
      h('label', { class: 'doing-label', for: 'tbk-doing-minutes' }, '分钟还没完成，自动转入「任务有疑问」'),
      h('button', {
        type: 'button', class: 'doing-save', id: 'tbk-doing-save', disabled: state.doingSaving,
        onClick: () => { void saveDoingMinutes() },
      }, state.doingSaving ? '正在保存…' : '保存'))
    const box = h('section', { class: 'doing-box', 'aria-label': '任务进行中提醒设置' }, row)
    if (state.doingError) box.append(h('div', { class: 'doing-error', id: 'tbk-doing-error', role: 'alert' }, state.doingError))
    box.append(h('p', { class: 'doing-hint' }, '从改成「任务进行中」开始计时；每个进行中的任务超过这个时间还没完成，会自动转入「任务有疑问」。'))
    return box
  }

  function buildCalendar() {
    const planner = state.planner
    const year = state.calYear
    const month = state.calMonth
    const first = new Date(year, month - 1, 1)
    const offset = (first.getDay() + 6) % 7
    const gridStart = new Date(year, month - 1, 1 - offset)
    const today = todayKey()
    const section = h('section', { class: 'calendar', id: 'tbk-calendar', 'aria-labelledby': 'tbk-cal-title' },
      h('div', { class: 'cal-head' },
        h('h2', { class: 'cal-month', id: 'tbk-cal-title' }, `${year}年${month}月`),
        h('div', { class: 'cal-nav' },
          h('button', {
            type: 'button', class: 'cal-nav-btn', id: 'calPrev', 'aria-label': '上个月', title: '上个月',
            onClick: () => {
              state.calMonth -= 1
              if (state.calMonth < 1) { state.calMonth = 12; state.calYear -= 1 }
              render(false)
            },
          }, '‹'),
          h('button', {
            type: 'button', class: 'cal-today', id: 'calToday', title: '回到今天',
            onClick: () => {
              const now = new Date()
              state.calYear = now.getFullYear()
              state.calMonth = now.getMonth() + 1
              const key = todayKey()
              if (key === state.activeDate) { state.calendarOpen = false; render(false) }
              else setActiveDate(key)
            },
          }, '今天'),
          h('button', {
            type: 'button', class: 'cal-nav-btn', id: 'calNext', 'aria-label': '下个月', title: '下个月',
            onClick: () => {
              state.calMonth += 1
              if (state.calMonth > 12) { state.calMonth = 1; state.calYear += 1 }
              render(false)
            },
          }, '›'))))
    const weekRow = h('div', { class: 'cal-weekdays', 'aria-hidden': 'true' })
    for (const name of CAL_HEAD) weekRow.append(h('span', null, name))
    section.append(weekRow)
    const grid = h('div', { class: 'cal-grid' })
    const daysInMonth = new Date(year, month, 0).getDate()
    const cellCount = Math.ceil((offset + daysInMonth) / 7) * 7
    for (let index = 0; index < cellCount; index += 1) {
      const date = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + index)
      const key = keyOf(date.getFullYear(), date.getMonth() + 1, date.getDate())
      const entry = planner.days[key]
      const count = entry && Array.isArray(entry.tasks) ? entry.tasks.length : 0
      const inMonth = date.getMonth() === month - 1
      const selected = key === state.activeDate
      const isToday = key === today
      const classes = ['cal-day']
      if (!inMonth) classes.push('is-other')
      if (selected) classes.push('is-selected')
      if (isToday) classes.push('is-today')
      if (count > 0) classes.push('has-tasks')
      const label = `${key} ${WEEKDAYS[date.getDay()]}，` + (count > 0 ? `有 ${count} 条任务` : '没有任务') + '，选择日期'
      const children = [h('span', { class: 'cal-num' }, String(date.getDate()))]
      if (count > 0) children.push(h('span', { class: 'cal-dot', 'aria-hidden': 'true' }))
      grid.append(h('button', {
        type: 'button', class: classes.join(' '), dataset: { date: key }, title: label,
        'aria-label': label, 'aria-pressed': selected ? 'true' : 'false', 'aria-current': isToday ? 'date' : null,
        onClick: () => { if (!selected) setActiveDate(key) },
      }, ...children))
    }
    section.append(grid, h('p', { class: 'cal-hint' }, '点一天就能看那天的任务；小蓝点代表那天记了任务，每天的任务和实录各记各的。'))
    return section
  }

  function buildTaskCard(task, allTasks) {
    const all = allTasks || currentDay().tasks
    const isBig = Boolean(task.isBig && !task.parentId)
    const children = isBig ? all.filter((item) => item.parentId === task.id) : []
    const weight = weightOf(task)
    const card = h('article', {
      class: 'task-card status-' + (task.status || 'open') + ' weight-' + weight + (isBig ? ' is-big' : '') + (task.parentId ? ' is-subtask' : ''), id: 'task-card-' + task.id,
      dataset: { id: task.id, status: task.status || 'open', weight: String(weight), big: isBig ? 'true' : 'false' },
    })
    const head = h('div', { class: 'task-head' })
    head.append(h('input', {
      type: 'number', class: 'index-input', min: 1, max: 9999, step: 1, value: task.index ?? '',
      'aria-label': '索引', title: '索引（可以改）',
      onInput: (event) => {
        const raw = event.target.value
        const parsed = Math.round(Number(raw))
        task.index = raw === '' ? '' : Math.min(9999, Math.max(1, Number.isFinite(parsed) ? parsed : 1))
        markDirty()
      },
    }))
    head.append(h('input', {
      type: 'text', class: 'time-input', maxLength: 8, value: task.time || '', placeholder: '02:00',
      'aria-label': '时间', title: '时间（几点）',
      onInput: (event) => { task.time = event.target.value; markDirty() },
    }))
    const statusOptions = []
    for (const item of TABS) {
      statusOptions.push(h('option', { value: item.key, selected: (task.status || 'open') === item.key }, item.label))
    }
    const statusSelect = h('select', {
      class: 'status-select', 'data-field': 'status', 'data-tone': task.status || 'open', 'aria-label': '任务分类',
      onChange: (event) => {
        const next = TABS.some((item) => item.key === event.target.value) ? event.target.value : 'open'
        const previousStatus = task.status || 'open'
        if (next === 'doing') {
          if (task.status !== 'doing' || !task.doingSince) task.doingSince = Date.now()
        } else {
          task.doingSince = null
        }
        task.status = next
        if (next === 'done' && previousStatus !== 'done' && state.autoReport) {
          task.reportAt = Date.now()
          task.report = composeCompletionReport(task, state.activeDate, task.reportAt)
        }
        state.pendingDeleteId = null
        state.openNotes.delete(task.id)
        markDirty()
        render(false)
      },
    }, ...statusOptions)
    statusSelect.value = task.status || 'open'
    head.append(statusSelect)
    if (state.pendingDeleteId === task.id) {
      head.append(h('span', { class: 'confirm-text' }, children.length ? `删这组（含 ${children.length} 条子任务）？` : '删这条？'))
      head.append(h('button', {
        type: 'button', class: 'danger-btn', 'data-action': 'confirm-delete', onClick: () => deleteTask(task.id),
      }, '确认删除'))
      head.append(h('button', {
        type: 'button', class: 'ghost-btn', 'data-action': 'cancel-delete',
        onClick: () => { state.pendingDeleteId = null; render(false) },
      }, '取消'))
    } else {
      head.append(h('button', {
        type: 'button', class: 'icon-btn remind-now-btn', 'data-action': 'remind-now',
        title: '手动提醒这条任务：马上弹提醒，并叫负责会话来看', 'aria-label': '手动提醒这条任务',
        disabled: state.remindingId === task.id, onClick: () => { void remindNow(task) },
      }, state.remindingId === task.id ? '…' : '⏰ 提醒'))
      head.append(h('button', {
        type: 'button', class: 'icon-btn', 'data-action': 'ask-delete', title: '删除这条任务', 'aria-label': '删除这条任务',
        onClick: () => { state.pendingDeleteId = task.id; render(false) },
      }, '🗑'))
    }
    card.append(head)
    card.append(h('input', {
      type: 'text', class: 'task-title-input', id: 'task-title-' + task.id, dataset: { field: 'title' },
      value: task.title || '', placeholder: '任务名', 'aria-label': '任务名',
      onInput: (event) => { task.title = event.target.value; markDirty() },
    }))
    if (isBig) {
      const doneChildren = children.filter((child) => child.status === 'done').length
      const avg = children.length ? Math.round(children.reduce((sum, child) => sum + Math.max(0, Math.min(100, Number(child.progress) || 0)), 0) / children.length) : 0
      const meta = children.length
        ? `大任务 · ${children.length} 条子任务 · 已完成 ${doneChildren} · 平均进度 ${avg}%`
        : '大任务 · 还没有子任务'
      card.append(h('div', { class: 'big-meta', id: 'big-meta-' + task.id }, meta))
      const bigActions = h('div', { class: 'big-actions' },
        h('button', {
          type: 'button', class: 'pill-btn add-sub-btn', 'data-action': 'add-subtask', 'data-parent': task.id,
          onClick: () => { task.collapsed = false; markDirty(); addTask(task.id) },
        }, '＋ 子任务'))
      if (children.length) {
        bigActions.append(h('button', {
          type: 'button', class: 'pill-btn big-toggle-btn', 'data-action': 'toggle-collapse', 'data-parent': task.id,
          'aria-expanded': task.collapsed ? 'false' : 'true',
          onClick: () => { task.collapsed = !task.collapsed; markDirty(); render(false) },
        }, task.collapsed ? '▸ 展开' : '▾ 收起'))
      }
      card.append(bigActions)
    }
    const progressValue = Math.max(0, Math.min(100, Number(task.progress) || 0))
    const progressText = h('span', { class: 'quick-progress' }, '进度 ' + progressValue + '%')
    const progressDetail = h('span', { class: 'progress-value' }, progressValue + '%')
    const progressInput = h('input', {
      type: 'range', min: 0, max: 100, step: 5, value: progressValue, 'aria-label': '进度',
      onInput: (event) => {
        task.progress = Number(event.target.value) || 0
        progressText.textContent = task.progress + '%'
        progressDetail.textContent = task.progress + '%'
        markDirty()
      },
    })
    const legacyName = task.responsibleSession && task.responsibleSession !== '当前会话' ? task.responsibleSession : ''
    const boundId = task.responsibleSessionId ||
      ((state.sessions.find((item) => item.title === legacyName) || {}).id || '')
    const sessionOptions = [h('option', { value: '' }, '未指定（只弹提醒，不叫会话）')]
    if (task.responsibleSessionId && !state.sessions.some((item) => item.id === task.responsibleSessionId)) {
      sessionOptions.push(h('option', { value: task.responsibleSessionId }, task.responsibleSession || task.responsibleSessionId))
    }
    if (!boundId && legacyName) {
      sessionOptions.push(h('option', { value: 'legacy:' + legacyName }, legacyName + '（旧文字）'))
    }
    const groupOrder = Array.isArray(state.sessionSections) ? state.sessionSections.map((section) => section.id) : []
    const groupTitles = new Map(Array.isArray(state.sessionSections) ? state.sessionSections.map((section) => [section.id, section.title]) : [])
    const grouped = new Map()
    for (const item of state.sessions) {
      const gid = item.section || 'ungrouped'
      if (!grouped.has(gid)) grouped.set(gid, { id: gid, title: groupTitles.get(gid) || item.sectionTitle || '未分组', items: [] })
      grouped.get(gid).items.push(item)
    }
    const orderedGroups = []
    for (const gid of groupOrder) {
      if (grouped.has(gid)) { orderedGroups.push(grouped.get(gid)); grouped.delete(gid) }
    }
    for (const group of grouped.values()) orderedGroups.push(group)
    for (const group of orderedGroups) {
      sessionOptions.push(h('optgroup', { label: group.title }, ...group.items.map((item) => h('option', { value: item.id },
        (item.running ? '● 运行中 · ' : '○ ') + item.title + (item.blank ? '（空白）' : '')))))
    }
    sessionOptions.push(h('option', { value: '__new__' }, '＋ 新建一个会话…'))
    const sessionSelect = h('select', {
      class: 'status-select session-select', 'data-field': 'responsibleSession', 'aria-label': '负责会话',
      disabled: state.sessionBusy === task.id,
      onChange: (event) => {
        const value = event.target.value
        if (value === '__new__') {
          event.target.value = boundId
          void createSessionFor(task)
          return
        }
        if (value === '') {
          task.responsibleSessionId = ''
          task.responsibleSession = ''
        } else if (value.startsWith('legacy:')) {
          task.responsibleSessionId = ''
          task.responsibleSession = value.slice(7)
        } else {
          const found = state.sessions.find((item) => item.id === value)
          task.responsibleSessionId = value
          task.responsibleSession = found ? found.title : ''
        }
        markDirty()
        render(false)
      },
    }, ...sessionOptions)
    sessionSelect.value = boundId || (legacyName ? 'legacy:' + legacyName : '')
    const weightSelect = h('select', {
      class: 'status-select weight-select', 'data-field': 'weight', 'aria-label': '权重',
      title: '权重：' + weightLabel(weight),
      onChange: (event) => {
        task.weight = weightOf({ weight: event.target.value })
        event.target.title = '权重：' + weightLabel(task.weight)
        markDirty()
        render(false)
      },
    }, ...WEIGHTS.map((item) => h('option', { value: String(item.value), selected: item.value === weight }, item.label)))
    weightSelect.value = String(weight)
    card.append(h('div', { class: 'quick-row' },
      h('label', { class: 'field quick-weight' },
        h('span', { class: 'field-label' }, '权重'), weightSelect),
      h('label', { class: 'field quick-session' },
        h('span', { class: 'field-label' }, '负责会话'), sessionSelect),
      progressText))
    const usageInfo = task.responsibleSessionId && state.usage ? state.usage[task.id] : null
    if (isBig && children.length) {
      const own = state.usage && state.usage[task.id]
      const infos = (own ? [own] : []).concat(children.map((child) => state.usage && state.usage[child.id]).filter(Boolean))
      if (!infos.length) {
        const anyAssigned = task.responsibleSessionId || children.some((child) => child.responsibleSessionId)
        card.append(h('div', { class: 'usage-line usage-line--muted' },
          anyAssigned ? '大任务合计：子任务还没开始计量' : '大任务合计：负责会话开始「任务进行中」后才统计 token 与花费'))
      } else {
        const totals = { uncachedInputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, total: 0 }
        let cost = 0
        let unknownPrice = false
        let anyActive = false
        const models = new Set()
        for (const info of infos) {
          const t = info.tokens || {}
          for (const key of Object.keys(totals)) totals[key] += Number(t[key]) || 0
          if (info.costCny === null || info.costCny === undefined) unknownPrice = true
          else cost += Number(info.costCny) || 0
          if (info.active) anyActive = true
          if (info.model) models.add(info.model)
        }
        const title = '本大任务合计（自身与子任务相加）：' +
          '未缓存输入 ' + formatTokens(totals.uncachedInputTokens) + ' tok · 缓存命中 ' + formatTokens(totals.cacheReadTokens) +
          ' tok · 输出 ' + formatTokens(totals.outputTokens) + ' tok · 合计 ' + formatTokens(totals.total) + ' tok' +
          (models.size ? ' · ' + [...models].join(' / ') : '') + ' · 只累计各任务处于「任务进行中」时的模型用量，官方价估算，不是账单'
        const main = h('span', { class: 'usage-main' }, '本大任务合计 ')
        main.append(h('strong', null, formatTokens(totals.total)), ' tok · ')
        if (unknownPrice) main.append('含暂无价目模型')
        else main.append(h('strong', null, '约 ' + formatCny(cost) + ' 人民币'))
        const sub = `${infos.length} 项用量相加 · ${anyActive ? '含进行中任务实时估算' : '已结算'} · 官方价估算，不是账单`
        card.append(h('div', { class: 'usage-line', title }, main, h('span', { class: 'usage-sub' }, sub)))
      }
    } else if (!task.responsibleSessionId) {
      card.append(h('div', { class: 'usage-line usage-line--muted' }, '用量：绑定负责会话后，只在「任务进行中」期间统计 token 与花费'))
    } else if (!usageInfo) {
      card.append(h('div', { class: 'usage-line usage-line--muted' }, task.status === 'doing'
        ? '用量：任务进行中，正在统计…'
        : '用量：还没开始计量（任务进入「任务进行中」后才开始）'))
    } else {
      const active = Boolean(usageInfo.active)
      const main = h('span', { class: 'usage-main' }, active ? '本任务进行中 · 已用 ' : '本任务累计 ')
      main.append(h('strong', null, formatTokens(usageInfo.tokens && usageInfo.tokens.total)), ' tok · ')
      if (usageInfo.costCny === null || usageInfo.costCny === undefined) main.append('暂无该模型价目')
      else main.append(h('strong', null, '约 ' + formatCny(usageInfo.costCny) + ' 人民币'))
      const sub = (usageInfo.model ? usageInfo.model + ' · ' : '') + (usageInfo.peak ? '峰时价' : '谷时价') +
        (active ? ' · 只在任务进行中累计，点其他状态会结算冻结' : ' · 已结算冻结，再次开始会另起一段') +
        (usageInfo.at ? ' · 本次自 ' + usageClock(usageInfo.at) + ' 起' : '') + ' · 官方价估算，不是账单'
      card.append(h('div', { class: 'usage-line', title: usageTitle(usageInfo) }, main, h('span', { class: 'usage-sub' }, sub)))
    }
    let parentSelect = null
    if (!isBig) {
      const parentChoices = [h('option', { value: '' }, '无（顶层任务）')]
      for (const big of all) {
        if (big.isBig && !big.parentId && big.id !== task.id) {
          parentChoices.push(h('option', { value: big.id }, '#' + (big.index ?? '') + ' ' + (big.title || '（大任务未命名）')))
        }
      }
      if (task.parentId && !all.some((big) => big.id === task.parentId && big.isBig)) {
        parentChoices.push(h('option', { value: task.parentId }, '（原上级已不在）'))
      }
      parentSelect = h('label', { class: 'field parent-field' },
        h('span', { class: 'field-label' }, '上级大任务'),
        h('select', {
          class: 'status-select parent-select', 'data-field': 'parentId', 'aria-label': '上级大任务',
          onChange: (event) => {
            const nextId = event.target.value
            if (!nextId) {
              task.parentId = ''
            } else {
              const nextParent = all.find((item) => item.id === nextId && item.isBig && !item.parentId)
              if (nextParent) {
                task.parentId = nextParent.id
                nextParent.collapsed = false
                if (nextParent.status === 'done' || nextParent.status === 'question') nextParent.status = 'open'
              }
            }
            markDirty()
            render(false)
          },
        }, ...parentChoices))
      const parentControl = parentSelect.querySelector('select')
      if (parentControl) parentControl.value = task.parentId || ''
    }
    card.append(h('details', { class: 'task-notes task-details' },
      h('summary', null, h('span', { class: 'notes-label' }, '详情 · 内容 / 进度 / 显示窗口 / 上级')),
      h('div', { class: 'notes-body' },
        h('label', { class: 'field' },
          h('span', { class: 'field-label' }, '内容'),
          h('textarea', {
            class: 'textarea', rows: 2, dataset: { field: 'content' }, placeholder: '具体做什么…', 'aria-label': '内容',
            value: task.content || '',
            onInput: (event) => { task.content = event.target.value; markDirty() },
          })),
        h('div', { class: 'task-grid' },
          h('div', { class: 'progress-field' },
            h('span', { class: 'field-label' }, '进度'),
            h('div', { class: 'progress-row' }, progressInput, progressDetail)),
          h('label', { class: 'window-field field' },
            h('span', { class: 'field-label' }, '显示窗口'),
            h('input', {
              type: 'text', class: 'input', list: 'windowOptions', value: task.displayWindow || DEFAULT_WINDOW,
              placeholder: '主窗口', 'aria-label': '显示窗口', dataset: { field: 'displayWindow' },
              onInput: (event) => { task.displayWindow = event.target.value; markDirty() },
            })),
          parentSelect))))
    const filled = h('span', { class: 'filled-count' }, noteCountText(task))
    const details = h('details', { class: 'task-notes', dataset: { id: task.id }, open: state.openNotes.has(task.id), onToggle: (event) => {
      if (event.target.open) state.openNotes.add(task.id)
      else state.openNotes.delete(task.id)
    } },
    h('summary', null, h('span', { class: 'notes-label' }, '结果与两栏备注'), filled))
    const notesBody = h('div', { class: 'notes-body' })
    const noteDefs = [
      { field: 'result', label: '结果', placeholder: '这件事最后怎么样了…' },
      { field: 'userNote', label: '用户备注（陆离）', placeholder: '陆离想说的备注，可以写在这里…' },
      { field: 'keanNote', label: '可安备注（可安）', placeholder: '结果怎么样、过程怎么做的、卡在哪…' },
    ]
    for (const def of noteDefs) {
      notesBody.append(h('label', { class: 'note-field field' },
        h('span', { class: 'field-label' }, def.label),
        h('textarea', {
          class: 'textarea', rows: def.field === 'keanNote' ? 2 : 2, dataset: { field: def.field }, placeholder: def.placeholder,
          'aria-label': def.label, value: task[def.field] || '',
          onInput: (event) => {
            task[def.field] = event.target.value
            filled.textContent = noteCountText(task)
            markDirty()
          },
        })))
    }
    details.append(notesBody)
    card.append(details)
    if ((task.status || 'open') === 'done' || String(task.report || '').trim()) {
      const reportArea = h('div', { class: 'report-box' },
        h('div', { class: 'report-head' },
          h('span', { class: 'field-label' }, '完成报告' + (task.reportAt ? ' · ' + reportStamp(task.reportAt) : '')),
          h('button', {
            type: 'button', class: 'ghost-btn report-btn', 'data-action': 'make-report',
            onClick: () => {
              task.reportAt = Date.now()
              task.report = composeCompletionReport(task, state.activeDate, task.reportAt)
              markDirty()
              render(false)
            },
          }, String(task.report || '').trim() ? '刷新报告' : '生成报告')),
        h('textarea', {
          class: 'textarea report-text', rows: 4, dataset: { field: 'report' },
          placeholder: '点「生成报告」写一份；完成后会自动写在这里，也可以自己改。',
          'aria-label': '完成报告', value: task.report || '',
          onInput: (event) => { task.report = event.target.value; markDirty() },
        }))
      card.append(reportArea)
    }
    if (isBig && children.length && !task.collapsed) {
      const subtasks = h('div', { class: 'subtasks', role: 'group', 'aria-label': (task.title || '大任务') + ' 的子任务', 'data-parent': task.id })
      for (const child of children) subtasks.append(buildTaskCard(child, all))
      card.append(subtasks)
    }
    return card
  }

  $('retryBtn').addEventListener('click', () => init())
  $('refreshBtn').addEventListener('click', () => refreshNow())
  $('reminderToggle').addEventListener('click', () => { toggleReminder() })
  $('settingsBtn').addEventListener('click', () => toggleSettingsPanel())
  $('settingsClose').addEventListener('click', () => toggleSettingsPanel(false))
  $('settingsReminder').addEventListener('click', () => { toggleReminder() })
  $('settingsDoing').addEventListener('input', (event) => { state.doingDraft = event.target.value })
  $('settingsDoing').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); void saveDoingMinutes() }
  })
  $('settingsDoingSave').addEventListener('click', () => { void saveDoingMinutes() })
  $('settingsAutoReport').addEventListener('click', () => {
    void updateSettingFlag('autoReport', !state.autoReport, state.autoReport ? '已关闭：完成后不自动生成报告' : '已开启：完成后会自动生成报告')
  })
  $('settingsAutoStart').addEventListener('click', () => {
    void updateSettingFlag('autoStart', !state.autoStart, state.autoStart ? '已关闭自启动：以后 DSH 启动不再自动弹窗' : '已开启自启动：下次 DSH 启动后会自动弹出桌面小窗')
  })
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      const panel = $('settingsPanel')
      if (panel && !panel.hidden) toggleSettingsPanel(false)
    }
  })
  const unlockAudio = () => {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext
      if (!Ctx) return
      state.audioCtx = state.audioCtx || new Ctx()
      if (state.audioCtx.state === 'suspended') state.audioCtx.resume().catch(() => {})
    } catch {}
  }
  window.addEventListener('pointerdown', unlockAudio, { passive: true })
  window.addEventListener('keydown', unlockAudio)
  window.addEventListener('beforeunload', () => {
    if (!state.planner || state.revision <= state.savedRevision) return
    try {
      navigator.sendBeacon('state', new Blob([JSON.stringify({ planner: state.planner })], { type: 'application/json' }))
    } catch {}
  })
  state.reminderSeen = loadSeenReminders()
  updateReminderToggle()
  setInterval(poll, 2800)
  setInterval(() => {
    if (document.hidden || state.fatal || !state.planner || state.sessionsMeta.loading || state.sessionBusy) return
    const focused = document.activeElement
    if (focused && focused.tagName === 'SELECT') return
    void loadSessions(true)
  }, 30000)
  init()
})()
