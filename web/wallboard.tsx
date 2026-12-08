import { ArrowDownToLine, Copy, FileDown, FileUp, Layers3, LoaderCircle, Plus, Ruler, Square, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { stringify } from 'yaml'
import {
  DEFAULT_SHELF_DEPTH_MM, MAX_SHELF_DEPTH_MM, MAX_WALLBOARD_SHELVES, MIN_SHELF_DEPTH_MM,
  WALLBOARD_HEIGHTS, WALLBOARD_THICKNESSES, WALLBOARD_WIDTHS, wallboardShelfGrid,
  type WallboardCutJobV1, type WallboardHeight, type WallboardShelves, type WallboardStock, type WallboardThickness,
} from '../shared/wallboard'
import { AboutLink, AppPicker, wallboardApp } from './app-picker'
import { requestCutSheets, useExportCooldown } from './cut-sheets'
import { readDraft, writeDraft } from './drafts'
import { download, ExportDialog, NumberField, type CutSheetExport } from './editor-controls'
import { useGoogleAccount } from './google-account'
import {
  MAX_CLEAT_ROWS, MAX_RAIL_LENGTH_MM, WALLBOARD_DRAFT_KEY, canPlaceWallboard, editWallboard, firstWallboardPosition,
  makeWallboardDraft, newWallboard, resizeCleatWall, restoreWallboardDraft, wallboardCutSelection, wallboardDraftFromJob,
  type CleatWall, type WallboardDraft, type WallboardPosition, type WorkspaceBoard,
} from './wallboard-project'
import { WallboardView } from './wallboard-view'
import './style.css'

const archiveName = 'plyfinity-wallboard-cut-sheets.zip'

function ShelfGridControls({ shelves, widthMm, thicknessMm, change }: {
  shelves: WallboardShelves; widthMm: number; thicknessMm: WallboardThickness
  change: (shelves: WallboardShelves) => void
}) {
  const { columns, rows } = wallboardShelfGrid(widthMm, shelves.depthMm, thicknessMm)
  const levels = shelves.gridfinityLevels ?? []
  const fits = columns > 0 && rows > 0
  return <fieldset className="wallboard-grid-controls">
    <legend>Gridfinity cutouts</legend>
    <small>{fits ? `${columns} × ${rows} cells per selected shelf` : 'Increase the shelf size to fit a Gridfinity cell.'}</small>
    {Array.from({ length: shelves.count }, (_, index) => {
      const level = shelves.count - index
      const enabled = levels.includes(level)
      return <label key={level} className="check-setting">
        <input type="checkbox" checked={enabled} disabled={!fits && !enabled} onChange={event => {
          const next = event.target.checked ? [...levels, level].sort((a, b) => a - b) : levels.filter(item => item !== level)
          change({ ...shelves, gridfinityLevels: next.length ? next : undefined })
        }} />
        <span>{level === 1 ? 'Bottom shelf' : `Shelf ${index + 1}`}</span>
      </label>
    })}
  </fieldset>
}

function PositionControls({ board, wall, place, findSpace }: {
  board: WorkspaceBoard; wall: CleatWall
  place: (at: WallboardPosition) => void; findSpace: () => void
}) {
  const [at, setAt] = useState<WallboardPosition>(board.position ?? { topRow: 0, leftMm: 0 })
  useEffect(() => { setAt(board.position ?? { topRow: 0, leftMm: 0 }) }, [board.position])
  const available = Math.max(0, wall.rowCount - board.cleatCount + 1)
  const topRow = Math.min(at.topRow, Math.max(0, available - 1))
  const maxLeft = Math.max(0, wall.lengthMm - board.widthMm)
  const leftMm = Math.min(at.leftMm, maxLeft)

  return <>
    <div className="wallboard-fields">
      <label className="number-field"><span>Top hook row</span>
        <select className="wallboard-select" value={available ? topRow : ''} disabled={!available}
          onChange={event => setAt({ ...at, topRow: Number(event.target.value) })}>
          {!available && <option value="">Needs two rows</option>}
          {Array.from({ length: available }, (_, row) => <option key={row} value={row}>Row {row + 1}</option>)}
        </select>
      </label>
      <NumberField label="Left position" min={0} max={maxLeft} unit="mm" value={leftMm}
        onCommit={next => setAt({ ...at, leftMm: next })} />
    </div>
    <div className="wallboard-position-actions">
      <button type="button" className="secondary" disabled={!available || board.widthMm > wall.lengthMm}
        onClick={() => place({ topRow, leftMm })}>{board.position ? 'Move board' : 'Place board'}</button>
      {!board.position && <button type="button" className="secondary" onClick={findSpace}>Find space</button>}
    </div>
  </>
}

function App() {
  const [draft, setDraft] = useState(makeWallboardDraft)
  const [selected, setSelected] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const [storage, setStorage] = useState('Loading draft')
  const [busy, setBusy] = useState(false)
  const [importing, setImporting] = useState(false)
  const [notice, setNotice] = useState('')
  const [result, setResult] = useState<CutSheetExport | null>(null)
  const pendingSave = useRef<Promise<void> | null>(null)
  const yamlInput = useRef<HTMLInputElement>(null)
  const waitForDraft = () => pendingSave.current ?? Promise.resolve()
  const { account, accountPending, controls: accountControls } = useGoogleAccount()
  const { limitNotice, setCooldown } = useExportCooldown(account)

  useEffect(() => {
    let active = true
    void readDraft<WallboardDraft | WallboardCutJobV1>(WALLBOARD_DRAFT_KEY).then(saved => {
      const restored = restoreWallboardDraft(saved)
      if (active && restored) setDraft(restored)
    }).catch(() => { if (active) setStorage('Storage unavailable') })
      .finally(() => { if (active) setReady(true) })
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!ready) return
    let active = true
    pendingSave.current = writeDraft(WALLBOARD_DRAFT_KEY, draft)
      .then(() => { if (active) setStorage('Saved on this device') })
      .catch(() => { if (active) setStorage('Storage unavailable') })
    return () => { active = false }
  }, [ready, draft])

  const { wall, boards, stock } = draft
  const board = boards.find(entry => entry.id === selected) ?? boards[0]
  const { job, selection, fitIssues, selectionIssue } = wallboardCutSelection(draft)
  const firstOversized = selection.find(entry => fitIssues.has(entry.id))
  const stockIssue = firstOversized && `${firstOversized.name}. ${fitIssues.get(firstOversized.id)}`

  function save(next: WallboardDraft | ((previous: WallboardDraft) => WallboardDraft)) {
    setNotice('')
    setStorage('Saving draft…')
    setDraft(next)
  }
  function updateBoard(change: Partial<Omit<WorkspaceBoard, 'id'>>) {
    if (board) save(editWallboard(draft, board.id, change))
  }
  function selectBoard(id: string) {
    setNotice('')
    setSelected(id)
  }
  function addBoard(source?: WorkspaceBoard) {
    const next = newWallboard(draft, source)
    save({ ...draft, boards: [...boards, next] })
    setSelected(next.id)
  }
  function placeBoard(id: string, at: WallboardPosition) {
    if (!ready) return
    const target = boards.find(entry => entry.id === id)
    if (!target) return
    if (!canPlaceWallboard(wall, boards, target, at)) {
      setNotice('That position overlaps another board or falls outside the cleat rows.')
      return
    }
    save(editWallboard(draft, id, { position: at }))
  }
  function findSpace() {
    if (!board) return
    const at = firstWallboardPosition(wall, boards, board)
    if (at) placeBoard(board.id, at)
    else setNotice('No open position fits this board.')
  }
  function updateWall(change: Partial<CleatWall>) {
    save(resizeCleatWall(draft, { ...wall, ...change }))
  }
  function updateStock(change: Partial<WallboardStock>) {
    save({ ...draft, stock: { ...stock, ...change } })
  }
  function jobYaml() {
    return stringify(job, { aliasDuplicateObjects: false })
  }
  async function importYaml(file: File) {
    setImporting(true)
    setNotice('')
    try {
      const [{ MAX_CUT_JOB_BYTES, readCutJobYaml }, { validateWallboardJob }] = await Promise.all([
        import('../shared/cut-job-yaml'), import('../shared/wallboard-contract'),
      ])
      if (file.size > MAX_CUT_JOB_BYTES) throw new Error('Choose a YAML file no larger than 64 KiB.')
      const imported = validateWallboardJob(readCutJobYaml(new Uint8Array(await file.arrayBuffer())))
      if (window.confirm('Replace the current wallboards and stock settings with this YAML file?')) {
        save(previous => wallboardDraftFromJob(imported, previous.wall))
        setSelected(null)
      }
    } catch (error) {
      setNotice(error instanceof Error ? `Could not import YAML. ${error.message}` : 'Could not import YAML.')
    } finally {
      setImporting(false)
    }
  }
  async function generateSheets() {
    setBusy(true)
    setNotice('')
    try {
      const response = await requestCutSheets('/api/v1/wallboard-cut-jobs', jobYaml())
      if ('cooldown' in response) setCooldown(response.cooldown)
      else setResult(response.result)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Export failed.')
    } finally {
      setBusy(false)
    }
  }

  return <>
    <header className="site-header">
      <div className="header-inner">
        <AppPicker currentPath={wallboardApp.path} beforeNavigate={waitForDraft} />
        <div className="header-actions">
          <AboutLink beforeNavigate={waitForDraft} />
          {accountControls(busy)}
        </div>
      </div>
    </header>
    <main className="workspace">
      <h1 className="app-title">{wallboardApp.name}</h1>
      <div className="wallboard-draft-state"><span className="save-state"><span />{storage}</span></div>
      <div className="work-area wallboard-work-area">
        <aside className="sidebar" aria-label="Wall, wallboards, and stock settings">
          <section className="sidebar-section">
            <div className="section-title"><span className="section-icon"><Ruler size={17} /></span><h2>Wall</h2></div>
            <fieldset className="wallboard-settings wallboard-wall-fields" disabled={!ready}>
              <NumberField label="Cleat rows" min={1} max={MAX_CLEAT_ROWS} value={wall.rowCount} onCommit={rowCount => updateWall({ rowCount })} />
              <NumberField label="Rail length" min={54} max={MAX_RAIL_LENGTH_MM} unit="mm" value={wall.lengthMm}
                onCommit={lengthMm => updateWall({ lengthMm })} />
            </fieldset>
          </section>
          <section className="sidebar-section wallboard-list-section" aria-labelledby="wallboard-list-heading">
            <div className="section-title wallboard-list-title">
              <span className="section-icon"><Layers3 size={17} /></span><h2 id="wallboard-list-heading">Wallboards</h2>
              <button className="secondary" disabled={!ready} onClick={() => addBoard()}><Plus size={16} /> Add board</button>
            </div>
            <ul className="wallboard-list">
              {boards.map(entry => <li key={entry.id} className="wallboard-card" data-active={board?.id === entry.id}>
                <button type="button" className="wallboard-select-board" aria-pressed={board?.id === entry.id} disabled={!ready}
                  onClick={() => selectBoard(entry.id)}>
                  <span className="wallboard-name">{entry.name}</span>
                  <span className="wallboard-card-meta">{entry.widthMm} × {entry.heightMm} mm · {
                    entry.position ? `Row ${entry.position.topRow + 1}` : 'Unplaced'}{entry.shelves &&
                    ` · ${entry.shelves.count} ${entry.shelves.count === 1 ? 'shelf' : 'shelves'}`}</span>
                  {fitIssues.has(entry.id) && <span className="wallboard-card-issue">Needs larger stock</span>}
                </button>
                <label className="check-setting wallboard-output">
                  <input type="checkbox" aria-label={`Output ${entry.name}`} checked={entry.output} disabled={!ready}
                    onChange={event => save(editWallboard(draft, entry.id, { output: event.target.checked }))} />
                  <span>Output</span>
                </label>
              </li>)}
            </ul>
            {board && <fieldset key={board.id} className="wallboard-settings wallboard-board-editor" disabled={!ready}>
              <div className="wallboard-edit-header">
                <label className="number-field name-field"><span>Board name</span>
                  <input key={board.name} type="text" defaultValue={board.name} maxLength={40} title="Engraved on the back panel" onBlur={event => {
                    const name = event.currentTarget.value.trim() || board.name
                    event.currentTarget.value = name
                    if (name !== board.name) updateBoard({ name })
                  }} onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur() }} />
                </label>
                <button className="icon-button" aria-label="Duplicate board" title="Duplicate board" onClick={() => addBoard(board)}><Copy size={16} /></button>
                <button className="icon-button" aria-label="Remove board" title="Remove board" onClick={() => {
                  const remaining = boards.filter(entry => entry.id !== board.id)
                  save({ ...draft, boards: remaining })
                  setSelected(remaining[0]?.id ?? null)
                }}><Trash2 size={16} /></button>
              </div>
              <div className="wallboard-fields">
                <label className="number-field"><span>Board height</span>
                  <select className="wallboard-select" value={board.heightMm} onChange={event => {
                    const heightMm = Number(event.target.value) as WallboardHeight
                    updateBoard({ heightMm, cleatCount: heightMm === 282 ? 1 : 2 })
                  }}>
                    {WALLBOARD_HEIGHTS.map(height => <option key={height} value={height}>{height} mm</option>)}
                  </select>
                </label>
                <label className="number-field"><span>Board width</span>
                  <select className="wallboard-select" value={board.widthMm}
                    onChange={event => updateBoard({ widthMm: Number(event.target.value) })}>
                    {WALLBOARD_WIDTHS.map(width => <option key={width} value={width}>{width} mm</option>)}
                  </select>
                </label>
              </div>
              {board.heightMm === 282 && <label className="check-setting">
                <input type="checkbox" checked={board.cleatCount === 2}
                  onChange={event => updateBoard({ cleatCount: event.target.checked ? 2 : 1 })} />
                <span>Add a second hook row</span>
              </label>}
              <div className="wallboard-fields">
                <label className="number-field"><span>Shelves</span>
                  <select className="wallboard-select" value={board.shelves?.count ?? 0} onChange={event => {
                    const count = Number(event.target.value)
                    const depthMm = board.shelves?.depthMm ?? DEFAULT_SHELF_DEPTH_MM
                    const gridfinityLevels = board.shelves?.gridfinityLevels?.filter(level => level <= count)
                    updateBoard({ shelves: count ? {
                      ...board.shelves, count, depthMm, gridfinityLevels: gridfinityLevels?.length ? gridfinityLevels : undefined,
                    } : undefined })
                  }}>
                    <option value={0}>None</option>
                    {Array.from({ length: MAX_WALLBOARD_SHELVES }, (_, index) =>
                      <option key={index + 1} value={index + 1}>{index + 1}</option>)}
                  </select>
                </label>
                {board.shelves && <NumberField label="Shelf depth" min={MIN_SHELF_DEPTH_MM} max={MAX_SHELF_DEPTH_MM}
                  unit="mm" value={board.shelves.depthMm}
                  onCommit={depthMm => {
                    if (board.shelves) updateBoard({ shelves: { ...board.shelves, depthMm } })
                  }} />}
              </div>
              {board.shelves && <label className="number-field"><span>Shelf supports</span>
                <select className="wallboard-select" value={board.shelves.supportStyle ?? 'standard'}
                  onChange={event => {
                    if (board.shelves) {
                      const supportStyle = event.target.value === 'slim' ? 'slim' : 'standard'
                      updateBoard({ shelves: { ...board.shelves, supportStyle } })
                    }
                  }}>
                  <option value="standard">Standard</option>
                  <option value="slim">Slim</option>
                </select>
              </label>}
              {board.shelves && <ShelfGridControls shelves={board.shelves} widthMm={board.widthMm} thicknessMm={stock.thicknessMm}
                change={shelves => updateBoard({ shelves })} />}
              {board.shelves && <details className="wallboard-calibration"><summary>Shelf assembly</summary>
                <ol className="wallboard-shelf-steps">
                  {board.shelves.count > 1 && <li>Fit the upper shelves between the two front supports, with their tabs in the closed slots.</li>}
                  <li>Press the bottom shelf up into the finger joints along both supports.</li>
                  <li>Dry-fit the assembly by seating the support and bottom shelf tabs in the back panel. Glue the joints during final assembly.</li>
                </ol>
              </details>}
              <PositionControls board={board} wall={wall} place={at => placeBoard(board.id, at)} findSpace={findSpace} />
            </fieldset>}
          </section>
          <section className="sidebar-section">
            <div className="section-title"><span className="section-icon"><Square size={17} /></span><h2>Stock panel</h2></div>
            <fieldset className="wallboard-settings" disabled={!ready}>
              <label className="number-field"><span>Stock thickness</span>
                <select className="wallboard-select" value={stock.thicknessMm} onChange={event =>
                  updateStock({ thicknessMm: Number(event.target.value) as WallboardThickness })}>
                  {WALLBOARD_THICKNESSES.map(thickness => <option key={thickness} value={thickness}>{thickness} mm</option>)}
                </select>
              </label>
              <div className="wallboard-fields">
                <NumberField label="Sheet width" min={46} max={1500} unit="mm" value={stock.widthMm} onCommit={widthMm => updateStock({ widthMm })} />
                <NumberField label="Sheet depth" min={46} max={1500} unit="mm" value={stock.depthMm} onCommit={depthMm => updateStock({ depthMm })} />
              </div>
              <details className="wallboard-calibration"><summary>Cut settings</summary><div className="wallboard-fields">
                <NumberField label="Burn correction" min={0} max={0.5} step={0.01} unit="mm" value={stock.burnMm} onCommit={burnMm => updateStock({ burnMm })} />
                <NumberField label="Edge clearance" min={0} max={50} step={0.1} unit="mm" value={stock.edgeClearanceMm} onCommit={edgeClearanceMm => updateStock({ edgeClearanceMm })} />
                <NumberField label="Part spacing" min={0.5} max={30} step={0.1} unit="mm" value={stock.partSpacingMm} onCommit={partSpacingMm => updateStock({ partSpacingMm })} />
              </div></details>
            </fieldset>
          </section>
        </aside>
        <WallboardView draft={draft} selected={board?.id ?? null} select={selectBoard} place={placeBoard} />
      </div>
      <section className="export-bar" aria-label="Cut job">
        <div className="export-title"><span className="section-icon"><Layers3 size={19} /></span>
          <div><h2>Cut job</h2><p>{selection.length} {selection.length === 1 ? 'wallboard' : 'wallboards'} selected for cutting</p></div>
        </div>
        <div className="export-actions">
          <input ref={yamlInput} type="file" accept=".yaml,.yml,application/yaml,text/yaml" aria-label="Wallboard YAML file" hidden
            onChange={event => {
              const file = event.currentTarget.files?.[0]
              event.currentTarget.value = ''
              if (file) void importYaml(file)
            }} />
          <button type="button" className="secondary" disabled={!ready || busy || importing} onClick={() => yamlInput.current?.click()}>
            <FileUp size={17} /> {importing ? 'Reading YAML…' : 'Upload YAML'}
          </button>
          <button className="secondary" disabled={!ready || importing || !!selectionIssue} onClick={() =>
            download(new Blob([jobYaml()], { type: 'application/yaml' }), 'plyfinity-wallboard-cut-job.yaml')}>
            <FileDown size={17} /> Download YAML
          </button>
          <button className="primary" disabled={!ready || busy || importing || accountPending || !!selectionIssue || !!stockIssue || !!limitNotice}
            onClick={() => void generateSheets()}>
            {busy ? <LoaderCircle size={18} className="spinner" /> : <ArrowDownToLine size={18} />}
            {busy ? 'Generating sheets…' : 'Generate cut sheets'}
          </button>
        </div>
      </section>
      <p className="notice" role="status">{notice || selectionIssue || stockIssue || limitNotice}</p>
    </main>
    {result && <ExportDialog result={result} close={() => setResult(null)} filename={archiveName} />}
  </>
}

createRoot(document.getElementById('root')!).render(<App />)
