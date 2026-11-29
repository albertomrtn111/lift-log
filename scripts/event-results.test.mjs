import { test } from 'node:test'
import assert from 'node:assert/strict'

const { parseResultTime, formatResultTime, formatResultPace, eventDistanceKm, eventWithResult } = await import('../src/lib/events/result.js')

test('parseResultTime lee marcas escritas a mano', () => {
    assert.equal(parseResultTime('3:28:15'), 12495)
    assert.equal(parseResultTime('42:30'), 2550)
    assert.equal(parseResultTime(' 59:59,4 '), 3599)
    assert.equal(parseResultTime('1h 05m 20s'), 3920)
    assert.equal(parseResultTime(`3h28'15"`), 12495)
    assert.equal(parseResultTime('45min'), 2700)
    assert.equal(parseResultTime('26:03:10'), 93790) // ultra de más de un día
    assert.equal(parseResultTime(''), null)
    assert.equal(parseResultTime(null), null)
    assert.equal(parseResultTime('3:75:00'), undefined)
    assert.equal(parseResultTime('42:60'), undefined)
    assert.equal(parseResultTime('sub 3'), undefined)
    assert.equal(parseResultTime('0:00'), undefined)
    assert.equal(parseResultTime('1.5:30'), undefined)
    assert.equal(parseResultTime('200:00:00'), undefined)
})

test('formatResultTime y el ritmo', () => {
    assert.equal(formatResultTime(12495), '3:28:15')
    assert.equal(formatResultTime(2550), '42:30')
    assert.equal(formatResultTime(null), null)
    assert.equal(formatResultPace(2550, 10), '4:15 /km')
    assert.equal(formatResultPace(2550, null), null)
})

test('eventDistanceKm solo usa distancias escritas', () => {
    assert.equal(eventDistanceKm({ title: '10K Ciudad de México' }), 10)
    assert.equal(eventDistanceKm({ title: 'Trail', target: '21,1 km' }), 21.1)
    assert.equal(eventDistanceKm({ title: 'Test 5000 m' }), 5)
    assert.equal(eventDistanceKm({ title: 'Maratón de San Sebastián' }), 42.195)
    assert.equal(eventDistanceKm({ title: 'Media Maratón de Madrid' }), 21.0975)
    assert.equal(eventDistanceKm({ title: 'Concentración', notes: 'Sub 45 min' }), null)
})

test('eventWithResult añade la marca legible y el ritmo solo en carreras', () => {
    const race = eventWithResult({ title: 'Maratón de Valencia', event_type: 'race', result_time_seconds: 12495 })
    assert.equal(race.result_time, '3:28:15')
    assert.equal(race.result_pace_per_km, '4:56 /km')
    const test = eventWithResult({ title: 'Test 5000 m', event_type: 'test', result_time_seconds: 1200 })
    assert.equal(test.result_pace_per_km, null)
    assert.equal(eventWithResult({ title: 'X', event_type: 'race', result_time_seconds: null }).result_time, null)
})
