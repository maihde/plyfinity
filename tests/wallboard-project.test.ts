import assert from 'node:assert/strict'
import { test } from 'node:test'
import { WALLBOARD_KIND } from '../shared/wallboard'
import {
  boardTop, canPlaceWallboard, editWallboard, firstWallboardPosition, makeWallboardDraft, newWallboard,
  resizeCleatWall, restoreWallboardDraft, wallboardCutSelection,
} from '../web/wallboard-project'

test('wallboard placement fits the rail ends and accounts for the full height across rows', () => {
  const draft = makeWallboardDraft()
  const board = newWallboard(draft)
  const fits = (topRow: number, leftMm: number) =>
    canPlaceWallboard(draft.wall, draft.boards, board, { topRow, leftMm })
  assert.equal(boardTop(draft.boards[0].position!), -30)
  assert.deepEqual(board.position, { topRow: 0, leftMm: 150 })
  assert.equal(fits(1, 0), false)
  assert.equal(fits(2, 0), true)
  assert.equal(fits(3, 1050), true)
  assert.equal(fits(3, 1051), false)
  assert.equal(fits(3, -1), false)
  const tall = { ...board, heightMm: 462 as const, cleatCount: 2 as const }
  assert.equal(canPlaceWallboard(draft.wall, draft.boards, tall, { topRow: 3, leftMm: 150 }), false)
  assert.equal(canPlaceWallboard(draft.wall, draft.boards, tall, { topRow: 2, leftMm: 150 }), true)
  const narrow = { ...draft.wall, lengthMm: 150 }
  assert.deepEqual(firstWallboardPosition(narrow, draft.boards, board), { topRow: 2, leftMm: 0 })
})

test('changing a board or the wall keeps displaced boards available for another position', () => {
  const initial = makeWallboardDraft()
  const original = initial.boards[0]
  const copy = newWallboard(initial, original)
  assert.notEqual(copy.id, original.id)
  const draft = { ...initial, boards: [original, copy] }
  const expanded = editWallboard(draft, original.id, { widthMm: 174 })
  assert.equal(expanded.boards[0].position, null)
  assert.deepEqual(expanded.boards[1].position, copy.position)
  assert.deepEqual(firstWallboardPosition(expanded.wall, expanded.boards, expanded.boards[0]), { topRow: 0, leftMm: 300 })
  const shortened = resizeCleatWall(draft, { rowCount: 2, lengthMm: 150 })
  assert.equal(shortened.boards[1].position, null)
  assert.equal(firstWallboardPosition(shortened.wall, shortened.boards, shortened.boards[1]), null)
  assert.equal(shortened.boards.length, 2)
})

test('legacy drafts keep stock and board IDs and export enabled boards regardless of placement', () => {
  const original = { id: 'old-board', widthMm: 198, heightMm: 390 as const, cleatCount: 2 as const }
  const stock = { ...makeWallboardDraft().stock, thicknessMm: 3 as const, depthMm: 420 }
  const restored = restoreWallboardDraft({ version: 1, kind: WALLBOARD_KIND, stock, board: original })!
  assert.deepEqual(restored.wall, { rowCount: 4, lengthMm: 1200 })
  assert.deepEqual(restored.boards[0], { ...original, name: 'Wallboard 1', output: true, position: { topRow: 0, leftMm: 0 } })
  const unplaced = { ...restored.boards[0], id: 'unplaced', position: null }
  const disabled = { ...unplaced, id: 'disabled', widthMm: 486, output: false }
  const selection = wallboardCutSelection({ ...restored, boards: [unplaced, disabled] })
  assert.equal(selection.fitIssues.size, 0)
  assert.equal(selection.selectionIssue, '')
  assert.deepEqual(selection.job, {
    version: 2, kind: WALLBOARD_KIND, stock, boards: [{ ...original, id: 'unplaced', name: 'Wallboard 1' }],
  })
})
