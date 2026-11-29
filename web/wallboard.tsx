import { ArrowDownToLine, FileDown, Layers3, LoaderCircle, Ruler, Square } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { stringify } from 'yaml'
import {
  WALLBOARD_HEIGHTS, WALLBOARD_HOOK_SEATS, WALLBOARD_KIND, WALLBOARD_THICKNESSES, WALLBOARD_WIDTHS,
  wallboardFitIssue, type Wallboard, type WallboardCutJob, type WallboardHeight, type WallboardStock, type WallboardThickness,
} from '../shared/wallboard'
import { AboutLink, AppPicker, wallboardApp } from './app-picker'
import { requestCutSheets, useExportCooldown } from './cut-sheets'
import { readDraft, writeDraft } from './drafts'
import { download, ExportDialog, NumberField, type CutSheetExport } from './editor-controls'
import { useGoogleAccount } from './google-account'
import './style.css'

const draftKey = 'wallboard-draft'
const archiveName = 'plyfinity-wallboard-cut-sheets.zip'

function makeJob(): WallboardCutJob {
  return {
    version: 1, kind: WALLBOARD_KIND,
    stock: { widthMm: 300, depthMm: 300, thicknessMm: 6, burnMm: 0.1, edgeClearanceMm: 3, partSpacingMm: 2 },
    board: { id: `wallboard-${crypto.randomUUID().replaceAll('-', '').slice(0, 24)}`, widthMm: 150, heightMm: 282, cleatCount: 1 },
  }
}

function WallboardPreview({ board, stock }: { board: Wallboard; stock: WallboardStock }) {
  const { widthMm: width, heightMm: height, cleatCount } = board
  return <section className="view-panel wallboard-preview" aria-label="Wallboard preview">
    <div className="view-toolbar">
      <div className="view-title"><span className="live-marker" /><h2>Wallboard preview</h2></div>
      <span className="wallboard-view-label">Front view</span>
    </div>
    <div className="wallboard-stage">
      <svg viewBox={`-35 -32 ${width + 70} ${height + 56}`} role="img"
        aria-label={`${height} mm high by ${width} mm wide. ${cleatCount} hook ${cleatCount === 1 ? 'row' : 'rows'}.`}>
        <rect className="wallboard-outline" width={width} height={height} />
        <path className="wallboard-dimensions" d={`M0 -8v-7m0 3.5h${width}m0 -3.5v7 M-8 0h-7m3.5 0v${height}m-3.5 0h7`} />
        <text x={width / 2} y={-18} textAnchor="middle">{width} mm</text>
        <text x={-19} y={height / 2} textAnchor="middle" transform={`rotate(-90 -19 ${height / 2})`}>{height} mm</text>
        {WALLBOARD_HOOK_SEATS.slice(0, cleatCount).map(seat => <g key={seat} className="wallboard-hook-guide">
          <line x1={9} y1={seat} x2={width - 9} y2={seat} />
          <circle cx={9} cy={seat} r={2.5} />
          <circle cx={width - 9} cy={seat} r={2.5} />
        </g>)}
      </svg>
    </div>
    <div className="view-meta">
      <span><strong>{height} × {width}</strong> mm board</span>
      <span><strong>{cleatCount}</strong> hook {cleatCount === 1 ? 'row' : 'rows'}</span>
      <span><strong>{stock.thicknessMm} mm</strong> plywood</span>
    </div>
  </section>
}

function App() {
  const [job, setJob] = useState(makeJob)
  const [ready, setReady] = useState(false)
  const [storage, setStorage] = useState('Loading draft')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [result, setResult] = useState<CutSheetExport | null>(null)
  const pendingSave = useRef<Promise<void> | null>(null)
  const waitForDraft = () => pendingSave.current ?? Promise.resolve()
  const { account, accountPending, controls: accountControls } = useGoogleAccount()
  const { limitNotice, setCooldown } = useExportCooldown(account)

  useEffect(() => {
    let active = true
    void readDraft<WallboardCutJob>(draftKey).then(saved => {
      if (active && saved?.version === 1 && saved.kind === WALLBOARD_KIND && saved.stock && saved.board) setJob(saved)
    }).catch(() => { if (active) setStorage('Storage unavailable') })
      .finally(() => { if (active) setReady(true) })
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!ready) return
    let active = true
    pendingSave.current = writeDraft(draftKey, job)
      .then(() => { if (active) setStorage('Saved on this device') })
      .catch(() => { if (active) setStorage('Storage unavailable') })
    return () => { active = false }
  }, [ready, job])

  const { board, stock } = job
  const fitIssue = wallboardFitIssue(job)

  function updateBoard(change: Partial<Wallboard>) {
    setNotice('')
    setStorage('Saving draft…')
    setJob(previous => ({ ...previous, board: { ...previous.board, ...change } }))
  }
  function updateStock(change: Partial<WallboardStock>) {
    setNotice('')
    setStorage('Saving draft…')
    setJob(previous => ({ ...previous, stock: { ...previous.stock, ...change } }))
  }
  function jobYaml() {
    return stringify(job, { aliasDuplicateObjects: false })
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
        <aside className="sidebar" aria-label="Wallboard and stock settings">
          <section className="sidebar-section">
            <div className="section-title"><span className="section-icon"><Ruler size={17} /></span><h2>Wallboard</h2></div>
            <div className="wallboard-fields">
              <label className="number-field"><span>Board height</span>
                <select className="wallboard-select" value={board.heightMm} disabled={!ready} onChange={event => {
                  const heightMm = Number(event.target.value) as WallboardHeight
                  updateBoard({ heightMm, cleatCount: heightMm === 282 ? 1 : 2 })
                }}>
                  {WALLBOARD_HEIGHTS.map(height => <option key={height} value={height}>{height} mm</option>)}
                </select>
              </label>
              <label className="number-field"><span>Board width</span>
                <select className="wallboard-select" value={board.widthMm} disabled={!ready}
                  onChange={event => updateBoard({ widthMm: Number(event.target.value) })}>
                  {WALLBOARD_WIDTHS.map(width => <option key={width} value={width}>{width} mm</option>)}
                </select>
              </label>
            </div>
            {board.heightMm === 282 && <label className="check-setting wallboard-second-hook">
              <input type="checkbox" checked={board.cleatCount === 2} disabled={!ready}
                onChange={event => updateBoard({ cleatCount: event.target.checked ? 2 : 1 })} />
              <span>Add a second hook row</span>
            </label>}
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
        <WallboardPreview board={board} stock={stock} />
      </div>
      <section className="export-bar" aria-label="Cut job">
        <div className="export-title"><span className="section-icon"><Layers3 size={19} /></span>
          <div><h2>Cut job</h2><p>Back panel, two single-layer sides, two braces</p></div>
        </div>
        <div className="export-actions">
          <button className="secondary" disabled={!ready} onClick={() =>
            download(new Blob([jobYaml()], { type: 'application/yaml' }), 'plyfinity-wallboard-cut-job.yaml')}>
            <FileDown size={17} /> Download YAML
          </button>
          <button className="primary" disabled={!ready || busy || accountPending || !!fitIssue || !!limitNotice}
            onClick={() => void generateSheets()}>
            {busy ? <LoaderCircle size={18} className="spinner" /> : <ArrowDownToLine size={18} />}
            {busy ? 'Generating sheets…' : 'Generate cut sheets'}
          </button>
        </div>
      </section>
      <p className="notice" role="status">{notice || fitIssue || limitNotice}</p>
    </main>
    {result && <ExportDialog result={result} close={() => setResult(null)} filename={archiveName} />}
  </>
}

createRoot(document.getElementById('root')!).render(<App />)
