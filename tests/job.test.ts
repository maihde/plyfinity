import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Raycaster, Vector3 } from 'three'
import { ApiError, engineYaml, parseJob, parseWallboardJob } from '../api/job'
import { nextStatus } from '../api/payment-state'
import { baseplateMeshes } from '../web/baseplate'
import { canPlace, cutSelection, footprint, makeProject, projectFromCutJob, resizeDrawer, toCutJob, trayCompartments, trayDividerLayout, trayHeightInU, trayWallHeight } from '../web/project'

const yaml = readFileSync('engine/fixtures/mixed-drawers.yaml', 'utf8')
const wallboardYaml = readFileSync('engine/fixtures/wallboard.yaml', 'utf8')
const wallboardBatchYaml = readFileSync('engine/fixtures/mixed-wallboards.yaml', 'utf8')

test('wallboard batches use the same fabrication rules and report the offending board', () => {
  const job = parseWallboardJob(Buffer.from(wallboardBatchYaml))
  assert.equal(job.version, 2)
  if (job.version !== 2) return
  assert.deepEqual(job.boards.map(board => board.id), ['short-board', 'tall-board'])
  assert.deepEqual(job.boards.map(board => board.name), ['Étage & small tools', 'Sockets'])
  const parseBatch = (change: Partial<typeof job>) => parseWallboardJob(Buffer.from(engineYaml({ ...job, ...change })))
  assert.throws(() => parseBatch({ stock: { ...job.stock, depthMm: 300 } }), (error: unknown) =>
    error instanceof ApiError && error.code === 'oversized_part' && error.partId === 'tall-board-back-panel' &&
    error.message.includes('tall-board'))
  assert.throws(() => parseBatch({ boards: [job.boards[0], { ...job.boards[1], id: 'short-board' }] }), /Duplicate board ID/)
  assert.throws(() => parseBatch({ boards: [] }), /Invalid job field/)
  assert.throws(() => parseBatch({ boards: Array.from({ length: 25 }, (_, index) => ({ ...job.boards[0], id: `board-${index}` })) }),
    /must NOT have more than 24 items/)
  for (const name of ['A\nB', 'A'.repeat(41)]) {
    assert.throws(() => parseBatch({ boards: [{ ...job.boards[0], name }] }), /Invalid job field \/boards\/0\/name/)
  }
})

test('wallboard jobs accept both stock thicknesses and require taller stock or rotation', () => {
  const job = parseWallboardJob(Buffer.from(wallboardYaml))
  assert.equal(job.stock.thicknessMm, 3)
  assert.deepEqual(parseWallboardJob(Buffer.from(engineYaml(job))), job)
  const taller = wallboardYaml.replace('heightMm: 282', 'heightMm: 462').replace('thicknessMm: 3', 'thicknessMm: 6')
  assert.throws(() => parseWallboardJob(Buffer.from(taller)), (error: unknown) =>
    error instanceof ApiError && error.code === 'oversized_part' && error.partId === 'wallboard-a-back-panel' &&
    error.message.includes('157 × 469 mm'))
  assert.equal(parseWallboardJob(Buffer.from(taller.replace('widthMm: 300', 'widthMm: 469'))).stock.thicknessMm, 6)
})

test('wallboard shelf settings round-trip and fit-check the supports as well as the panel', () => {
  const job = parseWallboardJob(readFileSync('engine/fixtures/shelf-wallboards.yaml'))
  if (job.version !== 2) throw new Error('Expected a wallboard batch')
  assert.deepEqual(job.boards.map(board => board.shelves), [
    { count: 2, depthMm: 100, supportStyle: 'slim' }, { count: 1, depthMm: 120 },
  ])
  assert.deepEqual(parseWallboardJob(Buffer.from(engineYaml(job))), job)

  const individual = parseWallboardJob(Buffer.from(wallboardYaml))
  if (individual.version !== 1) throw new Error('Expected a single wallboard')
  individual.board.widthMm = 54
  individual.board.shelves = { count: 4, depthMm: 200 }
  assert.equal(parseWallboardJob(Buffer.from(engineYaml(individual))).version, 1)
  individual.stock.widthMm = 150
  assert.throws(() => parseWallboardJob(Buffer.from(engineYaml(individual))), (error: unknown) =>
    error instanceof ApiError && error.code === 'oversized_part' && error.partId === 'wallboard-a-shelf-left-support')
  for (const shelves of [{ count: 0, depthMm: 100 }, { count: 5, depthMm: 100 }, { count: 1, depthMm: 79 }]) {
    individual.board.shelves = shelves
    assert.throws(() => parseWallboardJob(Buffer.from(engineYaml(individual))), /Invalid job field/)
  }
})

test('wallboard Gridfinity levels must exist and leave room around a full cell', () => {
  const job = parseWallboardJob(readFileSync('engine/fixtures/gridfinity-shelves.yaml'))
  if (job.version !== 2) throw new Error('Expected a wallboard batch')
  const board = job.boards[0]
  const shelves = board.shelves
  assert(shelves)
  assert.deepEqual(shelves.gridfinityLevels, [1, 3])
  assert.deepEqual(parseWallboardJob(Buffer.from(engineYaml(job))), job)
  board.widthMm = 78
  assert.equal(parseWallboardJob(Buffer.from(engineYaml(job))).stock.thicknessMm, 3)
  job.stock.thicknessMm = 6
  assert.throws(() => parseWallboardJob(Buffer.from(engineYaml(job))), (error: unknown) =>
    error instanceof ApiError && error.code === 'invalid_dimensions' && error.partId === board.id &&
    /Increase the shelf size/.test(error.message))
  shelves.gridfinityLevels = [4]
  assert.throws(() => parseWallboardJob(Buffer.from(engineYaml(job))), /above its shelf count/)
  shelves.gridfinityLevels = [1, 1]
  assert.throws(() => parseWallboardJob(Buffer.from(engineYaml(job))), /Invalid job field/)
})

test('wallboard YAML rejects unbounded generator settings, dimensions, and unsafe syntax', () => {
  for (const input of [
    wallboardYaml + '\nbox_type: GridfinityBase',
    wallboardYaml.replace('thicknessMm: 3', 'thicknessMm: 3.5'),
    wallboardYaml.replace('widthMm: 150', 'widthMm: 156'),
    wallboardYaml.replace('heightMm: 282', 'heightMm: 390').replace('cleatCount: 2', 'cleatCount: 1'),
    yaml,
  ]) assert.throws(() => parseWallboardJob(Buffer.from(input)), /Invalid job field/)
  assert.throws(() => parseWallboardJob(Buffer.from(wallboardYaml.replace('version: 1', 'version: &version 1'))),
    (error: unknown) => error instanceof ApiError && error.code === 'invalid_yaml')
  assert.throws(() => parseJob(Buffer.from(wallboardYaml)), /Invalid job field/)
})

test('baseplate meshes leave the openings clear at the correct layer heights', () => {
  const drawer = { ...makeProject(false).drawers[0], widthMm: 85, depthMm: 43 }
  const standard = baseplateMeshes(drawer, 3)
  const refined = baseplateMeshes({ ...drawer, baseType: 'refined' }, 3)
  assert.equal(standard.length, 1)
  assert.equal(refined.length, 2)
  for (const mesh of [...standard, ...refined]) mesh.updateMatrixWorld()

  function topAt(meshes: typeof standard, x: number) {
    const ray = new Raycaster(new Vector3(x, 20, 0), new Vector3(0, -1, 0))
    const surface = ray.intersectObjects(meshes)[0]
    return surface && Math.round(surface.point.y * 1000) / 1000
  }

  assert.equal(topAt(standard, -21), undefined)
  assert.equal(topAt(standard, -9), undefined)
  assert.equal(topAt(standard, 0), 3)
  assert.equal(topAt(refined, -21), undefined)
  assert.equal(topAt(refined, -9), 3)
  assert.equal(topAt(refined, 0), 6)
})

test('strict job parsing accepts the canonical two-drawer fixture', () => {
  const job = parseJob(Buffer.from(yaml))
  assert.equal(job.bases.length, 2)
  assert.deepEqual(parseJob(Buffer.from(engineYaml(job))), job)
})

test('Gridfinity YAML import preserves cut settings and places trays where they fit', () => {
  const fixture = parseJob(Buffer.from(yaml))
  const job = {
    ...fixture,
    bases: [
      { ...fixture.bases[0], widthMm: 42, depthMm: 84, baseType: 'refined' as const, cutPads: true, output: false, trays: [
        { id: 'skipped', widthCells: 1, depthCells: 1, heightU: 5, output: false },
        { id: 'rotated', widthCells: 2, depthCells: 1, heightU: 7, dividers: true, dividerLayout: { columns: 2, rows: 2 } },
      ] },
      { ...fixture.bases[1], baseType: 'standard' as const, cutPads: false },
    ],
  }
  const project = projectFromCutJob(job)
  const [drawer, secondDrawer] = project.drawers
  assert.equal(project.activeDrawerId, drawer.id)
  assert.equal(drawer.trays[0].position, null)
  assert.equal(drawer.trays[1].rotation, 90)
  assert.deepEqual(drawer.trays[1].position, { x: 0, y: 0 })
  assert.notEqual(drawer.trays[0].color, drawer.trays[1].color)
  assert.notEqual(drawer.trays[0].color, secondDrawer.trays[0].color)
  assert.deepEqual(toCutJob(project), job)
  drawer.trays[0].output = true
  assert.throws(() => toCutJob(project), /unplaced/)
})

test('whole-unit heights reach the cut job and saved millimetre heights retain their geometry', () => {
  const project = makeProject()
  const tray = project.drawers[0].trays[0]
  assert.equal(tray.heightU, 7)
  assert.equal(trayWallHeight(tray, 3), 46)
  assert.equal(trayWallHeight(tray, 6), 43)
  assert.equal(toCutJob(project).bases[0].trays[0].heightU, 7)

  const legacy = { ...tray, heightU: undefined, heightMm: 36 }
  project.drawers[0].trays[0] = legacy
  assert.equal(trayHeightInU(legacy, 3), 39 / 7)
  assert.equal(trayWallHeight(legacy, 3), 36)
  assert.equal(toCutJob(project).bases[0].trays[0].heightMm, 36)

  const units = yaml.replace('heightMm: 48', 'heightU: 7')
  assert.equal(parseJob(Buffer.from(units)).bases[0].trays[0].heightU, 7)
  for (const height of ['heightU: 2', 'heightU: 22', 'heightU: 4.5', 'heightU: 7, heightMm: 48']) {
    assert.throws(() => parseJob(Buffer.from(units.replace('heightU: 7', height))), /Invalid job field/)
  }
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

test('custom divider counts are independent of the tray footprint and rotate with it', () => {
  const project = makeProject()
  const drawer = project.drawers[0]
  const tray = { ...drawer.trays[0], widthCells: 1, depthCells: 1, dividers: true }
  assert.deepEqual(trayDividerLayout(tray), { columns: 2, rows: 1 })
  const custom = { ...tray, dividerLayout: { columns: 3, rows: 2 } }
  drawer.trays[0] = custom
  assert.deepEqual(trayCompartments(custom), { width: 3, depth: 2 })
  assert.deepEqual(trayCompartments({ ...custom, rotation: 90 }), { width: 2, depth: 3 })
  assert.deepEqual(parseJob(Buffer.from(engineYaml(toCutJob(project)))).bases[0].trays[0].dividerLayout, custom.dividerLayout)

  drawer.trays[0] = { ...custom, dividers: false }
  assert.deepEqual(trayDividerLayout(drawer.trays[0]), custom.dividerLayout)
  assert.equal(toCutJob(project).bases[0].trays[0].dividerLayout, undefined)

  drawer.trays[0] = { ...custom, dividerLayout: { columns: 4, rows: 2 } }
  const job = toCutJob(project)
  job.stock = { ...job.stock, thicknessMm: 6 }
  assert.throws(() => parseJob(Buffer.from(engineYaml(job))), /compartments are too narrow/)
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

test('disabled output keeps layout data and skips cut validation for that item', () => {
  const project = makeProject()
  const drawer = project.drawers[0]
  drawer.output = false
  drawer.trays[0] = { ...drawer.trays[0], output: false, position: null, widthCells: 12 }
  assert.deepEqual(cutSelection(project), { baseCount: 0, trayCount: 4, totalTrays: 5, unplaced: 0, issue: '' })
  const job = parseJob(Buffer.from(engineYaml(toCutJob(project))))
  assert.equal(job.bases[0].output, false)
  assert.equal(job.bases[0].trays[0].output, false)
  assert.equal(job.bases[0].trays[0].widthCells, 12)
  assert.equal(job.bases[0].trays[1].output, undefined)

  for (const tray of drawer.trays) tray.output = false
  for (const tray of job.bases[0].trays) tray.output = false
  assert.throws(() => toCutJob(project), /at least one baseplate or tray/)
  assert.throws(() => parseJob(Buffer.from(engineYaml(job))),
    (error: unknown) => error instanceof ApiError && error.code === 'empty_job')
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
