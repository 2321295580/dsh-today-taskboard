/**
 * Browser half of 可安的今日任务栏.
 *
 * A plain client module (React is supplied by DSH's module loader). The widget
 * is a floating overlay registered on shell.overlay and saves its own JSON
 * through the host half; it touches no other panel, tab or plugin data.
 */
window.__ModuleLoader__.load({
  id: '@dsh-local/view-26c325e0-8b34-487c-bc19-72e8fb511475',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useMemo, useRef } = React
    let createPortal = null
    try { createPortal = require('react-dom').createPortal || null } catch {}

    const PACKAGE = '@dsh-local/view-26c325e0-8b34-487c-bc19-72e8fb511475'
    const NS = 'todayTaskboard'
    const API = '/api/today-taskboard-26c325e0/state'
    const EVENTS_API = '/api/today-taskboard-26c325e0/events'
const REMINDER_API = '/api/today-taskboard-26c325e0/reminder'
const SETTINGS_API = '/api/today-taskboard-26c325e0/settings'
const SESSIONS_API = '/api/today-taskboard-26c325e0/sessions'
const REMINDER_SEEN_KEY = 'today-taskboard-reminder-seen-v1'
    const POPOUT_API = '/api/today-taskboard-26c325e0/popout'
    const ALL = '*'
    const NO_CHILDREN = []
    const MIN_SCALE = 0.8
    const MAX_SCALE = 1.5
    const SCALE_STEP = 0.1
    const DEFAULT_WINDOW = '主窗口'
    const OVERLAY_KEY = PACKAGE + ':overlay-layout.v2'
    const OVERLAY_RIGHT_GUTTER = 128
    const OVERLAY_EDGE = 12
    const BALL_SIZE = 58
    const RESIZE_DIRECTIONS = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']
    const PIP_MIN_WIDTH = 320
    const PIP_MIN_HEIGHT = 420
    let activeBoardFlush = null
    const GROUPS = [
      { key: 'done', tone: 'done' },
      { key: 'open', tone: 'open' },
      { key: 'doing', tone: 'doing' },
      { key: 'question', tone: 'question' },
    ]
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
    const QUICK_TEMPLATES = [
      { key: 'report', label: '写周报', text: '明天 10:00 写周报 权重3' },
      { key: 'meeting', label: '开会', text: '明天 14:00 开会 权重3' },
      { key: 'follow', label: '跟进事项', text: '明天 09:30 跟进事项 权重3' },
      { key: 'review', label: '每日复盘', text: '每天 21:00 每日复盘 权重2' },
      { key: 'buy', label: '采购', text: '今天 18:00 采购日用品 权重1' },
    ]
    function tbkQuickPad(value) { return String(value).padStart(2, '0') }
    function tbkQuickDateKey(date) {
      return date.getFullYear() + '-' + tbkQuickPad(date.getMonth() + 1) + '-' + tbkQuickPad(date.getDate())
    }
    function tbkQuickDate(key) {
      const p = String(key || '').split('-').map(Number)
      return new Date(p[0] || 1970, (p[1] || 1) - 1, p[2] || 1)
    }
    function tbkQuickShift(key, delta) {
      const d = tbkQuickDate(key)
      d.setDate(d.getDate() + delta)
      return tbkQuickDateKey(d)
    }
    function tbkRepeatLabel(task) {
      if (!task || !task.repeat) return '不重复'
      if (task.repeat === 'daily') return '每天'
      const days = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
      return '每周' + (Number.isInteger(task.repeatWeekday) ? days[task.repeatWeekday].replace('周', '') : '')
    }
    function tbkNextRepeatKey(dateKey, task) {
      if (!task || !task.repeat) return ''
      if (task.repeat === 'daily') return tbkQuickShift(dateKey, 1)
      if (task.repeat === 'weekly') {
        const current = tbkQuickDate(dateKey).getDay()
        const target = Number.isInteger(task.repeatWeekday) ? task.repeatWeekday : current
        let diff = (target - current + 7) % 7
        if (diff === 0) diff = 7
        return tbkQuickShift(dateKey, diff)
      }
      return ''
    }
    // Small Chinese quick-capture parser. It only fills fields the user
    // explicitly typed; the preview is always shown before anything is saved.
    function tbkParseQuick(raw, defaultDate) {
      const original = String(raw || '').trim()
      if (!original) return { ok: false, error: '先写下要做的事，比如「明天 10:00 写周报 权重3」' }
      let s = ' ' + original.replace(/\s+/g, ' ') + ' '
      const now = new Date()
      const today = tbkQuickDateKey(now)
      let dateKey = validDateKey(defaultDate) ? defaultDate : today
      let dateLabel = ''
      let explicitDate = false
      let time = ''
      let weight = 1
      let repeat = ''
      let repeatWeekday = null
      const cut = (match) => { s = s.slice(0, match.index) + ' ' + s.slice(match.index + match[0].length) }
      let m
      const weekIndex = (ch) => ({ '日': 0, '天': 0, '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6 })[ch]
      // Repeat phrases first, so "每周一" is not mistaken for a one-off "周一".
      if ((m = /每(?:天|日)/.exec(s))) { repeat = 'daily'; dateLabel = '每天'; cut(m); s = s.replace(/重复$/, ' ') }
      else if ((m = /每(?:周|星期)([一二三四五六日天])?/.exec(s))) {
        repeat = 'weekly'
        if (m[1]) { repeatWeekday = weekIndex(m[1]); dateLabel = '每' + (m[1] === '天' ? '周日' : '周' + m[1]) }
        else dateLabel = '每周'
        cut(m)
      }
      // Date: ISO, M月D日, relative words, then weekday names.
      if ((m = /(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(s))) {
        const yy = Number(m[1]); const mm = Number(m[2]); const dd = Number(m[3])
        const test = new Date(yy, mm - 1, dd)
        if (test.getFullYear() === yy && test.getMonth() === mm - 1 && test.getDate() === dd) {
          dateKey = yy + '-' + tbkQuickPad(mm) + '-' + tbkQuickPad(dd); explicitDate = true; cut(m)
        }
      } else if ((m = /(\d{1,2})月(\d{1,2})[日号]?/.exec(s))) {
        let yy = now.getFullYear(); const mm = Number(m[1]); const dd = Number(m[2])
        let test = new Date(yy, mm - 1, dd)
        if (test.getMonth() !== mm - 1 || test.getDate() !== dd) return { ok: false, error: '日期看起来不对，检查一下月份和日期。' }
        if (tbkQuickDateKey(test) < today) { yy += 1; test = new Date(yy, mm - 1, dd) }
        dateKey = tbkQuickDateKey(test); explicitDate = true; cut(m)
      } else if (/大后天/.test(s)) { dateKey = tbkQuickShift(today, 3); explicitDate = true; s = s.replace('大后天', ' ') }
      else if (/后天/.test(s)) { dateKey = tbkQuickShift(today, 2); explicitDate = true; s = s.replace('后天', ' ') }
      else if (/明天|明日|明早|明晚/.test(s)) { dateKey = tbkQuickShift(today, 1); explicitDate = true; s = s.replace(/明天|明日|明早|明晚/, ' ') }
      else if (/今天|今日|今晚|今早/.test(s)) { dateKey = today; explicitDate = true; s = s.replace(/今天|今日|今晚|今早/, ' ') }
      else if ((m = /(下)?(?:周|星期)([一二三四五六日天])/.exec(s))) {
        const target = weekIndex(m[2]); const cur = tbkQuickDate(today).getDay()
        let diff = (target - cur + 7) % 7
        if (m[1]) diff += 7
        dateKey = tbkQuickShift(today, diff); explicitDate = true; cut(m)
      }
      // Time: HH:mm / H点 / H点半 / 下午3点.
      if ((m = /(凌晨|清晨|早上|上午|中午|下午|傍晚|晚上|今晚)?\s*(\d{1,2})\s*(?:[:：]|点|时)\s*(\d{1,2})?\s*分?/.exec(s))) {
        let hh = Number(m[2]); let mm = m[3] ? Number(m[3]) : 0
        const period = m[1] || ''
        if (/下午|傍晚|晚上|今晚/.test(period) && hh < 12) hh += 12
        if (period === '中午' && hh < 11) hh += 12
        if (/凌晨|清晨|早上|上午/.test(period) && hh === 12) hh = 0
        if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return { ok: false, error: '时间看起来不对，比如可以写 09:30 或 下午 3 点。' }
        time = tbkQuickPad(hh) + ':' + tbkQuickPad(mm); cut(m)
      }
      // Weight: explicit "权重 4" or "4级".
      if ((m = /(?:权重|重要度|优先级)\s*[:：]?\s*([1-5])/.exec(s))) { weight = Number(m[1]); cut(m) }
      else if ((m = /([1-5])\s*级/.exec(s))) { weight = Number(m[1]); cut(m) }
      if (/最高优先级/.test(s)) { weight = 5; s = s.replace(/最高优先级/, ' ') }
      let title = s.replace(/[，,。；;：:、]+/g, ' ').replace(/\s+/g, ' ').trim()
      title = title.replace(/^(?:记一下|记下|添加任务|新增任务|待办)\s*/i, '').trim()
      if (!title) return { ok: false, error: '还没认出任务名，写清要做什么，比如「明天 10:00 写周报 权重3」。' }
      if (repeat === 'weekly' && repeatWeekday !== null && !explicitDate) {
        const cur = tbkQuickDate(today).getDay()
        dateKey = tbkQuickShift(today, (repeatWeekday - cur + 7) % 7)
      }
      if (!time) time = tbkQuickPad(now.getHours()) + ':' + tbkQuickPad(now.getMinutes())
      return { ok: true, title: title.slice(0, 300), content: original.slice(0, 8000), time, weight, repeat, repeatWeekday: repeat === 'weekly' ? repeatWeekday : null, dateKey, dateLabel }
    }
    function reportStamp(ms) {
      const date = new Date(ms || Date.now())
      const p = (value) => String(value).padStart(2, '0')
      return date.getFullYear() + '-' + p(date.getMonth() + 1) + '-' + p(date.getDate()) +
        ' ' + p(date.getHours()) + ':' + p(date.getMinutes())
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
      return String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0')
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
      if (info && Array.isArray(info.models) && info.models.length) {
        parts.push('按模型：' + info.models.map((m) => (m.model || '未知') + ' ' + formatTokens(m.tokens && m.tokens.total) + ' tok').join(' / '))
      }
      return parts.join(' · ') + (info && info.model ? ' · ' + info.model : '') +
        ' · 按 DeepSeek 官方价估算（人民币），不是账单金额'
    }
    function usageModelsBlock(info) {
      if (!info) return null
      const list = Array.isArray(info.models) && info.models.length
        ? info.models
        : (info.model ? [{ model: info.model, tokens: info.tokens, costCny: info.costCny }] : [])
      if (!list.length) return null
      return h('span', { className: 'tbk-usage-models' }, list.map((item, i) => h('span', { key: (item.model || 'unknown') + i, className: 'tbk-usage-model' },
        (item.model || '未知模型') + '：' + formatTokens(item.tokens && item.tokens.total) + ' tok · ' +
        (item.costCny === null || item.costCny === undefined ? '暂无价目' : '约 ' + formatCny(item.costCny) + ' 人民币'),
        i < list.length - 1 ? h('br', null) : null)))
    }
    function mergeUsageInfos(infos) {
      const list = (infos || []).filter(Boolean)
      if (!list.length) return null
      const tokens = { uncachedInputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, total: 0 }
      let cost = 0
      let costKnown = true
      let active = false
      const modelNames = []
      const modelMap = new Map()
      const starts = []
      const updates = []
      let peak = false
      for (const info of list) {
        const t = info.tokens || {}
        for (const key of Object.keys(tokens)) tokens[key] += Math.max(0, Number(t[key]) || 0)
        if (info.costCny === null || info.costCny === undefined) costKnown = false
        else cost += Number(info.costCny) || 0
        if (info.active) active = true
        if (info.model && modelNames.indexOf(info.model) < 0) modelNames.push(info.model)
        const rows = Array.isArray(info.models) && info.models.length
          ? info.models
          : (info.model ? [{ model: info.model, tokens: info.tokens, costCny: info.costCny }] : [])
        for (const row of rows) {
          const name = row.model || info.model || '未知模型'
          const cur = modelMap.get(name) || { model: name, tokens: { uncachedInputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, total: 0 }, costCny: 0, costKnown: true }
          const rt = row.tokens || {}
          for (const key of Object.keys(cur.tokens)) cur.tokens[key] += Math.max(0, Number(rt[key]) || 0)
          if (row.costCny === null || row.costCny === undefined) cur.costKnown = false
          else cur.costCny = Math.round((cur.costCny + Number(row.costCny)) * 1e6) / 1e6
          modelMap.set(name, cur)
        }
        if (info.startedAt) starts.push(info.startedAt)
        if (info.updatedAt) updates.push(info.updatedAt)
        if (info.peak) peak = true
      }
      return {
        tokens,
        costCny: costKnown ? Math.round(cost * 1e6) / 1e6 : null,
        model: modelNames.join(' / '),
        models: Array.from(modelMap.values()).map((item) => ({ model: item.model, tokens: item.tokens, costCny: item.costKnown ? item.costCny : null })),
        active,
        peak,
        startedAt: starts.length ? Math.min.apply(null, starts) : null,
        updatedAt: updates.length ? Math.max.apply(null, updates) : null,
      }
    }

    const ZH = {
      'title': '可安的今日任务栏',
      'window.collapse': '缩成球',
      'window.collapseTitle': '把整个任务栏缩成一个悬浮圆球',
      'window.dragHint': '按住这里拖动；拖边缘或角改大小',
      'window.ballLabel': '可安的任务栏（已缩成球）',
      'window.ballHint': '拖动可移动，点一下展开',
      'window.popOut': '弹到桌面',
      'window.popOutTitle': '把任务栏弹成独立的桌面小窗，可以拖到屏幕别处',
      'window.popIn': '收回页面',
      'window.popInTitle': '关掉桌面小窗，把任务栏放回页面',
      'window.popOpening': '正在弹到桌面…',
      'window.popUnsupported': '这个窗口不支持桌面小窗，任务栏留在页面里。',
      'window.popError': '桌面小窗没打开，任务栏还在页面里。',
      'window.popOpened': '已弹到桌面：找「可安的今日任务栏」独立窗，可以拖到屏幕任何地方。',
      'window.popReused': '桌面任务栏已经开着一个了，不会重复开；已经试着把它叫到前面。',
      'window.popFallback': '已用浏览器打开任务栏，窗口可以自由移动。',
      'entry.dock': '今日任务栏',
      'entry.dockTitle': '打开可安的今日任务栏；如果已经弹到桌面，点一下把它叫到前面',
      'entry.chip': '任务栏',
      'entry.chipTitle': '打开或唤出可安的今日任务栏',
      'tabs.label': '任务分组',
      'task.confirmText': '确定删除这条任务？删除后不能恢复。',
      'task.confirmDelete': '确认删除',
      'task.cancelDelete': '取消',
      'date.label': '日期',
      'calendar.toggle': '日历',
      'calendar.toggleTitle': '打开或收起月历',
      'calendar.title': '月历',
      'calendar.month': '{year}年{month}月',
      'calendar.prev': '上个月',
      'calendar.next': '下个月',
      'calendar.today': '今天',
      'calendar.todayTitle': '回到今天',
      'calendar.pick': '选择日期',
      'calendar.hasTasks': '有 {count} 条任务',
      'calendar.noTasks': '没有任务',
      'calendar.hint': '点一天就看那天的任务；每天的任务和实录各记各的。',
      'calendar.weekday.0': '一',
      'calendar.weekday.1': '二',
      'calendar.weekday.2': '三',
      'calendar.weekday.3': '四',
      'calendar.weekday.4': '五',
      'calendar.weekday.5': '六',
      'calendar.weekday.6': '日',
      'weekday.pending': '日期待核对',
      'weekday.0': '周日',
      'weekday.1': '周一',
      'weekday.2': '周二',
      'weekday.3': '周三',
      'weekday.4': '周四',
      'weekday.5': '周五',
      'weekday.6': '周六',
      'zoom.group': '任务栏字号',
      'zoom.out': '缩小字号',
      'zoom.in': '放大字号',
      'zoom.reset': '恢复默认字号（100%）',
      'add': '新增任务',
      'summary.totalPrefix': '共',
      'summary.totalSuffix': '条',
      'group.done': '已完成',
      'group.open': '未完成',
      'group.doing': '任务进行中',
      'group.question': '任务有疑问',
      'group.empty': '这里暂时空着。',
      'doing.rulePrefix': '进行中超过',
      'doing.ruleSuffix': '分钟还没完成，自动转入「任务有疑问」',
      'doing.ruleLabel': '进行中超时自动转疑问的分钟数',
      'doing.save': '保存',
      'doing.saving': '保存中…',
      'doing.invalid': '要填 1 到 1440 之间的整数分钟。',
      'doing.error': '超时设置没保存上，请再试一次。',
      'empty.none': '任务栏还是空的，点上面的「新增任务」写一条吧。',
      'empty.filtered': '这个窗口下暂时没有任务。',
      'save.saved': '已保存在本机',
      'save.saving': '正在保存…',
      'save.error': '没保存上',
      'save.retry': '再试一次',
      'save.network': '连不上本机存储，改动还留在栏上。',
      'save.badResponse': '本机存储返回了读不懂的内容。',
      'load.loading': '正在打开今天的任务栏…',
      'load.title': '暂时打不开任务栏',
      'load.retry': '重新打开',
      'load.network': '连不上本机存储，请再试一次。',
      'load.badBoard': '本机返回的任务栏格式不对。',
      'task.time': '时间',
      'task.status': '分类',
      'task.index': '索引',
      'task.session': '负责会话',
      'task.sessionPlaceholder': '写负责这条任务的会话名或 ID…',
      'task.title': '任务名',
      'task.titlePlaceholder': '写下一件要做的事…',
      'task.content': '内容',
      'task.contentPlaceholder': '具体要做什么…',
      'task.progress': '进度',
      'task.progressSlider': '调节进度',
      'task.window': '显示窗口',
      'task.windowPlaceholder': '输入或选择窗口名',
      'task.details': '结果与两栏备注',
      'task.filled': '已填',
      'task.result': '结果',
      'task.resultPlaceholder': '最后怎么样了？做了什么、得到什么…',
      'task.userNote': '用户备注',
      'task.userOwner': '陆离',
      'task.userNotePlaceholder': '陆离的备注可以写在这里…',
      'task.keanNote': '可安备注',
      'task.keanOwner': '可安',
      'task.keanNotePlaceholder': '可安记：结果怎么样、过程怎么做的、卡在哪…',
      'task.delete': '删除这条任务',
      'task.unnamed': '未命名任务',
      'daily.title': '今日实录',
      'daily.hint': '手填 · 保存在本机',
      'daily.actual': '实际干了什么',
      'daily.actualPlaceholder': '还没记下。今天实际做了什么，写在这里…',
      'daily.spent': '花了多少钱',
      'daily.spentPlaceholder': '还没记。比如：午饭 18 元',
      'filter.label': '显示窗口',
      'filter.hint': '切到某个窗口，只看分给它的任务',
      'filter.all': '全部',
    }

    const EN = {
      'title': "Ke'an's task board for today",
      'window.collapse': 'Collapse',
      'window.collapseTitle': 'Shrink the whole task board into a floating ball',
      'window.dragHint': 'Drag here to move; drag an edge or corner to resize',
      'window.ballLabel': "Ke'an's task board (collapsed)",
      'window.ballHint': 'Drag to move; click to open',
      'window.popOut': 'Pop out',
      'window.popOutTitle': 'Open the task board in its own desktop window that can sit anywhere on screen',
      'window.popIn': 'Bring back',
      'window.popInTitle': 'Close the desktop window and put the task board back here',
      'window.popOpening': 'Popping out…',
      'window.popUnsupported': 'This window cannot open a desktop pop-out; the task board stays here.',
      'window.popError': 'The desktop window did not open; the task board stays here.',
      'window.popOpened': "Opened on the desktop: look for Ke'an's task board window, free to move anywhere.",
      'window.popReused': "The desktop task board is already open. Only one is allowed; tried to bring it forward.",
      'window.popFallback': 'Opened the task board in a browser window that can move freely.',
      'entry.dock': 'Task board',
      'entry.dockTitle': "Open Ke'an's task board; if it is already in its own desktop window, click to bring that forward",
      'entry.chip': 'Task board',
      'entry.chipTitle': "Open or summon Ke'an's task board",
      'tabs.label': 'Task groups',
      'task.confirmText': 'Delete this task? This cannot be undone.',
      'task.confirmDelete': 'Delete',
      'task.cancelDelete': 'Cancel',
      'date.label': 'Date',
      'calendar.toggle': 'Calendar',
      'calendar.toggleTitle': 'Open or close the month calendar',
      'calendar.title': 'Month calendar',
      'calendar.month': '{month}/{year}',
      'calendar.prev': 'Previous month',
      'calendar.next': 'Next month',
      'calendar.today': 'Today',
      'calendar.todayTitle': 'Jump to today',
      'calendar.pick': 'Pick this date',
      'calendar.hasTasks': '{count} tasks',
      'calendar.noTasks': 'No tasks',
      'calendar.hint': 'Pick a day to see its tasks. Every day keeps its own tasks and record.',
      'calendar.weekday.0': 'Mo',
      'calendar.weekday.1': 'Tu',
      'calendar.weekday.2': 'We',
      'calendar.weekday.3': 'Th',
      'calendar.weekday.4': 'Fr',
      'calendar.weekday.5': 'Sa',
      'calendar.weekday.6': 'Su',
      'weekday.pending': 'Check the date',
      'weekday.0': 'Sun',
      'weekday.1': 'Mon',
      'weekday.2': 'Tue',
      'weekday.3': 'Wed',
      'weekday.4': 'Thu',
      'weekday.5': 'Fri',
      'weekday.6': 'Sat',
      'zoom.group': 'Task board text size',
      'zoom.out': 'Smaller text',
      'zoom.in': 'Larger text',
      'zoom.reset': 'Reset text size (100%)',
      'add': 'Add task',
      'summary.totalPrefix': '',
      'summary.totalSuffix': 'tasks in total',
      'group.done': 'Done',
      'group.open': 'Not done',
      'group.doing': 'In progress',
      'group.question': 'Tasks with questions',
      'group.empty': 'Nothing here for now.',
      'doing.rulePrefix': 'After',
      'doing.ruleSuffix': 'minutes in progress, move automatically to “Tasks with questions”',
      'doing.ruleLabel': 'Minutes in progress before moving to tasks with questions',
      'doing.save': 'Save',
      'doing.saving': 'Saving…',
      'doing.invalid': 'Enter a whole number of minutes from 1 to 1440.',
      'doing.error': 'Could not save the timeout setting. Try again.',
      'empty.none': 'The board is empty. Choose “Add task” above to write one down.',
      'empty.filtered': 'No tasks are assigned to this window yet.',
      'save.saved': 'Saved on this computer',
      'save.saving': 'Saving…',
      'save.error': 'Not saved',
      'save.retry': 'Try again',
      'save.network': 'Cannot reach local storage; the changes are still on the board.',
      'save.badResponse': 'Local storage returned something unreadable.',
      'load.loading': 'Opening today’s task board…',
      'load.title': 'Cannot open the task board right now',
      'load.retry': 'Open again',
      'load.network': 'Cannot reach local storage. Please try again.',
      'load.badBoard': 'The task board returned by local storage is malformed.',
      'task.time': 'Time',
      'task.status': 'Group',
      'task.index': 'Index',
      'task.session': 'Responsible session',
      'task.sessionPlaceholder': 'Session name or ID responsible for this task…',
      'task.title': 'Task name',
      'task.titlePlaceholder': 'Write down one thing to do…',
      'task.content': 'Details',
      'task.contentPlaceholder': 'What needs to be done…',
      'task.progress': 'Progress',
      'task.progressSlider': 'Adjust progress',
      'task.window': 'Display window',
      'task.windowPlaceholder': 'Type or choose a window name',
      'task.details': 'Result and notes',
      'task.filled': 'filled',
      'task.result': 'Result',
      'task.resultPlaceholder': 'How did it turn out? What was done, what came of it…',
      'task.userNote': 'User note',
      'task.userOwner': 'Lu Li',
      'task.userNotePlaceholder': 'Lu Li’s note can go here…',
      'task.keanNote': "Ke'an’s note",
      'task.keanOwner': "Ke'an",
      'task.keanNotePlaceholder': 'Ke’an: how did it go, what was the process, where did it get stuck…',
      'task.delete': 'Delete this task',
      'task.unnamed': 'Untitled task',
      'daily.title': 'Today, as it actually happened',
      'daily.hint': 'Hand-filled · saved locally',
      'daily.actual': 'What actually happened',
      'daily.actualPlaceholder': 'Nothing recorded yet. Write what you actually did today…',
      'daily.spent': 'Money spent',
      'daily.spentPlaceholder': 'Nothing recorded yet. For example: lunch 18 yuan',
      'filter.label': 'Display window',
      'filter.hint': 'Switch windows to see only their tasks',
      'filter.all': 'All',
    }

    const BASE_CSS = `
.tbk-root {
  --tbk-accent: var(--dsw-alias-state-business-primary);
  height: 100%;
  min-width: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  box-sizing: border-box;
  container-type: inline-size;
  font-family: inherit;
  font-size: calc(13px * var(--tbk-scale, 1));
  line-height: 1.5;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-base);
  scrollbar-width: thin;
  scrollbar-color: var(--dsw-alias-scrollbar-bg-l2) transparent;
}
.tbk-root *, .tbk-root *::before, .tbk-root *::after { box-sizing: border-box; }
.tbk-shell {
  width: 100%;
  max-width: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.72em;
  padding: 0.85em 0.85em 1.6em;
}
.tbk-hero {
  display: flex;
  flex-direction: column;
  gap: 0.64em;
  padding: 0.86em 0.88em 0.8em;
  min-width: 0;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-brand-primary, var(--dsw-alias-state-business-primary)) 24%, var(--dsw-alias-border-l1));
  border-radius: 1.05em;
  background: linear-gradient(145deg,
    color-mix(in srgb, var(--dsw-alias-brand-primary, var(--dsw-alias-state-business-primary)) 12%, var(--dsw-alias-bg-layer-1)),
    var(--dsw-alias-bg-layer-1) 64%);
  box-shadow: 0 1px 2px color-mix(in srgb, var(--dsw-alias-label-primary) 7%, transparent);
}
.tbk-hero-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.45em 0.6em;
  flex-wrap: wrap;
  min-width: 0;
}
.tbk-title-block { min-width: 0; flex: 1 1 auto; }
.tbk-brand {
  display: flex;
  align-items: center;
  gap: 0.42em;
  min-width: 0;
  font-size: 0.88em;
  font-weight: 600;
  letter-spacing: 0.035em;
  color: var(--dsw-alias-label-secondary);
  line-height: 1.4;
}
.tbk-brand-icon {
  flex: none;
  color: var(--dsw-alias-brand-primary, var(--dsw-alias-state-business-primary));
}
.tbk-date-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.38em;
  margin-top: 0.12em;
  min-width: 0;
}
.tbk-date {
  display: block;
  width: 7.45em;
  max-width: 100%;
  margin-left: -0.26em;
  padding: 0.1em 0.26em;
  font: inherit;
  font-size: 1.36em;
  font-weight: 700;
  letter-spacing: 0.015em;
  font-variant-numeric: tabular-nums;
  line-height: 1.55;
  color: var(--dsw-alias-label-primary);
  background: transparent;
  border: 1px solid transparent;
  border-radius: 0.48em;
  outline: none;
  transition: background 0.15s, border-color 0.15s, box-shadow 0.15s;
}
.tbk-date:hover { background: var(--dsw-alias-interactive-bg-hover); border-color: var(--dsw-alias-border-l1); }
.tbk-date:focus {
  background: var(--dsw-alias-bg-base);
  border-color: var(--dsw-alias-state-business-primary);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-business-primary) 20%, transparent);
}
.tbk-date::placeholder { color: var(--dsw-alias-label-caption); opacity: 1; }
.tbk-weekday {
  display: inline-flex;
  align-items: center;
  flex: none;
  padding: 0.11em 0.58em;
  font-size: 0.8em;
  font-weight: 600;
  line-height: 1.5;
  color: var(--dsw-alias-label-secondary);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary, var(--dsw-alias-state-business-primary)) 11%, transparent);
  border: 1px solid color-mix(in srgb, var(--dsw-alias-brand-primary, var(--dsw-alias-state-business-primary)) 21%, transparent);
  border-radius: 999px;
}
.tbk-cal-toggle {
  appearance: none;
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 0.28em;
  padding: 0.11em 0.56em;
  font: inherit;
  font-size: 0.8em;
  font-weight: 600;
  line-height: 1.5;
  color: var(--dsw-alias-label-secondary);
  background: transparent;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 999px;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s, color 0.15s;
}
.tbk-cal-toggle:hover {
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-interactive-bg-hover);
  border-color: var(--dsw-alias-border-l3);
}
.tbk-cal-toggle[aria-expanded="true"] {
  color: var(--dsw-alias-state-business-primary);
  border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary) 40%, var(--dsw-alias-border-l2));
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 10%, transparent);
}
.tbk-cal-toggle svg { flex: none; }
.tbk-cal-caret { font-size: 0.76em; line-height: 1; opacity: 0.7; }
.tbk-zoom {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 0.12em;
  padding: 0.17em;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 0.72em;
  background: color-mix(in srgb, var(--dsw-alias-bg-base) 58%, transparent);
}
.tbk-zoom-btn {
  appearance: none;
  font: inherit;
  font-size: 0.84em;
  font-weight: 650;
  line-height: 1.3;
  color: var(--dsw-alias-label-secondary);
  background: transparent;
  border: none;
  border-radius: 0.5em;
  padding: 0.24em 0.48em;
  min-width: 2em;
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}
.tbk-zoom-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.tbk-zoom-btn:disabled { opacity: 0.35; cursor: default; }
.tbk-zoom-level {
  min-width: 3.55em;
  font-size: 0.78em;
  font-weight: 550;
  font-variant-numeric: tabular-nums;
  color: var(--dsw-alias-label-tertiary);
}
.tbk-zoom-btn:focus-visible, .tbk-add:focus-visible, .tbk-chip:focus-visible, .tbk-delete:focus-visible, .tbk-details-summary:focus-visible, .tbk-retry-link:focus-visible, .tbk-state-btn:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: 1px;
}
.tbk-cal-toggle:focus-visible, .tbk-cal-btn:focus-visible, .tbk-cal-day:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: 1px;
}
.tbk-hero-bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.48em 0.55em;
  min-width: 0;
}
.tbk-summary { display: flex; flex-wrap: wrap; align-items: center; gap: 0.32em; min-width: 0; }
.tbk-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.3em;
  padding: 0.13em 0.56em;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-border-l1) 78%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-bg-base) 62%, transparent);
  font-size: 0.78em;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  line-height: 1.55;
  color: var(--dsw-alias-label-secondary);
  white-space: nowrap;
}
.tbk-dot { width: 0.52em; height: 0.52em; border-radius: 50%; flex: none; display: inline-block; }
.tbk-tone-done { color: var(--dsw-alias-state-success-primary); background: var(--dsw-alias-state-success-primary); }
.tbk-tone-open { color: var(--dsw-alias-state-business-primary); background: var(--dsw-alias-state-business-primary); }
.tbk-tone-doing { color: #5cc8ff; background: #5cc8ff; }
.tbk-tone-question { color: var(--dsw-alias-state-warn-primary); background: var(--dsw-alias-state-warn-primary); }
.tbk-add {
  appearance: none;
  font: inherit;
  font-size: 0.84em;
  font-weight: 650;
  line-height: 1.4;
  white-space: nowrap;
  color: var(--dsw-alias-label-on-color, var(--dsw-alias-label-primary-inverted));
  background: var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary, var(--dsw-alias-state-business-primary)));
  border: 1px solid transparent;
  border-radius: 0.68em;
  padding: 0.42em 0.78em;
  cursor: pointer;
  box-shadow: 0 1px 2px color-mix(in srgb, var(--dsw-alias-label-primary) 14%, transparent);
  transition: background 0.15s, transform 0.1s, box-shadow 0.15s;
}
.tbk-add:hover { background: var(--dsw-alias-button-primary-hover, var(--dsw-alias-state-business-primary)); }
.tbk-add:active { transform: translateY(1px); box-shadow: none; }
.tbk-add--big {
  background: rgba(90, 170, 255, 0.14);
  color: var(--dsw-alias-label-primary);
  border-color: rgba(112, 190, 255, 0.55);
  box-shadow: none;
}
.tbk-add--big:hover { background: rgba(90, 170, 255, 0.24); }
.tbk-save-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.32em 0.4em;
  min-height: 1.4em;
  margin-top: -0.26em;
  padding: 0 0.25em;
  font-size: 0.78em;
  color: var(--dsw-alias-label-tertiary);
}
.tbk-save-dot { width: 0.5em; height: 0.5em; border-radius: 50%; flex: none; background: var(--dsw-alias-state-success-primary); }
.tbk-save--saving .tbk-save-dot { background: var(--dsw-alias-state-business-primary); animation: tbk-pulse 1.05s ease-in-out infinite; }
.tbk-save--error { color: var(--dsw-alias-state-error-primary); }
.tbk-save--error .tbk-save-dot { background: var(--dsw-alias-state-error-primary); }
.tbk-save-message { color: inherit; overflow-wrap: anywhere; }
.tbk-retry-link {
  appearance: none;
  font: inherit;
  font-weight: 650;
  color: var(--dsw-alias-link, var(--dsw-alias-state-business-primary));
  background: transparent;
  border: none;
  padding: 0.08em 0.18em;
  border-radius: 0.3em;
  text-decoration: underline;
  text-underline-offset: 0.16em;
  cursor: pointer;
}
.tbk-day {
  display: flex;
  flex-direction: column;
  gap: 0.48em;
  padding: 0.74em 0.78em 0.76em;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 0.9em;
  background: var(--dsw-alias-bg-layer-1);
  min-width: 0;
}
.tbk-calendar {
  display: flex;
  flex-direction: column;
  gap: 0.5em;
  min-width: 0;
  padding: 0.7em 0.78em 0.68em;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-state-business-primary) 28%, var(--dsw-alias-border-l1));
  border-radius: 0.95em;
  background: linear-gradient(155deg,
    color-mix(in srgb, var(--dsw-alias-state-business-primary) 8%, var(--dsw-alias-bg-layer-1)),
    var(--dsw-alias-bg-layer-1) 68%);
  box-shadow: 0 1px 2px color-mix(in srgb, var(--dsw-alias-label-primary) 6%, transparent);
}
.tbk-cal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.35em 0.5em;
  min-width: 0;
}
.tbk-cal-month {
  font-size: 0.98em;
  font-weight: 700;
  letter-spacing: 0.015em;
  font-variant-numeric: tabular-nums;
  line-height: 1.45;
  color: var(--dsw-alias-label-primary);
}
.tbk-cal-nav { display: inline-flex; align-items: center; gap: 0.24em; flex: none; }
.tbk-cal-btn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 1.95em;
  height: 1.95em;
  padding: 0.12em 0.52em;
  font: inherit;
  font-size: 0.82em;
  font-weight: 650;
  line-height: 1;
  color: var(--dsw-alias-label-secondary);
  background: color-mix(in srgb, var(--dsw-alias-bg-base) 55%, transparent);
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 0.56em;
  cursor: pointer;
  transition: background 0.15s, color 0.15s, border-color 0.15s;
}
.tbk-cal-btn:hover {
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-interactive-bg-hover);
  border-color: var(--dsw-alias-border-l3);
}
.tbk-cal-btn--today {
  padding-inline: 0.7em;
  color: var(--dsw-alias-state-business-primary);
  border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary) 34%, var(--dsw-alias-border-l2));
}
.tbk-cal-grid {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
}
.tbk-cal-grid th {
  padding: 0.08em 0 0.26em;
  font-size: 0.7em;
  font-weight: 600;
  letter-spacing: 0.02em;
  line-height: 1.4;
  text-align: center;
  color: var(--dsw-alias-label-caption);
}
.tbk-cal-grid td {
  padding: 0.1em 0;
  text-align: center;
  vertical-align: middle;
}
.tbk-cal-day {
  appearance: none;
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  max-width: 2.85em;
  height: 2.1em;
  padding: 0;
  font: inherit;
  font-size: 0.85em;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  color: var(--dsw-alias-label-primary);
  background: transparent;
  border: 1px solid transparent;
  border-radius: 0.62em;
  cursor: pointer;
  transition: background 0.15s, color 0.15s, border-color 0.15s, box-shadow 0.15s;
}
.tbk-cal-day:hover { background: var(--dsw-alias-interactive-bg-hover); }
.tbk-cal-day--muted { color: var(--dsw-alias-label-caption); font-weight: 500; opacity: 0.55; }
.tbk-cal-day--muted:hover { opacity: 0.9; }
.tbk-cal-day.is-today {
  color: var(--dsw-alias-state-business-primary);
  font-weight: 700;
  border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary) 52%, transparent);
}
.tbk-cal-day.is-selected,
.tbk-cal-day.is-selected:hover {
  color: var(--dsw-alias-label-on-color, var(--dsw-alias-label-primary-inverted, #fff));
  font-weight: 700;
  background: var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary, var(--dsw-alias-state-business-primary)));
  border-color: transparent;
  box-shadow: 0 1px 5px color-mix(in srgb, var(--dsw-alias-state-business-primary) 32%, transparent);
  opacity: 1;
}
.tbk-cal-num { line-height: 1; pointer-events: none; }
.tbk-cal-dot {
  position: absolute;
  left: 50%;
  bottom: 0.24em;
  width: 0.28em;
  height: 0.28em;
  margin-left: -0.14em;
  border-radius: 50%;
  background: var(--dsw-alias-state-business-primary);
  pointer-events: none;
}
.tbk-cal-day.is-selected .tbk-cal-dot { background: var(--dsw-alias-label-on-color, var(--dsw-alias-label-primary-inverted, #fff)); opacity: 0.9; }
.tbk-cal-foot {
  display: flex;
  align-items: flex-start;
  gap: 0.4em;
  font-size: 0.72em;
  line-height: 1.5;
  color: var(--dsw-alias-label-tertiary);
}
.tbk-cal-legend-dot {
  flex: none;
  width: 0.42em;
  height: 0.42em;
  margin-top: 0.42em;
  border-radius: 50%;
  background: var(--dsw-alias-state-business-primary);
}
.tbk-section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.22em 0.5em;
  min-width: 0;
}
.tbk-section-title {
  margin: 0;
  display: flex;
  align-items: center;
  gap: 0.4em;
  font-size: 0.94em;
  font-weight: 650;
  letter-spacing: 0.02em;
  line-height: 1.45;
  color: var(--dsw-alias-label-primary);
}
.tbk-title-mark { width: 0.26em; height: 0.94em; border-radius: 999px; flex: none; background: var(--dsw-alias-state-success-primary); }
.tbk-section-hint { font-size: 0.74em; color: var(--dsw-alias-label-tertiary); line-height: 1.5; }
.tbk-day-fields { display: flex; flex-direction: column; gap: 0.48em; min-width: 0; }
.tbk-field { display: flex; flex-direction: column; gap: 0.22em; min-width: 0; }
.tbk-label { display: block; font-size: 0.78em; font-weight: 600; letter-spacing: 0.02em; color: var(--dsw-alias-label-secondary); line-height: 1.45; }
.tbk-input, .tbk-textarea {
  display: block;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  font: inherit;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-base);
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 0.58em;
  padding: 0.4em 0.56em;
  line-height: 1.55;
  outline: none;
  transition: border-color 0.15s, box-shadow 0.15s, background 0.15s;
}
.tbk-textarea { resize: vertical; min-height: 3.25em; overflow-wrap: anywhere; }
.tbk-input:hover, .tbk-textarea:hover { border-color: var(--dsw-alias-border-l3); }
.tbk-input:focus, .tbk-textarea:focus {
  border-color: var(--dsw-alias-state-business-primary);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-business-primary) 20%, transparent);
  background: var(--dsw-alias-bg-base);
}
.tbk-input::placeholder, .tbk-textarea::placeholder { color: var(--dsw-alias-label-caption); opacity: 1; }
.tbk-filter { display: flex; flex-direction: column; gap: 0.34em; padding: 0 0.08em; min-width: 0; }
.tbk-filter-head { display: flex; align-items: baseline; justify-content: space-between; flex-wrap: wrap; gap: 0.15em 0.4em; }
.tbk-filter-label { font-size: 0.78em; font-weight: 650; letter-spacing: 0.02em; color: var(--dsw-alias-label-secondary); }
.tbk-filter-hint { font-size: 0.72em; color: var(--dsw-alias-label-caption); }
.tbk-chips { display: flex; flex-wrap: wrap; gap: 0.36em; min-width: 0; }
.tbk-chip {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 0.36em;
  max-width: 100%;
  padding: 0.25em 0.66em;
  font: inherit;
  font-size: 0.8em;
  font-weight: 550;
  line-height: 1.45;
  text-align: left;
  overflow-wrap: anywhere;
  color: var(--dsw-alias-label-secondary);
  background: var(--dsw-alias-bg-layer-1);
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 999px;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s, color 0.15s;
}
.tbk-chip:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.tbk-chip[aria-pressed="true"] {
  color: var(--dsw-alias-label-primary);
  font-weight: 650;
  background: color-mix(in srgb, var(--dsw-alias-brand-primary, var(--dsw-alias-state-business-primary)) 13%, var(--dsw-alias-bg-layer-1));
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary, var(--dsw-alias-state-business-primary)) 43%, var(--dsw-alias-border-l2));
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--dsw-alias-brand-primary, var(--dsw-alias-state-business-primary)) 13%, transparent);
}
.tbk-chip-count { font-size: 0.88em; font-weight: 500; font-variant-numeric: tabular-nums; opacity: 0.68; white-space: nowrap; }
.tbk-groups { display: flex; flex-direction: column; gap: 0.95em; min-width: 0; }
.tbk-group { display: flex; flex-direction: column; gap: 0.5em; min-width: 0; }
.tbk-group-head { display: flex; align-items: center; gap: 0.46em; min-width: 0; padding: 0 0.14em; }
.tbk-group-dot { width: 0.56em; height: 0.56em; border-radius: 50%; flex: none; box-shadow: 0 0 0 0.22em color-mix(in srgb, currentColor 13%, transparent); }
.tbk-group-title { margin: 0; font-size: 0.9em; font-weight: 700; letter-spacing: 0.015em; line-height: 1.45; color: var(--dsw-alias-label-primary); }
.tbk-group-count { padding: 0.04em 0.54em; border-radius: 999px; font-size: 0.74em; font-weight: 600; font-variant-numeric: tabular-nums; color: var(--dsw-alias-label-tertiary); background: var(--dsw-alias-bg-layer-2); line-height: 1.55; }
.tbk-group-rule { flex: 1 1 auto; height: 1px; margin-left: 0.12em; background: var(--dsw-alias-border-l1); }
.tbk-group-empty {
  padding: 0.36em 0.7em;
  text-align: center;
  font-size: 0.8em;
  color: var(--dsw-alias-label-caption);
  border: 1px dashed var(--dsw-alias-border-l2);
  border-radius: 0.72em;
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-1) 48%, transparent);
}
.tbk-empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.58em;
  padding: 1.65em 1em;
  text-align: center;
  font-size: 0.85em;
  line-height: 1.7;
  color: var(--dsw-alias-label-tertiary);
  border: 1px dashed var(--dsw-alias-border-l2);
  border-radius: 0.95em;
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-1) 55%, transparent);
}
.tbk-empty-state .tbk-brand-icon { opacity: 0.6; }
.tbk-card {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 0.43em;
  min-width: 0;
  padding: 0.62em 0.68em 0.52em 0.8em;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 0.9em;
  background: var(--dsw-alias-bg-layer-1);
  box-shadow: 0 1px 2px color-mix(in srgb, var(--dsw-alias-label-primary) 5%, transparent);
  transition: border-color 0.15s, box-shadow 0.15s;
}
.tbk-card::before {
  content: '';
  position: absolute;
  left: -1px;
  top: 0.76em;
  bottom: 0.76em;
  width: 3px;
  border-radius: 0 3px 3px 0;
  background: var(--dsw-alias-border-l3);
}
.tbk-card--done::before, .tbk-card--done .tbk-group-dot { background: var(--dsw-alias-state-success-primary); }
.tbk-card--open::before { background: var(--dsw-alias-state-business-primary); }
.tbk-card--doing::before { background: #5cc8ff; }
.tbk-card--doing { background: color-mix(in srgb, #5cc8ff 3%, var(--dsw-alias-bg-layer-1)); }
.tbk-card--question::before { background: var(--dsw-alias-state-warn-primary); }
.tbk-card--question { background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 3%, var(--dsw-alias-bg-layer-1)); }
.tbk-card:focus-within {
  border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary) 34%, var(--dsw-alias-border-l1));
  box-shadow: 0 2px 8px color-mix(in srgb, var(--dsw-alias-label-primary) 6%, transparent);
}
.tbk-card-head { display: flex; align-items: center; gap: 0.38em; min-width: 0; }
.tbk-time-field { display: flex; flex: none; min-width: 0; }
.tbk-time {
  display: block;
  width: auto;
  min-width: 0;
  padding: 0.14em 0.32em;
  font: inherit;
  font-size: 0.86em;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
  line-height: 1.45;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-base);
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 0.5em;
  outline: none;
  transition: border-color 0.15s, box-shadow 0.15s;
}
.tbk-time:hover { border-color: var(--dsw-alias-border-l3); }
.tbk-time:focus { border-color: var(--dsw-alias-state-business-primary); box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-business-primary) 18%, transparent); }
.tbk-index-field { display: flex; align-items: center; flex: none; gap: 0.1em; font-size: 0.8em; color: var(--dsw-alias-label-caption); }
.tbk-index-mark { opacity: 0.65; }
.tbk-index {
  width: 2.8em;
  padding: 0.16em 0.2em;
  text-align: center;
  font: inherit;
  font-variant-numeric: tabular-nums;
  color: var(--dsw-alias-label-secondary);
  background: var(--dsw-alias-bg-base);
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 0.5em;
  outline: none;
  appearance: textfield;
  -moz-appearance: textfield;
  transition: border-color 0.15s, box-shadow 0.15s;
}
.tbk-index::-webkit-inner-spin-button, .tbk-index::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }
.tbk-index:hover { border-color: var(--dsw-alias-border-l3); }
.tbk-index:focus { border-color: var(--dsw-alias-state-business-primary); box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-business-primary) 18%, transparent); }
.tbk-status-field {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  gap: 0.3em;
  min-width: 0;
  padding: 0.11em 0.34em;
  background: var(--dsw-alias-bg-base);
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 0.54em;
  transition: border-color 0.15s, box-shadow 0.15s;
}
.tbk-status-field:hover { border-color: var(--dsw-alias-border-l3); }
.tbk-status-field:focus-within { border-color: var(--dsw-alias-state-business-primary); box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-business-primary) 18%, transparent); }
.tbk-status-dot { width: 0.5em; height: 0.5em; margin-left: 0.1em; border-radius: 50%; flex: none; }
.tbk-dot--done { background: var(--dsw-alias-state-success-primary); }
.tbk-dot--open { background: var(--dsw-alias-state-business-primary); }
.tbk-dot--doing { background: #5cc8ff; }
.tbk-dot--question { background: var(--dsw-alias-state-warn-primary); }
.tbk-status {
  flex: 1 1 auto;
  min-width: 0;
  width: 100%;
  padding: 0.12em 0;
  font: inherit;
  font-size: 0.79em;
  font-weight: 600;
  line-height: 1.5;
  color: var(--dsw-alias-label-secondary);
  background: transparent;
  border: none;
  outline: none;
  cursor: pointer;
}
.tbk-delete {
  appearance: none;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 1.9em;
  height: 1.9em;
  margin-left: auto;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 0.5em;
  color: var(--dsw-alias-label-tertiary);
  background: transparent;
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}
.tbk-delete:hover { background: var(--dsw-alias-interactive-bg-hover-danger); color: var(--dsw-alias-state-error-primary); }
.tbk-remind-now {
  flex: none; appearance: none; padding: 0.34em 0.48em; border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 0.5em; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-secondary);
  font: inherit; font-size: 0.72em; line-height: 1.2; cursor: pointer; white-space: nowrap;
  transition: border-color 0.15s, color 0.15s, background 0.15s;
}
.tbk-remind-now:hover:not(:disabled) { border-color: rgba(255, 190, 102, 0.65); background: rgba(255, 190, 102, 0.12); color: #ffd793; }
.tbk-remind-now:disabled { opacity: 0.55; cursor: default; }
.tbk-remind-now:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 1px; }
.tbk-title-input {
  display: block;
  width: calc(100% + 0.66em);
  max-width: calc(100% + 0.66em);
  margin: 0 -0.33em;
  padding: 0.18em 0.33em;
  font: inherit;
  font-size: 1.05em;
  font-weight: 650;
  line-height: 1.5;
  color: var(--dsw-alias-label-primary);
  background: transparent;
  border: 1px solid transparent;
  border-radius: 0.48em;
  outline: none;
  transition: background 0.15s, border-color 0.15s, box-shadow 0.15s;
}
.tbk-title-input:hover { background: var(--dsw-alias-interactive-bg-hover); }
.tbk-title-input:focus {
  background: var(--dsw-alias-bg-base);
  border-color: var(--dsw-alias-state-business-primary);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-business-primary) 18%, transparent);
}
.tbk-title-input::placeholder { color: var(--dsw-alias-label-caption); opacity: 1; font-weight: 500; }
.tbk-content-field { gap: 0.18em; }
.tbk-content-field .tbk-textarea { font-size: 0.92em; min-height: 3.15em; }
.tbk-meta-grid { display: flex; align-items: flex-end; flex-wrap: wrap; gap: 0.45em 0.62em; min-width: 0; }
.tbk-progress-field { flex: 1 1 8.6em; min-width: 7.2em; display: flex; flex-direction: column; gap: 0.06em; }
.tbk-progress-head { display: flex; align-items: center; justify-content: space-between; gap: 0.3em; min-width: 0; }
.tbk-progress-num-wrap { display: inline-flex; align-items: center; gap: 0.06em; flex: none; font-size: 0.78em; font-weight: 600; color: var(--dsw-alias-label-secondary); line-height: 1.4; }
.tbk-progress-num {
  width: 2.85em;
  padding: 0.05em 0.14em;
  font: inherit;
  font-variant-numeric: tabular-nums;
  text-align: right;
  color: inherit;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 0.4em;
  outline: none;
  appearance: textfield;
  -moz-appearance: textfield;
}
.tbk-progress-num::-webkit-inner-spin-button, .tbk-progress-num::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }
.tbk-progress-num:hover { border-color: var(--dsw-alias-border-l2); }
.tbk-progress-num:focus { border-color: var(--dsw-alias-state-business-primary); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); }
.tbk-percent { opacity: 0.65; }
.tbk-range {
  width: 100%;
  height: 1.12em;
  margin: 0.02em 0 0;
  padding: 0;
  accent-color: var(--dsw-alias-state-business-primary);
  cursor: pointer;
  background: transparent;
}
.tbk-card--done .tbk-range { accent-color: var(--dsw-alias-state-success-primary); }
.tbk-card--doing .tbk-range { accent-color: #5cc8ff; }
.tbk-card--question .tbk-range { accent-color: var(--dsw-alias-state-warn-primary); }
.tbk-window-field { flex: 1 1 7.2em; min-width: 6.2em; display: flex; flex-direction: column; gap: 0.16em; }
.tbk-window-input { font-size: 0.8em; padding: 0.28em 0.5em; line-height: 1.5; border-radius: 0.54em; }
.tbk-session-field { flex: 1 1 100%; min-width: 0; display: flex; flex-direction: column; gap: 0.16em; }
.tbk-session-input { font-size: 0.8em; padding: 0.28em 0.5em; line-height: 1.5; border-radius: 0.54em; }
.tbk-details { border-top: 1px solid var(--dsw-alias-border-l1); margin-top: 0.04em; padding-top: 0.03em; min-width: 0; }
.tbk-details-summary {
  list-style: none;
  display: flex;
  align-items: center;
  gap: 0.38em;
  padding: 0.28em 0.04em 0.08em;
  border-radius: 0.42em;
  font-size: 0.78em;
  font-weight: 600;
  line-height: 1.45;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
  user-select: none;
}
.tbk-details-summary::-webkit-details-marker { display: none; }
.tbk-details-summary:hover { color: var(--dsw-alias-label-primary); }
.tbk-details-summary::before {
  content: '';
  width: 0.42em;
  height: 0.42em;
  margin-right: 0.09em;
  border-right: 1.5px solid currentColor;
  border-bottom: 1.5px solid currentColor;
  transform: rotate(-45deg);
  opacity: 0.75;
  transition: transform 0.15s;
  flex: none;
}
.tbk-details[open] > .tbk-details-summary::before { transform: rotate(45deg); }
.tbk-details-count {
  margin-left: auto;
  padding: 0.03em 0.52em;
  border-radius: 999px;
  background: var(--dsw-alias-bg-layer-2);
  font-size: 0.9em;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  color: var(--dsw-alias-label-tertiary);
  white-space: nowrap;
}
.tbk-details-body { display: flex; flex-direction: column; gap: 0.44em; padding: 0.36em 0.02em 0.06em; min-width: 0; }
.tbk-details-body .tbk-textarea { font-size: 0.9em; }
.tbk-label-line { display: flex; align-items: center; flex-wrap: wrap; gap: 0.36em; min-width: 0; }
.tbk-owner {
  padding: 0.02em 0.43em;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 999px;
  font-size: 0.66em;
  font-weight: 500;
  line-height: 1.5;
  color: var(--dsw-alias-label-tertiary);
  background: var(--dsw-alias-bg-base);
}
.tbk-owner--kean {
  color: var(--dsw-alias-state-business-primary);
  border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary) 24%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 8%, transparent);
}
.tbk-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.7em;
  min-height: 15em;
  padding: 2.2em 1em;
  text-align: center;
  color: var(--dsw-alias-label-secondary);
}
.tbk-spinner {
  width: 1.65em;
  height: 1.65em;
  border: 2px solid var(--dsw-alias-border-l2);
  border-top-color: var(--dsw-alias-state-business-primary);
  border-radius: 50%;
  animation: tbk-spin 0.85s linear infinite;
}
.tbk-state-title { font-size: 0.96em; font-weight: 650; color: var(--dsw-alias-label-primary); overflow-wrap: anywhere; }
.tbk-state-message { max-width: 28em; font-size: 0.82em; line-height: 1.65; color: var(--dsw-alias-label-tertiary); overflow-wrap: anywhere; }
.tbk-state-btn {
  appearance: none;
  font: inherit;
  font-size: 0.82em;
  font-weight: 650;
  padding: 0.38em 0.78em;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-layer-2);
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 0.62em;
  cursor: pointer;
}
.tbk-state-btn:hover { background: var(--dsw-alias-interactive-bg-hover); border-color: var(--dsw-alias-border-l3); }
.tbk-quick-card { display: flex; flex-direction: column; gap: 0.5em; padding: 0.72em 0.8em; border: 1px solid rgba(104, 192, 255, 0.32); border-radius: 0.9em; background: rgba(14, 33, 59, 0.72); }
.tbk-quick-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.25em 0.7em; }
.tbk-quick-head span { font-size: 0.78em; opacity: 0.72; }
.tbk-template-row { display: flex; flex-wrap: wrap; gap: 0.36em; }
.tbk-template-chip { font-size: 0.78em; padding: 0.22em 0.62em; color: var(--dsw-alias-label-primary); background: rgba(61, 123, 183, 0.24); border: 1px solid rgba(112, 183, 245, 0.3); border-radius: 999px; cursor: pointer; }
.tbk-template-chip:hover { background: rgba(61, 123, 183, 0.42); }
.tbk-quick-input { width: 100%; box-sizing: border-box; }
.tbk-quick-preview { display: flex; flex-wrap: wrap; align-items: center; gap: 0.3em 0.6em; padding: 0.5em 0.6em; border-radius: 0.6em; background: rgba(8, 22, 40, 0.7); font-size: 0.84em; line-height: 1.45; }
.tbk-quick-preview > span { flex: 1 1 100%; }
.tbk-quick-error { color: var(--dsw-alias-state-error-primary, #ff9b9b); font-size: 0.84em; }
.tbk-quick-confirm { padding: 0.28em 0.8em; }
.tbk-filter-selects { display: grid; grid-template-columns: 1fr 1fr; gap: 0.42em; margin-top: 0.46em; }
.tbk-filter-selects select { min-width: 0; width: 100%; font-size: 0.82em; padding: 0.48em 0.5em; }
.tbk-filter-active { display: flex; align-items: center; justify-content: space-between; gap: 0.5em; margin-top: 0.38em; font-size: 0.8em; opacity: 0.9; }
.tbk-repeat-row { display: flex; flex-wrap: wrap; align-items: center; gap: 0.4em 0.6em; margin: 0.18em 0 0.38em; }
.tbk-repeat-field { display: inline-flex; align-items: center; gap: 0.35em; font-size: 0.8em; }
.tbk-repeat-select { width: auto; min-width: 5.8em; padding: 0.2em 0.4em; font-size: 0.92em; }
.tbk-repeat-hint { font-size: 0.78em; opacity: 0.72; }
.tbk-copy-btn { margin-left: auto; font-size: 0.78em; padding: 0.22em 0.55em; color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l2); border-radius: 0.55em; cursor: pointer; }
.tbk-copy-btn:hover { background: var(--dsw-alias-interactive-bg-hover); }
.tbk-fold-bar { display: flex; justify-content: center; padding: 0.45em 0 0.2em; }
.tbk-fold-bar .tbk-retry-link { font: inherit; font-size: 0.86em; color: #8ed0ff; background: transparent; border: 0; text-decoration: underline; cursor: pointer; padding: 0.4em; }
.tbk-sr { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
@keyframes tbk-spin { to { transform: rotate(360deg); } }
@keyframes tbk-pulse { 0%, 100% { opacity: 0.35; transform: scale(0.86); } 50% { opacity: 1; transform: scale(1); } }
@container (max-width: 325px) {
  .tbk-shell { padding: 0.66em 0.6em 1.25em; gap: 0.62em; }
  .tbk-hero { padding: 0.74em 0.7em 0.68em; }
  .tbk-day { padding: 0.64em 0.64em 0.68em; }
  .tbk-card { padding-left: 0.7em; padding-right: 0.55em; }
  .tbk-meta-grid { gap: 0.4em 0.48em; }
}
@media (prefers-reduced-motion: reduce) {
  .tbk-root *, .tbk-root *::before, .tbk-root *::after { animation: none !important; transition: none !important; scroll-behavior: auto !important; }
}
`

    const OVERLAY_CSS = `
/* The panel is detached from the sidebar and anchored to the viewport. */
.tbk-float {
  position: fixed;
  z-index: 30;
  pointer-events: auto;
  display: flex;
  flex-direction: column;
  min-width: 0;
  margin: 0;
  overflow: visible;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-border-l2) 90%, transparent);
  border-radius: 17px;
  /* Transparent skins zero bg-base, letting chat text show through a floating
     panel. Stack their semi-opaque panel fill until it is effectively solid;
     standard themes have no tl-panel-fill and keep their normal base surface. */
  background-color: var(--dsw-alias-bg-base);
  background-image:
    linear-gradient(var(--tl-panel-fill, transparent), var(--tl-panel-fill, transparent)),
    linear-gradient(var(--tl-panel-fill, transparent), var(--tl-panel-fill, transparent)),
    linear-gradient(var(--tl-panel-fill, transparent), var(--tl-panel-fill, transparent)),
    linear-gradient(var(--tl-panel-fill, transparent), var(--tl-panel-fill, transparent)),
    linear-gradient(var(--tl-panel-fill, transparent), var(--tl-panel-fill, transparent)),
    linear-gradient(var(--tl-panel-fill, transparent), var(--tl-panel-fill, transparent));
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.5;
  box-shadow: 0 22px 64px rgba(0, 0, 0, 0.26), 0 4px 14px rgba(0, 0, 0, 0.12);
}
.tbk-float *, .tbk-float *::before, .tbk-float *::after { box-sizing: border-box; }
.tbk-float::after {
  content: '';
  position: absolute;
  right: 5px;
  bottom: 5px;
  width: 8px;
  height: 8px;
  border-right: 1.5px solid var(--dsw-alias-label-tertiary);
  border-bottom: 1.5px solid var(--dsw-alias-label-tertiary);
  border-radius: 1px;
  opacity: 0.46;
  pointer-events: none;
  z-index: 7;
}
.tbk-root.tbk-board {
  flex: 1 1 auto;
  width: 100%;
  height: auto;
  min-height: 0;
  border-radius: 0 0 16px 16px;
  background: transparent;
}
.tbk-dragbar {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  height: 42px;
  min-width: 0;
  padding: 0 8px 0 12px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
  border-radius: 16px 16px 0 0;
  background: linear-gradient(180deg,
    color-mix(in srgb, var(--dsw-alias-brand-primary, var(--dsw-alias-state-business-primary)) 12%, var(--dsw-alias-bg-layer-1)),
    var(--dsw-alias-bg-layer-1));
  cursor: grab;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
}
.tbk-dragbar:active { cursor: grabbing; }
.tbk-dragbar-icon {
  flex: none;
  color: var(--dsw-alias-brand-primary, var(--dsw-alias-state-business-primary));
  pointer-events: none;
}
.tbk-dragbar-title {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.02em;
  color: var(--dsw-alias-label-primary);
  pointer-events: none;
}
.tbk-collapse {
  appearance: none;
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 10px 5px 8px;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-brand-primary, var(--dsw-alias-state-business-primary)) 30%, var(--dsw-alias-border-l2));
  border-radius: 999px;
  background: color-mix(in srgb, var(--dsw-alias-bg-base) 66%, transparent);
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 12px;
  font-weight: 650;
  line-height: 1.4;
  cursor: pointer;
  transition: background 0.15s, color 0.15s, border-color 0.15s;
}
.tbk-collapse::before {
  content: '';
  flex: none;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--dsw-alias-brand-primary, var(--dsw-alias-state-business-primary));
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-brand-primary, var(--dsw-alias-state-business-primary)) 18%, transparent);
}
.tbk-collapse:hover {
  color: var(--dsw-alias-label-primary);
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary, var(--dsw-alias-state-business-primary)) 52%, var(--dsw-alias-border-l2));
  background: var(--dsw-alias-interactive-bg-hover);
}
.tbk-collapse:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: 1px;
}

/* Eight invisible edge/corner grips resize the whole panel. */
.tbk-resize { position: absolute; z-index: 8; touch-action: none; }
.tbk-resize-n { top: -4px; left: 14px; right: 14px; height: 9px; cursor: n-resize; }
.tbk-resize-s { bottom: -4px; left: 14px; right: 14px; height: 9px; cursor: s-resize; }
.tbk-resize-e { right: -4px; top: 14px; bottom: 14px; width: 9px; cursor: e-resize; }
.tbk-resize-w { left: -4px; top: 14px; bottom: 14px; width: 9px; cursor: w-resize; }
.tbk-resize-ne { top: -5px; right: -5px; width: 16px; height: 16px; cursor: ne-resize; }
.tbk-resize-nw { top: -5px; left: -5px; width: 16px; height: 16px; cursor: nw-resize; }
.tbk-resize-se { bottom: -5px; right: -5px; width: 16px; height: 16px; cursor: se-resize; }
.tbk-resize-sw { bottom: -5px; left: -5px; width: 16px; height: 16px; cursor: sw-resize; }

/* Collapsing keeps the same board mounted; only its chrome changes. */
.tbk-ball {
  appearance: none;
  position: fixed;
  z-index: 31;
  pointer-events: auto;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 58px;
  height: 58px;
  min-width: 58px;
  min-height: 58px;
  margin: 0;
  padding: 0;
  border: 2px solid color-mix(in srgb, var(--dsw-alias-brand-primary, var(--dsw-alias-state-business-primary)) 72%, var(--dsw-alias-bg-base));
  border-radius: 50%;
  background: radial-gradient(circle at 32% 27%,
    color-mix(in srgb, var(--dsw-alias-bg-layer-1) 86%, #fff),
    var(--dsw-alias-bg-layer-1) 50%,
    color-mix(in srgb, var(--dsw-alias-brand-primary, var(--dsw-alias-state-business-primary)) 26%, var(--dsw-alias-bg-layer-1)));
  color: var(--dsw-alias-brand-primary, var(--dsw-alias-state-business-primary));
  box-shadow: 0 10px 28px color-mix(in srgb, var(--dsw-alias-label-primary) 26%, transparent),
    0 0 0 4px color-mix(in srgb, var(--dsw-alias-brand-primary, var(--dsw-alias-state-business-primary)) 12%, transparent);
  cursor: grab;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  transition: filter 0.15s, box-shadow 0.15s;
}
.tbk-ball:hover { filter: brightness(1.07); }
.tbk-ball:active { cursor: grabbing; }
.tbk-ball:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: 3px;
}
.tbk-ball svg { pointer-events: none; }

/* Game-style three-block navigation replaces the small count pills. */
.tbk-tabs {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0.48em;
  width: 100%;
  min-width: 0;
}
.tbk-quick-row { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 0.5em; margin-top: 0.3em; min-width: 0; }
.tbk-weight-field { flex: 0 1 10.6em; min-width: 6.4em; display: flex; flex-direction: column; gap: 0.16em; }
.tbk-weight-select { width: 100%; height: 2.3em; padding: 0.12em 0.4em; font-size: 0.78em; font-weight: 600; }
.tbk-weight-select option { background-color: #0b1d33; color: #e5f2ff; }
.tbk-report-field { display: flex; flex-direction: column; gap: 0.28em; padding-top: 0.45em; border-top: 1px dashed var(--dsw-alias-border-l1); }
.tbk-report-head { display: flex; align-items: center; justify-content: space-between; gap: 0.5em; flex-wrap: wrap; }
.tbk-report-btn {
  appearance: none; border: 1px solid var(--dsw-alias-border-l2); border-radius: 0.55em;
  padding: 0.28em 0.65em; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary);
  font: inherit; font-size: 0.78em; font-weight: 600; cursor: pointer;
}
.tbk-report-btn:hover { border-color: var(--dsw-alias-state-business-primary); color: var(--dsw-alias-label-primary); }
.tbk-report-hint { margin: 0; font-size: 0.76em; color: var(--dsw-alias-label-tertiary); }
.tbk-session-field--compact { flex: 1 1 auto; min-width: 0; gap: 0.12em; }
.tbk-session-field--compact > span { font-size: 0.78em; color: var(--dsw-alias-label-secondary); }
.tbk-session-label-row { display: flex; align-items: center; justify-content: space-between; gap: 0.45em; min-width: 0; }
.tbk-session-label-row .tbk-label { font-size: 0.78em; color: var(--dsw-alias-label-secondary); }
.tbk-session-scan {
  flex: none; appearance: none; border: 0; background: transparent; padding: 0 0.15em;
  color: var(--dsw-alias-label-secondary); font: inherit; font-size: 0.74em; line-height: 1.4;
  cursor: pointer; border-radius: 0.3em;
}
.tbk-session-scan:hover:not(:disabled) { color: var(--dsw-alias-label-primary); text-decoration: underline; }
.tbk-session-scan:disabled { opacity: 0.55; cursor: default; }
.tbk-select {
  max-width: 100%; min-width: 0; height: 2.25em; padding: 0.12em 0.55em;
  border: 1px solid var(--dsw-alias-border-l2); border-radius: 0.62em;
  background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary);
  font: inherit; font-size: 0.88em; outline: none; color-scheme: dark;
}
.tbk-select option, .tbk-select optgroup, .tbk-status option, .tbk-status optgroup { background-color: #0b1d33; color: #e5f2ff; }
.tbk-status { color-scheme: dark; }
.tbk-select optgroup { color: #9fc6ef; font-weight: 700; }
.tbk-select:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 1px; }
.tbk-session-select { width: 100%; }
.tbk-session-tools { display: flex; align-items: center; gap: 0.35em; min-width: 0; }
.tbk-session-search { flex: 1 1 auto; min-width: 0; height: 1.95em; padding: 0.15em 0.55em; font-size: 0.78em; }
.tbk-session-fav {
  flex: none; width: 2.15em; height: 2.05em; padding: 0; border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 0.5em; background: var(--dsw-alias-bg-layer-2); color: #ffd27d;
  font: inherit; font-size: 0.9em; line-height: 1; cursor: pointer;
}
.tbk-session-fav:hover:not(:disabled) { border-color: #ffd27d; background: rgba(255, 199, 97, 0.14); }
.tbk-session-fav--on { border-color: rgba(255, 210, 125, 0.72); background: rgba(255, 199, 97, 0.16); }
.tbk-session-fav:disabled { opacity: 0.38; cursor: default; }
.tbk-quick-progress {
  flex: 0 0 auto; padding-bottom: 0.3em; white-space: nowrap;
  font-size: 0.84em; color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums;
}
.tbk-usage {
  display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 0.22em 0.8em;
  margin-top: 0.4em; padding: 0.4em 0.58em; border: 1px solid rgba(102, 199, 255, 0.24);
  border-radius: 0.55em; background: rgba(70, 150, 230, 0.07);
  font-size: 0.82em; line-height: 1.45; color: var(--dsw-alias-label-secondary);
}
.tbk-usage-main strong { color: #a9dcff; font-weight: 700; font-variant-numeric: tabular-nums; }
.tbk-usage-sub { font-size: 0.92em; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); }
.tbk-usage-models { display: block; width: 100%; margin-top: 0.12em; font-size: 0.86em; line-height: 1.55; color: var(--dsw-alias-label-secondary); }
.tbk-usage--muted { justify-content: flex-start; border-style: dashed; font-size: 0.78em; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); }
.tbk-usage--active { border-color: rgba(102, 199, 255, 0.58); background: rgba(70, 150, 230, 0.14); }
.tbk-card--big { border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary) 30%, var(--dsw-alias-border-l1)); }
.tbk-card--child { background: color-mix(in srgb, var(--dsw-alias-bg-layer-1) 82%, transparent); }
.tbk-subtree-bar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 0.3em 0.5em; margin-top: 0.05em; }
.tbk-subtree-meta { font-size: 0.76em; font-weight: 600; color: var(--dsw-alias-label-secondary); line-height: 1.45; }
.tbk-subtree-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 0.3em; }
.tbk-subtree-btn {
  appearance: none; font: inherit; font-size: 0.76em; font-weight: 600; line-height: 1.3;
  padding: 0.22em 0.55em; border-radius: 0.55em; cursor: pointer;
  color: var(--dsw-alias-label-secondary); background: rgba(70, 150, 230, 0.11);
  border: 1px solid rgba(122, 198, 255, 0.38);
}
.tbk-subtree-btn:hover { background: rgba(70, 150, 230, 0.22); color: var(--dsw-alias-label-primary); }
.tbk-subtree-btn:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 1px; }
.tbk-branch { display: flex; flex-direction: column; gap: 0.36em; min-width: 0; }
.tbk-subtasks {
  display: flex; flex-direction: column; gap: 0.36em; min-width: 0;
  margin-left: 1em; padding-left: 0.62em; border-left: 2px solid rgba(122, 198, 255, 0.32);
}
.tbk-parent-field { margin-top: 0.12em; }
.tbk-parent-select { width: 100%; }
.tbk-day--collapsible { padding-top: 0.5em; padding-bottom: 0.6em; }
.tbk-day-summary {
  display: flex; align-items: center; justify-content: space-between; gap: 0.7em;
  list-style: none; cursor: pointer; border-radius: 0.45em;
}
.tbk-day-summary::-webkit-details-marker { display: none; }
.tbk-day-summary:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 2px; }
.tbk-day--collapsible[open] .tbk-day-summary { margin-bottom: 0.56em; }
.tbk-session-note, .tbk-session-warn {
  display: flex; align-items: flex-start; justify-content: space-between; gap: 0.5em;
  padding: 0.42em 0.55em; border: 1px solid rgba(116, 191, 255, 0.38); border-radius: 0.65em;
  background: rgba(70, 150, 230, 0.12); font-size: 0.84em; line-height: 1.5;
  color: var(--dsw-alias-label-primary);
}
.tbk-session-warn { border-color: rgba(255, 176, 96, 0.4); background: rgba(255, 176, 96, 0.1); color: var(--dsw-alias-label-secondary); }
.tbk-session-note .tbk-reminder-close { flex: none; }
.tbk-undo-bar { align-items: center; }
.tbk-tab {
  --tbk-tone: var(--dsw-alias-state-business-primary);
  appearance: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.12em;
  min-width: 0;
  min-height: 4.9em;
  padding: 0.58em 0.18em 0.5em;
  border: 1.5px solid var(--dsw-alias-border-l2);
  border-radius: 0.95em;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  cursor: pointer;
  box-shadow: inset 0 3px 0 transparent;
  transition: background 0.15s, border-color 0.15s, color 0.15s, box-shadow 0.15s;
}
.tbk-tab--done { --tbk-tone: var(--dsw-alias-state-success-primary); }
.tbk-tab--open { --tbk-tone: var(--dsw-alias-state-business-primary); }
.tbk-tab--doing { --tbk-tone: #5cc8ff; }
.tbk-tab--question { --tbk-tone: var(--dsw-alias-state-warn-primary); }
.tbk-settings-toggle.is-open {
  border-color: rgba(122, 198, 255, 0.7);
  background: rgba(122, 198, 255, 0.16);
  color: #e6f4ff;
}
.tbk-settings-panel {
  margin: 0.35em 0 0.5em;
  padding: 0.72em 0.78em 0.78em;
  border: 1px solid rgba(122, 198, 255, 0.42);
  border-radius: 0.9em;
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-1) 88%, transparent);
  color: var(--dsw-alias-label-secondary);
  font-size: 0.88em;
  line-height: 1.55;
  box-shadow: 0 0.5em 1.5em rgba(0, 0, 0, 0.18);
}
.tbk-settings-head { display: flex; align-items: center; justify-content: space-between; gap: 0.6em; margin-bottom: 0.3em; }
.tbk-settings-title { margin: 0; font-size: 1.06em; font-weight: 700; color: var(--dsw-alias-label-primary); }
.tbk-settings-close {
  appearance: none; cursor: pointer; padding: 0.12em 0.62em;
  border: 1px solid var(--dsw-alias-border-l2); border-radius: 999px;
  background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 0.86em;
}
.tbk-settings-close:hover { color: var(--dsw-alias-label-primary); border-color: rgba(122, 198, 255, 0.55); }
.tbk-settings-sec { margin-top: 0.62em; padding-top: 0.5em; border-top: 1px dashed var(--dsw-alias-border-l2); }
.tbk-settings-sec h3 { margin: 0 0 0.24em; font-size: 0.9em; font-weight: 700; color: #a9dcff; }
.tbk-settings-list { margin: 0; padding-left: 1.2em; }
.tbk-settings-list li { margin: 0.25em 0; }
.tbk-settings-row { display: flex; align-items: center; justify-content: space-between; gap: 0.55em; flex-wrap: wrap; margin: 0.4em 0; }
.tbk-settings-row > span:first-child { flex: 1 1 12em; min-width: 0; }
.tbk-settings-inline { display: inline-flex; align-items: center; gap: 0.36em; flex-wrap: wrap; }
.tbk-settings-inline .tbk-doing-input { width: 4em; }
.tbk-settings-inline .tbk-time-input {
  width: 5.8em; height: 2.15em; padding: 0.1em 0.4em; text-align: center;
  border: 1px solid var(--dsw-alias-border-l2); border-radius: 0.55em;
  background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary);
  font: inherit; outline: none; color-scheme: dark;
}
.tbk-settings-inline .tbk-time-input:focus { border-color: #5cc8ff; }
.tbk-settings-hint { margin: 0.35em 0 0; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); font-size: 0.88em; opacity: 0.85; }
.tbk-doing-box {
  display: flex; flex-wrap: wrap; align-items: center; gap: 0.42em;
  margin: 0.2em 0 0.42em; padding: 0.58em 0.68em;
  border: 1px dashed rgba(92, 200, 255, 0.42); border-radius: 0.85em;
  background: rgba(92, 200, 255, 0.065);
  color: var(--dsw-alias-label-secondary);
  font-size: 0.86em; line-height: 1.55;
}
.tbk-doing-label { min-width: 0; }
.tbk-doing-input {
  width: 4.4em; height: 2.15em; padding: 0.1em 0.36em; text-align: center;
  border: 1px solid var(--dsw-alias-border-l2); border-radius: 0.55em;
  background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary);
  font: inherit; outline: none;
}
.tbk-doing-input:focus { border-color: #5cc8ff; }
.tbk-doing-save {
  appearance: none; cursor: pointer; padding: 0.22em 0.75em;
  border: 1px solid rgba(92, 200, 255, 0.55); border-radius: 999px;
  background: rgba(92, 200, 255, 0.14); color: #c8ecff;
  font: inherit; font-weight: 650; line-height: 1.5;
}
.tbk-doing-save:hover:not(:disabled) { background: rgba(92, 200, 255, 0.24); }
.tbk-doing-save:disabled { opacity: 0.55; cursor: default; }
.tbk-doing-save:focus-visible { outline: 2px solid #5cc8ff; outline-offset: 1px; }
.tbk-doing-error { flex-basis: 100%; color: #ffb4a2; font-size: 0.95em; }
.tbk-tab:hover {
  color: var(--dsw-alias-label-primary);
  border-color: color-mix(in srgb, var(--tbk-tone) 48%, var(--dsw-alias-border-l2));
  background: color-mix(in srgb, var(--tbk-tone) 5%, var(--dsw-alias-bg-layer-1));
}
.tbk-tab[aria-selected="true"] {
  color: var(--dsw-alias-label-primary);
  border-color: color-mix(in srgb, var(--tbk-tone) 64%, var(--dsw-alias-border-l2));
  background: color-mix(in srgb, var(--tbk-tone) 13%, var(--dsw-alias-bg-layer-1));
  box-shadow: inset 0 3px 0 var(--tbk-tone), 0 3px 10px color-mix(in srgb, var(--tbk-tone) 15%, transparent);
}
.tbk-tab:focus-visible {
  outline: 2px solid var(--tbk-tone);
  outline-offset: 1px;
}
.tbk-tab-label {
  display: block;
  max-width: 100%;
  font-size: 0.94em;
  font-weight: 650;
  line-height: 1.3;
  letter-spacing: 0.01em;
  text-align: center;
  white-space: normal;
  overflow-wrap: anywhere;
}
.tbk-tab-count {
  display: inline-flex;
  align-items: baseline;
  gap: 0.12em;
  color: var(--tbk-tone);
  font-size: 1.55em;
  font-weight: 750;
  font-variant-numeric: tabular-nums;
  line-height: 1.15;
}
.tbk-tab-num { font-size: 1.58em; font-weight: 750; }
.tbk-tab-unit { font-size: 0.66em; font-weight: 600; opacity: 0.82; }
.tbk-tab-panel {
  display: flex;
  flex-direction: column;
  gap: 0.56em;
  min-width: 0;
}
.tbk-tab-panel:focus { outline: none; }
.tbk-total-chip {
  display: inline-flex;
  align-items: center;
  min-width: 0;
  padding: 0.18em 0.62em;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 999px;
  background: color-mix(in srgb, var(--dsw-alias-bg-base) 58%, transparent);
  color: var(--dsw-alias-label-secondary);
  font-size: 0.78em;
  font-weight: 550;
  line-height: 1.55;
  font-variant-numeric: tabular-nums;
}

/* Daily actual/spend stays visible, and becomes one compact row when wide. */
.tbk-float .tbk-day { gap: 0.38em; padding: 0.62em 0.7em 0.68em; }
.tbk-float .tbk-day-fields { gap: 0.4em; }
@container (min-width: 390px) {
  .tbk-float .tbk-day-fields { flex-direction: row; align-items: flex-end; }
  .tbk-float .tbk-day-fields > .tbk-field:first-child { flex: 1.55 1 0; min-width: 0; }
  .tbk-float .tbk-day-fields > .tbk-field:last-child { flex: 1 1 0; min-width: 0; }
}

/* Deleting a task is confirmed inside the card, not on a single click. */
.tbk-confirm-inline {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.38em 0.42em;
  padding: 0.42em 0.5em;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 42%, var(--dsw-alias-border-l1));
  border-radius: 0.65em;
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, var(--dsw-alias-bg-layer-1));
  font-size: 0.82em;
  line-height: 1.45;
}
.tbk-confirm-text {
  flex: 1 1 9em;
  min-width: 0;
  color: var(--dsw-alias-label-primary);
  overflow-wrap: anywhere;
}
.tbk-confirm-btn {
  appearance: none;
  flex: none;
  padding: 0.3em 0.7em;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 0.52em;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-weight: 650;
  line-height: 1.4;
  cursor: pointer;
}
.tbk-confirm-btn:hover { background: var(--dsw-alias-interactive-bg-hover); }
.tbk-confirm-btn--danger {
  border-color: transparent;
  background: var(--dsw-alias-state-error-primary);
  color: var(--dsw-alias-label-on-color, var(--dsw-alias-label-primary-inverted, #fff));
}
.tbk-confirm-btn--danger:hover { filter: brightness(1.08); background: var(--dsw-alias-state-error-primary); }
.tbk-confirm-btn:focus-visible {
  outline: 2px solid var(--dsw-alias-state-error-primary);
  outline-offset: 1px;
}
.tbk-delete[aria-expanded="true"] {
  color: var(--dsw-alias-state-error-primary);
  background: var(--dsw-alias-interactive-bg-hover-danger);
}
@media (prefers-reduced-motion: reduce) {
  .tbk-float, .tbk-ball, .tbk-collapse, .tbk-tab { transition: none !important; }
}

/* Desktop pop-out (Document Picture-in-Picture) keeps the same board DOM and
   local store; only its host document changes. */
.tbk-pip-host {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background-color: var(--dsw-alias-bg-base, #0a1320);
  background-image:
    linear-gradient(var(--tl-panel-fill, transparent), var(--tl-panel-fill, transparent)),
    linear-gradient(var(--tl-panel-fill, transparent), var(--tl-panel-fill, transparent)),
    linear-gradient(var(--tl-panel-fill, transparent), var(--tl-panel-fill, transparent)),
    linear-gradient(var(--tl-panel-fill, transparent), var(--tl-panel-fill, transparent)),
    linear-gradient(var(--tl-panel-fill, transparent), var(--tl-panel-fill, transparent)),
    linear-gradient(var(--tl-panel-fill, transparent), var(--tl-panel-fill, transparent));
  color: var(--dsw-alias-label-primary, #eaf3ff);
  font-size: 13px;
  line-height: 1.5;
}
.tbk-pip-host *, .tbk-pip-host *::before, .tbk-pip-host *::after { box-sizing: border-box; }
.tbk-pip-host .tbk-root.tbk-board { flex: 1 1 auto; width: 100%; height: 100%; min-height: 0; border-radius: 0; }

.tbk-hero-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 0.36em; min-width: 0; }
.tbk-popbtn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 0.24em;
  min-width: 0;
  padding: 0.18em 0.62em;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 999px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 0.78em;
  font-weight: 600;
  line-height: 1.55;
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s, color 0.15s;
}
.tbk-popbtn:hover:not(:disabled) {
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-interactive-bg-hover);
  border-color: var(--dsw-alias-border-l3);
}
.tbk-popbtn:disabled { opacity: 0.55; cursor: default; }
.tbk-popbtn:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 1px; }
.tbk-reminder-toggle.is-on {
  color: #ffd58c;
  border-color: rgba(255, 193, 102, 0.52);
  background: rgba(91, 57, 16, 0.42);
}
.tbk-reminder-toggle.is-on:hover:not(:disabled) {
  color: #ffe7b4;
  border-color: rgba(255, 193, 102, 0.8);
  background: rgba(111, 70, 20, 0.58);
}
.tbk-reminder-bar {
  position: sticky;
  top: 0;
  z-index: 14;
  display: flex;
  align-items: flex-start;
  gap: 0.5em;
  padding: 0.62em 0.7em 0.62em 0.76em;
  border: 1px solid rgba(255, 193, 102, 0.64);
  border-radius: 0.9em;
  background: linear-gradient(135deg, rgba(52, 34, 12, 0.985), rgba(14, 28, 47, 0.985));
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.42), 0 0 0 3px rgba(255, 193, 102, 0.08);
  color: #f7e7cb;
  text-align: left;
}
.tbk-reminder-mark { flex: none; font-size: 1.45em; line-height: 1.25; }
.tbk-reminder-body { flex: 1 1 auto; min-width: 0; }
.tbk-reminder-head { font-size: 0.95em; font-weight: 720; color: #ffd58c; overflow-wrap: anywhere; }
.tbk-reminder-text {
  margin-top: 0.15em;
  font-size: 0.86em;
  line-height: 1.5;
  color: #f1dfc4;
  overflow-wrap: anywhere;
  max-height: 4.5em;
  overflow-y: auto;
}
.tbk-reminder-close {
  appearance: none;
  flex: none;
  width: 1.85em;
  height: 1.85em;
  border-radius: 50%;
  border: 1px solid rgba(255, 205, 116, 0.42);
  background: rgba(255, 205, 116, 0.12);
  color: #ffe2ae;
  font: inherit;
  font-size: 0.92em;
  line-height: 1;
  cursor: pointer;
}
.tbk-reminder-close:hover { background: rgba(255, 205, 116, 0.25); }
.tbk-reminder-close:focus-visible { outline: 2px solid #ffd58c; outline-offset: 1px; }
.tbk-reminder-delivery { margin-top: 0.2em; font-size: 0.86em; color: #ffe0a8; opacity: 0.92; }
.tbk-reminder-actions { display: flex; flex-wrap: wrap; gap: 0.35em; margin-top: 0.35em; }
.tbk-snooze-btn { border: 1px solid rgba(255, 210, 130, 0.45); border-radius: 999px; background: rgba(60, 45, 20, 0.5); color: #ffe4b5; padding: 0.12em 0.6em; font-size: 0.8em; cursor: pointer; }
.tbk-snooze-btn:hover { background: rgba(255, 205, 116, 0.25); }

/* The always-reachable entry when the board is collapsed or in its own window. */
.tbk-entry-dock {
  appearance: none;
  position: fixed;
  z-index: 29;
  right: 0;
  top: 144px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 7px;
  width: 36px;
  padding: 10px 6px 11px;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-brand-primary, var(--dsw-alias-state-business-primary)) 42%, var(--dsw-alias-border-l2));
  border-right: none;
  border-radius: 12px 0 0 12px;
  background: var(--tl-panel-fill, var(--dsw-alias-bg-layer-1));
  -webkit-backdrop-filter: blur(12px);
  backdrop-filter: blur(12px);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12px;
  font-weight: 650;
  line-height: 1.1;
  letter-spacing: 0.08em;
  cursor: pointer;
  box-shadow: -5px 8px 24px rgba(0, 0, 0, 0.24);
  transition: transform 0.15s, background 0.15s, border-color 0.15s;
}
.tbk-entry-dock:hover {
  transform: translateX(-2px);
  background: var(--dsw-alias-interactive-bg-hover);
  border-color: var(--dsw-alias-brand-primary, var(--dsw-alias-state-business-primary));
}
.tbk-entry-dock:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 1px; }
.tbk-entry-dock svg { flex: none; color: var(--dsw-alias-brand-primary, var(--dsw-alias-state-business-primary)); }
.tbk-entry-dock-text { writing-mode: vertical-rl; text-orientation: upright; white-space: nowrap; }
.tbk-pip-toast {
  position: fixed;
  left: 50%;
  bottom: 26px;
  z-index: 80;
  transform: translateX(-50%);
  max-width: min(420px, calc(100vw - 32px));
  padding: 0.65em 0.9em;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 0.8em;
  background: var(--dsw-alias-bg-layer-1, #122034);
  color: var(--dsw-alias-label-primary, #eaf3ff);
  font-size: 12.5px;
  line-height: 1.5;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.32);
}
`
    const ENTRY_CSS = `
.tbk-entry-chip {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: none;
  padding: 2px 9px;
  border: 1px solid var(--dsw-alias-border-l2, var(--dsh-border, #3a3a3a));
  border-radius: 999px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #c9d3e3);
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  line-height: 18px;
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s, color 0.15s;
}
.tbk-entry-chip:hover {
  color: var(--dsw-alias-label-primary, #ffffff);
  border-color: var(--dsw-alias-brand-primary, #7fb6ff);
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 182, 255, 0.12));
}
.tbk-entry-chip:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #7fb6ff); outline-offset: 1px; }
.tbk-entry-chip svg { flex: none; }
`
    const CSS = BASE_CSS + OVERLAY_CSS + ENTRY_CSS

    function t(value, key) {
      if (typeof value === 'function') return value(key)
      return ZH[key] || key
    }

    function TaskGlyph(props) {
      const { size = 18, ...rest } = props || {}
      return h('svg', {
        viewBox: '0 0 24 24', width: size, height: size, fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round',
        strokeLinejoin: 'round', 'aria-hidden': true, focusable: 'false', ...rest,
      },
      h('rect', { x: 5, y: 4.5, width: 14, height: 16.5, rx: 3 }),
      h('path', { d: 'M9 4.5V3h6v1.5' }),
      h('path', { d: 'M8.4 11.9l2.3 2.3 4.8-5' }),
      h('path', { d: 'M8.6 17h6.8' }))
    }

    function TrashGlyph(props) {
      const { size = 16, ...rest } = props || {}
      return h('svg', {
        viewBox: '0 0 24 24', width: size, height: size, fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round',
        strokeLinejoin: 'round', 'aria-hidden': true, focusable: 'false', ...rest,
      },
      h('path', { d: 'M4.5 7h15M9.2 7V4.8h5.6V7M6.8 7l.8 12.1h8.8L17.2 7M10.2 10.8v4.8M13.8 10.8v4.8' }))
    }

    function CalendarGlyph(props) {
      const { size = 16, ...rest } = props || {}
      return h('svg', {
        viewBox: '0 0 24 24', width: size, height: size, fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round',
        strokeLinejoin: 'round', 'aria-hidden': true, focusable: 'false', ...rest,
      },
      h('rect', { x: 3.5, y: 5, width: 17, height: 15.5, rx: 2.8 }),
      h('path', { d: 'M8 3.2V6.6M16 3.2V6.6M3.5 10h17' }),
      h('path', { d: 'M7.6 13.6h.01M12 13.6h.01M16.4 13.6h.01M7.6 17h.01M12 17h.01' }))
    }

    function validDate(value) {
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '')
      if (!match) return null
      const year = Number(match[1])
      const month = Number(match[2])
      const day = Number(match[3])
      const date = new Date(year, month - 1, day)
      if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null
      return date
    }

    function validDateKey(value) {
      return validDate(value) !== null
    }

    function weekdayKey(value) {
      const date = validDate(value)
      return date ? 'weekday.' + date.getDay() : ''
    }

    function dateKeyFromDate(date) {
      return String(date.getFullYear()).padStart(4, '0') + '-' +
        String(date.getMonth() + 1).padStart(2, '0') + '-' +
        String(date.getDate()).padStart(2, '0')
    }

    function todayKey() {
      return dateKeyFromDate(new Date())
    }

    function makeEmptyBoard(dateKey) {
      return { date: dateKey, day: { actual: '', spent: '' }, tasks: [] }
    }

    function isPlanner(value) {
      if (!value || typeof value !== 'object' || typeof value.activeDate !== 'string' ||
          !value.days || typeof value.days !== 'object') return false
      const board = value.days[value.activeDate]
      return isBoard(board) && board.date === value.activeDate
    }

    function shiftCalendarMonth(month, delta) {
      const total = month.year * 12 + (month.month - 1) + delta
      return { year: Math.floor(total / 12), month: ((total % 12) + 12) % 12 + 1 }
    }

    function calendarCells(year, month) {
      const first = new Date(year, month - 1, 1)
      const offset = (first.getDay() + 6) % 7
      const total = new Date(year, month, 0).getDate()
      const count = Math.ceil((offset + total) / 7) * 7
      const cells = []
      for (let i = 0; i < count; i++) {
        const date = new Date(year, month - 1, i - offset + 1)
        cells.push({
          key: dateKeyFromDate(date),
          day: date.getDate(),
          weekday: date.getDay(),
          inMonth: date.getMonth() === month - 1,
        })
      }
      return cells
    }

    function windowOf(task) {
      return String((task && task.displayWindow) || '').trim() || DEFAULT_WINDOW
    }

    function statusOf(task) {
      return task && (task.status === 'done' || task.status === 'doing' || task.status === 'question') ? task.status : 'open'
    }

    function isBoard(value) {
      return Boolean(value) && typeof value === 'object' && typeof value.date === 'string' &&
        Array.isArray(value.tasks) && value.day && typeof value.day === 'object'
    }

    function clockNow() {
      const d = new Date()
      return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
    }

    function newTaskId(existing) {
      const taken = new Set(existing)
      let id = ''
      if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        do { id = crypto.randomUUID() } while (taken.has(id))
      } else {
        do { id = 'task-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9) } while (taken.has(id))
      }
      return id
    }

    function progressValue(raw) {
      const number = Number(raw)
      if (!Number.isFinite(number)) return 0
      return Math.min(100, Math.max(0, Math.round(number)))
    }

    function friendly(error, fallback, badResponseText) {
      const message = error && typeof error.message === 'string' ? error.message : ''
      if (!message || /failed to fetch|networkerror|load failed|fetch failed/i.test(message)) return fallback
      if (message === '__board_bad_response__') return badResponseText
      return message
    }

    function viewportSize() {
      const width = typeof window !== 'undefined' && Number(window.innerWidth)
      const height = typeof window !== 'undefined' && Number(window.innerHeight)
      return {
        width: Math.max(240, width || 1280),
        height: Math.max(240, height || 800),
      }
    }

    function clampNumber(value, min, max) {
      return Math.min(max, Math.max(min, value))
    }

    function panelBounds(viewport) {
      return {
        edge: OVERLAY_EDGE,
        minWidth: Math.min(300, Math.max(220, viewport.width - OVERLAY_EDGE * 2)),
        minHeight: Math.min(320, Math.max(240, viewport.height - OVERLAY_EDGE * 2)),
        maxWidth: Math.max(220, Math.min(1180, viewport.width - OVERLAY_EDGE * 2)),
        maxHeight: Math.max(240, Math.min(1200, viewport.height - OVERLAY_EDGE * 2)),
      }
    }

    function clampPanel(rect, viewport) {
      const bounds = panelBounds(viewport)
      const width = clampNumber(
        Number.isFinite(rect && rect.width) ? rect.width : 480,
        bounds.minWidth, bounds.maxWidth)
      const height = clampNumber(
        Number.isFinite(rect && rect.height) ? rect.height : 720,
        bounds.minHeight, bounds.maxHeight)
      const x = clampNumber(
        Number.isFinite(rect && rect.x) ? rect.x : viewport.width - width - bounds.edge,
        bounds.edge, Math.max(bounds.edge, viewport.width - width - bounds.edge))
      const y = clampNumber(
        Number.isFinite(rect && rect.y) ? rect.y : bounds.edge,
        bounds.edge, Math.max(bounds.edge, viewport.height - height - bounds.edge))
      return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) }
    }

    function clampBall(point, viewport) {
      const edge = Math.min(8, Math.max(0, Math.floor((viewport.width - BALL_SIZE) / 2)))
      const edgeY = Math.min(8, Math.max(0, Math.floor((viewport.height - BALL_SIZE) / 2)))
      const x = clampNumber(
        Number.isFinite(point && point.x) ? point.x : viewport.width - BALL_SIZE - edge,
        edge, Math.max(edge, viewport.width - BALL_SIZE - edge))
      const y = clampNumber(
        Number.isFinite(point && point.y) ? point.y : 120,
        edgeY, Math.max(edgeY, viewport.height - BALL_SIZE - edgeY))
      return { x: Math.round(x), y: Math.round(y) }
    }

    function defaultLayout(viewport) {
      const width = Math.min(480, viewport.width - OVERLAY_EDGE * 2)
      const height = Math.min(740, viewport.height - OVERLAY_EDGE * 2)
      const rightGutter = Math.max(OVERLAY_EDGE, Math.min(OVERLAY_RIGHT_GUTTER, Math.max(OVERLAY_EDGE, viewport.width - width - OVERLAY_EDGE)))
      return {
        mode: 'open',
        panel: clampPanel({
          /* Leave the floating weather / appearance chips in the top-right
             corner uncovered on a fresh layout. The panel stays draggable. */
          x: viewport.width - width - rightGutter,
          y: Math.max(OVERLAY_EDGE, Math.min(24, Math.round(viewport.height * 0.025))),
          width, height,
        }, viewport),
        ball: clampBall({
          x: viewport.width - BALL_SIZE - OVERLAY_EDGE,
          y: Math.max(OVERLAY_EDGE + BALL_SIZE, Math.round(viewport.height * 0.26)),
        }, viewport),
      }
    }

    function normalizeLayout(raw, viewport) {
      const base = defaultLayout(viewport)
      if (!raw || typeof raw !== 'object') return base
      const rawPanel = raw.panel && typeof raw.panel === 'object' ? raw.panel : {}
      const rawBall = raw.ball && typeof raw.ball === 'object' ? raw.ball : {}
      const panel = clampPanel({
        x: Number.isFinite(rawPanel.x) ? rawPanel.x : base.panel.x,
        y: Number.isFinite(rawPanel.y) ? rawPanel.y : base.panel.y,
        width: Number.isFinite(rawPanel.width) ? rawPanel.width : base.panel.width,
        height: Number.isFinite(rawPanel.height) ? rawPanel.height : base.panel.height,
      }, viewport)
      const ball = clampBall({
        x: Number.isFinite(rawBall.x) ? rawBall.x : base.ball.x,
        y: Number.isFinite(rawBall.y) ? rawBall.y : base.ball.y,
      }, viewport)
      return { mode: raw.mode === 'ball' ? 'ball' : 'open', panel, ball }
    }

    function readStoredLayout(viewport) {
      try {
        const raw = window.localStorage.getItem(OVERLAY_KEY)
        return normalizeLayout(raw ? JSON.parse(raw) : null, viewport)
      } catch {
        return normalizeLayout(null, viewport)
      }
    }

    function storeLayout(layout) {
      try { window.localStorage.setItem(OVERLAY_KEY, JSON.stringify(layout)) } catch {}
    }

    function movePanel(start, dx, dy, viewport) {
      const edge = OVERLAY_EDGE
      const x = clampNumber(start.x + dx, edge, Math.max(edge, viewport.width - start.width - edge))
      const y = clampNumber(start.y + dy, edge, Math.max(edge, viewport.height - start.height - edge))
      return { x: Math.round(x), y: Math.round(y), width: start.width, height: start.height }
    }

    function resizePanel(start, direction, dx, dy, viewport) {
      const bounds = panelBounds(viewport)
      let x = start.x
      let y = start.y
      let width = start.width
      let height = start.height
      if (direction.includes('e')) {
        const room = Math.max(bounds.minWidth, Math.min(bounds.maxWidth, viewport.width - bounds.edge - start.x))
        width = clampNumber(start.width + dx, bounds.minWidth, room)
      } else if (direction.includes('w')) {
        const right = start.x + start.width
        const room = Math.max(bounds.minWidth, Math.min(bounds.maxWidth, right - bounds.edge))
        width = clampNumber(start.width - dx, bounds.minWidth, room)
        x = right - width
      }
      if (direction.includes('s')) {
        const room = Math.max(bounds.minHeight, Math.min(bounds.maxHeight, viewport.height - bounds.edge - start.y))
        height = clampNumber(start.height + dy, bounds.minHeight, room)
      } else if (direction.includes('n')) {
        const bottom = start.y + start.height
        const room = Math.max(bounds.minHeight, Math.min(bounds.maxHeight, bottom - bounds.edge))
        height = clampNumber(start.height - dy, bounds.minHeight, room)
        y = bottom - height
      }
      return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) }
    }

    function nextTaskIndex(tasks) {
      let highest = 0
      for (const task of tasks || []) {
        const value = Number(task.index)
        if (Number.isFinite(value) && value > highest) highest = value
      }
      return Math.min(9999, Math.floor(highest) + 1)
    }

    function sessionOptionGroups(sessionList, sections) {
      const order = Array.isArray(sections) ? sections.map((section) => section.id) : []
      const titles = new Map(Array.isArray(sections) ? sections.map((section) => [section.id, section.title]) : [])
      const groups = new Map()
      for (const session of sessionList) {
        const id = session.section || 'ungrouped'
        if (!groups.has(id)) groups.set(id, { id, title: titles.get(id) || session.sectionTitle || '未分组', items: [] })
        groups.get(id).items.push(session)
      }
      const ordered = []
      for (const id of order) {
        if (groups.has(id)) { ordered.push(groups.get(id)); groups.delete(id) }
      }
      for (const group of groups.values()) ordered.push(group)
      return ordered
    }

    const TaskCard = React.memo(function TaskCard({ task, dateKey, tr, onUpdate, onRemove, confirming, onAskRemove, onCancelRemove, onCopy, sessions, onCreateSession, sessionBusy, sessionSections, scanning, onScanSessions, onRemind, reminding, usage, children, allTasks, onAddSubtask, sessionFavorites, sessionRecents, onToggleSessionFavorite, onRememberSession }) {
      const status = statusOf(task)
      const weight = weightOf(task)
      const filled = ['result', 'userNote', 'keanNote'].filter((key) => Boolean(task[key])).length
      const [detailsOpen, setDetailsOpen] = useState(false)
      const labelName = (task.title || '').trim() || tr('task.unnamed')
      const change = (key) => (event) => onUpdate(task.id, { [key]: event.target.value })
      const sessionList = Array.isArray(sessions) ? sessions : []
      const legacyName = task.responsibleSession && task.responsibleSession !== '当前会话' ? task.responsibleSession : ''
      const matched = !task.responsibleSessionId && legacyName ? sessionList.find((item) => item.title === legacyName) : null
      const sessionValue = task.responsibleSessionId || (matched ? matched.id : (legacyName ? '__legacy__' : ''))
      const optionGroups = sessionOptionGroups(sessionList, sessionSections)
      const missingAssigned = Boolean(sessionValue && sessionValue !== '__legacy__' && sessionList.length && !sessionList.some((item) => item.id === sessionValue))
      const [sessionQuery, setSessionQuery] = useState('')
      const favoriteIds = Array.isArray(sessionFavorites) ? sessionFavorites : []
      const recentIds = Array.isArray(sessionRecents) ? sessionRecents : []
      const normalizedSessionQuery = sessionQuery.trim().toLowerCase()
      const matchesSessionQuery = (session) => !normalizedSessionQuery || [session.title, session.sectionTitle, session.section]
        .some((value) => String(value || '').toLowerCase().includes(normalizedSessionQuery))
      let filteredSessions = sessionList.filter(matchesSessionQuery)
      const selectedInSessions = sessionValue && sessionValue !== '__legacy__' ? sessionList.find((item) => item.id === sessionValue) : null
      if (selectedInSessions && !filteredSessions.some((item) => item.id === selectedInSessions.id)) filteredSessions = [...filteredSessions, selectedInSessions]
      const favoriteSet = new Set(favoriteIds)
      const recentSet = new Set(recentIds)
      const favoriteSessions = filteredSessions.filter((session) => favoriteSet.has(session.id))
      const recentSessions = filteredSessions.filter((session) => !favoriteSet.has(session.id) && recentSet.has(session.id))
      const otherSessionGroups = sessionOptionGroups(filteredSessions.filter((session) => !favoriteSet.has(session.id) && !recentSet.has(session.id)), sessionSections)
      const canFavoriteSession = Boolean(selectedInSessions)
      const sessionIsFavorite = Boolean(selectedInSessions && favoriteSet.has(selectedInSessions.id))
      const usageInfo = task.responsibleSessionId && usage ? usage[task.id] : null
      const childTasks = Array.isArray(children) ? children : []
      const isBig = task.isBig === true || childTasks.length > 0
      const childAverageProgress = childTasks.length
        ? Math.round(childTasks.reduce((sum, item) => sum + (Number(item.progress) || 0), 0) / childTasks.length)
        : null
      const candidates = (Array.isArray(allTasks) ? allTasks : []).filter((item) => item && item.id !== task.id && !item.parentId)
      const collectiveUsage = isBig && childTasks.length > 0
        ? mergeUsageInfos([usageInfo, ...childTasks.map((child) => (child.responsibleSessionId && usage ? usage[child.id] : null))])
        : usageInfo
      const usageStrong = (text) => h('strong', null, text)
      const usageBlock = isBig && childTasks.length > 0
        ? (!collectiveUsage
          ? h('div', { className: 'tbk-usage tbk-usage--muted' }, '用量：' + childTasks.length + ' 条子任务还没有单独计量（子任务进入「任务进行中」后才开始算）')
          : h('div', { className: 'tbk-usage' + (collectiveUsage.active ? ' tbk-usage--active' : ''), title: usageTitle(collectiveUsage) },
              h('span', { className: 'tbk-usage-main' },
                '大任务合计 ', usageStrong(formatTokens(collectiveUsage.tokens && collectiveUsage.tokens.total)), ' tok · ',
                collectiveUsage.costCny === null || collectiveUsage.costCny === undefined
                  ? '暂无该模型价目'
                  : usageStrong('约 ' + formatCny(collectiveUsage.costCny) + ' 人民币')),
              h('span', { className: 'tbk-usage-sub' },
                childTasks.length + ' 条子任务' + (usageInfo ? ' + 本条' : '') + '的用量相加 · ' +
                (collectiveUsage.active ? '有子任务进行中 · ' : '') + '官方价估算，不是账单'),
                usageModelsBlock(collectiveUsage)))
        : !task.responsibleSessionId
          ? h('div', { className: 'tbk-usage tbk-usage--muted' }, '用量：绑定负责会话后，只在「任务进行中」期间单独累计 token 与花费')
          : status === 'doing'
            ? (!usageInfo
              ? h('div', { className: 'tbk-usage tbk-usage--muted' }, '用量：正在统计…')
              : h('div', { className: 'tbk-usage tbk-usage--active', title: usageTitle(usageInfo) },
                  h('span', { className: 'tbk-usage-main' },
                    '本任务进行中 · 已用 ', usageStrong(formatTokens(usageInfo.tokens && usageInfo.tokens.total)), ' tok · ',
                    usageInfo.costCny === null || usageInfo.costCny === undefined
                      ? '暂无该模型价目'
                      : usageStrong('约 ' + formatCny(usageInfo.costCny) + ' 人民币')),
                  h('span', { className: 'tbk-usage-sub' },
                    (usageInfo.model ? usageInfo.model + ' · ' : '') + (usageInfo.peak ? '峰时价' : '谷时价') +
                    (usageInfo.startedAt ? ' · 自 ' + usageClock(usageInfo.startedAt) + ' 开始' : '') + ' · 官方价估算，不是账单'),
                    usageModelsBlock(usageInfo)))
            : (!usageInfo
              ? h('div', { className: 'tbk-usage tbk-usage--muted' }, '用量：还没开始计量（进入「任务进行中」后才单独累计）')
              : h('div', { className: 'tbk-usage', title: usageTitle(usageInfo) },
                  h('span', { className: 'tbk-usage-main' },
                    '本任务累计 ', usageStrong(formatTokens(usageInfo.tokens && usageInfo.tokens.total)), ' tok · ',
                    usageInfo.costCny === null || usageInfo.costCny === undefined
                      ? '暂无该模型价目'
                      : usageStrong('约 ' + formatCny(usageInfo.costCny) + ' 人民币')),
                  h('span', { className: 'tbk-usage-sub' },
                    (usageInfo.model ? usageInfo.model + ' · ' : '') + (usageInfo.peak ? '峰时价' : '谷时价') +
                    ' · 已结算 · 官方价估算，不是账单'),
                    usageModelsBlock(usageInfo)))
      return h('article', { className: 'tbk-card tbk-card--' + status + (task.parentId ? ' tbk-card--child' : '') + (isBig ? ' tbk-card--big' : '') + (task.collapsed && childTasks.length ? ' is-collapsed' : ''), 'data-task-id': task.id },
        h('div', { className: 'tbk-card-head' },
          h('label', { className: 'tbk-index-field' },
            h('span', { className: 'tbk-index-mark', 'aria-hidden': true }, '#'),
            h('input', {
              type: 'number', className: 'tbk-index', min: 1, max: 9999, step: 1,
              value: task.index ?? '',
              onChange: (event) => {
                const raw = event.target.value
                onUpdate(task.id, { index: raw === '' ? '' : Math.min(9999, Math.max(1, Math.round(Number(raw) || 1))) })
              },
              'aria-label': tr('task.index') + '：' + labelName,
            })),
          h('label', { className: 'tbk-time-field' },
            h('span', { className: 'tbk-sr' }, tr('task.time')),
            h('input', {
              type: 'time', className: 'tbk-time', value: task.time || '',
              onChange: change('time'), 'aria-label': tr('task.time') + '：' + labelName,
            })),
          h('label', { className: 'tbk-status-field' },
            h('span', { className: 'tbk-sr' }, tr('task.status')),
            h('span', { className: 'tbk-status-dot tbk-dot--' + status, 'aria-hidden': true }),
            h('select', {
              className: 'tbk-status', value: status,
              onChange: (event) => {
                const next = event.target.value
                onUpdate(task.id, {
                  status: next,
                  doingSince: next === 'doing' ? (status === 'doing' && task.doingSince ? task.doingSince : Date.now()) : null,
                })
              },
              'aria-label': tr('task.status') + '：' + labelName,
            }, GROUPS.map((group) => h('option', { key: group.key, value: group.key }, tr('group.' + group.key))))),
          h('button', {
            type: 'button', className: 'tbk-remind-now',
            'aria-label': '手动提醒：' + labelName,
            title: '手动提醒这条任务：弹出提醒，并叫负责会话马上看',
            disabled: Boolean(reminding), onClick: () => { if (typeof onRemind === 'function') onRemind(task) },
          }, reminding ? '…' : '⏰ 提醒'),
          h('button', {
            type: 'button', className: 'tbk-delete',
            'aria-label': tr('task.delete') + '：' + labelName,
            title: tr('task.delete'), 'aria-expanded': confirming ? 'true' : 'false',
            onClick: () => onAskRemove(task.id),
          }, h(TrashGlyph, { size: '1.05em' }))),
        confirming ? h('div', {
          className: 'tbk-confirm-inline', role: 'alertdialog',
          'aria-label': tr('task.confirmText'),
        },
        h('span', { className: 'tbk-confirm-text' }, tr('task.confirmText')),
        h('button', {
          type: 'button', className: 'tbk-confirm-btn', autoFocus: true,
          onClick: onCancelRemove,
        }, tr('task.cancelDelete')),
        h('button', {
          type: 'button', className: 'tbk-confirm-btn tbk-confirm-btn--danger',
          onClick: () => onRemove(task.id),
        }, tr('task.confirmDelete'))) : null,
        h('input', {
          id: 'tbk-title-' + task.id, type: 'text', className: 'tbk-title-input',
          value: task.title || '', placeholder: tr('task.titlePlaceholder'),
          'aria-label': tr('task.title') + '：' + labelName, onChange: change('title'),
        }),
        h('div', { className: 'tbk-repeat-row' },
          h('label', { className: 'tbk-repeat-field' },
            h('span', null, '重复'),
            h('select', {
              className: 'tbk-input tbk-repeat-select', value: task.repeat || '', 'aria-label': '重复：' + labelName,
              onChange: (event) => {
                const value = event.target.value
                if (value === 'weekly') {
                  const weekday = Number.isInteger(task.repeatWeekday) ? task.repeatWeekday : tbkQuickDate(dateKey).getDay()
                  onUpdate(task.id, { repeat: 'weekly', repeatWeekday: weekday })
                } else onUpdate(task.id, { repeat: value, repeatWeekday: null })
              },
            }, h('option', { value: '' }, '不重复'), h('option', { value: 'daily' }, '每天'), h('option', { value: 'weekly' }, '每周'))),
          task.repeat ? h('span', { className: 'tbk-repeat-hint' }, task.repeat === 'daily' ? '每天 · 完成后自动生成下一天' : '每周' + '日一二三四五六'[Number.isInteger(task.repeatWeekday) ? task.repeatWeekday : tbkQuickDate(dateKey).getDay()] + ' · 完成后自动生成下一周') : null,
          h('button', { type: 'button', className: 'tbk-copy-btn', onClick: () => { if (typeof onCopy === 'function') onCopy(task.id) }, title: '复制一条副本：状态重置为未完成' }, '⧉ 复制任务')),
        isBig ? h('div', { className: 'tbk-subtree-bar' },
          h('span', { className: 'tbk-subtree-meta' }, '大任务 · ' + childTasks.length + ' 条子任务' + (childAverageProgress === null ? '' : ' · 平均进度 ' + childAverageProgress + '%')),
          h('span', { className: 'tbk-subtree-actions' },
            childTasks.length ? h('button', {
              type: 'button', className: 'tbk-subtree-btn',
              'aria-expanded': task.collapsed ? 'false' : 'true',
              'aria-label': (task.collapsed ? '展开子任务：' : '收起子任务：') + labelName,
              onClick: () => onUpdate(task.id, { collapsed: !task.collapsed }),
            }, task.collapsed ? '▸ 展开子任务' : '▾ 收起子任务') : null,
            h('button', {
              type: 'button', className: 'tbk-subtree-btn tbk-subtree-add',
              'aria-label': '给这个大任务添加子任务：' + labelName,
              onClick: () => { if (typeof onAddSubtask === 'function') onAddSubtask(task.id) },
            }, '＋ 子任务'))) : null,
        h('div', { className: 'tbk-quick-row' },
          h('label', { className: 'tbk-weight-field' },
            h('span', { className: 'tbk-label' }, '权重'),
            h('select', {
              className: 'tbk-select tbk-weight-select tbk-tone-' + ('w' + weight),
              value: String(weight), title: '权重：' + weightLabel(weight),
              'aria-label': '权重：' + labelName,
              onChange: (event) => onUpdate(task.id, { weight: weightOf({ weight: event.target.value }) }),
            }, WEIGHTS.map((item) => h('option', { key: item.value, value: String(item.value) }, item.label)))),
          h('div', { className: 'tbk-session-field tbk-session-field--compact' },
            h('div', { className: 'tbk-session-label-row' },
              h('span', { className: 'tbk-label' }, tr('task.session') + (sessionList.length ? ' · ' + sessionList.length + ' 个可选' : '')),
              h('button', {
                type: 'button', className: 'tbk-session-scan', disabled: Boolean(scanning),
                title: '手动重新扫描一次会话列表', onClick: () => { if (typeof onScanSessions === 'function') onScanSessions() },
              }, scanning ? '扫描中…' : '↻ 扫描')),
            h('div', { className: 'tbk-session-tools' },
              h('input', {
                type: 'search', className: 'tbk-input tbk-session-search', value: sessionQuery,
                placeholder: '搜会话名或工作区…', 'aria-label': '搜索负责会话：' + labelName,
                onChange: (event) => setSessionQuery(event.target.value),
              }),
              h('button', {
                type: 'button', className: 'tbk-session-fav' + (sessionIsFavorite ? ' tbk-session-fav--on' : ''),
                disabled: !canFavoriteSession,
                title: !canFavoriteSession ? '先选中一个会话再收藏' : (sessionIsFavorite ? '取消收藏这个会话' : '收藏这个会话'),
                'aria-label': (sessionIsFavorite ? '取消收藏' : '收藏') + '负责会话' + (selectedInSessions ? '：' + selectedInSessions.title : ''),
                onClick: () => {
                  if (canFavoriteSession && typeof onToggleSessionFavorite === 'function') onToggleSessionFavorite(selectedInSessions.id)
                },
              }, sessionIsFavorite ? '★' : '☆')),
            h('select', {
              className: 'tbk-select tbk-session-select', disabled: Boolean(sessionBusy),
              value: sessionValue,
              'aria-label': tr('task.session') + '：' + labelName,
              onChange: (event) => {
                const value = event.target.value
                if (value === '__new__') { if (typeof onCreateSession === 'function') onCreateSession(task); return }
                if (value === '__legacy__') return
                const picked = sessionList.find((item) => item.id === value)
                onUpdate(task.id, { responsibleSessionId: value, responsibleSession: picked ? picked.title : '' })
                if (value && picked && typeof onRememberSession === 'function') onRememberSession(value)
              },
            },
            h('option', { value: '' }, '未指定（只在任务栏提醒）'),
            legacyName && !matched && sessionValue === '__legacy__' ? h('option', { key: 'legacy', value: '__legacy__' }, legacyName + '（旧记录，请重选）') : null,
            missingAssigned ? h('option', { key: 'missing', value: sessionValue }, (task.responsibleSession || task.responsibleSessionId) + '（不在当前列表）') : null,
            favoriteSessions.length ? h('optgroup', { key: '__favorites', label: '★ 收藏' }, favoriteSessions.map((session) => h('option', { key: session.id, value: session.id },
              (session.running ? '● ' : '○ ') + session.title + (session.blank ? '（空白）' : '')))) : null,
            recentSessions.length ? h('optgroup', { key: '__recents', label: '最近使用' }, recentSessions.map((session) => h('option', { key: session.id, value: session.id },
              (session.running ? '● ' : '○ ') + session.title + (session.blank ? '（空白）' : '')))) : null,
            otherSessionGroups.map((group) => h('optgroup', { key: group.id, label: group.title }, group.items.map((session) => h('option', { key: session.id, value: session.id },
              (session.running ? '● ' : '○ ') + session.title + (session.blank ? '（空白）' : ''))))),
            normalizedSessionQuery && !filteredSessions.length && !sessionValue ? h('option', { key: 'no-match', value: '__no_match__', disabled: true }, '没有匹配的会话') : null,
            h('option', { key: 'new', value: '__new__' }, sessionBusy ? '正在新建会话…' : '＋ 新建一个会话…'))),
          h('span', { className: 'tbk-quick-progress' }, tr('task.progress') + ' ' + task.progress + '%')),
        usageBlock,
        h('details', {
          className: 'tbk-details', open: detailsOpen,
          onToggle: (event) => setDetailsOpen(Boolean(event.currentTarget.open)),
        },
        h('summary', { className: 'tbk-details-summary' },
          h('span', null, '详情 · 内容 / 进度 / 备注'),
          h('span', { className: 'tbk-details-count' }, tr('task.filled') + ' ' + filled + '/3')),
        h('div', { className: 'tbk-details-body' },
          h('label', { className: 'tbk-field tbk-content-field' },
            h('span', { className: 'tbk-label' }, tr('task.content')),
            h('textarea', {
              className: 'tbk-textarea', rows: 2, value: task.content || '',
              placeholder: tr('task.contentPlaceholder'), onChange: change('content'),
            })),
          h('div', { className: 'tbk-meta-grid' },
            h('div', { className: 'tbk-progress-field' },
              h('div', { className: 'tbk-progress-head' },
                h('label', { className: 'tbk-label', htmlFor: 'tbk-progress-' + task.id }, tr('task.progress')),
                h('span', { className: 'tbk-progress-num-wrap' },
                  h('input', {
                    type: 'number', className: 'tbk-progress-num', min: 0, max: 100, step: 1,
                    value: task.progress, 'aria-label': tr('task.progress') + '：' + labelName,
                    onChange: (event) => onUpdate(task.id, { progress: progressValue(event.target.value) }),
                  }),
                  h('span', { className: 'tbk-percent', 'aria-hidden': true }, '%'))),
              h('input', {
                id: 'tbk-progress-' + task.id, type: 'range', className: 'tbk-range',
                min: 0, max: 100, step: 5, value: task.progress,
                'aria-label': tr('task.progressSlider') + '：' + labelName,
                onChange: (event) => onUpdate(task.id, { progress: progressValue(event.target.value) }),
              })),
            h('label', { className: 'tbk-window-field' },
              h('span', { className: 'tbk-label' }, tr('task.window')),
              h('input', {
                type: 'text', className: 'tbk-input tbk-window-input', list: 'tbk-window-options',
                value: task.displayWindow || '', placeholder: tr('task.windowPlaceholder'),
                onChange: change('displayWindow'),
              }))),
          !isBig ? h('label', { className: 'tbk-field tbk-parent-field' },
            h('span', { className: 'tbk-label' }, '上级大任务'),
            h('select', {
              className: 'tbk-select tbk-parent-select', value: task.parentId || '',
              onChange: (event) => onUpdate(task.id, { parentId: event.target.value }),
            },
              h('option', { value: '' }, '无（独立任务）'),
              task.parentId && !candidates.some((item) => item.id === task.parentId)
                ? h('option', { key: 'missing-parent', value: task.parentId }, '（上级不在当前显示窗口）') : null,
              candidates.map((item) => h('option', { key: item.id, value: item.id },
                '#' + (item.index ?? '') + ' ' + ((item.title || '').trim() || tr('task.unnamed')))))) : null,
          h('label', { className: 'tbk-field' },
            h('span', { className: 'tbk-label' }, tr('task.result')),
            h('textarea', {
              className: 'tbk-textarea', rows: 2, value: task.result || '',
              placeholder: tr('task.resultPlaceholder'), onChange: change('result'),
            })),
          h('label', { className: 'tbk-field' },
            h('span', { className: 'tbk-label-line' },
              h('span', { className: 'tbk-label' }, tr('task.userNote')),
              h('span', { className: 'tbk-owner' }, tr('task.userOwner'))),
            h('textarea', {
              className: 'tbk-textarea', rows: 2, value: task.userNote || '',
              placeholder: tr('task.userNotePlaceholder'), onChange: change('userNote'),
            })),
          h('label', { className: 'tbk-field' },
            h('span', { className: 'tbk-label-line' },
              h('span', { className: 'tbk-label' }, tr('task.keanNote')),
              h('span', { className: 'tbk-owner tbk-owner--kean' }, tr('task.keanOwner'))),
            h('textarea', {
              className: 'tbk-textarea', rows: 2, value: task.keanNote || '',
              placeholder: tr('task.keanNotePlaceholder'), onChange: change('keanNote'),
            })))),
        (status === 'done' || Boolean((task.report || '').trim())) ? h('div', { className: 'tbk-report-field' },
          h('div', { className: 'tbk-report-head' },
            h('span', { className: 'tbk-label' }, '完成报告' + (task.reportAt ? ' · ' + reportStamp(task.reportAt) : '')),
            h('button', {
              type: 'button', className: 'tbk-report-btn',
              onClick: () => onUpdate(task.id, { report: composeCompletionReport(task, dateKey), reportAt: Date.now() }),
            }, (task.report || '').trim() ? '刷新报告' : '生成报告')),
          h('textarea', {
            className: 'tbk-textarea', rows: 4, value: task.report || '',
            placeholder: '点「生成报告」写一份；完成后也会自动写在这里，可以自己改。',
            'aria-label': '完成报告：' + labelName, onChange: change('report'),
          }),
          h('p', { className: 'tbk-report-hint' }, '设置里可开关「完成时自动生成报告」。')) : null)
    }, (prev, next) => prev.task === next.task && prev.dateKey === next.dateKey && prev.confirming === next.confirming && prev.sessions === next.sessions &&
      prev.sessionBusy === next.sessionBusy && prev.sessionSections === next.sessionSections &&
      prev.scanning === next.scanning && prev.reminding === next.reminding && prev.usage === next.usage &&
      prev.children === next.children && prev.allTasks === next.allTasks)

    // LWW field merge for the rare case where the DSH overlay and the desktop
    // window edit the same day before their network requests cross. Unchanged
    // fields from either side stay intact; the field the user just touched in
    // this window wins when both sides changed it.
    function tbkMergeRecord(base, local, server) {
      const b = base && typeof base === 'object' ? base : {}
      const l = local && typeof local === 'object' ? local : {}
      const s = server && typeof server === 'object' ? server : {}
      const out = { ...s }
      const keys = new Set([...Object.keys(b), ...Object.keys(l), ...Object.keys(s)])
      for (const key of keys) {
        const before = JSON.stringify(b[key])
        if (JSON.stringify(l[key]) === before) continue
        const onServer = JSON.stringify(s[key])
        if (onServer === before || onServer === JSON.stringify(l[key])) out[key] = l[key]
        else out[key] = l[key]
      }
      return out
    }

    function tbkMergeTaskLists(baseList, localList, serverList) {
      const baseMap = new Map((baseList || []).map((item) => [item.id, item]))
      const localMap = new Map((localList || []).map((item) => [item.id, item]))
      const serverMap = new Map((serverList || []).map((item) => [item.id, item]))
      const result = []
      for (const remote of serverList || []) {
        const base = baseMap.get(remote.id)
        const local = localMap.get(remote.id)
        if (!local) {
          if (base && JSON.stringify(base) === JSON.stringify(remote)) continue // local deletion, remote untouched
          result.push(remote) // remote edit wins over a local deletion
          continue
        }
        result.push(tbkMergeRecord(base, local, remote))
      }
      for (const local of localList || []) {
        if (serverMap.has(local.id)) continue
        const base = baseMap.get(local.id)
        if (!base) result.push(local) // newly added locally
        else if (JSON.stringify(base) !== JSON.stringify(local)) result.push(local) // local edit vs remote delete
      }
      return result
    }

    function tbkMergePlanner3Way(base, local, server) {
      const baseDays = (base && base.days) || {}
      const localDays = (local && local.days) || {}
      const serverDays = (server && server.days) || {}
      const dates = new Set([...Object.keys(baseDays), ...Object.keys(localDays), ...Object.keys(serverDays)])
      const days = {}
      for (const date of dates) {
        const b = baseDays[date]
        const l = localDays[date]
        const s = serverDays[date]
        if (!l) {
          if (s && (!b || JSON.stringify(b) !== JSON.stringify(s))) days[date] = s
          continue
        }
        if (!s) {
          if (!b) days[date] = l
          continue
        }
        const mergedDay = { ...tbkMergeRecord(b && b.day ? b.day : { actual: '', spent: '' }, l.day || {}, s.day || { actual: '', spent: '' }) }
        days[date] = { ...s, day: mergedDay, tasks: tbkMergeTaskLists(b ? b.tasks : [], l.tasks || [], s.tasks || []) }
      }
      return { ...server, activeDate: local.activeDate || server.activeDate, days, revision: server.revision, updatedAt: server.updatedAt }
    }

    function TaskBoard(props) {
      const tr = (key) => t(props && props.t, key)
      const rootRef = useRef(null)
      const [planner, setPlanner] = useState(null)
      const [dateDraft, setDateDraft] = useState('')
      const [calendarOpen, setCalendarOpen] = useState(false)
      const [calendarMonth, setCalendarMonth] = useState(null)
      const [loading, setLoading] = useState(true)
      const [loadError, setLoadError] = useState('')
      const [saveState, setSaveState] = useState('idle')
      const [saveError, setSaveError] = useState('')
      const [conflict, setConflict] = useState(null)
      const lastSyncedRef = useRef(null)
      const [undoDelete, setUndoDelete] = useState(null)
      const undoTimerRef = useRef(null)
      const [filter, setFilter] = useState(ALL)
      const [searchText, setSearchText] = useState('')
      const [weightFilter, setWeightFilter] = useState(0)
      const [sessionFilter, setSessionFilter] = useState('')
      const [quickOpen, setQuickOpen] = useState(false)
      const [quickText, setQuickText] = useState('')
      const [quickError, setQuickError] = useState('')
      const [completedExpanded, setCompletedExpanded] = useState(false)
      const [scale, setScale] = useState(1)
      const [activeGroup, setActiveGroup] = useState('open')
      const [pendingDeleteId, setPendingDeleteId] = useState(null)
      const latestRef = useRef(null)
      const pendingRef = useRef(null)
      const inflightRef = useRef(false)
      const timerRef = useRef(null)
      const mountedRef = useRef(true)
      const [reminderEnabled, setReminderEnabled] = useState(true)
      const [reminderNotice, setReminderNotice] = useState(null)
      const [doingMinutes, setDoingMinutes] = useState(30)
      const [doingDraft, setDoingDraft] = useState('30')
      const [doingSaving, setDoingSaving] = useState(false)
      const [doingError, setDoingError] = useState('')
      const [autoReport, setAutoReport] = useState(true)
      const [autoStart, setAutoStart] = useState(true)
      const [quietEnabled, setQuietEnabled] = useState(false)
      const [quietStart, setQuietStart] = useState('23:00')
      const [quietEnd, setQuietEnd] = useState('07:00')
      const [quietDraftStart, setQuietDraftStart] = useState('23:00')
      const [quietDraftEnd, setQuietDraftEnd] = useState('07:00')
      const [quietSaving, setQuietSaving] = useState(false)
      const [quietError, setQuietError] = useState('')
      const [settingBusy, setSettingBusy] = useState('')
      const autoReportRef = useRef(true)
      autoReportRef.current = autoReport
      const [sessions, setSessions] = useState([])
      const [sessionSections, setSessionSections] = useState([])
      const [sessionsMeta, setSessionsMeta] = useState({ loading: true, error: '', archivedHidden: 0 })
      const [sessionBusy, setSessionBusy] = useState(null)
      const [sessionNotice, setSessionNotice] = useState('')
      const [sessionFavorites, setSessionFavorites] = useState([])
      const [sessionRecents, setSessionRecents] = useState([])
      const [remindingId, setRemindingId] = useState(null)
      const [usage, setUsage] = useState({})
      const [dayOpen, setDayOpen] = useState(false)
      const [settingsOpen, setSettingsOpen] = useState(false)
      const reminderSeenRef = useRef(null)
      const reminderTimerRef = useRef(null)
      const reminderAudioRef = useRef(null)
      const snoozeBusyRef = useRef(false)
      if (reminderSeenRef.current === null) {
        let stored = []
        try { stored = JSON.parse(window.localStorage.getItem(REMINDER_SEEN_KEY) || '[]') } catch {}
        reminderSeenRef.current = new Set(Array.isArray(stored) ? stored.filter((item) => typeof item === 'string').slice(-100) : [])
      }

      function rememberReminder(id) {
        reminderSeenRef.current.add(id)
        try {
          window.localStorage.setItem(REMINDER_SEEN_KEY, JSON.stringify(Array.from(reminderSeenRef.current).slice(-100)))
        } catch {}
      }

      function dismissReminder() {
        if (reminderTimerRef.current !== null) { clearTimeout(reminderTimerRef.current); reminderTimerRef.current = null }
        setReminderNotice(null)
      }

      function playReminderChime() {
        try {
          const Ctx = window.AudioContext || window.webkitAudioContext
          if (!Ctx) return
          reminderAudioRef.current = reminderAudioRef.current || new Ctx()
          const context = reminderAudioRef.current
          if (context.state === 'suspended') context.resume().catch(() => {})
          const start = context.currentTime + 0.03
          ;[880, 1174.66].forEach((frequency, index) => {
            const oscillator = context.createOscillator()
            const gain = context.createGain()
            const at = start + index * 0.26
            oscillator.type = 'sine'
            oscillator.frequency.value = frequency
            gain.gain.setValueAtTime(0.0001, at)
            gain.gain.exponentialRampToValueAtTime(0.18, at + 0.02)
            gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.22)
            oscillator.connect(gain)
            gain.connect(context.destination)
            oscillator.start(at)
            oscillator.stop(at + 0.25)
          })
        } catch {}
      }

      function showReminderNotice(event) {
        if (!event || typeof event.id !== 'string' || !mountedRef.current) return
        if (reminderSeenRef.current.has(event.id)) {
          setReminderNotice((previous) => previous && previous.id === event.id ? { ...previous, ...event } : previous)
          return
        }
        rememberReminder(event.id)
        setReminderNotice({ ...event })
        if (reminderTimerRef.current !== null) clearTimeout(reminderTimerRef.current)
        reminderTimerRef.current = setTimeout(() => {
          reminderTimerRef.current = null
          if (mountedRef.current) setReminderNotice(null)
        }, 30000)
        if (event.silent !== true) playReminderChime()
      }

      function applyReminderPayload(reminder) {
        if (!reminder || typeof reminder !== 'object') return
        if (mountedRef.current) setReminderEnabled(reminder.enabled !== false)
        if (Array.isArray(reminder.events)) for (const event of reminder.events) showReminderNotice(event)
      }

      async function snoozeNotice(minutes) {
        if (!reminderNotice || !reminderNotice.taskId || snoozeBusyRef.current) return
        snoozeBusyRef.current = true
        try {
          const response = await fetch(REMINDER_API, {
            method: 'POST', cache: 'no-store', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'snooze', taskId: reminderNotice.taskId, minutes: Math.max(1, Math.round(minutes)) }),
          })
          let json = null
          try { json = await response.json() } catch {}
          if (!response.ok || !json || json.ok !== true) throw new Error((json && json.error) || ('HTTP ' + response.status))
          dismissReminder()
          if (mountedRef.current) setSessionNotice('已推迟这条提醒：' + (minutes >= 600 ? '明早' : minutes >= 60 ? Math.round(minutes / 60) + ' 小时后' : Math.round(minutes) + ' 分钟后') + '再响。')
        } catch (error) {
          if (mountedRef.current) setSessionNotice('稍后提醒没设成：' + friendly(error, tr('save.network'), tr('save.badResponse')))
        } finally { snoozeBusyRef.current = false }
      }

      async function toggleReminders() {
        const next = !reminderEnabled
        setReminderEnabled(next)
        try {
          const response = await fetch(REMINDER_API, {
            method: 'POST', cache: 'no-store', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ enabled: next }),
          })
          let json = null
          try { json = await response.json() } catch {}
          if (!response.ok || !json || json.ok !== true) {
            throw new Error((json && json.error) || ('提醒设置失败（' + response.status + '）'))
          }
          applyReminderPayload(json.reminder)
        } catch (error) {
          if (mountedRef.current) {
            setReminderEnabled(!next)
            showReminderNotice({
              id: 'toggle-error-' + Date.now(), time: '', title: '提醒开关没改成',
              content: friendly(error, '网络问题，请稍后再试。', '返回格式不对。'), silent: true,
            })
          }
        }
      }

      function applySettingsPayload(settings) {
        if (!settings || typeof settings !== 'object') return
        if (typeof settings.autoReport === 'boolean' && mountedRef.current) setAutoReport(settings.autoReport)
        if (typeof settings.autoStart === 'boolean' && mountedRef.current) setAutoStart(settings.autoStart)
        if (mountedRef.current) {
          if (typeof settings.quietEnabled === 'boolean') setQuietEnabled(settings.quietEnabled)
          const focusId = typeof document !== 'undefined' && document.activeElement ? document.activeElement.id : ''
          if (typeof settings.quietStart === 'string') {
            setQuietStart(settings.quietStart)
            if (focusId !== 'tbk-quiet-start') setQuietDraftStart(settings.quietStart)
          }
          if (typeof settings.quietEnd === 'string') {
            setQuietEnd(settings.quietEnd)
            if (focusId !== 'tbk-quiet-end') setQuietDraftEnd(settings.quietEnd)
          }
        }
        const sameIds = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => item === b[index])
        if (Array.isArray(settings.sessionFavorites) && mountedRef.current) {
          setSessionFavorites((previous) => sameIds(previous, settings.sessionFavorites) ? previous : settings.sessionFavorites)
        }
        if (Array.isArray(settings.sessionRecents) && mountedRef.current) {
          setSessionRecents((previous) => sameIds(previous, settings.sessionRecents) ? previous : settings.sessionRecents)
        }
        const minutes = Number(settings.doingQuestionMinutes)
        if (!Number.isFinite(minutes) || minutes < 1) return
        const value = Math.min(1440, Math.max(1, Math.round(minutes)))
        if (mountedRef.current) setDoingMinutes(value)
        const focused = typeof document !== 'undefined' ? document.activeElement : null
        if (focused && focused.id !== 'tbk-doing-minutes' && mountedRef.current) setDoingDraft(String(value))
      }

      function applyUsagePayload(next) {
        if (!next || typeof next !== 'object' || mountedRef.current === false) return
        setUsage((previous) => JSON.stringify(previous) === JSON.stringify(next) ? previous : next)
      }

      async function persistSessionPrefs(favorites, recents) {
        try {
          const response = await fetch(SETTINGS_API, {
            method: 'POST', cache: 'no-store', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionFavorites: favorites, sessionRecents: recents }),
          })
          let json = null
          try { json = await response.json() } catch {}
          if (!response.ok || !json || json.ok !== true) throw new Error((json && json.error) || ('HTTP ' + response.status))
        } catch (error) {
          if (mountedRef.current) setSessionNotice('会话偏好没保存成功：' + friendly(error, tr('save.network'), tr('save.badResponse')))
        }
      }

      function rememberSession(id) {
        const value = String(id || '').trim()
        if (!value || value.startsWith('__')) return
        const next = [value, ...sessionRecents.filter((item) => item !== value)].slice(0, 12)
        if (next.length === sessionRecents.length && next.every((item, index) => item === sessionRecents[index])) return
        setSessionRecents(next)
        void persistSessionPrefs(sessionFavorites, next)
      }

      function toggleSessionFavorite(id) {
        const value = String(id || '').trim()
        if (!value || value.startsWith('__')) return
        const next = sessionFavorites.includes(value)
          ? sessionFavorites.filter((item) => item !== value)
          : [value, ...sessionFavorites].slice(0, 80)
        setSessionFavorites(next)
        void persistSessionPrefs(next, sessionRecents)
      }

      async function saveDoingMinutes() {
        const raw = String(doingDraft).trim()
        const value = Number(raw)
        if (!/^\d+$/.test(raw) || !Number.isFinite(value) || value < 1 || value > 1440) {
          setDoingError(tr('doing.invalid'))
          return
        }
        setDoingSaving(true)
        setDoingError('')
        try {
          const response = await fetch(SETTINGS_API, {
            method: 'POST', cache: 'no-store', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ doingQuestionMinutes: Math.round(value) }),
          })
          let json = null
          try { json = await response.json() } catch {}
          if (!response.ok || !json || json.ok !== true) {
            throw new Error((json && json.error) || '')
          }
          if (!mountedRef.current) return
          applySettingsPayload(json.settings)
          applyReminderPayload(json.reminder)
          if (pendingRef.current === null && isPlanner(json.planner)) {
            latestRef.current = json.planner
            lastSyncedRef.current = json.planner
            setPlanner(json.planner)
            setDateDraft(json.planner.activeDate)
            const active = validDate(json.planner.activeDate)
            if (active) setCalendarMonth({ year: active.getFullYear(), month: active.getMonth() + 1 })
            setSaveState('saved')
            setSaveError('')
          }
        } catch (error) {
          if (mountedRef.current) setDoingError(friendly(error, tr('doing.error'), tr('save.badResponse')))
        } finally {
          if (mountedRef.current) setDoingSaving(false)
        }
      }

      async function saveQuietHours() {
        const start = String(quietDraftStart || '').trim()
        const end = String(quietDraftEnd || '').trim()
        const clock = /^([01]\d|2[0-3]):[0-5]\d$/
        if (!clock.test(start) || !clock.test(end)) {
          setQuietError('请把起止时间填成 HH:MM，例如 23:00 和 07:00。')
          return
        }
        if (start === end) {
          setQuietError('开始和结束时间不能相同；要关掉免打扰请用上面的开关。')
          return
        }
        setQuietSaving(true)
        setQuietError('')
        try {
          const response = await fetch(SETTINGS_API, {
            method: 'POST', cache: 'no-store', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ quietStart: start, quietEnd: end }),
          })
          let json = null
          try { json = await response.json() } catch {}
          if (!response.ok || !json || json.ok !== true) throw new Error((json && json.error) || ('设置没保存成功（' + response.status + '）'))
          if (!mountedRef.current) return
          applySettingsPayload(json.settings)
          applyReminderPayload(json.reminder)
          setSessionNotice('免打扰时段已保存：' + start + ' → ' + end + '。这段时间里的自动提醒先不响，结束后会补上。')
        } catch (error) {
          if (mountedRef.current) setQuietError('保存失败：' + friendly(error, tr('save.network'), tr('save.badResponse')))
        } finally {
          if (mountedRef.current) setQuietSaving(false)
        }
      }

      async function updateSettingFlag(key, next, okText) {
        if (settingBusy) return
        setSettingBusy(key)
        try {
          const response = await fetch(SETTINGS_API, {
            method: 'POST', cache: 'no-store', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ [key]: next }),
          })
          let json = null
          try { json = await response.json() } catch {}
          if (!response.ok || !json || json.ok !== true) {
            throw new Error((json && json.error) || ('设置没保存成功（' + response.status + '）'))
          }
          if (!mountedRef.current) return
          applySettingsPayload(json.settings)
          applyReminderPayload(json.reminder)
          if (pendingRef.current === null && isPlanner(json.planner)) {
            latestRef.current = json.planner
            lastSyncedRef.current = json.planner
            setPlanner(json.planner)
            setDateDraft(json.planner.activeDate)
            const active = validDate(json.planner.activeDate)
            if (active) setCalendarMonth({ year: active.getFullYear(), month: active.getMonth() + 1 })
          }
          setSessionNotice(okText || '设置已保存')
        } catch (error) {
          if (mountedRef.current) setSessionNotice('设置没保存成功：' + friendly(error, tr('save.network'), tr('save.badResponse')))
        } finally {
          if (mountedRef.current) setSettingBusy('')
        }
      }

      async function loadSessions(manual = false) {
        setSessionsMeta((previous) => ({ ...previous, loading: true, error: '' }))
        try {
          const response = await fetch(SESSIONS_API, { cache: 'no-store' })
          let json = null
          try { json = await response.json() } catch {}
          if (!response.ok || !json || json.ok !== true) {
            throw new Error((json && json.error) || ('会话列表读取失败（' + response.status + '）'))
          }
          if (!mountedRef.current) return
          const list = Array.isArray(json.sessions) ? json.sessions : []
          const hidden = Number(json.archivedHidden) || 0
          setSessions(list)
          setSessionSections(Array.isArray(json.sections) ? json.sections : [])
          setSessionsMeta({ loading: false, error: '', archivedHidden: hidden })
          if (manual) {
            setSessionNotice('已重新扫描：' + list.length + ' 个可选会话' +
              (hidden ? '，已隐藏 ' + hidden + ' 条归档' : '') + '。')
          }
        } catch (error) {
          if (mountedRef.current) setSessionsMeta({ loading: false, error: friendly(error, '会话列表读取失败', '会话列表格式不对') })
        }
      }

      async function createSessionFor(task) {
        if (sessionBusy) return
        setSessionBusy(task.id)
        setSessionNotice('')
        try {
          const rawTitle = (task.title || '').trim()
          const title = (rawTitle ? '任务：' + rawTitle : '新任务会话').slice(0, 60)
          const response = await fetch(SESSIONS_API, {
            method: 'POST', cache: 'no-store', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'create', title }),
          })
          let json = null
          try { json = await response.json() } catch {}
          if (!response.ok || !json || json.ok !== true || !json.session || !json.session.id) {
            throw new Error((json && json.error) || ('新建会话失败（' + response.status + '）'))
          }
          const created = json.session
          setSessions((previous) => [created, ...previous.filter((item) => item.id !== created.id)])
          updateTask(task.id, { responsibleSessionId: created.id, responsibleSession: created.title })
          rememberSession(created.id)
          setSessionNotice('已新建会话「' + created.title + '」，并设为这条任务的负责会话。')
          setSessionsMeta({ loading: false, error: '' })
          void loadSessions()
        } catch (error) {
          setSessionNotice('新建会话没成功：' + friendly(error, tr('save.network'), tr('save.badResponse')))
        } finally {
          if (mountedRef.current) setSessionBusy(null)
        }
      }

      async function remindNow(task) {
        if (!task || remindingId) return
        setRemindingId(task.id)
        try {
          const response = await fetch(REMINDER_API, {
            method: 'POST', cache: 'no-store', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'remind', dateKey: activeDate, taskId: task.id }),
          })
          let json = null
          try { json = await response.json() } catch {}
          if (!response.ok || !json || json.ok !== true) {
            throw new Error((json && json.error) || ('手动提醒失败（' + response.status + '）'))
          }
          if (json.reminder) applyReminderPayload(json.reminder)
          else if (json.event) showReminderNotice(json.event)
        } catch (error) {
          if (mountedRef.current) {
            showReminderNotice({
              id: 'remind-error-' + Date.now(), time: '', title: '手动提醒没发出去',
              content: friendly(error, tr('save.network'), tr('save.badResponse')), silent: true,
            })
          }
        } finally {
          if (mountedRef.current) setRemindingId(null)
        }
      }

      const activeDate = planner ? planner.activeDate : ''
      const board = planner ? planner.days[activeDate] || null : null

      function commitPlanner(next) {
        const previous = latestRef.current
        if (!previous || !next || next === previous) return
        latestRef.current = next
        setPlanner(next)
        pendingRef.current = next
        if (mountedRef.current) { setSaveState('saving'); setSaveError('') }
        if (timerRef.current !== null) clearTimeout(timerRef.current)
        timerRef.current = setTimeout(() => { timerRef.current = null; void pump() }, 180)
      }

      async function loadInitial() {
        if (mountedRef.current) { setLoading(true); setLoadError('') }
        try {
          const response = await fetch(API, { cache: 'no-store' })
          let json = null
          try { json = await response.json() } catch { throw new Error('__board_bad_response__') }
          if (!response.ok || !json || json.ok !== true) throw new Error((json && json.error) || '读取任务栏失败（' + response.status + '）')
          if (!isPlanner(json.planner)) throw new Error('__board_bad_response__')
          if (!mountedRef.current) return
          applyReminderPayload(json.reminder)
          applySettingsPayload(json.settings)
          applyUsagePayload(json.usage)
          latestRef.current = json.planner
          lastSyncedRef.current = json.planner
          setConflict(null)
          pendingRef.current = null
          setPlanner(json.planner)
          setDateDraft(json.planner.activeDate)
          const active = validDate(json.planner.activeDate)
          if (active) setCalendarMonth({ year: active.getFullYear(), month: active.getMonth() + 1 })
          setSaveState('saved')
          setSaveError('')
        } catch (error) {
          if (mountedRef.current) {
            setLoadError(friendly(error, tr('load.network'), tr('load.badBoard')))
            setPlanner(null)
          }
        } finally {
          if (mountedRef.current) setLoading(false)
        }
      }

      async function pump() {
        if (timerRef.current !== null) { clearTimeout(timerRef.current); timerRef.current = null }
        if (inflightRef.current) return
        inflightRef.current = true
        while (pendingRef.current !== null) {
          const snapshot = pendingRef.current
          pendingRef.current = null
          if (mountedRef.current) { setSaveState('saving'); setSaveError('') }
          try {
            const response = await fetch(API, {
              method: 'POST', cache: 'no-store',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                planner: snapshot,
                baseRevision: lastSyncedRef.current && Number.isSafeInteger(lastSyncedRef.current.revision)
                  ? lastSyncedRef.current.revision : (Number(snapshot.revision) || 0),
              }),
            })
            let json = null
            try { json = await response.json() } catch { throw new Error('__board_bad_response__') }
            if (response.status === 409 && json && json.code === 'conflict' && isPlanner(json.planner)) {
              if (pendingRef.current === null) pendingRef.current = snapshot
              if (mountedRef.current) {
                setConflict({ server: json.planner })
                setSaveState('conflict')
                setSaveError('')
              }
              break
            }
            if (!response.ok || !json || json.ok !== true) {
              throw new Error((json && json.error) || '保存任务栏失败（' + response.status + '）')
            }
            applyReminderPayload(json.reminder)
            applySettingsPayload(json.settings)
            applyUsagePayload(json.usage)
            if (isPlanner(json.planner)) {
              lastSyncedRef.current = json.planner
              if (mountedRef.current) setConflict(null)
            }
            // The host trims text and applies defaults to blank dates/windows.
            // Show that saved form too, but only when no newer edit is waiting.
            if (pendingRef.current === null && mountedRef.current && isPlanner(json.planner)) {
              latestRef.current = json.planner
              setPlanner(json.planner)
            }
          } catch (error) {
            if (pendingRef.current === null) pendingRef.current = snapshot
            if (mountedRef.current) {
              setSaveState('error')
              setSaveError(friendly(error, tr('save.network'), tr('save.badResponse')))
            }
            break
          }
          if (pendingRef.current === null && mountedRef.current) {
            setSaveState('saved')
            setSaveError('')
          }
        }
        inflightRef.current = false
      }

      // The overlay awaits this before moving the board into its desktop
      // window, so the new instance never reads a snapshot older than the
      // edit that was still waiting in this one.
      async function flushNow() {
        if (timerRef.current !== null) { clearTimeout(timerRef.current); timerRef.current = null }
        try { await pump() } catch {}
        for (let attempt = 0; attempt < 40 && pendingRef.current !== null; attempt++) {
          await new Promise((resolve) => setTimeout(resolve, 25))
          try { await pump() } catch {}
        }
        return pendingRef.current === null
      }

      function mutatePlanner(change) {
        const previous = latestRef.current
        if (!previous) return
        const next = change(previous)
        if (!next || next === previous) return
        commitPlanner(next)
      }

      function mutate(change) {
        mutatePlanner((previous) => {
          const current = previous.days[previous.activeDate]
          if (!current) return previous
          const next = change(current)
          if (!next || next === current) return previous
          return { ...previous, days: { ...previous.days, [previous.activeDate]: next } }
        })
      }

      function switchDate(dateKey) {
        if (!validDateKey(dateKey)) return
        const previous = latestRef.current
        if (!previous) return
        setDateDraft(dateKey)
        setCalendarMonth({ year: Number(dateKey.slice(0, 4)), month: Number(dateKey.slice(5, 7)) })
        setCalendarOpen(false)
        setActiveGroup('open')
        setPendingDeleteId(null)
        setUndoDelete(null)
        if (dateKey === previous.activeDate) return
        const days = previous.days[dateKey] ? previous.days : { ...previous.days, [dateKey]: makeEmptyBoard(dateKey) }
        commitPlanner({ ...previous, activeDate: dateKey, days })
      }

      function commitDateDraft(raw) {
        const value = String(raw || '').trim()
        if (validDateKey(value)) {
          switchDate(value)
        } else {
          setDateDraft(activeDate)
        }
      }

      function mergeConflict() {
        if (!conflict || !conflict.server) return
        const local = pendingRef.current || latestRef.current
        const base = lastSyncedRef.current || conflict.server
        if (!local) return
        const merged = tbkMergePlanner3Way(base, local, conflict.server)
        lastSyncedRef.current = conflict.server
        latestRef.current = merged
        pendingRef.current = merged
        setConflict(null)
        setPlanner(merged)
        setSaveState('saving')
        setSaveError('')
        if (timerRef.current !== null) clearTimeout(timerRef.current)
        timerRef.current = setTimeout(() => { timerRef.current = null; void pump() }, 0)
      }

      function takeServerVersion() {
        if (!conflict || !conflict.server) return
        const server = conflict.server
        lastSyncedRef.current = server
        latestRef.current = server
        pendingRef.current = null
        setConflict(null)
        setPlanner(server)
        setSaveState('saved')
        setSaveError('')
      }

      function retrySave() {
        if (conflict) { mergeConflict(); return }
        if (pendingRef.current === null) return
        setSaveState('saving')
        setSaveError('')
        if (timerRef.current !== null) clearTimeout(timerRef.current)
        timerRef.current = setTimeout(() => { timerRef.current = null; void pump() }, 0)
      }

      useEffect(() => {
        void loadSessions()
        const sessionTimer = setInterval(() => { if (!document.hidden) void loadSessions() }, 30000)
        return () => clearInterval(sessionTimer)
      }, [])

      useEffect(() => {
        mountedRef.current = true
        activeBoardFlush = flushNow
        void loadInitial()
        const flush = () => {
          const unsaved = pendingRef.current !== null ? pendingRef.current
            : (inflightRef.current ? latestRef.current : null)
          if (!unsaved) return
          try {
            const result = fetch(API, {
              method: 'POST', cache: 'no-store', keepalive: true,
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                planner: unsaved,
                baseRevision: lastSyncedRef.current && Number.isSafeInteger(lastSyncedRef.current.revision)
                  ? lastSyncedRef.current.revision : (Number(unsaved.revision) || 0),
              }),
            })
            if (result && typeof result.catch === 'function') result.catch(() => {})
          } catch {}
        }
        window.addEventListener('pagehide', flush)
        return () => {
          if (activeBoardFlush === flushNow) activeBoardFlush = null
          mountedRef.current = false
          window.removeEventListener('pagehide', flush)
          if (timerRef.current !== null) { clearTimeout(timerRef.current); timerRef.current = null }
          if (reminderTimerRef.current !== null) { clearTimeout(reminderTimerRef.current); reminderTimerRef.current = null }
          flush()
        }
      }, [])

      // The desktop window reads and writes the same board. Pull changes made
      // there when this panel is idle, so the two views do not overwrite each
      // other with stale data.
      useEffect(() => {
        if (loading) return undefined
        let disposed = false
        const pull = async () => {
          if (disposed) return
          if (pendingRef.current !== null || timerRef.current !== null || inflightRef.current) return
          try {
            const response = await fetch(API, { cache: 'no-store' })
            let json = null
            try { json = await response.json() } catch { return }
            if (!response.ok || !json || json.ok !== true) return
            applyReminderPayload(json.reminder)
            applySettingsPayload(json.settings)
            applyUsagePayload(json.usage)
            if (!isPlanner(json.planner)) return
            const focused = document.activeElement
            if (focused && /^(INPUT|TEXTAREA|SELECT)$/.test(focused.tagName)) return
            if (disposed || pendingRef.current !== null || timerRef.current !== null || inflightRef.current) return
            const previous = latestRef.current
            if (!previous || JSON.stringify(previous) === JSON.stringify(json.planner)) return
            latestRef.current = json.planner
            lastSyncedRef.current = json.planner
            setConflict(null)
            setPlanner(json.planner)
            setDateDraft(json.planner.activeDate)
            const active = validDate(json.planner.activeDate)
            if (active) setCalendarMonth({ year: active.getFullYear(), month: active.getMonth() + 1 })
            if (mountedRef.current) { setSaveState('saved'); setSaveError('') }
          } catch {}
        }
        const pullTimer = setInterval(() => { void pull() }, 2800)
        let events = null
        try {
          if (typeof EventSource !== 'undefined') {
            events = new EventSource(EVENTS_API)
            events.addEventListener('board', () => { void pull() })
          }
        } catch {}
        return () => {
          disposed = true
          clearInterval(pullTimer)
          try { if (events) events.close() } catch {}
        }
      }, [loading])

      const windows = useMemo(() => {
        const names = new Set([DEFAULT_WINDOW])
        if (board) for (const task of board.tasks) names.add(windowOf(task))
        return Array.from(names)
      }, [board])

      useEffect(() => {
        if (filter !== ALL && !windows.includes(filter)) setFilter(ALL)
      }, [filter, windows])

      const tasks = board ? board.tasks : []

      function updateTask(id, patch) {
        mutatePlanner((planner) => {
          const dateKey = planner.activeDate
          const current = planner.days[dateKey]
          if (!current) return planner
          let repeatSource = null
          const tasks = current.tasks.map((task) => {
            if (task.id !== id) return task
            const updated = { ...task, ...patch }
            if (patch && patch.status === 'done' && task.status !== 'done' && autoReportRef.current) {
              updated.report = composeCompletionReport(updated, dateKey)
              updated.reportAt = Date.now()
            }
            if (patch && patch.status === 'done' && task.status !== 'done' && (updated.repeat === 'daily' || updated.repeat === 'weekly')) {
              repeatSource = { task: updated, dateKey }
            }
            return updated
          })
          if (patch && patch.parentId) {
            const parent = tasks.find((task) => task.id === patch.parentId)
            if (parent) {
              parent.isBig = true
              parent.collapsed = false
              if (parent.status === 'done') { parent.status = 'open'; parent.doingSince = null }
            }
          }
          const days = { ...planner.days, [dateKey]: { ...current, tasks } }
          if (repeatSource) {
            const nextKey = tbkNextRepeatKey(repeatSource.dateKey, repeatSource.task)
            if (nextKey && nextKey !== repeatSource.dateKey) {
              const nextDay = days[nextKey] || makeEmptyBoard(nextKey)
              const existing = new Set(nextDay.tasks.map((item) => item.id))
              if (!nextDay.tasks.some((item) => item.repeatFromId === repeatSource.task.id && item.repeat === repeatSource.task.repeat)) {
                const nextId = newTaskId([...existing])
                nextDay.tasks = [...nextDay.tasks, {
                  id: nextId, index: nextTaskIndex(nextDay.tasks), time: repeatSource.task.time, title: repeatSource.task.title,
                  content: repeatSource.task.content, status: 'open', progress: 0, weight: weightOf(repeatSource.task),
                  report: '', reportAt: null, result: '', userNote: '', keanNote: '',
                  displayWindow: windowOf(repeatSource.task), responsibleSession: repeatSource.task.responsibleSession || '',
                  responsibleSessionId: repeatSource.task.responsibleSessionId || '', isBig: false, parentId: '', collapsed: false,
                  repeat: repeatSource.task.repeat, repeatWeekday: repeatSource.task.repeatWeekday === undefined ? null : repeatSource.task.repeatWeekday,
                  repeatFromId: repeatSource.task.id,
                }]
                days[nextKey] = nextDay
              }
            }
          }
          return { ...planner, days }
        })
      }

      function removeTask(id) {
        const snapshot = latestRef.current
        const currentBoard = snapshot ? snapshot.days[snapshot.activeDate] : null
        if (!currentBoard) return
        const doomed = new Set([id])
        let grew = true
        while (grew) {
          grew = false
          for (const task of currentBoard.tasks) {
            if (task.parentId && doomed.has(task.parentId) && !doomed.has(task.id)) { doomed.add(task.id); grew = true }
          }
        }
        const removed = currentBoard.tasks.filter((task) => doomed.has(task.id)).map((task) => ({ ...task }))
        if (!removed.length) return
        setPendingDeleteId(null)
        mutate((previous) => {
          return { ...previous, tasks: previous.tasks.filter((task) => !doomed.has(task.id)) }
        })
        const label = (removed[0].title || '').trim() || ('#' + removed[0].index)
        setUndoDelete({ dateKey: snapshot.activeDate, tasks: removed, label })
        if (undoTimerRef.current !== null) clearTimeout(undoTimerRef.current)
        undoTimerRef.current = setTimeout(() => {
          undoTimerRef.current = null
          if (mountedRef.current) setUndoDelete(null)
        }, 12000)
      }

      function undoLastDelete() {
        if (!undoDelete) return
        const snapshot = undoDelete
        setUndoDelete(null)
        if (undoTimerRef.current !== null) { clearTimeout(undoTimerRef.current); undoTimerRef.current = null }
        mutatePlanner((previous) => {
          const current = previous.days[snapshot.dateKey] || makeEmptyBoard(snapshot.dateKey)
          const existing = new Set(current.tasks.map((task) => task.id))
          const restoring = snapshot.tasks.filter((task) => !existing.has(task.id))
          if (!restoring.length) return previous
          return { ...previous, days: { ...previous.days, [snapshot.dateKey]: { ...current, tasks: [...current.tasks, ...restoring] } } }
        })
      }

      function askRemove(id) {
        setPendingDeleteId((current) => current === id ? null : id)
      }

      function addTask(options) {
        const opts = options && typeof options === 'object' ? options : {}
        const parentId = typeof opts.parentId === 'string' ? opts.parentId : ''
        const big = opts.isBig === true
        const previous = latestRef.current
        if (!previous) return
        const current = previous.days[previous.activeDate]
        const parentTask = parentId && current ? current.tasks.find((task) => task.id === parentId) : null
        if (parentId && (!parentTask || parentTask.parentId)) return
        setActiveGroup(parentTask ? statusOf(parentTask) : 'open')
        const id = newTaskId((current ? current.tasks : []).map((task) => task.id))
        const task = {
          id, index: nextTaskIndex(current ? current.tasks : []), time: clockNow(), title: '', content: '', status: 'open', progress: 0,
          weight: 1, report: '', reportAt: null,
          result: '', userNote: '', keanNote: '',
          displayWindow: filter === ALL ? (parentTask ? windowOf(parentTask) : DEFAULT_WINDOW) : filter,
          responsibleSession: '', responsibleSessionId: '',
          isBig: big, parentId: parentTask ? parentTask.id : '', collapsed: false,
        }
        mutate((before) => ({
          ...before,
          tasks: [
            ...before.tasks.map((item) => item.id === parentTask?.id ? { ...item, isBig: true, collapsed: false } : item),
            task,
          ],
        }))
        setTimeout(() => {
          if (!mountedRef.current) return
          const root = rootRef.current
          const doc = root && root.ownerDocument ? root.ownerDocument : document
          const input = doc.getElementById('tbk-title-' + id)
          if (input) {
            input.focus()
            if (typeof input.scrollIntoView === 'function') input.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
          }
        }, 70)
      }

      function addBigTask() { addTask({ isBig: true }) }
      function addSubtask(parentId) { addTask({ parentId }) }

      function copyTask(id) {
        const previous = latestRef.current
        const current = previous ? previous.days[previous.activeDate] : null
        if (!current) return
        const source = current.tasks.find((task) => task.id === id)
        if (!source) return
        const nextId = newTaskId(current.tasks.map((task) => task.id))
        const copy = {
          ...source, id: nextId, index: nextTaskIndex(current.tasks), title: (source.title || '').trim() ? source.title + '（副本）' : '',
          status: 'open', progress: 0, result: '', report: '', reportAt: null, keanNote: '', userNote: '',
          doingSince: null, usageBaseline: null, repeatFromId: '',
        }
        setActiveGroup('open')
        mutate((before) => ({ ...before, tasks: [...before.tasks, copy] }))
      }

      function addQuickTask() {
        const parsed = tbkParseQuick(quickText, activeDate)
        if (!parsed.ok) { setQuickError(parsed.error); return }
        const previous = latestRef.current
        if (!previous) return
        const targetKey = parsed.dateKey
        const targetDay = previous.days[targetKey] || makeEmptyBoard(targetKey)
        const nextId = newTaskId(targetDay.tasks.map((task) => task.id))
        const task = {
          id: nextId, index: nextTaskIndex(targetDay.tasks), time: parsed.time, title: parsed.title, content: parsed.content,
          status: 'open', progress: 0, weight: parsed.weight, report: '', reportAt: null,
          result: '', userNote: '', keanNote: '', displayWindow: filter === ALL ? DEFAULT_WINDOW : filter,
          responsibleSession: '', responsibleSessionId: '', isBig: false, parentId: '', collapsed: false,
          repeat: parsed.repeat, repeatWeekday: parsed.repeatWeekday, repeatFromId: '',
        }
        setActiveGroup('open')
        setQuickOpen(false)
        setQuickText('')
        setQuickError('')
        commitPlanner({ ...previous, activeDate: targetKey, days: { ...previous.days, [targetKey]: { ...targetDay, tasks: [...targetDay.tasks, task] } } })
      }

      function changeScale(direction) {
        if (direction === 'reset') { setScale(1); return }
        setScale((current) => {
          const next = Math.round((current + direction * SCALE_STEP) * 100) / 100
          return Math.min(MAX_SCALE, Math.max(MIN_SCALE, next))
        })
      }

      function updateDay(key, value) {
        mutate((previous) => ({ ...previous, day: { ...previous.day, [key]: value } }))
      }

      const rootStyle = { '--tbk-scale': String(scale) }

      if (loading) {
        return h('div', { className: 'tbk-root tbk-board', style: rootStyle },
          h('style', null, CSS),
          h('div', { className: 'tbk-state', role: 'status' },
            h('span', { className: 'tbk-spinner', 'aria-hidden': true }),
            h('span', { className: 'tbk-state-message' }, tr('load.loading'))))
      }

      if (!planner || !board) {
        return h('div', { className: 'tbk-root tbk-board', style: rootStyle },
          h('style', null, CSS),
          h('div', { className: 'tbk-state', role: 'alert' },
            h(TaskGlyph, { size: '2.3em', className: 'tbk-brand-icon' }),
            h('span', { className: 'tbk-state-title' }, tr('load.title')),
            h('span', { className: 'tbk-state-message' }, loadError || tr('load.network')),
            h('button', {
              type: 'button', className: 'tbk-state-btn',
              onClick: () => { void loadInitial() },
            }, tr('load.retry'))))
      }

      const weekday = weekdayKey(dateDraft)
      const searchNeedle = searchText.trim().toLowerCase()
      const sessionChoices = []
      const sessionChoiceIds = new Set()
      for (const task of tasks) {
        if (!task.responsibleSessionId || sessionChoiceIds.has(task.responsibleSessionId)) continue
        sessionChoiceIds.add(task.responsibleSessionId)
        const known = sessions.find((session) => session.id === task.responsibleSessionId)
        sessionChoices.push({ id: task.responsibleSessionId, label: (known && known.title) || task.responsibleSession || '已绑定会话' })
      }
      const sessionFilterLabel = (id) => {
        if (id === '__none__') return '未指定'
        const choice = sessionChoices.find((item) => item.id === id)
        return choice ? choice.label : '已绑定会话'
      }
      const visibleTasks = tasks.filter((task) => (filter === ALL || windowOf(task) === filter) &&
        (!weightFilter || weightOf(task) === weightFilter) &&
        (!sessionFilter || (sessionFilter === '__none__' ? !task.responsibleSessionId : task.responsibleSessionId === sessionFilter)) &&
        (!searchNeedle || [task.title, task.content, task.result, task.keanNote, task.userNote, '#' + task.index, task.responsibleSession, weightLabel(task.weight), tbkRepeatLabel(task)].join(' ').toLowerCase().includes(searchNeedle)))
      const visibleById = new Map(visibleTasks.map((task) => [task.id, task]))
      const childrenByParent = new Map()
      for (const task of visibleTasks) {
        if (!task.parentId || !visibleById.has(task.parentId)) continue
        if (!childrenByParent.has(task.parentId)) childrenByParent.set(task.parentId, [])
        childrenByParent.get(task.parentId).push(task)
      }
      const rootTasks = visibleTasks.filter((task) => !task.parentId || !visibleById.has(task.parentId))
      const groups = GROUPS.map((group) => ({
        ...group,
        tasks: rootTasks.filter((task) => statusOf(task) === group.key),
      }))
      const counts = {}
      for (const group of GROUPS) counts[group.key] = 0
      for (const task of visibleTasks) {
        const key = statusOf(task)
        if (Object.prototype.hasOwnProperty.call(counts, key)) counts[key] += 1
      }
      const active = groups.find((group) => group.key === activeGroup) || groups[1]
      const hasStatusDeep = (task, key) => {
        if (statusOf(task) === key) return true
        return (childrenByParent.get(task.id) || []).some((child) => hasStatusDeep(child, key))
      }
      // Every task belongs to the tab of its own status. A big task that has
      // matching descendants also appears as their container in that tab, so
      // a finished subtask is visible in 已完成 even while its parent is open.
      const activeTasks = rootTasks.filter((root) => hasStatusDeep(root, active.key))
      const foldedCompleted = active.key === 'done' && !completedExpanded && activeTasks.length > 3
      const shownTasks = foldedCompleted ? activeTasks.slice(0, 3) : activeTasks

      let saveLine = null
      if (saveState === 'conflict') {
        saveLine = [
          h('span', { key: 'dot', className: 'tbk-save-dot', 'aria-hidden': true }),
          h('span', { key: 'label', className: 'tbk-save-message' }, '另一个窗口先更新了'),
          h('button', { key: 'merge', type: 'button', className: 'tbk-retry-link', onClick: mergeConflict }, '合并保存'),
          h('button', { key: 'take', type: 'button', className: 'tbk-retry-link', onClick: takeServerVersion }, '用对方版本'),
        ]
      } else if (saveState === 'saving') {
        saveLine = [
          h('span', { key: 'dot', className: 'tbk-save-dot', 'aria-hidden': true }),
          h('span', { key: 'text', className: 'tbk-save-message' }, tr('save.saving')),
        ]
      } else if (saveState === 'error') {
        saveLine = [
          h('span', { key: 'dot', className: 'tbk-save-dot', 'aria-hidden': true }),
          h('span', { key: 'label', className: 'tbk-save-message' }, tr('save.error')),
          h('span', { key: 'message', className: 'tbk-save-message' }, saveError),
          h('button', { key: 'retry', type: 'button', className: 'tbk-retry-link', onClick: retrySave }, tr('save.retry')),
        ]
      } else if (saveState === 'saved') {
        saveLine = [
          h('span', { key: 'dot', className: 'tbk-save-dot', 'aria-hidden': true }),
          h('span', { key: 'text', className: 'tbk-save-message' }, tr('save.saved')),
        ]
      }

      const filterValues = [ALL, ...windows]
      const quickPreview = quickText.trim() ? tbkParseQuick(quickText, activeDate) : null
      const totalLabel = tr('summary.totalPrefix')
        ? tr('summary.totalPrefix') + ' ' + tasks.length + ' ' + tr('summary.totalSuffix')
        : tasks.length + ' ' + tr('summary.totalSuffix')

      return h('div', { ref: rootRef, className: 'tbk-root tbk-board', style: rootStyle },
        h('style', null, CSS),
        h('datalist', { id: 'tbk-window-options' },
          windows.map((name) => h('option', { key: name, value: name }))),
        h('div', { className: 'tbk-shell' },
          reminderNotice ? h('div', { className: 'tbk-reminder-bar', role: 'alert', 'aria-live': 'assertive' },
            h('span', { className: 'tbk-reminder-mark', 'aria-hidden': true }, '⏰'),
            h('div', { className: 'tbk-reminder-body' },
              h('div', { className: 'tbk-reminder-head' },
                (reminderNotice.time ? reminderNotice.time + ' · ' : '') + (reminderNotice.title || '到点提醒') +
                (reminderNotice.late ? ' · 迟到补发' : '')),
              reminderNotice.content ? h('div', { className: 'tbk-reminder-text' }, reminderNotice.content) : null,
              reminderNotice.delivery ? h('div', { className: 'tbk-reminder-delivery' },
                '负责会话：' + (reminderNotice.delivery.status === 'sent' ? '已送达' :
                  reminderNotice.delivery.status === 'failed' ? '送达失败' + (Number(reminderNotice.delivery.attempts) < 3 ? '，自动重试中' : '，已重试 3 次') :
                  reminderNotice.delivery.status === 'queued' ? '已排队' :
                  reminderNotice.delivery.status === 'local' ? '只在本机提醒（未指定负责会话）' : '正在送达') +
                (Number(reminderNotice.delivery.attempts) > 0 ? '（第 ' + reminderNotice.delivery.attempts + ' 次）' : '') +
                (reminderNotice.delivery.error ? ' · ' + reminderNotice.delivery.error : '')) : null,
              reminderNotice.taskId ? h('div', { className: 'tbk-reminder-actions' },
                h('button', { type: 'button', className: 'tbk-snooze-btn', onClick: () => { void snoozeNotice(10) } }, '稍后 10 分钟'),
                h('button', { type: 'button', className: 'tbk-snooze-btn', onClick: () => { void snoozeNotice(60) } }, '1 小时后'),
                h('button', { type: 'button', className: 'tbk-snooze-btn', onClick: () => {
                  const now = new Date()
                  const morning = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 8, 0, 0, 0)
                  void snoozeNotice(Math.max(1, Math.round((morning.getTime() - now.getTime()) / 60000)))
                } }, '明早 8 点')) : null),
            h('button', {
              type: 'button', className: 'tbk-reminder-close', title: '知道了，先收起', 'aria-label': '知道了，收起提醒',
              onClick: dismissReminder,
            }, '×')) : null,
          h('header', { className: 'tbk-hero' },
            h('div', { className: 'tbk-hero-top' },
              h('div', { className: 'tbk-title-block' },
                h('div', { className: 'tbk-date-line' },
                  h('input', {
                    type: 'text', className: 'tbk-date', value: dateDraft,
                    maxLength: 32, spellCheck: false, autoComplete: 'off', inputMode: 'numeric',
                    placeholder: '2026-12-19', 'aria-label': tr('date.label'),
                    title: tr('date.label') + '：YYYY-MM-DD',
                    'aria-invalid': dateDraft && !weekday ? 'true' : 'false',
                    onChange: (event) => setDateDraft(event.target.value),
                    onBlur: (event) => commitDateDraft(event.currentTarget.value),
                    onKeyDown: (event) => {
                      if (event.key === 'Enter') { event.preventDefault(); commitDateDraft(event.currentTarget.value) }
                      if (event.key === 'Escape') { setDateDraft(activeDate); event.currentTarget.blur() }
                    },
                  }),
                  h('span', { className: 'tbk-weekday' }, weekday ? tr(weekday) : tr('weekday.pending')),
                  h('button', {
                    type: 'button', className: 'tbk-cal-toggle',
                    'aria-expanded': calendarOpen ? 'true' : 'false',
                    'aria-controls': 'tbk-calendar',
                    title: tr('calendar.toggleTitle'),
                    onClick: () => {
                      setCalendarOpen((open) => {
                        const next = !open
                        if (next) {
                          const start = validDate(activeDate) || new Date()
                          setCalendarMonth({ year: start.getFullYear(), month: start.getMonth() + 1 })
                        }
                        return next
                      })
                    },
                  },
                  h(CalendarGlyph, { size: '1.05em' }),
                  h('span', null, tr('calendar.toggle')),
                  h('span', { className: 'tbk-cal-caret', 'aria-hidden': true }, calendarOpen ? '▴' : '▾')))),
              h('div', { className: 'tbk-zoom', role: 'group', 'aria-label': tr('zoom.group') },
                h('button', {
                  type: 'button', className: 'tbk-zoom-btn', disabled: scale <= MIN_SCALE + 0.001,
                  'aria-label': tr('zoom.out'), title: tr('zoom.out'),
                  onClick: () => changeScale(-1),
                }, 'A−'),
                h('button', {
                  type: 'button', className: 'tbk-zoom-btn tbk-zoom-level',
                  'aria-label': tr('zoom.reset'), title: tr('zoom.reset'),
                  onClick: () => changeScale('reset'),
                }, Math.round(scale * 100) + '%'),
                h('button', {
                  type: 'button', className: 'tbk-zoom-btn', disabled: scale >= MAX_SCALE - 0.001,
                  'aria-label': tr('zoom.in'), title: tr('zoom.in'),
                  onClick: () => changeScale(1),
                }, 'A+'))),
            h('div', { className: 'tbk-hero-bottom' },
              h('div', { className: 'tbk-hero-meta' },
                h('span', { className: 'tbk-total-chip' }, totalLabel),
                h('button', {
                  type: 'button', className: 'tbk-popbtn',
                  disabled: props.popBusy === true,
                  title: tr('window.popOutTitle'),
                  onClick: () => { if (typeof props.onPopOut === 'function') props.onPopOut() },
                },
                props.popBusy ? tr('window.popOpening') : '⤢ ' + tr('window.popOut'))),
                h('button', {
                  type: 'button', className: 'tbk-popbtn tbk-reminder-toggle' + (reminderEnabled ? ' is-on' : ''),
                  'aria-pressed': reminderEnabled ? 'true' : 'false',
                  title: reminderEnabled ? '到点提醒已开启，点一下关闭' : '到点提醒已关闭，点一下打开',
                  onClick: () => { void toggleReminders() },
                }, reminderEnabled ? '🔔 提醒开' : '🔕 提醒关'),
                h('button', {
                  type: 'button', className: 'tbk-popbtn tbk-settings-toggle' + (settingsOpen ? ' is-open' : ''),
                  'aria-expanded': settingsOpen ? 'true' : 'false', 'aria-controls': 'tbk-settings-panel',
                  title: '设置、使用说明和功能介绍',
                  onClick: () => setSettingsOpen((open) => !open),
                }, settingsOpen ? '⚙ 收起设置' : '⚙ 设置'),
              h('button', { type: 'button', className: 'tbk-add tbk-quick-toggle', onClick: () => setQuickOpen((open) => !open) }, quickOpen ? '收起快速记' : '⚡ 快速记'),
              h('button', { type: 'button', className: 'tbk-add', onClick: () => addTask() }, '＋ ' + tr('add')),
              h('button', {
                type: 'button', className: 'tbk-add tbk-add--big', title: '新建一个能挂子任务的大任务',
                onClick: addBigTask,
              }, '＋ 大任务'))),
          calendarOpen && calendarMonth ? (() => {
            const cells = calendarCells(calendarMonth.year, calendarMonth.month)
            const today = todayKey()
            return h('section', {
              className: 'tbk-calendar', id: 'tbk-calendar',
              'aria-labelledby': 'tbk-cal-title',
            },
              h('div', { className: 'tbk-cal-head' },
                h('h2', { className: 'tbk-cal-month', id: 'tbk-cal-title' },
                  tr('calendar.month').replace('{year}', calendarMonth.year).replace('{month}', calendarMonth.month)),
                h('div', { className: 'tbk-cal-nav' },
                  h('button', {
                    type: 'button', className: 'tbk-cal-btn', 'aria-label': tr('calendar.prev'),
                    title: tr('calendar.prev'),
                    onClick: () => setCalendarMonth((month) => shiftCalendarMonth(month, -1)),
                  }, '‹'),
                  h('button', {
                    type: 'button', className: 'tbk-cal-btn tbk-cal-btn--today',
                    title: tr('calendar.todayTitle'),
                    onClick: () => {
                      const date = new Date()
                      const key = todayKey()
                      setCalendarMonth({ year: date.getFullYear(), month: date.getMonth() + 1 })
                      if (key === activeDate) setCalendarOpen(false)
                      else switchDate(key)
                    },
                  }, tr('calendar.today')),
                  h('button', {
                    type: 'button', className: 'tbk-cal-btn', 'aria-label': tr('calendar.next'),
                    title: tr('calendar.next'),
                    onClick: () => setCalendarMonth((month) => shiftCalendarMonth(month, 1)),
                  }, '›'))),
              h('table', { className: 'tbk-cal-grid', role: 'grid' },
                h('thead', null, h('tr', null, [0, 1, 2, 3, 4, 5, 6].map((index) => h('th', {
                  key: index, scope: 'col', abbr: tr('calendar.weekday.' + index),
                }, tr('calendar.weekday.' + index))))),
                h('tbody', null, Array.from({ length: cells.length / 7 }, (_, week) => h('tr', { key: week },
                  cells.slice(week * 7, week * 7 + 7).map((cell) => {
                    const count = planner.days[cell.key] ? planner.days[cell.key].tasks.length : 0
                    const selected = cell.key === activeDate
                    const isToday = cell.key === today
                    const label = cell.key + ' ' + tr('weekday.' + cell.weekday) + '，' +
                      (count > 0 ? tr('calendar.hasTasks').replace('{count}', count) : tr('calendar.noTasks')) + '，' +
                      tr('calendar.pick')
                    return h('td', { key: cell.key },
                      h('button', {
                        type: 'button',
                        className: 'tbk-cal-day' + (cell.inMonth ? '' : ' tbk-cal-day--muted') +
                          (isToday ? ' is-today' : '') + (selected ? ' is-selected' : ''),
                        'data-date': cell.key,
                        'aria-label': label,
                        'aria-pressed': selected ? 'true' : 'false',
                        'aria-current': isToday ? 'date' : undefined,
                        title: label,
                        onClick: () => switchDate(cell.key),
                      },
                      h('span', { className: 'tbk-cal-num' }, cell.day),
                      count > 0 ? h('span', { className: 'tbk-cal-dot', 'aria-hidden': true }) : null)
                    )
                  })))))
              ,
              h('div', { className: 'tbk-cal-foot' },
                h('span', { className: 'tbk-cal-legend-dot', 'aria-hidden': true }),
                h('span', null, tr('calendar.hint'))))
          })() : null,
          quickOpen ? h('section', { className: 'tbk-quick-card', 'aria-label': '快速记一条任务' },
            h('div', { className: 'tbk-quick-head' },
              h('strong', null, '⚡ 快速记一句'),
              h('span', null, '日期、时间、权重、重复写在一起；确认后才添加')),
            h('div', { className: 'tbk-template-row' }, QUICK_TEMPLATES.map((tpl) => h('button', {
              key: tpl.key, type: 'button', className: 'tbk-template-chip',
              onClick: () => { setQuickText(tpl.text); setQuickError('') },
            }, tpl.label))),
            h('input', {
              type: 'text', className: 'tbk-input tbk-quick-input', value: quickText,
              placeholder: '例如：明天 10:00 写周报 权重3 每天',
              'aria-label': '自然语言快速记任务',
              onChange: (event) => { setQuickText(event.target.value); setQuickError('') },
              onKeyDown: (event) => { if (event.key === 'Enter') { event.preventDefault(); addQuickTask() } },
            }),
            quickError ? h('div', { className: 'tbk-quick-error', role: 'alert' }, quickError) : null,
            quickPreview ? (quickPreview.ok
              ? h('div', { className: 'tbk-quick-preview' },
                  h('span', null, '识别结果：' + quickPreview.dateKey + (quickPreview.dateLabel ? '（' + quickPreview.dateLabel + '）' : '') + ' ' + quickPreview.time + ' · ' + quickPreview.title + ' · ' + weightLabel(quickPreview.weight) + ' · ' + tbkRepeatLabel(quickPreview)),
                  h('button', { type: 'button', className: 'tbk-add tbk-quick-confirm', onClick: addQuickTask }, '确认添加'),
                  h('button', { type: 'button', className: 'tbk-retry-link', onClick: () => setQuickText('') }, '清空'))
              : h('div', { className: 'tbk-quick-preview' }, quickPreview.error)) : null) : null,
          h('div', {
            className: 'tbk-save-line tbk-save--' + saveState, role: 'status', 'aria-live': 'polite',
          }, saveLine),
          sessionNotice ? h('div', { className: 'tbk-session-note', role: 'status' },
            h('span', null, sessionNotice),
            h('button', {
              type: 'button', className: 'tbk-reminder-close', title: '知道了', 'aria-label': '知道了，收起这条消息',
              onClick: () => setSessionNotice(''),
            }, '×')) : null,
          undoDelete ? h('div', { className: 'tbk-session-note tbk-undo-bar', role: 'status' },
            h('span', null, '已删除「' + undoDelete.label + '」' + (undoDelete.tasks.length > 1 ? '及 ' + (undoDelete.tasks.length - 1) + ' 个子任务' : '')),
            h('button', { type: 'button', className: 'tbk-retry-link', onClick: undoLastDelete }, '撤销')) : null,
          sessionsMeta.error ? h('div', { className: 'tbk-session-warn', role: 'status' },
            h('span', null, '未读到会话列表：' + sessionsMeta.error + ' '),
            h('button', { type: 'button', className: 'tbk-retry-link', onClick: () => { void loadSessions() } }, '重试')) : null,
          settingsOpen ? h('section', {
            id: 'tbk-settings-panel', className: 'tbk-settings-panel', 'aria-label': '设置、使用说明和功能介绍',
          },
            h('div', { className: 'tbk-settings-head' },
              h('h2', { className: 'tbk-settings-title' }, '⚙ 设置与使用说明'),
              h('button', { type: 'button', className: 'tbk-settings-close', onClick: () => setSettingsOpen(false) }, '收起')),
            h('section', { className: 'tbk-settings-sec' },
              h('h3', null, '使用说明'),
              h('ol', { className: 'tbk-settings-list' },
                h('li', null, '点「＋ 新增任务」记一件事；卡片上直接改索引、时间、状态、任务名、权重、负责会话和进度，显示窗口在「详情」里。'),
                h('li', null, '点「⚡ 快速记」可以用一句自然语言记任务（日期、时间、权重、重复），也能用模板套一下；看清识别结果并点「确认添加」后才写入。任务卡上可选「每天 / 每周」重复和「⧉ 复制任务」；重复任务标为已完成时，自动在对应下一天/下一周生成副本。'),
                h('li', null, '点状态格在「已完成 / 未完成 / 任务进行中 / 任务有疑问」间移动；进行中超过设置分钟数会自动归到「任务有疑问」。'),
                h('li', null, '每件事可选权重：1级 简单做完就行、2级 需要认真做完、3级 需要持续跟进、4级 优先级较高·持续跟进、5级 最高优先级·持续跟进。'),
                h('li', null, '展开「详情 · 内容 / 进度 / 备注」可写内容、结果和两栏备注；点「🗑」再确认可删掉一条。'),
                h('li', null, '任务标为「已完成」时，如果设置里开着自动生成报告，就会写一份完成报告；关掉后可在详情里点「生成报告」，报告也能自己改。'),
                h('li', null, '「负责会话」选好后，到点或点卡片上的「⏰ 提醒」都会把提醒发给那个会话；没指定就只在任务栏弹提醒。'),
                h('li', null, '设置里的「免打扰时段」打开后，这段时间内到点的自动提醒先不响（不弹提醒条、不发系统通知，也不叫醒负责会话）；时段结束后会补发仍未完成的任务。手动点卡片上的「⏰ 提醒」不受免打扰限制。'),
                h('li', null, '每条任务单独计量：绑定负责会话后，只在它处于「任务进行中」的期间累计该会话新增的 token 与估算人民币；移出进行中时结算并冻结，再次开始就另起一段接着累加。未开始过的任务不算用量，不会再让同一个会话里的任务显示成同一个数。'),
                h('li', null, '大任务 / 子任务：点「＋ 大任务」建一个可收起展开的容器，在它卡片上点「＋ 子任务」往下面挂条目；大任务卡片会汇总下面所有子任务的进度与用量，子任务也能用「详情」里的「上级大任务」换位置。只支持一层。'),
                h('li', null, '「日历」按天切换；「弹到桌面」开独立小窗（只能开一个：已经开着时再点会叫回那一个，不重复开）；「A− / A+」缩放；「缩成球」收起。改动自动保存，两扇窗约 3 秒同步。'))),
            h('section', { className: 'tbk-settings-sec' },
              h('h3', null, '功能介绍'),
              h('ul', { className: 'tbk-settings-list' },
                h('li', null, '四种状态：已完成、未完成、任务进行中、任务有疑问；进行中超时自动转疑问。'),
                h('li', null, '到点提醒与手动提醒：弹出提醒条并响提示音；负责会话会真的收到一条任务提醒。可在设置里开「免打扰时段」让自动提醒在你休息时不响；自动提醒在真正送达前还会再核对一次任务，已完成或已改期的不会旧事重提。'),
                h('li', null, '会话选择：自动列出 DSH 会话，按侧栏工作区分组、隐藏已归档；可手动扫描，也可在看板里新建会话。'),
                h('li', null, '日历与按天记录：每天的任务各自保存，还可记下今天实际干了什么、花了多少钱。'),
                h('li', null, '每任务独立用量与花费：卡片上显示这条任务累计的 token 和按 DeepSeek 官方价估算的人民币；只计「任务进行中」期间负责会话的新增模型用量，停止后就结算冻结，进行中实时更新。悬停可看未缓存输入、缓存命中、输出等明细；预估不是账单。'),
                h('li', null, '大任务与子任务：大任务可以收起 / 展开，下面显示子任务；大任务自己的合计 = 自身 + 子任务用量相加，进度显示子任务完成情况。子任务可以改状态、改上级或删除；删大任务会连同子任务一起删。'),
                h('li', null, '任务内容可折叠，卡片只留关键项；DSH 浮层与独立桌面窗共用同一份数据；桌面任务栏是单实例，重复点不会多开，插件重载时会自动收起旧窗。'),
                h('li', null, '筛选与折叠：按权重或负责会话筛选，搜索标题、内容、备注、索引或负责会话；「已完成」超过 3 个大任务时默认折叠较早的，可展开全部。'))),
            h('section', { className: 'tbk-settings-sec' },
              h('h3', null, '设置'),
              h('div', { className: 'tbk-settings-row' },
                h('span', null, '🔔 到点提醒（到点弹提醒条并通知负责会话）'),
                h('button', {
                  type: 'button', className: 'tbk-popbtn tbk-reminder-toggle' + (reminderEnabled ? ' is-on' : ''),
                  'aria-pressed': reminderEnabled ? 'true' : 'false',
                  onClick: () => { void toggleReminders() },
                }, reminderEnabled ? '已开启' : '已关闭')),
              h('div', { className: 'tbk-settings-row' },
                h('span', null, '📝 完成时自动生成报告'),
                h('button', {
                  type: 'button', className: 'tbk-popbtn tbk-reminder-toggle' + (autoReport ? ' is-on' : ''),
                  'aria-pressed': autoReport ? 'true' : 'false', disabled: settingBusy === 'autoReport',
                  onClick: () => {
                    void updateSettingFlag('autoReport', !autoReport, autoReport ? '已关闭：完成后不自动生成报告' : '已开启：完成后会自动生成报告')
                  },
                }, settingBusy === 'autoReport' ? '保存中…' : (autoReport ? '已开启' : '已关闭'))),
              h('div', { className: 'tbk-settings-row' },
                h('span', null, '🚀 自启动（DSH 启动后自动弹出桌面小窗）'),
                h('button', {
                  type: 'button', className: 'tbk-popbtn tbk-reminder-toggle' + (autoStart ? ' is-on' : ''),
                  'aria-pressed': autoStart ? 'true' : 'false', disabled: settingBusy === 'autoStart',
                  onClick: () => {
                    void updateSettingFlag('autoStart', !autoStart, autoStart ? '已关闭自启动：以后 DSH 启动不再自动弹窗' : '已开启自启动：下次 DSH 启动后会自动弹出桌面小窗')
                  },
                }, settingBusy === 'autoStart' ? '保存中…' : (autoStart ? '已开启' : '已关闭'))),
              h('div', { className: 'tbk-settings-row' },
                h('span', null, '🌙 免打扰时段（这段时间里的自动提醒先不响，结束后补上）' + (quietEnabled ? ' · 当前时段 ' + quietStart + ' → ' + quietEnd : '')),
                h('button', {
                  type: 'button', className: 'tbk-popbtn tbk-reminder-toggle' + (quietEnabled ? ' is-on' : ''),
                  'aria-pressed': quietEnabled ? 'true' : 'false', disabled: settingBusy === 'quietEnabled',
                  onClick: () => {
                    void updateSettingFlag('quietEnabled', !quietEnabled, quietEnabled ? '已关闭免打扰时段' : '已开启免打扰时段：这段时间里的自动提醒先不响，结束后补上')
                  },
                }, settingBusy === 'quietEnabled' ? '保存中…' : (quietEnabled ? '已开启' : '已关闭'))),
              h('div', { className: 'tbk-settings-row' },
                h('label', null, '免打扰起止时间（跨午夜也行，例如 23:00 → 07:00）'),
                h('span', { className: 'tbk-settings-inline' },
                  h('input', {
                    id: 'tbk-quiet-start', type: 'time', className: 'tbk-time-input', 'aria-label': '免打扰开始时间',
                    value: quietDraftStart, onChange: (event) => setQuietDraftStart(event.target.value),
                  }),
                  h('span', null, '→'),
                  h('input', {
                    id: 'tbk-quiet-end', type: 'time', className: 'tbk-time-input', 'aria-label': '免打扰结束时间',
                    value: quietDraftEnd, onChange: (event) => setQuietDraftEnd(event.target.value),
                  }),
                  h('button', {
                    type: 'button', className: 'tbk-doing-save', disabled: quietSaving,
                    onClick: () => { void saveQuietHours() },
                  }, quietSaving ? '保存中…' : '保存时段'))),
              quietError ? h('div', { className: 'tbk-doing-error', role: 'alert' }, quietError) : null,
              h('div', { className: 'tbk-settings-row' },
                h('label', { htmlFor: 'tbk-settings-doing' }, '进行中超过多少分钟自动转「任务有疑问」'),
                h('span', { className: 'tbk-settings-inline' },
                  h('input', {
                    id: 'tbk-settings-doing', className: 'tbk-doing-input', type: 'number', min: 1, max: 1440,
                    'aria-label': '进行中超时分钟数', value: doingDraft,
                    onChange: (event) => setDoingDraft(event.target.value),
                    onKeyDown: (event) => { if (event.key === 'Enter') { void saveDoingMinutes() } },
                  }),
                  h('span', null, '分钟'),
                  h('button', {
                    type: 'button', className: 'tbk-doing-save', disabled: doingSaving,
                    onClick: () => { void saveDoingMinutes() },
                  }, doingSaving ? '保存中…' : '保存'))),
              doingError ? h('div', { className: 'tbk-doing-error', role: 'alert' }, doingError) : null,
              h('p', { className: 'tbk-settings-hint' }, '设置保存在本机，两扇窗自动同步。'))) : null,
          h('details', {
            className: 'tbk-day tbk-day--collapsible', open: dayOpen,
            onToggle: (event) => setDayOpen(Boolean(event.currentTarget.open)),
          },
            h('summary', { className: 'tbk-day-summary' },
              h('span', { className: 'tbk-section-title', id: 'tbk-day-title' },
                h('span', { className: 'tbk-title-mark', 'aria-hidden': true }),
                tr('daily.title')),
              h('span', { className: 'tbk-section-hint' },
                board.day.actual || board.day.spent ? '已填写 · 点开修改' : '手填 · 点开记录')),
            h('div', { className: 'tbk-day-fields' },
              h('label', { className: 'tbk-field' },
                h('span', { className: 'tbk-label' }, tr('daily.actual')),
                h('textarea', {
                  className: 'tbk-textarea', rows: 2, value: board.day.actual || '',
                  placeholder: tr('daily.actualPlaceholder'),
                  onChange: (event) => updateDay('actual', event.target.value),
                })),
              h('label', { className: 'tbk-field' },
                h('span', { className: 'tbk-label' }, tr('daily.spent')),
                h('input', {
                  type: 'text', className: 'tbk-input', value: board.day.spent || '',
                  placeholder: tr('daily.spentPlaceholder'),
                  onChange: (event) => updateDay('spent', event.target.value),
                })))),
          h('div', {
            className: 'tbk-tabs', role: 'tablist', 'aria-label': tr('tabs.label'),
          }, GROUPS.map((group) => {
            const selected = active.key === group.key
            return h('button', {
              key: group.key, id: 'tbk-tab-' + group.key, type: 'button', role: 'tab',
              className: 'tbk-tab tbk-tab--' + group.key,
              'aria-selected': selected ? 'true' : 'false',
              'aria-controls': 'tbk-group-panel',
              tabIndex: selected ? 0 : -1,
              title: tr('group.' + group.key) + ' · ' + counts[group.key],
              onClick: () => setActiveGroup(group.key),
              onKeyDown: (event) => {
                const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End']
                if (!keys.includes(event.key)) return
                event.preventDefault()
                const index = GROUPS.findIndex((item) => item.key === group.key)
                let nextIndex = index
                if (event.key === 'ArrowRight') nextIndex = (index + 1) % GROUPS.length
                if (event.key === 'ArrowLeft') nextIndex = (index + GROUPS.length - 1) % GROUPS.length
                if (event.key === 'Home') nextIndex = 0
                if (event.key === 'End') nextIndex = GROUPS.length - 1
                const next = GROUPS[nextIndex]
                setActiveGroup(next.key)
                const root = rootRef.current
                const doc = root && root.ownerDocument ? root.ownerDocument : (typeof document !== 'undefined' ? document : null)
                if (doc) {
                  const node = doc.getElementById('tbk-tab-' + next.key)
                  if (node && typeof node.focus === 'function') node.focus()
                }
              },
            },
            h('span', { className: 'tbk-tab-label' }, tr('group.' + group.key)),
            h('span', { className: 'tbk-tab-count' }, String(counts[group.key])))
          })),
          h('div', { className: 'tbk-filter' },
            h('div', { className: 'tbk-filter-head' },
              h('span', { className: 'tbk-filter-label' }, tr('filter.label')),
              h('span', { className: 'tbk-filter-hint' }, tr('filter.hint'))),
            h('div', { className: 'tbk-chips', role: 'group', 'aria-label': tr('filter.label') },
              filterValues.map((value) => {
                const label = value === ALL ? tr('filter.all') : value
                const count = value === ALL ? tasks.length : tasks.filter((task) => windowOf(task) === value).length
                return h('button', {
                  key: value, type: 'button', className: 'tbk-chip', 'aria-pressed': filter === value,
                  title: value === ALL ? tr('filter.all') : (tr('filter.label') + '：' + value),
                  onClick: () => setFilter(value),
                }, h('span', null, label), h('span', { className: 'tbk-chip-count' }, String(count)))
              })),
            h('input', {
              type: 'search', className: 'tbk-input tbk-search', value: searchText,
              placeholder: '搜索标题、内容、备注或索引…', 'aria-label': '搜索任务',
              onChange: (event) => setSearchText(event.target.value),
            }),
            h('div', { className: 'tbk-filter-selects' },
              h('select', {
                className: 'tbk-input tbk-weight-filter', value: String(weightFilter), 'aria-label': '按权重筛选',
                onChange: (event) => setWeightFilter(Number(event.target.value)),
              }, h('option', { value: '0' }, '权重：全部'), WEIGHTS.map((item) => h('option', { key: item.value, value: String(item.value) }, item.label))),
              h('select', {
                className: 'tbk-input tbk-session-filter', value: sessionFilter, 'aria-label': '按负责会话筛选',
                onChange: (event) => setSessionFilter(event.target.value),
              },
              h('option', { value: '' }, '负责会话：全部'),
              sessionChoices.map((item) => h('option', { key: item.id, value: item.id }, item.label)),
              h('option', { value: '__none__' }, '负责会话：未指定'))),
            (weightFilter || sessionFilter || searchText) ? h('div', { className: 'tbk-filter-active' },
              '筛选中：' + visibleTasks.length + ' / ' + tasks.length + ' 条',
              h('button', { type: 'button', className: 'tbk-retry-link', onClick: () => { setWeightFilter(0); setSessionFilter(''); setSearchText('') } }, '清除筛选')) : null),
          (tasks.length === 0 && active.key !== 'doing')
            ? h('div', { className: 'tbk-empty-state' },
                h(TaskGlyph, { size: '2.1em', className: 'tbk-brand-icon' }),
                h('span', null, tr('empty.none')))
            : ((visibleTasks.length === 0 && active.key !== 'doing')
                ? h('div', { className: 'tbk-empty-state' }, h('span', null, tr('empty.filtered')))
                : h('section', {
                    className: 'tbk-tab-panel', id: 'tbk-group-panel', role: 'tabpanel',
                    'aria-labelledby': 'tbk-tab-' + active.key, tabIndex: -1,
                    'data-group': active.key,
                  },
                    h('div', { className: 'tbk-group-head' },
                      h('span', { className: 'tbk-group-dot tbk-tone-' + active.tone, 'aria-hidden': true }),
                      h('h2', { className: 'tbk-group-title' }, tr('group.' + active.key)),
                      h('span', { className: 'tbk-group-count' }, String(counts[active.key])),
                      h('span', { className: 'tbk-group-rule', 'aria-hidden': true })),
                    active.key === 'doing' ? h('div', { className: 'tbk-doing-box' },
                      h('label', { className: 'tbk-doing-label', htmlFor: 'tbk-doing-minutes' }, tr('doing.rulePrefix')),
                      h('input', {
                        id: 'tbk-doing-minutes', type: 'number', className: 'tbk-doing-input',
                        min: 1, max: 1440, step: 1, inputMode: 'numeric', value: doingDraft,
                        'aria-label': tr('doing.ruleLabel'),
                        onChange: (event) => { setDoingDraft(event.target.value); if (doingError) setDoingError('') },
                        onKeyDown: (event) => { if (event.key === 'Enter') { event.preventDefault(); void saveDoingMinutes() } },
                      }),
                      h('label', { className: 'tbk-doing-label', htmlFor: 'tbk-doing-minutes' }, tr('doing.ruleSuffix')),
                      h('button', {
                        type: 'button', className: 'tbk-doing-save', disabled: doingSaving,
                        onClick: () => { void saveDoingMinutes() },
                      }, doingSaving ? tr('doing.saving') : tr('doing.save')),
                      doingError ? h('div', { className: 'tbk-doing-error', role: 'alert' }, doingError) : null
                    ) : null,
                    counts[active.key] === 0
                      ? h('div', { className: 'tbk-group-empty' },
                          visibleTasks.length === 0 && tasks.length > 0 ? tr('empty.filtered') : tr('group.empty'))
                      : [...shownTasks.map((rootTask) => {
                          const renderNode = (task, mode) => {
                            const kids = childrenByParent.get(task.id) || NO_CHILDREN
                            const shownKids = task.collapsed
                              ? NO_CHILDREN
                              : (mode === 'full' ? kids : kids.filter((child) => hasStatusDeep(child, active.key)))
                            const card = h(TaskCard, {
                              key: task.id, task, dateKey: activeDate, tr, onUpdate: updateTask, onRemove: removeTask,
                              confirming: pendingDeleteId === task.id, onAskRemove: askRemove, onCopy: copyTask,
                              onCancelRemove: () => setPendingDeleteId(null),
                              sessions, sessionBusy: sessionBusy === task.id,
                              onCreateSession: (selected) => { void createSessionFor(selected) },
                              sessionSections, scanning: Boolean(sessionsMeta.loading),
                              onScanSessions: () => { void loadSessions(true) },
                              onRemind: (item) => { void remindNow(item) },
                              reminding: remindingId === task.id,
                              usage, children: kids, allTasks: visibleTasks, onAddSubtask: addSubtask,
                              sessionFavorites, sessionRecents,
                              onToggleSessionFavorite: toggleSessionFavorite, onRememberSession: rememberSession,
                            })
                            if (!shownKids.length) return card
                            return h('div', { key: 'branch-' + task.id, className: 'tbk-branch' },
                              card,
                              task.collapsed ? null : h('div', {
                                className: 'tbk-subtasks', role: 'group',
                                'aria-label': '「' + ((task.title || '').trim() || tr('task.unnamed')) + '」的子任务',
                                'data-parent-task': task.id,
                              }, shownKids.map((child) => renderNode(child, mode === 'full' ? 'full' : (statusOf(child) === active.key ? 'full' : 'filter')))))
                          }
                          return renderNode(rootTask, statusOf(rootTask) === active.key ? 'full' : 'filter')
                        }), active.key === 'done' && activeTasks.length > 3
                          ? h('div', { key: 'tbk-done-fold', className: 'tbk-fold-bar' },
                              h('button', { type: 'button', className: 'tbk-retry-link', onClick: () => setCompletedExpanded((value) => !value) },
                                foldedCompleted ? '展开全部 ' + activeTasks.length + ' 个已完成的大任务' : '收起较早的已完成任务'))
                          : null]))))
    }

    // Build a small, self-contained host document for the desktop window.
    // The board's own <style> travels with it through the portal; here we only
    // copy the resolved theme variables and give the page an opaque backdrop
    // (there is no chat surface behind a desktop window to frost).
    function preparePipDocument(pip, title) {
      const doc = pip.document
      doc.title = title
      const mainHtml = document.documentElement
      const mainBody = document.body
      const htmlComputed = getComputedStyle(mainHtml)
      const bodyComputed = mainBody ? getComputedStyle(mainBody) : htmlComputed
      const rootStyle = doc.documentElement.style
      const names = new Set()
      for (const computed of [htmlComputed, bodyComputed]) {
        for (let i = 0; i < computed.length; i++) {
          const name = computed[i]
          if (name && name.indexOf('--') === 0) names.add(name)
        }
      }
      for (const name of names) {
        let value = htmlComputed.getPropertyValue(name).trim()
        if (!value) value = bodyComputed.getPropertyValue(name).trim()
        if (value) rootStyle.setProperty(name, value)
      }
      const colorScheme = htmlComputed.colorScheme || ''
      rootStyle.colorScheme = colorScheme
      let pageBackground = htmlComputed.getPropertyValue('--tl-native-page').trim() ||
        htmlComputed.getPropertyValue('--dsw-alias-bg-base').trim()
      if (!pageBackground || pageBackground === 'transparent' ||
          /^rgba?\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0(?:\.0+)?\s*\)$/i.test(pageBackground)) {
        pageBackground = colorScheme.indexOf('dark') !== -1 && colorScheme.indexOf('light') === -1 ? '#081221' : '#eef4fc'
      }
      rootStyle.setProperty('--tbk-pip-page-bg', pageBackground)
      const panel = document.querySelector('.tbk-float')
      const panelComputed = panel ? getComputedStyle(panel) : bodyComputed
      const fontFamily = (panelComputed.fontFamily || bodyComputed.fontFamily || 'system-ui, sans-serif').replace(/[;}]/g, '')
      const baseStyle = doc.createElement('style')
      baseStyle.id = 'tbk-pip-base-style'
      baseStyle.textContent = 'html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:var(--tbk-pip-page-bg,#081221);}' +
        'body{font-family:' + fontFamily + ';color:var(--dsw-alias-label-primary,#eaf3ff);}' +
        '#tbk-pip-root{width:100%;height:100%;overflow:hidden;}'
      doc.head.appendChild(baseStyle)
      const host = doc.createElement('div')
      host.id = 'tbk-pip-root'
      doc.body.appendChild(host)
      return host
    }

    function TaskBoardOverlay(props) {
      const tr = (key) => t(props && props.t, key)
      const [layout, setLayout] = useState(() => readStoredLayout(viewportSize()))
      const dragRef = useRef(null)
      const suppressBallClickRef = useRef(false)
      const ballResetRef = useRef(null)
      const dragWindowCleanupRef = useRef(null)
      const [pipBusy, setPipBusy] = useState(false)
      const [pipNotice, setPipNotice] = useState('')
      const aliveRef = useRef(true)

      useEffect(() => { storeLayout(layout) }, [layout])

      useEffect(() => {
        if (!pipNotice) return undefined
        const timer = setTimeout(() => { if (aliveRef.current) setPipNotice('') }, 5000)
        return () => clearTimeout(timer)
      }, [pipNotice])

      useEffect(() => {
        const onResize = () => {
          stopWindowDragTracking()
          dragRef.current = null
          setLayout((current) => normalizeLayout(current, viewportSize()))
        }
        window.addEventListener('resize', onResize)
        return () => {
          window.removeEventListener('resize', onResize)
          stopWindowDragTracking()
          if (ballResetRef.current !== null) {
            clearTimeout(ballResetRef.current)
            ballResetRef.current = null
          }
        }
      }, [])

      useEffect(() => {
        const onShow = () => showTaskboard()
        window.addEventListener('tbk:show', onShow)
        return () => window.removeEventListener('tbk:show', onShow)
      }, [])

      useEffect(() => {
        aliveRef.current = true
        return () => { aliveRef.current = false }
      }, [])

      function stopWindowDragTracking() {
        if (dragWindowCleanupRef.current) {
          dragWindowCleanupRef.current()
          dragWindowCleanupRef.current = null
        }
      }

      function beginWindowDragTracking() {
        stopWindowDragTracking()
        const onMove = (event) => onPointerMove(event)
        const onEnd = (event) => {
          stopWindowDragTracking()
          onPointerUp(event)
        }
        const onCancel = (event) => {
          stopWindowDragTracking()
          onPointerCancel(event)
        }
        window.addEventListener('pointermove', onMove, true)
        window.addEventListener('pointerup', onEnd, true)
        window.addEventListener('pointercancel', onCancel, true)
        dragWindowCleanupRef.current = () => {
          window.removeEventListener('pointermove', onMove, true)
          window.removeEventListener('pointerup', onEnd, true)
          window.removeEventListener('pointercancel', onCancel, true)
        }
      }

      function startPanelDrag(kind, direction, event) {
        if (event.button !== undefined && event.button !== 0) return
        if (kind === 'move' && event.target && typeof event.target.closest === 'function' &&
            event.target.closest('button, a, input, select, textarea')) return
        event.preventDefault()
        dragRef.current = {
          kind, direction, pointerId: event.pointerId,
          startX: event.clientX, startY: event.clientY,
          startPanel: { ...layout.panel },
        }
        try { event.currentTarget.setPointerCapture(event.pointerId) } catch {}
        beginWindowDragTracking()
      }

      function startBallDrag(event) {
        if (event.button !== undefined && event.button !== 0) return
        suppressBallClickRef.current = false
        dragRef.current = {
          kind: 'ball', pointerId: event.pointerId,
          startX: event.clientX, startY: event.clientY,
          startBall: { ...layout.ball }, moved: false,
        }
        try { event.currentTarget.setPointerCapture(event.pointerId) } catch {}
        beginWindowDragTracking()
      }

      function onPointerMove(event) {
        const drag = dragRef.current
        if (!drag || drag.pointerId !== event.pointerId) return
        const dx = event.clientX - drag.startX
        const dy = event.clientY - drag.startY
        const viewport = viewportSize()
        if (drag.kind === 'move') {
          const panel = movePanel(drag.startPanel, dx, dy, viewport)
          setLayout((current) => current.mode === 'open' ? { ...current, panel } : current)
        } else if (drag.kind === 'resize') {
          const panel = resizePanel(drag.startPanel, drag.direction, dx, dy, viewport)
          setLayout((current) => current.mode === 'open' ? { ...current, panel } : current)
        } else if (drag.kind === 'ball') {
          if (!drag.moved && Math.sqrt(dx * dx + dy * dy) < 4) return
          drag.moved = true
          const ball = clampBall({ x: drag.startBall.x + dx, y: drag.startBall.y + dy }, viewport)
          setLayout((current) => ({ ...current, ball }))
        }
      }

      function onPointerUp(event) {
        const drag = dragRef.current
        if (!drag || drag.pointerId !== event.pointerId) return
        stopWindowDragTracking()
        dragRef.current = null
        if (drag.kind === 'ball' && drag.moved) {
          suppressBallClickRef.current = true
          if (ballResetRef.current !== null) clearTimeout(ballResetRef.current)
          ballResetRef.current = setTimeout(() => {
            suppressBallClickRef.current = false
            ballResetRef.current = null
          }, 0)
        }
      }

      function onPointerCancel(event) {
        const drag = dragRef.current
        if (!drag || drag.pointerId !== event.pointerId) return
        stopWindowDragTracking()
        dragRef.current = null
        if (drag.kind === 'ball') suppressBallClickRef.current = false
      }

      function collapsePanel() {
        suppressBallClickRef.current = false
        setLayout((current) => ({ ...current, mode: 'ball' }))
      }

      function expandFromBall() {
        if (suppressBallClickRef.current) {
          suppressBallClickRef.current = false
          return
        }
        setLayout((current) => ({ ...current, mode: 'open' }))
      }

      function showTaskboard() {
        setLayout((current) => current.mode === 'open' ? current : { ...current, mode: 'open' })
      }

      async function openDesktopWindow() {
        if (pipBusy) return
        setPipBusy(true)
        setPipNotice('')
        try {
          // Let edits still waiting in the in-page board reach the local store
          // before the new desktop window reads it.
          try { if (typeof activeBoardFlush === 'function') await activeBoardFlush() } catch {}
          const response = await fetch(POPOUT_API, {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
          })
          let result = null
          try { result = await response.json() } catch {}
          if (!response.ok || !result || result.ok !== true) {
            const why = (result && result.error) || ('HTTP ' + response.status)
            throw new Error(String(why).slice(0, 220))
          }
          if (aliveRef.current) setPipNotice(tr(result.reused === true ? 'window.popReused' : (result.windowed === false ? 'window.popFallback' : 'window.popOpened')))
        } catch (error) {
          if (aliveRef.current) {
            const reason = error && (error.message || error.name) ? String(error.message || error.name).slice(0, 160) : 'unknown'
            setPipNotice(tr('window.popError') + ' [' + reason + ']')
          }
        } finally {
          if (aliveRef.current) setPipBusy(false)
        }
      }

      const isOpen = layout.mode === 'open'
      const showInlinePanel = isOpen
      const panelStyle = {
        left: layout.panel.x + 'px', top: layout.panel.y + 'px',
        width: layout.panel.width + 'px', height: layout.panel.height + 'px',
        display: showInlinePanel ? 'flex' : 'none',
      }
      const dragEvents = {
        onPointerMove, onPointerUp,
        onPointerCancel,
      }

      const boardProps = {
        ...props,
        popBusy: pipBusy,
        onPopOut: openDesktopWindow,
      }

      return h(React.Fragment, null,
        h('style', { key: 'styles' }, CSS),
        h('div', {
          key: 'panel', className: 'tbk-float', style: panelStyle,
          'data-tbk-overlay': 'panel', ...dragEvents,
        },
        h('div', {
          className: 'tbk-dragbar', title: tr('window.dragHint'),
          onPointerDown: (event) => startPanelDrag('move', null, event),
        },
        h(TaskGlyph, { size: 18, className: 'tbk-dragbar-icon' }),
        h('span', { className: 'tbk-dragbar-title' }, tr('title')),
        h('button', {
          type: 'button', className: 'tbk-collapse',
          title: tr('window.collapseTitle'), 'aria-label': tr('window.collapseTitle'),
          onClick: collapsePanel,
        }, tr('window.collapse'))),
        RESIZE_DIRECTIONS.map((direction) => h('div', {
          key: direction, className: 'tbk-resize tbk-resize-' + direction,
          'data-resize': direction, 'aria-hidden': 'true',
          onPointerDown: (event) => startPanelDrag('resize', direction, event),
        })),
        showInlinePanel ? h(TaskBoard, boardProps) : null),
        layout.mode === 'ball'
          ? h('button', {
              key: 'ball', type: 'button', className: 'tbk-ball',
              style: { left: layout.ball.x + 'px', top: layout.ball.y + 'px' },
              title: tr('window.ballHint'), 'aria-label': tr('window.ballLabel'),
              'aria-expanded': 'false', 'data-tbk-overlay': 'ball',
              onPointerDown: startBallDrag, onClick: expandFromBall, ...dragEvents,
            }, h(TaskGlyph, { size: 25 }))
          : null,
        !isOpen
          ? h('button', {
              key: 'dock', type: 'button', className: 'tbk-entry-dock', 'data-tbk-entry': 'dock',
              title: tr('entry.dockTitle'), 'aria-label': tr('entry.dockTitle'),
              onClick: showTaskboard,
            }, h(TaskGlyph, { size: 15 }), h('span', { className: 'tbk-entry-dock-text' }, tr('entry.dock')))
          : null,
        pipNotice ? h('div', { key: 'pip-notice', className: 'tbk-pip-toast', role: 'alert' }, pipNotice) : null)
    }

    function TaskboardEntryChip(props) {
      const tr = (key) => t(props && props.t, key)
      return h(React.Fragment, null,
        h('style', null, ENTRY_CSS),
        h('button', {
          type: 'button', className: 'tbk-entry-chip', 'data-tbk-entry': 'chip',
          title: tr('entry.chipTitle'), 'aria-label': tr('entry.chipTitle'),
          onClick: () => { try { window.dispatchEvent(new CustomEvent('tbk:show')) } catch {} },
        }, h(TaskGlyph, { size: 14 }), h('span', null, tr('entry.chip'))))
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), PACKAGE + ':locale')
        ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay', id: PACKAGE + ':overlay', order: 60, locale: NS,
        }, TaskBoardOverlay)), PACKAGE + ':overlay')
        ctx.effect(() => ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
          name: 'conversation.session.header.actions', id: PACKAGE + ':entry', order: 21, locale: NS,
        }, TaskboardEntryChip)), PACKAGE + ':entry')
      },
    }
  },
})
