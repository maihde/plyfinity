import { stringify } from 'yaml'
import { dividerLayoutFits, HEIGHT_UNIT_MM, isOutputEnabled, PITCH, type CutBase, type CutJob, type CutTray, type Stock, type TrayHeight } from '../shared/job'

export type Position = { x: number; y: number }
export type Tray = CutTray & { name: string; color: string; rotation: 0 | 90; position: Position | null }
export type Drawer = Omit<CutBase, 'trays'> & { name: string; trays: Tray[] }
export type Project = { version: 1; stock: Stock; drawers: Drawer[]; activeDrawerId: string }

const colors = ['#8bc7b5', '#ed9a76', '#e9bc69', '#a5a5d7', '#79b1d3', '#db9cb9', '#aec37b', '#cca68a']
export const defaultStock: Stock = {
  widthMm: 300, depthMm: 300, thicknessMm: 3, burnMm: 0.1, edgeClearanceMm: 3, partSpacingMm: 2,
}

export function trayHeightInU(tray: TrayHeight, thicknessMm: number) {
  return tray.heightU ?? (tray.heightMm + thicknessMm) / HEIGHT_UNIT_MM
}

export function trayWallHeight(tray: TrayHeight, thicknessMm: number) {
  return tray.heightMm ?? tray.heightU * HEIGHT_UNIT_MM - thicknessMm
}

export function id(prefix: string) {
  return `${prefix}-${crypto.randomUUID().replaceAll('-', '')}`
}

export function colorFor(project: Project) {
  const used = new Set(project.drawers.flatMap(drawer => drawer.trays.map(tray => tray.color)))
  const paletteColor = colors.find(color => !used.has(color))
  if (paletteColor) return paletteColor
  for (let i = 0; ; i++) {
    const color = `hsl(${(i * 137.508) % 360}, 52%, ${58 + (i % 3) * 9}%)`
    if (!used.has(color)) return color
  }
}

export function grid(drawer: Drawer) {
  const width = Math.floor(drawer.widthMm / PITCH)
  const depth = Math.floor(drawer.depthMm / PITCH)
  return { width, depth, marginX: (drawer.widthMm - width * PITCH) / 2, marginY: (drawer.depthMm - depth * PITCH) / 2 }
}

export function footprint(tray: Tray) {
  return tray.rotation === 90
    ? { width: tray.depthCells, depth: tray.widthCells }
    : { width: tray.widthCells, depth: tray.depthCells }
}

export function trayDividerLayout(tray: CutTray) {
  if (tray.dividerLayout) return tray.dividerLayout
  if (tray.widthCells === 1 && tray.depthCells === 1) {
    return { columns: 2, rows: 1 }
  }
  return { columns: tray.widthCells, rows: tray.depthCells }
}

export function trayCompartments(tray: Tray) {
  if (!tray.dividers) return { width: 1, depth: 1 }
  const { columns, rows } = trayDividerLayout(tray)
  return tray.rotation === 90 ? { width: rows, depth: columns } : { width: columns, depth: rows }
}

export function canPlace(drawer: Drawer, tray: Tray, position: Position) {
  const { x, y } = position
  const { width, depth } = footprint(tray)
  const board = grid(drawer)
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x + width > board.width || y + depth > board.depth) return false
  return drawer.trays.every(other => {
    if (other.id === tray.id || !other.position) return true
    const otherSize = footprint(other)
    return x + width <= other.position.x || other.position.x + otherSize.width <= x
      || y + depth <= other.position.y || other.position.y + otherSize.depth <= y
  })
}

export function firstPosition(drawer: Drawer, tray: Tray): Position | null {
  const board = grid(drawer)
  for (let y = 0; y < board.depth; y++) {
    for (let x = 0; x < board.width; x++) {
      if (canPlace(drawer, tray, { x, y })) return { x, y }
    }
  }
  return null
}

export function resizeDrawer(drawer: Drawer, size: Partial<Pick<Drawer, 'widthMm' | 'depthMm'>>) {
  const revised = { ...drawer, ...size }
  return { ...revised, trays: revised.trays.map(tray => ({
    ...tray, position: tray.position && canPlace(revised, tray, tray.position) ? tray.position : null,
  })) }
}

export function newDrawer(ordinal: number): Drawer {
  return { id: id('drawer'), name: `Drawer ${ordinal}`, widthMm: 337, depthMm: 253, trays: [] }
}

export function makeProject(example = true): Project {
  const drawer = newDrawer(1)
  if (example) {
    const initial = [
      ['Hand tools', 3, 2, 7, 0, 0], ['Fasteners', 2, 2, 6, 3, 0], ['Bits', 2, 1, 4, 5, 0],
      ['Measuring', 2, 3, 6, 0, 2], ['Hardware', 2, 2, 4, 2, 2],
    ] as const
    drawer.trays = initial.map(([name, widthCells, depthCells, heightU, x, y], i) => ({
      id: id('tray'), name, widthCells, depthCells, heightU, color: colors[i], rotation: 0, position: { x, y },
    }))
  }
  return { version: 1, stock: { ...defaultStock }, drawers: [drawer], activeDrawerId: drawer.id }
}

export function cutSelection(project: Project) {
  const allTrays = project.drawers.flatMap(drawer => drawer.trays)
  const trays = allTrays.filter(isOutputEnabled)
  const baseCount = project.drawers.filter(isOutputEnabled).length
  const unplaced = trays.filter(tray => tray.position === null).length
  const invalid = trays.find(tray => !dividerLayoutFits(tray, project.stock))
  let issue = ''
  if (!baseCount && !trays.length) issue = 'Turn on Output for at least one baseplate or tray.'
  else if (unplaced) issue = 'Place or turn off Output for unplaced trays before exporting.'
  else if (invalid) issue = `Reduce the divider columns or rows for ${invalid.name} before exporting.`
  return { baseCount, trayCount: trays.length, totalTrays: allTrays.length, unplaced, issue }
}

export function toCutJob(project: Project): CutJob {
  const { issue } = cutSelection(project)
  if (issue) throw new Error(issue)
  return {
    version: 1,
    stock: project.stock,
    bases: project.drawers.map(drawer => ({ id: drawer.id, widthMm: drawer.widthMm, depthMm: drawer.depthMm,
      baseType: drawer.baseType ?? 'standard', cutPads: drawer.cutPads ?? false,
      ...(drawer.output === false ? { output: false } : {}),
      trays: drawer.trays.map(({ id, widthCells, depthCells, heightU, heightMm, dividers, dividerLayout, output }) => ({
        id, widthCells, depthCells, ...(heightU === undefined ? { heightMm } : { heightU }),
        ...(output === false ? { output } : {}),
        ...(dividers ? { dividers, ...(dividerLayout ? { dividerLayout } : {}) } : {}),
      })),
    })),
  }
}

export function jobYaml(project: Project) {
  return stringify(toCutJob(project), { aliasDuplicateObjects: false })
}

const database = new Promise<IDBDatabase>((resolve, reject) => {
  if (typeof indexedDB === 'undefined') { resolve(undefined as never); return }
  const request = indexedDB.open('plyfinity', 1)
  request.onupgradeneeded = () => request.result.createObjectStore('projects')
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(new Error('Browser draft storage is unavailable.'))
})

export async function loadDraft() {
  const db = await database
  return new Promise<Project | undefined>((resolve, reject) => {
    const request = db.transaction('projects').objectStore('projects').get('draft')
    request.onsuccess = () => resolve(request.result?.version === 1 && request.result.drawers?.length ? request.result : undefined)
    request.onerror = () => reject(request.error)
  })
}

export async function saveDraft(project: Project) {
  const db = await database
  return new Promise<void>((resolve, reject) => {
    const transaction = db.transaction('projects', 'readwrite')
    transaction.objectStore('projects').put(project, 'draft')
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error)
  })
}
