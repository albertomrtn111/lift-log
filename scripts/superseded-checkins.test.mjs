import assert from 'node:assert/strict'
import test from 'node:test'

import { isSupersededBy, supersededPendingFilter } from '../src/lib/reviews/superseded-checkins.js'

const schedule = '65d52390-f9eb-4d36-a76e-16bd2939c702'
const otherSchedule = '11111111-2222-4333-8444-555555555555'

test('el filtro coge las pendientes de la programación y las sueltas', () => {
  assert.equal(
    supersededPendingFilter(schedule),
    `review_schedule_id.in.(${schedule}),review_schedule_id.is.null`,
  )
})

test('el filtro añade las programaciones pausadas del atleta, sin repetir', () => {
  assert.equal(
    supersededPendingFilter(schedule, [otherSchedule, schedule]),
    `review_schedule_id.in.(${schedule},${otherSchedule}),review_schedule_id.is.null`,
  )
  assert.throws(() => supersededPendingFilter(schedule, ['no-es-un-id)']))
})

test('el filtro rechaza lo que no es un id de programación', () => {
  assert.throws(() => supersededPendingFilter(''))
  assert.throws(() => supersededPendingFilter(`${schedule},status.eq.reviewed`))
  assert.throws(() => supersededPendingFilter(/** @type {any} */ (null)))
})

test('una pendiente antigua sin programación queda sustituida (caso Daniel, julio)', () => {
  assert.equal(isSupersededBy({ status: 'pending', review_schedule_id: null }, schedule), true)
})

test('una pendiente de la misma programación queda sustituida', () => {
  assert.equal(isSupersededBy({ status: 'pending', review_schedule_id: schedule }, schedule), true)
})

test('una pendiente de otra programación activa del atleta no se toca', () => {
  assert.equal(isSupersededBy({ status: 'pending', review_schedule_id: otherSchedule }, schedule), false)
})

test('una pendiente de una programación pausada queda sustituida (cambio de plantilla)', () => {
  assert.equal(isSupersededBy({ status: 'pending', review_schedule_id: otherSchedule }, schedule, [otherSchedule]), true)
})

test('las respondidas o ya cerradas no se tocan', () => {
  assert.equal(isSupersededBy({ status: 'reviewed', review_schedule_id: null }, schedule), false)
  assert.equal(isSupersededBy({ status: 'archived', review_schedule_id: schedule }, schedule), false)
})
