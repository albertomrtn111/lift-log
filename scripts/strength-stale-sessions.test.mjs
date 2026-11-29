import test from 'node:test'
import assert from 'node:assert/strict'
import { dropStalePendingSessions, isStalePendingSession } from '../src/lib/training/strength-stale-sessions.js'

test('una pendiente de un programa archivado no se enseña', () => {
  assert.equal(isStalePendingSession({ is_completed: false }, 'archived'), true)
  assert.equal(isStalePendingSession({ is_completed: null }, 'archived'), true)
})

test('las hechas y las de programas activos sí se enseñan', () => {
  assert.equal(isStalePendingSession({ is_completed: true }, 'archived'), false)
  assert.equal(isStalePendingSession({ is_completed: false }, 'active'), false)
  assert.equal(isStalePendingSession({ is_completed: false }, undefined), false)
})

test('caso real: al cambiar de programa no quedan días duplicados ni extra', () => {
  const rows = [
    { id: 'nuevo-hecho', program_id: 'nuevo', is_completed: true },
    { id: 'viejo-pendiente', program_id: 'viejo', is_completed: false },
    { id: 'viejo-hecho', program_id: 'viejo', is_completed: true },
  ]
  const status = new Map([['nuevo', 'active'], ['viejo', 'archived']])
  assert.deepEqual(dropStalePendingSessions(rows, status).map((row) => row.id), ['nuevo-hecho', 'viejo-hecho'])
  assert.deepEqual(dropStalePendingSessions(rows, { nuevo: 'active', viejo: 'archived' }).map((row) => row.id), ['nuevo-hecho', 'viejo-hecho'])
})
