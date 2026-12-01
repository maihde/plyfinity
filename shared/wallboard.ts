import type { Stock } from './job'

export const WALLBOARD_KIND = 'neat-french-cleat-wallboard'
export const WALLBOARD_HEIGHTS = [282, 390, 462] as const
export const WALLBOARD_WIDTHS = Array.from({ length: 19 }, (_, index) => 54 + index * 24)
export const WALLBOARD_THICKNESSES = [3, 6] as const
export const WALLBOARD_HOOK_SEATS = [30, 174] as const
export const MAX_WALLBOARDS_PER_EXPORT = 24

export type WallboardHeight = typeof WALLBOARD_HEIGHTS[number]
export type WallboardThickness = typeof WALLBOARD_THICKNESSES[number]
export type WallboardStock = Stock & { thicknessMm: WallboardThickness }
export type Wallboard = { id: string; widthMm: number; heightMm: WallboardHeight; cleatCount: 1 | 2; name?: string }
type WallboardJobStock = { kind: typeof WALLBOARD_KIND; stock: WallboardStock }
export type WallboardCutJobV1 = WallboardJobStock & { version: 1; board: Wallboard }
export type WallboardCutJobV2 = WallboardJobStock & { version: 2; boards: Wallboard[] }
export type WallboardCutJob = WallboardCutJobV1 | WallboardCutJobV2

export function wallboardsIn(job: WallboardCutJob): Wallboard[] {
  return job.version === 2 ? job.boards : [job.board]
}

export function wallboardFitIssue(board: Wallboard, stock: WallboardStock) {
  const allowance = 2 * (stock.edgeClearanceMm + stock.burnMm)
  const width = Math.ceil(board.widthMm + allowance)
  const height = Math.ceil(board.heightMm + allowance)
  if ((width <= stock.widthMm && height <= stock.depthMm) ||
      (height <= stock.widthMm && width <= stock.depthMm)) return null
  return `The back panel needs at least ${width} × ${height} mm stock (either orientation), including clearance and burn.`
}
