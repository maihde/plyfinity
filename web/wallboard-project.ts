import {
  MAX_WALLBOARDS_PER_EXPORT, WALLBOARD_HOOK_SEATS, WALLBOARD_KIND, wallboardFitIssue, wallboardGridIssue, wallboardsIn,
  type Wallboard, type WallboardCutJob, type WallboardCutJobV1, type WallboardCutJobV2, type WallboardStock,
} from '../shared/wallboard'

export const CLEAT_PITCH = WALLBOARD_HOOK_SEATS[1] - WALLBOARD_HOOK_SEATS[0]
export const WALLBOARD_DRAFT_KEY = 'wallboard-draft'
export const MAX_CLEAT_ROWS = 24
export const MAX_RAIL_LENGTH_MM = 10_000
export type CleatWall = { rowCount: number; lengthMm: number }
export type WallboardPosition = { topRow: number; leftMm: number }
export type WorkspaceBoard = Wallboard & { name: string; output: boolean; position: WallboardPosition | null }
export type WallboardDraft = { version: 2; stock: WallboardStock; wall: CleatWall; boards: WorkspaceBoard[] }

const defaultWall: CleatWall = { rowCount: 4, lengthMm: 1200 }
const defaultBoard = { widthMm: 150, heightMm: 282, cleatCount: 1 } as const
const defaultStock: WallboardStock = {
  widthMm: 300, depthMm: 300, thicknessMm: 6, burnMm: 0.1, edgeClearanceMm: 3, partSpacingMm: 2,
}

export function boardTop(position: WallboardPosition) {
  return position.topRow * CLEAT_PITCH - WALLBOARD_HOOK_SEATS[0]
}

export function canPlaceWallboard(wall: CleatWall, boards: WorkspaceBoard[], board: Wallboard, at: WallboardPosition) {
  if (!Number.isInteger(at.topRow) || !Number.isInteger(at.leftMm) ||
      at.topRow < 0 || at.topRow + board.cleatCount > wall.rowCount ||
      at.leftMm < 0 || at.leftMm + board.widthMm > wall.lengthMm) return false

  const top = boardTop(at)
  return boards.every(other => {
    if (!other.position || other.id === board.id) return true
    const otherTop = boardTop(other.position)
    const otherLeft = other.position.leftMm
    return top + board.heightMm <= otherTop || otherTop + other.heightMm <= top ||
      at.leftMm + board.widthMm <= otherLeft || otherLeft + other.widthMm <= at.leftMm
  })
}

export function firstWallboardPosition(wall: CleatWall, boards: WorkspaceBoard[], board: Wallboard): WallboardPosition | null {
  // In each row, the first opening starts at the wall edge or at the right edge of an existing board.
  const leftEdges = new Set([0])
  for (const other of boards) {
    if (other.position && other.id !== board.id) leftEdges.add(other.position.leftMm + other.widthMm)
  }
  const candidates = Array.from(leftEdges).sort((left, right) => left - right)
  for (let topRow = 0; topRow + board.cleatCount <= wall.rowCount; topRow++) {
    for (const leftMm of candidates) {
      const position = { topRow, leftMm }
      if (canPlaceWallboard(wall, boards, board, position)) return position
    }
  }
  return null
}

export function newWallboard(draft: WallboardDraft, source?: WorkspaceBoard): WorkspaceBoard {
  const names = new Set(draft.boards.map(board => board.name))
  let ordinal = draft.boards.length + 1
  let name = source ? `${source.name.slice(0, 35)} copy` : `Wallboard ${ordinal}`
  while (names.has(name)) name = `Wallboard ${++ordinal}`
  const board: WorkspaceBoard = {
    ...(source ?? defaultBoard),
    id: `wallboard-${crypto.randomUUID().replaceAll('-', '').slice(0, 24)}`,
    name, output: source?.output ?? true, position: null,
  }
  board.position = firstWallboardPosition(draft.wall, draft.boards, board)
  return board
}

export function makeWallboardDraft(): WallboardDraft {
  const draft: WallboardDraft = { version: 2, stock: { ...defaultStock }, wall: { ...defaultWall }, boards: [] }
  return { ...draft, boards: [newWallboard(draft)] }
}

export function wallboardDraftFromJob(job: WallboardCutJob, wall: CleatWall = defaultWall): WallboardDraft {
  const boards: WorkspaceBoard[] = []
  for (const [index, board] of wallboardsIn(job).entries()) {
    boards.push({
      ...board, name: board.name?.trim() || `Wallboard ${index + 1}`, output: true,
      position: firstWallboardPosition(wall, boards, board),
    })
  }
  return { version: 2, wall: { ...wall }, stock: job.stock, boards }
}

export function restoreWallboardDraft(saved: WallboardDraft | WallboardCutJobV1 | undefined) {
  if (saved?.version === 2 && saved.wall && saved.stock && Array.isArray(saved.boards)) return saved
  if (saved?.version === 1 && saved.kind === WALLBOARD_KIND && saved.stock && saved.board) {
    return wallboardDraftFromJob(saved)
  }
  return undefined
}

export function editWallboard(draft: WallboardDraft, id: string, change: Partial<Omit<WorkspaceBoard, 'id'>>) {
  return { ...draft, boards: draft.boards.map(board => {
    if (board.id !== id) return board
    const edited = { ...board, ...change }
    const position = edited.position && canPlaceWallboard(draft.wall, draft.boards, edited, edited.position)
      ? edited.position : null
    return { ...edited, position }
  }) }
}

export function resizeCleatWall(draft: WallboardDraft, wall: CleatWall) {
  return { ...draft, wall, boards: draft.boards.map(board =>
    board.position && !canPlaceWallboard(wall, draft.boards, board, board.position)
      ? { ...board, position: null } : board) }
}

export function wallboardCutSelection(draft: WallboardDraft) {
  const selection = draft.boards.filter(board => board.output)
  const fitIssues = new Map<string, string>()
  let gridIssue = ''
  for (const board of selection) {
    const invalidGrid = wallboardGridIssue(board, draft.stock)
    if (!gridIssue && invalidGrid) gridIssue = `${board.name}. ${invalidGrid}`
    const issue = wallboardFitIssue(board, draft.stock)
    if (issue) fitIssues.set(board.id, issue.message)
  }
  const job: WallboardCutJobV2 = {
    version: 2, kind: WALLBOARD_KIND, stock: draft.stock,
    boards: selection.map(({ id, widthMm, heightMm, cleatCount, name, shelves }) => ({
      id, widthMm, heightMm, cleatCount, name, ...(shelves ? { shelves } : {}),
    })),
  }
  const selectionIssue = selection.length === 0 ? 'Turn on Output for at least one wallboard.'
    : selection.length > MAX_WALLBOARDS_PER_EXPORT ? `Choose up to ${MAX_WALLBOARDS_PER_EXPORT} wallboards per export.` : gridIssue
  return { job, selection, fitIssues, selectionIssue }
}
