export type Stock = {
  widthMm: number; depthMm: number; thicknessMm: number; burnMm: number
  edgeClearanceMm: number; partSpacingMm: number
}
export type TrayHeight = { heightU: number; heightMm?: never } | { heightU?: never; heightMm: number }
export type DividerLayout = { columns: number; rows: number }
export type CutTray = {
  id: string; widthCells: number; depthCells: number; dividers?: boolean; dividerLayout?: DividerLayout; output?: boolean
} & TrayHeight
export const BASE_TYPES = ['standard', 'refined'] as const
export type BaseType = typeof BASE_TYPES[number]
export type CutBase = {
  id: string; widthMm: number; depthMm: number; baseType?: BaseType; cutPads?: boolean; output?: boolean; trays: CutTray[]
}
export type CutJob = { version: 1; stock: Stock; bases: CutBase[] }

export type GridfinityPart = { id: string; baseId: string; trayId?: string }
export type Sheet<Part = GridfinityPart> = { file: string; number: number; parts: Part[] }
export type Manifest<Part = GridfinityPart> = {
  version: 1; engineRevision: string; boxesRevision: string; stock: Stock
  sheets: Sheet<Part>[]; areaUtilization: number
}

export const PITCH = 42
export const HEIGHT_UNIT_MM = 7
export const MIN_HEIGHT_U = 3
export const MAX_HEIGHT_U = 21
export const MAX_TRAYS = 48
export const MAX_BASES = 8
export const MAX_DIVIDER_SECTIONS = 12

export function isOutputEnabled(item: { output?: boolean }) {
  return item.output !== false
}

function maxDividerSections(cells: number, { thicknessMm, burnMm }: Stock) {
  const available = cells * PITCH - 0.75 - thicknessMm
  // Boxes.py uses short fingers only above 0.75 thickness. The half-length
  // fallback finger also needs more than twice the burn to leave a slot.
  const section = thicknessMm + Math.max(0.75 * thicknessMm, 4 * burnMm)
  return Math.min(MAX_DIVIDER_SECTIONS, Math.ceil(available / section) - 1)
}

export function dividerLimits(tray: CutTray, stock: Stock): DividerLayout {
  return { columns: maxDividerSections(tray.widthCells, stock), rows: maxDividerSections(tray.depthCells, stock) }
}

export function dividerLayoutFits(tray: CutTray, stock: Stock) {
  if (!tray.dividers || !tray.dividerLayout) return true
  const limits = dividerLimits(tray, stock)
  return tray.dividerLayout.columns <= limits.columns && tray.dividerLayout.rows <= limits.rows
}
