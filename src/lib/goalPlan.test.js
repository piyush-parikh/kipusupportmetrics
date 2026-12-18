// APT-157: tests for the goal timeline helpers — which goal is running, which
// is still to come, and what order they read in.
//
// The older date rules (runsOn / planGoalChange / overlaps) have their own
// checks in goalPlan.test.mjs. This file is .js so `npm test` picks it up.

import test from 'node:test'
import assert from 'node:assert/strict'
import { goalPhase, byStartDate, nextScheduledGoal } from './goalPlan.js'

const TODAY = '2026-12-18'

const goal = (over) => ({ id: 1, active: true, goal_value: 90, ...over })

test('a goal with no dates is running', () => {
  assert.equal(goalPhase(goal({}), TODAY), 'running')
})

test('a goal that started in the past and has not ended is running', () => {
  const g = goal({ effective_start_month: '2026-01-01', effective_end_month: null })
  assert.equal(goalPhase(g, TODAY), 'running')
})

test('a goal starting tomorrow is scheduled, not running', () => {
  const g = goal({ effective_start_month: '2026-12-19' })
  assert.equal(goalPhase(g, TODAY), 'scheduled')
})

test('a goal starting next year is scheduled', () => {
  const g = goal({ effective_start_month: '2027-01-01' })
  assert.equal(goalPhase(g, TODAY), 'scheduled')
})

test('a goal starting today is already running', () => {
  const g = goal({ effective_start_month: TODAY })
  assert.equal(goalPhase(g, TODAY), 'running')
})

test('a goal that ended yesterday is ended', () => {
  const g = goal({ effective_start_month: '2026-01-01', effective_end_month: '2026-12-17' })
  assert.equal(goalPhase(g, TODAY), 'ended')
})

test('a goal ending today is still running', () => {
  const g = goal({ effective_start_month: '2026-01-01', effective_end_month: TODAY })
  assert.equal(goalPhase(g, TODAY), 'running')
})

test('Active unticked beats every date', () => {
  assert.equal(goalPhase(goal({ active: false }), TODAY), 'off')
  assert.equal(goalPhase(goal({ active: false, effective_start_month: '2027-01-01' }), TODAY), 'off')
  assert.equal(goalPhase(goal({ active: false, effective_end_month: '2020-01-01' }), TODAY), 'off')
})

test('a bounded goal wholly in the future is scheduled', () => {
  const g = goal({ effective_start_month: '2027-03-01', effective_end_month: '2027-03-31' })
  assert.equal(goalPhase(g, TODAY), 'scheduled')
})

test('goals sort oldest first, blank start date first of all', () => {
  const list = [
    goal({ id: 3, effective_start_month: '2027-01-01' }),
    goal({ id: 1, effective_start_month: null }),
    goal({ id: 2, effective_start_month: '2026-06-01' }),
  ]
  assert.deepEqual([...list].sort(byStartDate).map((g) => g.id), [1, 2, 3])
})

test('two goals starting the same day keep a steady order', () => {
  const a = goal({ id: 'a', effective_start_month: '2026-06-01' })
  const b = goal({ id: 'b', effective_start_month: '2026-06-01' })
  assert.deepEqual([a, b].sort(byStartDate).map((g) => g.id), ['a', 'b'])
  assert.deepEqual([b, a].sort(byStartDate).map((g) => g.id), ['a', 'b'])
})

test('nextScheduledGoal finds the one due soonest', () => {
  const list = [
    goal({ id: 1, effective_start_month: '2026-01-01' }),          // running
    goal({ id: 2, effective_start_month: '2027-06-01' }),          // later
    goal({ id: 3, effective_start_month: '2027-01-01' }),          // next
  ]
  assert.equal(nextScheduledGoal(list, TODAY).id, 3)
})

test('nextScheduledGoal returns null when nothing is queued', () => {
  const list = [goal({ id: 1, effective_start_month: '2026-01-01' })]
  assert.equal(nextScheduledGoal(list, TODAY), null)
})

test('nextScheduledGoal ignores a future goal that is switched off', () => {
  const list = [goal({ id: 2, active: false, effective_start_month: '2027-01-01' })]
  assert.equal(nextScheduledGoal(list, TODAY), null)
})

test('nextScheduledGoal copes with an empty list', () => {
  assert.equal(nextScheduledGoal([], TODAY), null)
})

test('sorting does not modify the list it is given', () => {
  const list = [
    goal({ id: 2, effective_start_month: '2027-01-01' }),
    goal({ id: 1, effective_start_month: '2026-01-01' }),
  ]
  nextScheduledGoal(list, TODAY)
  assert.deepEqual(list.map((g) => g.id), [2, 1])
})
