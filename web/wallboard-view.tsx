import { useRef, useState, type PointerEvent } from 'react'
import { SHELF_SIDE_INSET_MM, WALLBOARD_HOOK_SEATS, wallboardShelfLevels } from '../shared/wallboard'
import {
  CLEAT_PITCH, boardTop, canPlaceWallboard, type WallboardDraft, type WallboardPosition, type WorkspaceBoard,
} from './wallboard-project'

type Drag = {
  id: number; board: WorkspaceBoard; position: WallboardPosition
  start: DOMPoint; clientX: number; clientY: number
}

export function WallboardView({ draft, selected, select, place }: {
  draft: WallboardDraft; selected: string | null
  select: (id: string) => void
  place: (id: string, at: WallboardPosition) => void
}) {
  const svg = useRef<SVGSVGElement>(null)
  const drag = useRef<Drag | null>(null)
  const [preview, setPreview] = useState<{ board: WorkspaceBoard; at: WallboardPosition } | null>(null)
  const { wall, boards } = draft
  const positioned = boards.filter(board => board.position !== null)
  const lastRail = (wall.rowCount - 1) * CLEAT_PITCH
  const overhang = wall.rowCount === 1 ? 282 - WALLBOARD_HOOK_SEATS[0] : 462 - WALLBOARD_HOOK_SEATS[1]

  function positionOf(event: PointerEvent<SVGElement>) {
    const matrix = svg.current?.getScreenCTM()
    return matrix ? new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse()) : null
  }

  function beginDrag(event: PointerEvent<SVGGElement>, board: WorkspaceBoard, position: WallboardPosition) {
    if (!event.isPrimary || event.button !== 0 || drag.current) return
    const start = positionOf(event)
    if (!start || !svg.current) return
    select(board.id)
    drag.current = { id: event.pointerId, board, position, start, clientX: event.clientX, clientY: event.clientY }
    svg.current.setPointerCapture(event.pointerId)
  }

  function candidate(event: PointerEvent<SVGSVGElement>, active: Drag): WallboardPosition | null {
    if (Math.hypot(event.clientX - active.clientX, event.clientY - active.clientY) < 4) return null
    const point = positionOf(event)
    return point && {
      leftMm: Math.round(active.position.leftMm + point.x - active.start.x),
      topRow: active.position.topRow + Math.round((point.y - active.start.y) / CLEAT_PITCH),
    }
  }

  function moveDrag(event: PointerEvent<SVGSVGElement>) {
    const active = drag.current
    if (active?.id !== event.pointerId) return
    const at = candidate(event, active)
    setPreview(at ? { board: active.board, at } : null)
  }

  function endDrag(event: PointerEvent<SVGSVGElement>, commit: boolean) {
    const active = drag.current
    if (active?.id !== event.pointerId) return
    drag.current = null
    setPreview(null)
    const at = commit ? candidate(event, active) : null
    if (at) place(active.board.id, at)
  }

  return <section className="view-panel wallboard-preview" aria-label="Wall preview">
    <div className="view-toolbar">
      <div className="view-title"><span className="live-marker" /><h2>Wall layout</h2></div>
      <span className="wallboard-view-label">Front view</span>
    </div>
    <div className="wallboard-stage">
      <svg ref={svg} viewBox={`-68 -70 ${wall.lengthMm + 104} ${lastRail + overhang + 105}`}
        role="group" aria-label="Cleat rows and mounted wallboards"
        onPointerMove={moveDrag} onPointerUp={event => endDrag(event, true)}
        onPointerCancel={event => endDrag(event, false)} onLostPointerCapture={event => endDrag(event, false)}>
        {Array.from({ length: wall.rowCount }, (_, index) => <g key={index} aria-hidden="true">
          <text className="cleat-row-label" x={-15} y={index * CLEAT_PITCH} textAnchor="end" dominantBaseline="middle">Row {index + 1}</text>
          <rect className="cleat-rail" width={wall.lengthMm} height={12} y={index * CLEAT_PITCH - 6} rx={4} />
        </g>)}
        {positioned.map(board => {
          const at = board.position!
          const active = selected === board.id
          const maxLabel = Math.max(2, Math.floor((board.widthMm - 12) / 9))
          const label = board.name.length > maxLabel ? `${board.name.slice(0, maxLabel - 1)}…` : board.name
          const levels = board.shelves && wallboardShelfLevels(board.heightMm, board.shelves.count, draft.stock.thicknessMm).deckTops
          return <g key={board.id} role="button" tabIndex={0} aria-label={`Select ${board.name} on wall`}
            aria-pressed={active} data-left-mm={at.leftMm} data-top-row={at.topRow + 1}
            className="mounted-wallboard" transform={`translate(${at.leftMm} ${boardTop(at)})`}
            onPointerDown={event => beginDrag(event, board, at)} onClick={() => select(board.id)}
            onKeyDown={event => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                select(board.id)
              }
            }}>
            <title>{board.name} · {board.widthMm} × {board.heightMm} mm · Row {at.topRow + 1}</title>
            <rect className="wallboard-outline" width={board.widthMm} height={board.heightMm} data-output={board.output} />
            <text className="mounted-wallboard-label" x={board.widthMm / 2} y={board.heightMm / 2}
              textAnchor="middle" dominantBaseline="central" aria-hidden="true">{label}</text>
            {WALLBOARD_HOOK_SEATS.slice(0, board.cleatCount).map(seat =>
              <line key={seat} className="wallboard-hook-guide" x1={6} x2={board.widthMm - 6}
                y1={seat} y2={seat} aria-hidden="true" />)}
            {levels?.map(level => <line key={level} className="wallboard-shelf-guide" x1={SHELF_SIDE_INSET_MM}
              x2={board.widthMm - SHELF_SIDE_INSET_MM} y1={level} y2={level} aria-hidden="true" />)}
          </g>
        })}
        {preview && <rect className="wallboard-ghost" aria-hidden="true"
          data-valid={canPlaceWallboard(wall, boards, preview.board, preview.at)}
          x={preview.at.leftMm} y={boardTop(preview.at)} width={preview.board.widthMm} height={preview.board.heightMm} />}
      </svg>
    </div>
    <div className="view-meta">
      <span><strong>{wall.lengthMm} mm</strong> rail length</span>
      <span><strong>{CLEAT_PITCH} mm</strong> row spacing</span>
      <span><strong>{positioned.length} / {boards.length}</strong> placed</span>
    </div>
  </section>
}
