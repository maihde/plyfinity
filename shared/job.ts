export type Stock = {
  widthMm: number; depthMm: number; thicknessMm: number; burnMm: number
  edgeClearanceMm: number; partSpacingMm: number
}
export type CutTray = { id: string; widthCells: number; depthCells: number; heightMm: number }
export type CutBase = { id: string; widthMm: number; depthMm: number; trays: CutTray[] }
export type CutJob = { version: 1; stock: Stock; bases: CutBase[] }

export type Sheet = { file: string; number: number; parts: { id: string; baseId: string; trayId?: string }[] }
export type Manifest = {
  version: 1; engineRevision: string; boxesRevision: string; stock: Stock
  sheets: Sheet[]; areaUtilization: number
}

export const PITCH = 42
export const MAX_TRAYS = 48
export const MAX_BASES = 8
