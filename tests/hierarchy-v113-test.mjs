import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tbk-hierarchy-v113-'))
process.env.DSH_HOME = temp
fs.mkdirSync(path.join(temp, 'today-taskboard'), { recursive: true })
fs.writeFileSync(path.join(temp, 'today-taskboard', 'board.json'), JSON.stringify({
  version: 2, activeDate: '2026-12-20',
  days: { '2026-12-20': { day: { actual: '', spent: '' }, tasks: [] } },
}))
const mod = await import(pathToFileURL(path.resolve(import.meta.dirname, '..', 'index.js')).href + '?h=' + Date.now())
const call = (args) => mod.executeTaskboardTool(args, { sessionId: 's-test' })
async function rejects(args, rx) {
  let failed = false
  try { await call(args) } catch (error) { failed = true; assert.match(String(error.message), rx) }
  assert.equal(failed, true, 'expected rejection for ' + JSON.stringify(args))
}
try {
  const big = (await call({ action: 'add', title: '大任务：物品栏优化', isBig: true, time: '10:00', weight: 4, responsibleSessionId: '' })).task
  assert.equal(big.isBig, true)
  assert.equal(big.parentId, '')
  const c1 = (await call({ action: 'add', title: '子任务一', parentId: big.id, time: '10:10', responsibleSessionId: '' })).task
  const c2 = (await call({ action: 'add', title: '子任务二', parentId: big.id, time: '10:20', responsibleSessionId: '' })).task
  assert.equal(c1.parentId, big.id)
  assert.equal(c1.isBig, false)
  assert.equal(c2.parentId, big.id)
  assert.equal(c1.index, 2)
  let list = await call({ action: 'list' })
  assert.equal(list.tasks.length, 3)
  assert.equal(list.counts.open, 3)
  assert.equal(list.rootCounts.open, 1)
  assert.equal(list.tasks[0].isBig, true)

  await rejects({ action: 'add', title: '孙任务', parentId: c1.id, responsibleSessionId: '' }, /一级大任务|不能挂到/)
  await rejects({ action: 'add', title: '错的大任务', isBig: true, parentId: big.id, responsibleSessionId: '' }, /大任务不能/)
  await rejects({ action: 'add', title: '找不到父', parentId: 'nope', responsibleSessionId: '' }, /找不到 parentId/)

  // collapse state survives sanitize + list
  let u = await call({ action: 'update', id: big.id, collapsed: true })
  assert.equal(u.task.collapsed, true)
  list = await call({ action: 'list' })
  assert.equal(list.tasks.find(t => t.id === big.id).collapsed, true)
  // adding another child expands the parent
  const c3 = (await call({ action: 'add', title: '子任务三', parentId: big.id, time: '10:30', responsibleSessionId: '' })).task
  list = await call({ action: 'list' })
  assert.equal(list.tasks.find(t => t.id === big.id).collapsed, false)

  // child complete keeps root bucket as open
  u = await call({ action: 'complete', id: c1.id, result: '子任务一做完，附上结果。' })
  assert.equal(u.task.status, 'done')
  list = await call({ action: 'list' })
  assert.equal(list.rootCounts.open, 1)
  assert.equal(list.rootCounts.done, 0)
  assert.equal(list.counts.done, 1)

  // can't turn a parent with children into leaf
  await rejects({ action: 'update', id: big.id, isBig: false }, /还有子任务/)
  // self parent and carrying an existing child
  await rejects({ action: 'update', id: big.id, parentId: big.id }, /不能把自己/)
  await rejects({ action: 'update', id: c2.id, parentId: c2.id }, /不能把自己/)
  await rejects({ action: 'update', id: c2.id, parentId: c3.id }, /只能把子任务挂到一级大任务/)
  await rejects({ action: 'update', id: c1.id, isBig: true }, /子任务不能直接改成大任务/)

  // parent marked done, then new open child reopens parent
  u = await call({ action: 'complete', id: big.id, result: '先整体归档。' })
  assert.equal(u.task.status, 'done')
  list = await call({ action: 'list' })
  assert.equal(list.rootCounts.done, 1)
  const c4 = (await call({ action: 'add', title: '后续子任务', parentId: big.id, responsibleSessionId: '' })).task
  assert.equal(c4.parentId, big.id)
  list = await call({ action: 'list' })
  assert.equal(list.tasks.find(t => t.id === big.id).status, 'open')
  assert.equal(list.tasks.find(t => t.id === big.id).doingSince, null)

  // detach child; it becomes a normal root; can then be promoted to a new big task
  u = await call({ action: 'update', id: c3.id, parentId: '' })
  assert.equal(u.task.parentId, '')
  list = await call({ action: 'list' })
  assert.equal(list.rootCounts.open, 2)
  u = await call({ action: 'update', id: c3.id, isBig: true })
  assert.equal(u.task.isBig, true)
  u = await call({ action: 'update', id: c2.id, parentId: c3.id })
  assert.equal(u.task.parentId, c3.id)
  list = await call({ action: 'list' })
  assert.equal(list.rootCounts.open, 2) // big 和 c3 都是根；c2 属于 c3

  // start/update status still works for child, independent progress
  u = await call({ action: 'start', id: c2.id })
  assert.equal(u.task.status, 'doing')
  assert.ok(u.task.doingSince > 0)
  u = await call({ action: 'update', id: c2.id, progress: 45, userNote: '负责的人写的备注' })
  assert.equal(u.task.progress, 45)
  assert.equal(u.task.userNote, '负责的人写的备注')

  // persisted board keeps relationships
  const board = JSON.parse(fs.readFileSync(path.join(temp, 'today-taskboard', 'board.json'), 'utf8'))
  const persisted = board.days[board.activeDate].tasks
  const pbig = persisted.find(t => t.id === big.id)
  assert.equal(pbig.isBig, true)
  assert.equal(pbig.collapsed, false)
  assert.equal(persisted.find(t => t.id === c2.id).parentId, c3.id)
  assert.equal(persisted.find(t => t.id === c4.id).parentId, big.id)
  console.log('HIERARCHY TEST PASSED: roots/counts:', JSON.stringify(list.rootCounts), 'total:', list.tasks.length)
} finally {
  try { fs.rmSync(temp, { recursive: true, force: true }) } catch {}
}
