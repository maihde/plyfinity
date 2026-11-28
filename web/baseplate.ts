import { ExtrudeGeometry, Mesh, MeshStandardMaterial, Path, Shape } from 'three'
import { PITCH } from '../shared/job'
import { grid, type Drawer, type Position } from './project'

// Nominal opening dimensions from Boxes.py's GridfinityBase.
const GRID_OPENING = 38
const GRID_CORNER_RADIUS = 1.6
const THUMB_HOLE_RADIUS = 8.5

function cellCenters(drawer: Drawer) {
  const { width, depth, marginX, marginY } = grid(drawer)
  const centers: Position[] = []
  for (let row = 0; row < depth; row++) {
    for (let column = 0; column < width; column++) {
      centers.push({ x: marginX + (column + 0.5) * PITCH, y: marginY + (row + 0.5) * PITCH })
    }
  }
  return centers
}

function gridOpening(x: number, y: number) {
  const half = GRID_OPENING / 2
  const r = GRID_CORNER_RADIUS
  const left = x - half
  const right = x + half
  const bottom = y - half
  const top = y + half
  const hole = new Path()
  hole.moveTo(left + r, bottom)
  hole.lineTo(right - r, bottom)
  hole.quadraticCurveTo(right, bottom, right, bottom + r)
  hole.lineTo(right, top - r)
  hole.quadraticCurveTo(right, top, right - r, top)
  hole.lineTo(left + r, top)
  hole.quadraticCurveTo(left, top, left, top - r)
  hole.lineTo(left, bottom + r)
  hole.quadraticCurveTo(left, bottom, left + r, bottom)
  return hole
}

export function baseplateMeshes(drawer: Drawer, thickness: number) {
  const halfWidth = drawer.widthMm / 2
  const halfDepth = drawer.depthMm / 2
  const centers = cellCenters(drawer)
  const refined = drawer.baseType === 'refined'
  return (refined ? ['backing', 'grid'] : ['grid']).map(layer => {
    const backing = layer === 'backing'
    const shape = new Shape()
    shape.moveTo(-halfWidth, -halfDepth)
    shape.lineTo(-halfWidth, halfDepth)
    shape.lineTo(halfWidth, halfDepth)
    shape.lineTo(halfWidth, -halfDepth)
    shape.closePath()
    shape.holes = centers.map(center => {
      const x = center.x - halfWidth
      const y = halfDepth - center.y
      if (!backing) return gridOpening(x, y)
      return new Path().absarc(x, y, THUMB_HOLE_RADIUS, 0, Math.PI * 2, false)
    })
    const geometry = new ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false, curveSegments: backing ? 12 : 3 })
    geometry.rotateX(-Math.PI / 2)
    const surface = new MeshStandardMaterial({ color: backing ? '#a97d50' : '#be945e', roughness: 0.88 })
    const edges = new MeshStandardMaterial({ color: '#825735', roughness: 0.88 })
    const mesh = new Mesh(geometry, [surface, edges])
    mesh.position.y = refined && !backing ? thickness : 0
    return mesh
  })
}

export function paintBaseplate(ctx: CanvasRenderingContext2D, drawer: Drawer) {
  const centers = cellCenters(drawer)
  function outline() {
    const path = new Path2D()
    path.rect(0, 0, drawer.widthMm, drawer.depthMm)
    return path
  }
  if (drawer.baseType === 'refined') {
    const backing = outline()
    for (const { x, y } of centers) {
      backing.moveTo(x + THUMB_HOLE_RADIUS, y)
      backing.arc(x, y, THUMB_HOLE_RADIUS, 0, Math.PI * 2)
      backing.closePath()
    }
    ctx.fillStyle = '#a97d50'
    ctx.fill(backing, 'evenodd')
  }
  const gridLayer = outline()
  const half = GRID_OPENING / 2
  for (const { x, y } of centers) {
    gridLayer.roundRect(x - half, y - half, GRID_OPENING, GRID_OPENING, GRID_CORNER_RADIUS)
  }
  ctx.fillStyle = '#be945e'
  ctx.fill(gridLayer, 'evenodd')
}
