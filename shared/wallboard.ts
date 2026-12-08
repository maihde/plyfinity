import { PITCH, type Stock } from './job'

export const WALLBOARD_KIND = 'neat-french-cleat-wallboard'
export const WALLBOARD_HEIGHTS = [282, 390, 462] as const
export const WALLBOARD_WIDTHS = Array.from({ length: 19 }, (_, index) => 54 + index * 24)
export const WALLBOARD_THICKNESSES = [3, 6] as const
export const WALLBOARD_HOOK_SEATS = [30, 174] as const
export const MAX_WALLBOARDS_PER_EXPORT = 24
export const MAX_WALLBOARD_SHELVES = 4
export const MIN_SHELF_DEPTH_MM = 80
export const MAX_SHELF_DEPTH_MM = 200
export const DEFAULT_SHELF_DEPTH_MM = 100
export const SHELF_SIDE_INSET_MM = 11

export type WallboardHeight = typeof WALLBOARD_HEIGHTS[number]
export type WallboardThickness = typeof WALLBOARD_THICKNESSES[number]
export type WallboardStock = Stock & { thicknessMm: WallboardThickness }
export type WallboardShelves = { count: number; depthMm: number; supportStyle?: 'standard' | 'slim'; gridfinityLevels?: number[] }
export type Wallboard = { id: string; widthMm: number; heightMm: WallboardHeight; cleatCount: 1 | 2; name?: string; shelves?: WallboardShelves }
type WallboardJobStock = { kind: typeof WALLBOARD_KIND; stock: WallboardStock }
export type WallboardCutJobV1 = WallboardJobStock & { version: 1; board: Wallboard }
export type WallboardCutJobV2 = WallboardJobStock & { version: 2; boards: Wallboard[] }
export type WallboardCutJob = WallboardCutJobV1 | WallboardCutJobV2

export function wallboardsIn(job: WallboardCutJob): Wallboard[] {
  return job.version === 2 ? job.boards : [job.board]
}

export function wallboardShelfGrid(widthMm: number, depthMm: number, thicknessMm: WallboardThickness) {
  const opening = 38
  const rim = 6
  const cells = (span: number) => Math.max(0, Math.floor((span - 2 * rim + PITCH - opening) / PITCH))
  return {
    columns: cells(widthMm - 2 * (SHELF_SIDE_INSET_MM + thicknessMm)),
    rows: cells(depthMm),
  }
}

export function wallboardGridIssue(board: Wallboard, stock: WallboardStock) {
  const shelves = board.shelves
  if (!shelves?.gridfinityLevels?.length) return ''
  const { columns, rows } = wallboardShelfGrid(board.widthMm, shelves.depthMm, stock.thicknessMm)
  return columns && rows ? '' : 'Increase the shelf size or turn off its Gridfinity cutouts.'
}

export function wallboardShelfLevels(heightMm: number, count: number, thicknessMm: number) {
  const bottom = heightMm - 12
  const top = Math.max(24, bottom - Math.max(240, count * 88))
  return {
    supportTop: top, supportBottom: bottom,
    deckTops: Array.from({ length: count }, (_, index) =>
      Math.round(top + (bottom - thicknessMm - top) * (index + 1) / count)),
  }
}

export function wallboardFitIssue(board: Wallboard, stock: WallboardStock) {
  const { thicknessMm } = stock
  const parts: { role: string; label: string; width: number; height: number }[] = [
    { role: 'back-panel', label: 'back panel', width: board.widthMm, height: board.heightMm },
  ]
  if (board.shelves) {
    const { count, depthMm } = board.shelves
    const { supportTop, supportBottom } = wallboardShelfLevels(board.heightMm, count, thicknessMm)
    parts.push({ role: 'shelf-left-support', label: 'shelf support', width: depthMm + thicknessMm, height: supportBottom - supportTop })
    if (count > 1) parts.push({ role: 'shelf-1', label: 'upper shelf', width: board.widthMm - 2 * SHELF_SIDE_INSET_MM, height: depthMm })
    parts.push({
      role: 'bottom-shelf', label: 'bottom shelf',
      width: board.widthMm - 2 * SHELF_SIDE_INSET_MM, height: depthMm + thicknessMm,
    })
  }
  const allowance = 2 * (stock.edgeClearanceMm + stock.burnMm)
  for (const part of parts) {
    const width = Math.ceil(part.width + allowance)
    const height = Math.ceil(part.height + allowance)
    if ((width <= stock.widthMm && height <= stock.depthMm) ||
        (height <= stock.widthMm && width <= stock.depthMm)) continue
    return {
      role: part.role,
      message: `The ${part.label} needs at least ${width} × ${height} mm stock (either orientation), including clearance and burn.`,
    }
  }
  return null
}
