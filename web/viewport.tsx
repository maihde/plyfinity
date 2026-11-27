import { useEffect, useRef, useState, type CSSProperties } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { PITCH } from '../shared/job'
import { canPlace, footprint, grid, type Drawer, type Position, type Tray } from './project'

type Props = {
  drawer: Drawer
  thickness: number
  selected: string | null
  reset: number
  zoom: { value: number; sequence: number }
  onSelect: (id: string) => void
  onMove: (id: string, position: Position) => void
  onUnavailable: () => void
}

function shadedBox(w: number, h: number, d: number, color: THREE.ColorRepresentation, x: number, y: number, z: number) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color, roughness: 0.88 }))
  mesh.position.set(x, y, z)
  return mesh
}

function trayModel(tray: Tray, thickness: number) {
  const model = new THREE.Group()
  const { width, depth } = footprint(tray)
  const w = width * PITCH - 1.2
  const d = depth * PITCH - 1.2
  const h = tray.heightMm
  const color = new THREE.Color(tray.color)
  model.add(shadedBox(w, thickness, d, color.clone().multiplyScalar(0.65), 0, thickness / 2, 0))
  model.add(shadedBox(w, h, thickness, color, 0, h / 2, (d - thickness) / 2))
  model.add(shadedBox(w, h, thickness, color, 0, h / 2, -(d - thickness) / 2))
  model.add(shadedBox(thickness, h, d - thickness * 2, color, (w - thickness) / 2, h / 2, 0))
  model.add(shadedBox(thickness, h, d - thickness * 2, color, -(w - thickness) / 2, h / 2, 0))
  const geometry = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-w / 2, h + 0.3, -d / 2), new THREE.Vector3(w / 2, h + 0.3, -d / 2),
    new THREE.Vector3(w / 2, h + 0.3, d / 2), new THREE.Vector3(-w / 2, h + 0.3, d / 2),
  ])
  const outline = new THREE.LineLoop(geometry, new THREE.LineBasicMaterial({ color: '#fff2bf', depthTest: false }))
  outline.renderOrder = 4
  outline.name = 'selection'
  outline.visible = false
  model.add(outline)
  model.userData.trayId = tray.id
  return model
}

function placeModel(model: THREE.Group, drawer: Drawer, tray: Tray, position: Position, thickness: number) {
  const size = footprint(tray)
  const { marginX, marginY } = grid(drawer)
  model.position.set(-drawer.widthMm / 2 + marginX + (position.x + size.width / 2) * PITCH, thickness,
    -drawer.depthMm / 2 + marginY + (position.y + size.depth / 2) * PITCH)
}

function dispose(group: THREE.Group) {
  group.traverse(item => {
    if (item instanceof THREE.Mesh || item instanceof THREE.Line) {
      item.geometry.dispose()
      if (item.material instanceof THREE.Material) item.material.dispose()
    }
  })
  group.clear()
}

export function Viewport(props: Props) {
  const host = useRef<HTMLDivElement>(null)
  const model = useRef<THREE.Group>(null)
  const trays = useRef(new Map<string, THREE.Group>())
  const cameraControl = useRef<{ fit: () => void; zoom: (factor: number) => void }>(null)
  const latest = useRef(props)
  latest.current = props

  useEffect(() => {
    const element = host.current!
    let renderer: THREE.WebGLRenderer
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }) }
    catch { latest.current.onUnavailable(); return }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    renderer.setClearColor(0, 0)
    element.append(renderer.domElement)
    renderer.domElement.setAttribute('aria-label', 'Interactive 3D drawer view')
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(34, 1, 1, 12000)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.maxPolarAngle = Math.PI / 2.18
    controls.minDistance = 45
    controls.maxDistance = 8000
    controls.mouseButtons.RIGHT = THREE.MOUSE.PAN
    scene.add(new THREE.HemisphereLight('#f9f6e8', '#9187a6', 2.28))
    const key = new THREE.DirectionalLight('#fff5e7', 2.05)
    key.position.set(-220, 420, -160)
    scene.add(key)
    const fill = new THREE.DirectionalLight('#bcc9fe', 0.55)
    fill.position.set(200, 140, 230)
    scene.add(fill)
    const objects = new THREE.Group()
    scene.add(objects)
    model.current = objects
    const fit = () => {
      const { widthMm, depthMm } = latest.current.drawer
      const aspect = Math.max(camera.aspect, 0.6)
      const distance = Math.max(widthMm / Math.min(aspect, 1.3), depthMm) * 1.99 + 30
      controls.target.set(0, -11, 0)
      camera.position.copy(new THREE.Vector3(0.69, 0.9, 1).normalize().multiplyScalar(distance))
      controls.update()
    }
    cameraControl.current = { fit, zoom: factor => {
      const vector = camera.position.clone().sub(controls.target).multiplyScalar(factor)
      vector.setLength(THREE.MathUtils.clamp(vector.length(), controls.minDistance, controls.maxDistance))
      camera.position.copy(controls.target).add(vector)
      controls.update()
    } }
    const observer = new ResizeObserver(() => {
      camera.aspect = Math.max(1, element.clientWidth) / Math.max(1, element.clientHeight)
      camera.updateProjectionMatrix()
      renderer.setSize(element.clientWidth, element.clientHeight)
    })
    observer.observe(element)
    let frame = requestAnimationFrame(function draw() {
      controls.update()
      renderer.render(scene, camera)
      frame = requestAnimationFrame(draw)
    })
    camera.aspect = Math.max(1, element.clientWidth) / Math.max(1, element.clientHeight)
    camera.updateProjectionMatrix()
    fit()

    const mouse = new THREE.Vector2()
    const raycaster = new THREE.Raycaster()
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0))
    function aim(event: PointerEvent) {
      const rect = renderer.domElement.getBoundingClientRect()
      mouse.set((event.clientX - rect.left) * 2 / rect.width - 1, 1 - (event.clientY - rect.top) * 2 / rect.height)
      raycaster.setFromCamera(mouse, camera)
    }
    function hitPlane(event: PointerEvent) {
      aim(event)
      return raycaster.ray.intersectPlane(plane, new THREE.Vector3())
    }
    let dragging: { id: string; pointer: number; origin: THREE.Vector3; start: Position; next: Position } | undefined
    function down(event: PointerEvent) {
      if (event.button !== 0) return
      aim(event)
      const hit = raycaster.intersectObjects([...trays.current.values()], true).find(item => item.object instanceof THREE.Mesh)
      const id = hit?.object.parent?.userData.trayId as string | undefined
      const tray = latest.current.drawer.trays.find(entry => entry.id === id)
      const origin = hit && hitPlane(event)
      if (!tray?.position || !origin) return
      controls.enabled = false
      renderer.domElement.setPointerCapture(event.pointerId)
      renderer.domElement.style.cursor = 'grabbing'
      dragging = { id: tray.id, pointer: event.pointerId, origin, start: tray.position, next: tray.position }
    }
    function move(event: PointerEvent) {
      if (!dragging || dragging.pointer !== event.pointerId) return
      const info = latest.current
      const tray = info.drawer.trays.find(entry => entry.id === dragging?.id)
      const point = hitPlane(event)
      const object = trays.current.get(dragging.id)
      if (!tray || !point || !object) return
      const position = { x: dragging.start.x + Math.round((point.x - dragging.origin.x) / PITCH),
        y: dragging.start.y + Math.round((point.z - dragging.origin.z) / PITCH) }
      if (canPlace(info.drawer, tray, position)) {
        dragging.next = position
        placeModel(object, info.drawer, tray, position, info.thickness)
      }
    }
    function end(event: PointerEvent) {
      if (!dragging || dragging.pointer !== event.pointerId) return
      const moved = dragging
      dragging = undefined
      controls.enabled = true
      renderer.domElement.style.cursor = ''
      if (renderer.domElement.hasPointerCapture(event.pointerId)) renderer.domElement.releasePointerCapture(event.pointerId)
      if (event.type === 'pointercancel') {
        const info = latest.current
        const tray = info.drawer.trays.find(entry => entry.id === moved.id)
        const object = trays.current.get(moved.id)
        if (tray && object) placeModel(object, info.drawer, tray, moved.start, info.thickness)
        return
      }
      latest.current.onSelect(moved.id)
      if (moved.next.x !== moved.start.x || moved.next.y !== moved.start.y) latest.current.onMove(moved.id, moved.next)
    }
    renderer.domElement.addEventListener('pointerdown', down, true)
    renderer.domElement.addEventListener('pointermove', move)
    renderer.domElement.addEventListener('pointerup', end)
    renderer.domElement.addEventListener('pointercancel', end)
    renderer.domElement.addEventListener('webglcontextlost', latest.current.onUnavailable)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      controls.dispose()
      dispose(objects)
      renderer.dispose()
      renderer.domElement.remove()
      model.current = null
      cameraControl.current = null
    }
  }, [])

  useEffect(() => {
    const group = model.current
    if (!group) return
    const { drawer, thickness } = props
    dispose(group)
    trays.current.clear()
    const cells = grid(drawer)
    group.add(shadedBox(drawer.widthMm, thickness + 2.5, drawer.depthMm, '#825735', 0, thickness / 2 - 2.25, 0))
    group.add(shadedBox(drawer.widthMm - 0.25, 1.4, drawer.depthMm - 0.25, '#be945e', 0, thickness - 0.7, 0))
    for (let z = 0; z < cells.depth; z++) {
      for (let x = 0; x < cells.width; x++) {
        const centerX = -drawer.widthMm / 2 + cells.marginX + (x + 0.5) * PITCH
        const centerZ = -drawer.depthMm / 2 + cells.marginY + (z + 0.5) * PITCH
        group.add(shadedBox(38, 0.6, 38, '#805b3b', centerX, thickness + 0.05, centerZ))
        group.add(shadedBox(35.5, 0.5, 35.5, (x + z) % 2 ? '#ae8354' : '#b58959', centerX + 0.4, thickness + 0.37, centerZ + 0.4))
      }
    }
    for (const tray of drawer.trays) {
      if (!tray.position) continue
      const object = trayModel(tray, thickness)
      placeModel(object, drawer, tray, tray.position, thickness)
      group.add(object)
      trays.current.set(tray.id, object)
    }
    const selected = trays.current.get(props.selected || '')?.getObjectByName('selection')
    if (selected) selected.visible = true
  }, [props.drawer, props.thickness])

  useEffect(() => {
    for (const [id, tray] of trays.current) tray.getObjectByName('selection')!.visible = props.selected === id
  }, [props.selected])

  useEffect(() => { cameraControl.current?.fit() }, [props.drawer.id, props.drawer.widthMm, props.drawer.depthMm, props.reset])
  useEffect(() => { if (props.zoom.sequence) cameraControl.current?.zoom(props.zoom.value) }, [props.zoom])
  return <div ref={host} className="three-viewport" />
}

export function PlanView({ drawer, selected, onSelect, onMove, scale }: Pick<Props, 'drawer' | 'selected' | 'onSelect' | 'onMove'> & { scale: number }) {
  const board = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id: string; startX: number; startY: number; position: Position | undefined }>(null)
  const [ghost, setGhost] = useState<{ id: string; position: Position } | null>(null)
  const cells = grid(drawer)
  const unit = 100 * PITCH / drawer.widthMm
  const trayPosition = (position: Position, trait: Tray) => {
    const size = footprint(trait)
    return { left: `${(cells.marginX + position.x * PITCH) / drawer.widthMm * 100}%`,
      top: `${(cells.marginY + position.y * PITCH) / drawer.depthMm * 100}%`,
      width: `${size.width * unit}%`, height: `${size.depth * PITCH / drawer.depthMm * 100}%` }
  }
  return <div className="plan-viewport">
    <div ref={board} className="plan-board" style={{
      aspectRatio: drawer.widthMm / drawer.depthMm, '--board-ratio': drawer.widthMm / drawer.depthMm, transform: `scale(${scale})`,
    } as CSSProperties}>
      <div className="plan-cells" style={{ gridTemplateColumns: `repeat(${cells.width}, 1fr)`, gridTemplateRows: `repeat(${cells.depth}, 1fr)`,
        inset: `${cells.marginY / drawer.depthMm * 100}% ${cells.marginX / drawer.widthMm * 100}%` }}>
        {Array.from({ length: cells.width * cells.depth }, (_, index) => <span key={index} />)}
      </div>
      {drawer.trays.map(tray => {
        if (!tray.position) return null
        const position = ghost?.id === tray.id ? ghost.position : tray.position
        return <button key={tray.id} className={`plan-tray ${selected === tray.id ? 'selected' : ''}`}
          style={{ ...trayPosition(position, tray), backgroundColor: tray.color }} aria-label={`Select ${tray.name} on plan`}
          aria-description={`Column ${position.x + 1}, row ${position.y + 1}`}
          aria-pressed={selected === tray.id} onClick={() => onSelect(tray.id)}
          onPointerDown={event => {
            if (event.button !== 0) return
            event.currentTarget.setPointerCapture(event.pointerId)
            drag.current = { id: tray.id, startX: event.clientX, startY: event.clientY, position: undefined }
            onSelect(tray.id)
          }}
          onPointerMove={event => {
            const active = drag.current
            if (!tray.position || active?.id !== tray.id || !board.current) return
            const pitch = board.current.getBoundingClientRect().width * PITCH / drawer.widthMm
            const candidate = { x: tray.position.x + Math.round((event.clientX - active.startX) / pitch),
              y: tray.position.y + Math.round((event.clientY - active.startY) / pitch) }
            if (canPlace(drawer, tray, candidate)) {
              active.position = candidate
              setGhost({ id: tray.id, position: candidate })
            }
          }}
          onPointerUp={() => {
            if (drag.current?.position) onMove(tray.id, drag.current.position)
            drag.current = null
            setGhost(null)
          }}
          onPointerCancel={() => { drag.current = null; setGhost(null) }}>
          {tray.widthCells} × {tray.depthCells}
        </button>
      })}
    </div>
  </div>
}
