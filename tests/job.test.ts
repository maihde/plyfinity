import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ApiError, engineYaml, parseJob } from '../api/job'
import { nextStatus } from '../api/payment-state'
import { canPlace, footprint, makeProject, resizeDrawer, toCutJob } from '../web/project'

const yaml = readFileSync('engine/fixtures/mixed-drawers.yaml', 'utf8')

test('strict job parsing accepts the canonical two-drawer fixture', () => {
  const job = parseJob(Buffer.from(yaml))
  assert.equal(job.bases.length, 2)
  assert.deepEqual(parseJob(Buffer.from(engineYaml(job))), job)
})

test('YAML parser rejects unsafe or unsupported request values', () => {
  for (const input of [
    yaml.replace('version: 1', 'version: 1\nversion: 1'),
    yaml.replace('widthMm: 300', 'widthMm: &sheet 300').replace('depthMm: 200', 'depthMm: *sheet'),
    yaml.replace('version: 1', 'version: !!int 1'),
    '%YAML 1.1\n---\n' + yaml,
    yaml.replace('widthMm: 300', 'widthMm: 0x12C'),
  ]) {
    assert.throws(() => parseJob(Buffer.from(input)), (error: unknown) => error instanceof ApiError && error.code === 'invalid_yaml')
  }
  for (const input of [
    yaml + '\nflags: {execute: true}',
    yaml.replace('id: tray-c', 'id: tray-a'),
    yaml.replace('widthCells: 2, depthCells: 3', 'widthCells: 12, depthCells: 3'),
  ]) {
    assert.throws(() => parseJob(Buffer.from(input)), (error: unknown) => error instanceof ApiError && error.code === 'invalid_dimensions')
  }
})

test('footprint rotation is local and resizing preserves unplaced trays', () => {
  const project = makeProject()
  const drawer = project.drawers[0]
  const tray = drawer.trays[0]
  assert.equal(canPlace(drawer, tray, { x: 3, y: 0 }), false)
  assert.deepEqual(footprint({ ...tray, rotation: 90 }), { width: 2, depth: 3 })
  const revised = resizeDrawer(drawer, { widthMm: 84 })
  assert.equal(revised.trays.length, drawer.trays.length)
  assert.equal(revised.trays[0].position, null)
  assert.throws(() => toCutJob({ ...project, drawers: [revised] }), /unplaced/)
  const originalJob = toCutJob(project)
  drawer.trays[0] = { ...tray, rotation: 90, color: '#000' }
  assert.deepEqual(toCutJob(project), originalJob)
  assert.deepEqual(parseJob(Buffer.from(engineYaml(originalJob))), originalJob)
})

test('failed or out-of-order payment events cannot undo settlement or a full refund', () => {
  assert.equal(nextStatus('pending', 'settled'), 'paid')
  assert.equal(nextStatus('paid', 'settled'), 'paid')
  assert.equal(nextStatus('paid', 'failed'), 'paid')
  assert.equal(nextStatus('pending', 'failed'), 'failed')
  assert.equal(nextStatus('failed', 'settled'), 'paid')
  assert.equal(nextStatus('paid', 'refunded'), 'refunded')
  assert.equal(nextStatus('refunded', 'settled'), 'refunded')
})
