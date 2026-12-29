import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const host = await import(new URL('../index.js', import.meta.url).href)
const { createSeedBoard } = await import(new URL('../seed.js', import.meta.url).href)

// v1 seed is read as a one-day planner, without duplicating the seed to other dates.
const seed = createSeedBoard()
const p1 = host.sanitizePlanner(seed)
assert.equal(p1.version, 2)
assert.equal(p1.activeDate, seed.date)
assert.deepEqual(Object.keys(p1.days), [seed.date])
assert.equal(p1.days[seed.date].tasks.length, 11)
assert.equal(p1.days[seed.date].day.actual, seed.day.actual)

// Existing days are kept independent; a day with no tasks stays empty (never seeded).
const second = {
  version: 2,
  activeDate: '2026-12-20',
  days: {
    '2026-12-19': { ...seed, tasks: seed.tasks.slice(0, 2) },
    '2026-12-20': { date: '2026-12-20', day: { actual: '去了面馆', spent: '18 元' }, tasks: [] },
  },
}
const p2 = host.sanitizePlanner(second)
assert.equal(p2.activeDate, '2026-12-20')
assert.equal(p2.days['2026-12-19'].tasks.length, 2)
assert.equal(p2.days['2026-12-20'].tasks.length, 0)
assert.equal(p2.days['2026-12-20'].day.actual, '去了面馆')
assert.equal(p2.days['2026-12-20'].day.spent, '18 元')

// Invalid calendar keys are dropped; missing tasks under an existing day means an empty day.
const messy = host.sanitizePlanner({
  version: 2,
  activeDate: '2027-02-30',
  days: {
    '2026-13-01': { date: '2026-13-01', tasks: seed.tasks },
    '2026-02-30': { date: '2026-02-30', tasks: seed.tasks },
    '2026-12-21': { date: '1999-01-01', day: { spent: '5 元' } },
    bad: null,
  },
})
assert.deepEqual(Object.keys(messy.days), ['2026-12-21'])
assert.equal(messy.activeDate, '2026-12-21')
assert.equal(messy.days['2026-12-21'].date, '2026-12-21')
assert.equal(messy.days['2026-12-21'].tasks.length, 0)
assert.equal(messy.days['2026-12-21'].day.spent, '5 元')

// A chosen empty active date is created as an empty board.
const emptyActive = host.sanitizePlanner({
  version: 2, activeDate: '2026-12-25',
  days: { '2026-12-19': { date: '2026-12-19', tasks: seed.tasks.slice(0, 1) } },
})
assert.equal(emptyActive.activeDate, '2026-12-25')
assert.equal(emptyActive.days['2026-12-25'].tasks.length, 0)

// Nothing valid at all falls back to the seed day.
const empty = host.sanitizePlanner({ version: 2, activeDate: 'bad', days: {} })
assert.equal(empty.activeDate, seed.date)
assert.equal(empty.days[seed.date].tasks.length, 11)

// Board-level cleaning still bounds task count and keeps the active date key.
const big = host.sanitizePlanner({
  version: 2, activeDate: '2026-12-19',
  days: { '2026-12-19': { date: 'bogus', tasks: Array.from({ length: 520 }, (_, i) => ({ title: 't' + i })) } },
})
assert.equal(big.activeDate, '2026-12-19')
assert.equal(big.days['2026-12-19'].tasks.length, 500)
// The legacy standalone cleaner still falls back to the seed for a non-array (unchanged v1 behavior);
// planner cleaning guards existing days explicitly before it reaches this cleaner.
assert.equal(host.sanitizeBoard({ day: { spent: 5 }, tasks: 'nope' }).tasks.length, 11)

// Metadata locales must be valid JSON; client/host syntax is checked by node --check outside.
for (const locale of ['zh', 'en']) {
  const json = JSON.parse(readFileSync(root + '/locale/' + locale + '.json', 'utf8'))
  assert.equal(typeof json.meta.title, 'string')
}
console.log('planner host tests: 11 assertions passed')
