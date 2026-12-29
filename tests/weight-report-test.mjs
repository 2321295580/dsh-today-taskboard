import { sanitizeBoard, sanitizePlanner } from '../index.js'

let passed = 0
function check(name, condition) {
  if (!condition) throw new Error('FAIL ' + name)
  passed += 1
  console.log('PASS ' + name)
}
const board = sanitizeBoard({
  tasks: [
    { id: 'a', time: '09:00', title: 'A', weight: 5, report: '# 完成报告', reportAt: 1766100000000, progress: 100, status: 'done' },
    { id: 'b', time: '10:00', title: 'B', weight: 99 },
    { id: 'c', time: '11:00', title: 'C', weight: 0, reportAt: -3 },
    { id: 'd', time: '12:00', title: 'D', weight: '4', report: 'R'.repeat(30000), reportAt: '12.5' },
  ],
}, '2026-12-19')
check('weight 5 preserved', board.tasks[0].weight === 5)
check('report preserved', board.tasks[0].report === '# 完成报告')
check('reportAt preserved', board.tasks[0].reportAt === 1766100000000)
check('weight 99 falls back to 1', board.tasks[1].weight === 1)
check('weight 0 falls back to 1', board.tasks[2].weight === 1)
check('invalid reportAt becomes null', board.tasks[2].reportAt === null)
check('numeric weight string accepted', board.tasks[3].weight === 4)
check('report capped at 20000', board.tasks[3].report.length === 20000)
check('reportAt rounded', board.tasks[3].reportAt === 13)
const planner = sanitizePlanner({ activeDate: '2026-12-19', days: { '2026-12-19': board } })
check('planner keeps weight/report', planner.days['2026-12-19'].tasks[0].weight === 5 && planner.days['2026-12-19'].tasks[3].report.length === 20000)
console.log('ALL PASSED ' + passed)
