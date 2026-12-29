import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const tempHome = mkdtempSync(path.join(os.tmpdir(), 'dsh-taskboard-tool-'))
process.env.DSH_HOME = tempHome
const mod = await import(new URL('../index.js', import.meta.url).href + '?t=' + Date.now())
const exec = { agent: { id: 'session-test-1' } }
try {
  const date = '2026-12-20'
  const before = await mod.executeTaskboardTool({ action: 'list', date }, exec)
  assert.equal(before.ok, true)
  assert.equal(before.tasks.length, 0)

  const added = await mod.executeTaskboardTool({
    action: 'add', date, title: '测试任务：验证 AI 工具', content: '按工具流程走一遍', time: '23:58', weight: 3,
  }, exec)
  assert.equal(added.ok, true)
  assert.equal(added.task.status, 'open')
  assert.equal(added.task.index, 1)
  assert.equal(added.task.weight, 3)
  assert.equal(added.task.responsibleSessionId, 'session-test-1')
  const id = added.task.id
  assert.ok(id)

  const started = await mod.executeTaskboardTool({ action: 'start', date, id }, exec)
  assert.equal(started.task.status, 'doing')
  assert.ok(started.task.doingSince > 0)

  const updated = await mod.executeTaskboardTool({ action: 'update', date, id, progress: 40, result: '正在测试', keanNote: '过程中的备注' }, exec)
  assert.equal(updated.task.progress, 40)
  assert.equal(updated.task.result, '正在测试')

  const noResult = await mod.executeTaskboardTool({ action: 'complete', date, id }, exec).catch((error) => error)
  assert.ok(noResult instanceof Error)
  assert.match(noResult.message, /result/)

  const completed = await mod.executeTaskboardTool({
    action: 'complete', date, id, result: '四步流程全部跑通', keanNote: 'add → start → update → complete 成功', progress: 100,
  }, exec)
  assert.equal(completed.task.status, 'done')
  assert.equal(completed.task.progress, 100)
  assert.equal(completed.task.doingSince, null)
  assert.match(completed.task.report, /完成报告/)
  assert.match(completed.task.report, /四步流程全部跑通/)
  assert.ok(completed.task.reportAt > 0)
  assert.equal(completed.counts.done, 1)

  const genericQuestion = await mod.executeTaskboardTool({ action: 'update', date, id, status: 'question' }, exec)
  assert.equal(genericQuestion.task.status, 'question')

  const resumed = await mod.executeTaskboardTool({ action: 'update', date, id, status: 'doing' }, exec)
  assert.equal(resumed.task.status, 'doing')
  const questionNoNote = await mod.executeTaskboardTool({ action: 'question', date, id }, exec).catch((error) => error)
  assert.ok(questionNoNote instanceof Error)
  assert.match(questionNoNote.message, /keanNote/)
  const questioned = await mod.executeTaskboardTool({ action: 'question', date, id, keanNote: '卡在外部授权，需要用户提供' }, exec)
  assert.equal(questioned.task.status, 'question')
  assert.equal(questioned.task.doingSince, null)

  const unassigned = await mod.executeTaskboardTool({
    action: 'add', date, title: '不指派的任务', responsibleSessionId: '',
  }, exec)
  assert.equal(unassigned.task.responsibleSessionId, '')
  assert.equal(unassigned.task.responsibleSession, '当前会话')
  assert.ok(unassigned.task.time)

  const listed = await mod.executeTaskboardTool({ action: 'list', date }, exec)
  assert.equal(listed.tasks.length, 2)
  assert.deepEqual(listed.counts, { done: 0, open: 1, doing: 0, question: 1 })

  const board = JSON.parse(readFileSync(path.join(tempHome, 'today-taskboard', 'board.json'), 'utf8'))
  assert.equal(board.activeDate, '2026-12-19')
  assert.equal(board.days[date].tasks.length, 2)
  assert.equal(board.days[date].tasks[0].result, '四步流程全部跑通')
  assert.ok(existsSync(path.join(tempHome, 'today-taskboard', 'usage-baselines.json')))
  console.log('ALL TOOL TESTS PASSED')
  console.log('sample report:\n' + completed.task.report)
} finally {
  try { rmSync(tempHome, { recursive: true, force: true }) } catch {}
}
