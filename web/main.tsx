import { lazy, Suspense, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowDown, ArrowDownToLine, ArrowLeft, ArrowRight, ArrowUp, Box, ChevronDown, CircleHelp, Copy, Crosshair, FileDown,
  Grid2X2, Layers3, LoaderCircle, Maximize, Minus, MousePointer2, Plus, RotateCw, Settings2, Trash2, X,
} from 'lucide-react'
import { strFromU8, unzipSync } from 'fflate'
import { BASE_TYPES, dividerLayoutFits, dividerLimits, HEIGHT_UNIT_MM, isOutputEnabled, MAX_BASES, MAX_HEIGHT_U, MAX_TRAYS, MIN_HEIGHT_U, PITCH, type BaseType, type Manifest, type Stock, type TrayHeight } from '../shared/job'
import { EXPORT_LIMIT_CODES, EXPORT_LIMITS } from '../shared/export-limits'
import { appCheckHeaders, authEnabled, cutSession, observeGoogleAccount, paidEnabled, signInWithGoogle, signOutOfGoogle, userHeaders, type GoogleAccount } from './cloud'
import {
  canPlace, colorFor, cutSelection, firstPosition, grid, id, jobYaml, loadDraft, makeProject, newDrawer, resizeDrawer, saveDraft, trayDividerLayout, trayHeightInU,
  type Drawer, type Position, type Project, type Tray,
} from './project'
import './style.css'

type Export = { zip: Blob; manifest: Manifest; files: Record<string, Uint8Array> }
type PurchaseItem = { id: string; status: string }
const Viewport = lazy(async () => ({ default: (await import('./viewport')).Viewport }))
const PlanView = lazy(async () => ({ default: (await import('./viewport')).PlanView }))

function NumberField({ label, value, min, max, step = 1, unit, onCommit }: {
  label: string; value: number; min: number; max: number; step?: number; unit?: string; onCommit: (value: number) => boolean | void
}) {
  const [text, setText] = useState(String(value))
  useEffect(() => setText(String(value)), [value])
  return <label className="number-field"><span>{label}</span><span className="number-input">
    <input type="number" aria-label={label} min={min} max={max} step={step} value={text}
      onChange={event => setText(event.target.value)} onBlur={() => {
        const candidate = Number(text)
        if (candidate === value && text.trim()) { setText(String(value)); return }
        const next = text.trim() && Number.isFinite(candidate)
          ? Math.max(min, Math.min(max, Math.round(candidate / step) * step)) : value
        const rounded = Number(next.toFixed(3))
        setText(String(rounded !== value && onCommit(rounded) === false ? value : rounded))
      }} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} />
    {unit && <span>{unit}</span>}
  </span></label>
}

function BoxIcon({ size = 18 }: { size?: number }) {
  return <Box size={size} strokeWidth={1.8} aria-hidden="true" />
}

async function getError(response: Response) {
  const data = await response.json().catch(() => null)
  return Object.assign(new Error(data?.error?.message || `Request failed (${response.status}). Try again.`), { code: data?.error?.code })
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function ExportDialog({ result, close }: { result: Export; close: () => void }) {
  const [sheetNumber, setSheetNumber] = useState(0)
  const [url, setUrl] = useState('')
  const { manifest } = result
  const sheet = manifest.sheets[sheetNumber]
  useEffect(() => {
    const src = URL.createObjectURL(new Blob([new Uint8Array(result.files[sheet.file])], { type: 'image/svg+xml' }))
    setUrl(src)
    return () => URL.revokeObjectURL(src)
  }, [result, sheet])
  return <dialog className="export-dialog" ref={element => { if (element && !element.open) element.showModal() }}
    onCancel={event => { event.preventDefault(); close() }}>
    <div className="dialog-top"><div><h2>Cut sheets</h2><p>{manifest.sheets.length} sheets · {manifest.stock.widthMm} × {manifest.stock.depthMm} mm plywood</p></div>
      <button className="icon-button" onClick={close} aria-label="Close preview"><X size={20} /></button></div>
    <div className="sheet-preview">{url && <img src={url} alt={`Cut paths for sheet ${sheet.number}`} />}</div>
    <div className="dialog-footer">
      <div className="sheet-controls">
        <button className="icon-button" disabled={sheetNumber === 0} onClick={() => setSheetNumber(sheetNumber - 1)} aria-label="Previous sheet"><ArrowLeft size={18} /></button>
        <span>Sheet {sheet.number} of {manifest.sheets.length} · {sheet.parts.length} parts</span>
        <button className="icon-button" disabled={sheetNumber === manifest.sheets.length - 1} onClick={() => setSheetNumber(sheetNumber + 1)} aria-label="Next sheet"><ArrowRight size={18} /></button>
      </div>
      <button className="primary" onClick={() => download(result.zip, 'plyfinity-cut-sheets.zip')}><ArrowDownToLine size={17} /> Download ZIP</button>
    </div>
  </dialog>
}

function Advertising() {
  const scriptUrl = import.meta.env.VITE_AD_SCRIPT_URL as string | undefined
  const [consent, setConsent] = useState(() => window.localStorage.getItem('plyfinity-ad-consent') || '')
  useEffect(() => {
    if (!scriptUrl || consent !== 'yes') return
    const url = new URL(scriptUrl)
    if (url.protocol !== 'https:') return
    const script = document.createElement('script')
    script.src = url.href
    script.async = true
    document.head.append(script)
    return () => { script.remove() }
  }, [scriptUrl, consent])
  if (!scriptUrl) return null
  function choose(value: string) {
    window.localStorage.setItem('plyfinity-ad-consent', value)
    if (consent === 'yes' && value !== 'yes') window.location.reload()
    setConsent(value)
  }
  return <aside className="ads" aria-label="Advertising preferences">
    {consent === 'yes' ? <><div id="plyfinity-ad" aria-label="Advertisement" /><button className="text-button" onClick={() => choose('no')}>Disable advertising scripts</button></>
      : consent === 'no' ? <button className="text-button" onClick={() => choose('yes')}>Allow advertising scripts</button>
        : <><span>Allow third-party advertising scripts?</span><button className="secondary" onClick={() => choose('yes')}>Allow</button>
          <button className="text-button" onClick={() => choose('no')}>Decline</button></>}
  </aside>
}

function App() {
  const [project, setProject] = useState(makeProject)
  const [ready, setReady] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [mode, setMode] = useState<'3d' | 'plan'>('3d')
  const [webgl, setWebgl] = useState(true)
  const [reset, setReset] = useState(0)
  const [zoom, setZoom] = useState({ value: 1, sequence: 0 })
  const [planScale, setPlanScale] = useState(1)
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [accountPending, setAccountPending] = useState(false)
  const [account, setAccount] = useState<GoogleAccount | null>()
  const [accountError, setAccountError] = useState('')
  const accountButton = useRef<HTMLButtonElement>(null)
  const focusAfterAccountChange = useRef<'signed-in' | 'signed-out' | null>(null)
  const [cooldown, setCooldown] = useState<{ retryAt: number; guest: boolean; accountUid: string | null } | null>(null)
  const exportLimit = cooldown?.accountUid === (account?.uid ?? null) ? cooldown : null
  const [result, setResult] = useState<Export | null>(null)
  const [purchases, setPurchases] = useState<PurchaseItem[] | null>(null)
  const [help, setHelp] = useState(false)
  const [storage, setStorage] = useState('Loading draft')
  const [stockExpanded, setStockExpanded] = useState(false)

  useEffect(() => {
    if (!authEnabled) return
    let active = true
    let unsubscribe: (() => void) | undefined
    void observeGoogleAccount(next => {
      if (active) setAccount(next)
    }).then(stop => { if (active) unsubscribe = stop; else stop() }).catch(() => {
      if (active) {
        setAccount(null)
        setAccountError('Google account status is unavailable. Try reloading the planner.')
      }
    })
    return () => { active = false; unsubscribe?.() }
  }, [])
  useEffect(() => {
    if (!cooldown) return
    const timer = setTimeout(() => setCooldown(null), Math.max(0, cooldown.retryAt - Date.now()))
    return () => clearTimeout(timer)
  }, [cooldown])
  useEffect(() => {
    const expected = focusAfterAccountChange.current
    if (!expected || accountPending || (expected === 'signed-in') !== Boolean(account)) return
    focusAfterAccountChange.current = null
    accountButton.current?.focus()
  }, [account, accountPending])

  useEffect(() => {
    let active = true
    loadDraft().then(saved => { if (active && saved) setProject(saved) })
      .catch(() => { if (active) setStorage('Storage unavailable') })
      .finally(() => { if (active) setReady(true) })
    return () => { active = false }
  }, [])
  useEffect(() => {
    if (!ready) return
    let current = true
    saveDraft(project).then(() => { if (current) setStorage('Saved on this device') })
      .catch(() => { if (current) setStorage('Storage unavailable') })
    return () => { current = false }
  }, [project, ready])

  const drawer = project.drawers.find(entry => entry.id === project.activeDrawerId) || project.drawers[0]
  const cells = grid(drawer)
  const tray = drawer.trays.find(entry => entry.id === selected)
  const divider = tray?.dividers ? { layout: trayDividerLayout(tray), limits: dividerLimits(tray, project.stock) } : null
  const compartmentCount = divider ? divider.layout.columns * divider.layout.rows : 0
  const { totalTrays: trayCount, baseCount: outputBases, trayCount: outputTrays, unplaced, issue: exportIssue } = cutSelection(project)
  const used = drawer.trays.reduce((total, entry) => total + (entry.position ? entry.widthCells * entry.depthCells : 0), 0)

  function changeDrawer(update: (entry: Drawer) => Drawer) {
    setProject(previous => ({ ...previous, drawers: previous.drawers.map(entry => entry.id === drawer.id ? update(entry) : entry) }))
  }
  function selectTray(next: string | null) {
    setSelected(next)
    setNotice('')
  }
  function moveTray(trayId: string, position: Position) {
    const entry = drawer.trays.find(item => item.id === trayId)
    if (!entry || !canPlace(drawer, entry, position)) {
      setNotice('That space is outside the grid or occupied.')
      return
    }
    changeDrawer(current => ({ ...current, trays: current.trays.map(item => item.id === trayId ? { ...item, position } : item) }))
    setNotice('')
  }
  function changeTray({ heightU, ...update }: Partial<Omit<Tray, keyof TrayHeight>> & { heightU?: number }) {
    if (!tray) return false
    const revised: Tray = heightU === undefined
      ? { ...tray, ...update }
      : { ...tray, ...update, heightU, heightMm: undefined }
    if (revised.position && !canPlace(drawer, revised, revised.position)) {
      setNotice('This change needs more space. Move the tray to an open area first.')
      return false
    }
    changeDrawer(current => ({ ...current, trays: current.trays.map(item => item.id === tray.id ? revised : item) }))
    setNotice('')
    return true
  }
  function addTray(copy?: Tray) {
    if (trayCount >= MAX_TRAYS) return
    const name = copy ? `${copy.name} copy` : `Tray ${drawer.trays.length + 1}`
    const next: Tray = {
      ...(copy ?? { widthCells: 1, depthCells: 1, heightU: 5, rotation: 0 }),
      name, id: id('tray'), color: colorFor(project), position: null,
    }
    next.position = firstPosition(drawer, next)
    changeDrawer(current => ({ ...current, trays: [...current.trays, next] }))
    setSelected(next.id)
    setNotice(next.position ? '' : 'No open area fits this tray. Resize it or free some space.')
  }
  function nudge(dx: number, dy: number) {
    if (tray?.position) moveTray(tray.id, { x: tray.position.x + dx, y: tray.position.y + dy })
  }
  function keyboard(event: KeyboardEvent<HTMLElement>) {
    if (!tray || event.target !== event.currentTarget) return
    const direction = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, number[]>)[event.key]
    if (direction) { event.preventDefault(); nudge(direction[0], direction[1]) }
    if (event.key.toLowerCase() === 'r') changeTray({ rotation: tray.rotation === 0 ? 90 : 0 })
  }
  function stockChange(key: keyof Stock, value: number) {
    setProject(previous => ({ ...previous, stock: { ...previous.stock, [key]: value } }))
  }
  async function createSheets() {
    try {
      const yaml = jobYaml(project)
      setBusy(true)
      setNotice('')
      const session = await cutSession()
      const response = await fetch('/api/v1/cut-jobs', {
        method: 'POST', headers: { 'Content-Type': 'application/yaml', ...session.headers,
          ...await appCheckHeaders() }, body: yaml,
      })
      if (!response.ok) {
        const error = await getError(response)
        const guest = error.code === EXPORT_LIMIT_CODES.guest
        if (response.status === 429 && (guest || error.code === EXPORT_LIMIT_CODES.google)) {
          const seconds = Math.max(1, Math.min(3600, Number(response.headers.get('Retry-After')) || 60))
          setCooldown({ retryAt: Date.now() + seconds * 1000, guest, accountUid: session.accountUid })
          return
        }
        throw error
      }
      const zip = await response.blob()
      const files = unzipSync(new Uint8Array(await zip.arrayBuffer()))
      const manifest = JSON.parse(strFromU8(files['manifest.json'])) as Manifest
      if (!manifest.sheets.length) throw new Error('No cut sheets were generated.')
      setResult({ zip, manifest, files })
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Export failed.') }
    finally { setBusy(false) }
  }
  async function changeGoogleAccount() {
    setAccountPending(true)
    setAccountError('')
    try {
      if (account) {
        await signOutOfGoogle()
        setPurchases(null)
      } else await signInWithGoogle()
      focusAfterAccountChange.current = account ? 'signed-out' : 'signed-in'
    } catch (error) {
      const cancelled = typeof error === 'object' && error !== null && 'code' in error && error.code === 'auth/popup-closed-by-user'
      if (account) setAccountError('Could not sign out. Try again.')
      else setAccountError(cancelled ? 'Google sign-in was canceled.' : 'Could not sign in with Google. Try again.')
    } finally { setAccountPending(false) }
  }
  async function checkout() {
    try {
      const yaml = jobYaml(project)
      setBusy(true)
      const response = await fetch('/api/v1/purchases', { method: 'POST', body: yaml,
        headers: { 'Content-Type': 'application/yaml', ...await userHeaders(true), ...await appCheckHeaders() } })
      if (!response.ok) throw await getError(response)
      window.location.assign((await response.json()).url)
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Checkout failed.') }
    finally { setBusy(false) }
  }
  async function listPurchases(signIn = true) {
    try {
      const response = await fetch('/api/v1/purchases', { headers: await userHeaders(signIn) })
      if (!response.ok) throw await getError(response)
      setPurchases((await response.json()).items)
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Purchases are unavailable.') }
  }
  async function paidDownload(purchaseId: string) {
    try {
      const response = await fetch(`/api/v1/purchases/${encodeURIComponent(purchaseId)}/download`, { headers: await userHeaders(false) })
      if (!response.ok) throw await getError(response)
      download(await response.blob(), 'plyfinity-dxf.zip')
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Download failed.') }
  }
  useEffect(() => {
    if (paidEnabled && new URLSearchParams(window.location.search).has('purchase')) void listPurchases(false)
  }, [])

  const retryTime = exportLimit && new Date(exportLimit.retryAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })
  const guestUpgrade = account ? 'Use a verified Google account' : 'Sign in with Google in the header'
  const limitNotice = exportLimit && (exportLimit.guest
    ? `Guest export limit reached. ${guestUpgrade} to continue, or try again at ${retryTime}.`
    : `Export limit reached. Try again at ${retryTime}.`)

  return <>
    <header className="site-header">
      <div className="header-inner">
        <h1 className="wordmark"><span className="brand-icon"><Layers3 size={23} strokeWidth={2.25} aria-hidden="true" /></span><span>PlyFinity<span className="brand-period" aria-hidden="true">.</span></span></h1>
        <div className="header-actions">
          <a className="help-button nav-link" href="/about">About</a>
          <button className="help-button" aria-label="Help" onClick={() => setHelp(true)}><CircleHelp size={17} /> <span>Help</span></button>
          {paidEnabled && <button className="secondary" disabled={accountPending} onClick={() => void listPurchases()}>Purchases</button>}
          <button className="secondary" onClick={() => {
            if (!trayCount || window.confirm('Replace the current draft with a new project?')) {
              setProject(makeProject(false)); setSelected(null); setNotice('')
            }
          }}><Plus size={17} /> New project</button>
          {authEnabled && account !== undefined && <div className="account-controls" role="group" aria-label="Google account">
            {account && <span className="account-name" title={account.label}>{account.label}</span>}
            <button ref={accountButton} className="secondary" disabled={busy || accountPending} onClick={() => void changeGoogleAccount()}>
              {account ? (accountPending ? 'Signing out…' : 'Sign out') : (accountPending ? 'Signing in…' : 'Sign in with Google')}
            </button>
          </div>}
          {accountError && <p className="account-error" role="alert">{accountError}</p>}
        </div>
      </div>
    </header>

    <main className="workspace">
      <div className="project-toolbar">
        <div className="project-tabs" role="group" aria-label="Drawers">
          {project.drawers.map(entry => <button key={entry.id} className={entry.id === drawer.id ? 'active' : ''}
            aria-pressed={entry.id === drawer.id} onClick={() => {
              setProject(previous => ({ ...previous, activeDrawerId: entry.id })); setSelected(null); setNotice('')
            }}><Layers3 size={16} /> <span className="drawer-tab-name" title={entry.name}>{entry.name}</span></button>)}
          <button className="add-drawer" disabled={project.drawers.length >= MAX_BASES} onClick={() => {
            let ordinal = project.drawers.length + 1
            while (project.drawers.some(entry => entry.name === `Drawer ${ordinal}`)) ordinal++
            const entry = newDrawer(ordinal)
            setProject(previous => ({ ...previous, activeDrawerId: entry.id, drawers: [...previous.drawers, entry] }))
            setSelected(null); setNotice('')
          }}><Plus size={17} /> Add drawer</button>
        </div>
        <span className="save-state"><span />{storage}</span>
      </div>

      <div className="work-area">
        <aside className="sidebar" aria-label="Project settings and trays">
          <section className="sidebar-section">
            <div className="section-title"><span className="section-icon"><Layers3 size={17} /></span><h2>Baseplate</h2>
              <label className="check-setting base-output">
                <input type="checkbox" aria-label="Output baseplate" checked={isOutputEnabled(drawer)} onChange={event => {
                  const output = event.target.checked
                  changeDrawer(entry => ({ ...entry, output }))
                  setNotice('')
                }} />
                <span>Output</span>
              </label>
              {project.drawers.length > 1 && <button className="icon-button remove-drawer" aria-label="Remove drawer" onClick={() => {
                if (drawer.trays.length && !window.confirm('Remove this drawer and its trays?')) return
                setProject(previous => {
                  const remaining = previous.drawers.filter(entry => entry.id !== drawer.id)
                  return { ...previous, drawers: remaining, activeDrawerId: remaining[0].id }
                })
                setSelected(null)
              }}><Trash2 size={15} /></button>}
            </div>
            <label className="number-field name-field">
              <span>Drawer name</span>
              <input key={drawer.id} type="text" defaultValue={drawer.name} maxLength={40} disabled={!ready}
                onBlur={event => {
                  const name = event.currentTarget.value.trim() || drawer.name
                  event.currentTarget.value = name
                  if (name !== drawer.name) changeDrawer(entry => ({ ...entry, name }))
                }}
                onKeyDown={event => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur()
                }} />
            </label>
            <div className="field-row">
              <NumberField label="Width" value={drawer.widthMm} min={42} max={1008} unit="mm"
                onCommit={value => changeDrawer(entry => resizeDrawer(entry, { widthMm: value }))} />
              <NumberField label="Depth" value={drawer.depthMm} min={42} max={1008} unit="mm"
                onCommit={value => changeDrawer(entry => resizeDrawer(entry, { depthMm: value }))} />
            </div>
            <div className="grid-tag"><Grid2X2 size={14} /> {cells.width} × {cells.depth} cells <span>·</span> {PITCH} mm pitch</div>
            <div className="base-options">
              <label className="number-field">
                <span>Base type</span>
                <select value={drawer.baseType ?? 'standard'} onChange={event => {
                  const baseType = event.target.value as BaseType
                  changeDrawer(entry => ({ ...entry, baseType }))
                }}>
                  {BASE_TYPES.map(type => <option key={type} value={type}>{type === 'refined' ? 'Refined' : 'Standard'}</option>)}
                </select>
              </label>
              <label className="check-setting">
                <input type="checkbox" checked={drawer.cutPads ?? false} onChange={event => {
                  const cutPads = event.target.checked
                  changeDrawer(entry => ({ ...entry, cutPads }))
                }} />
                <span>Cut pads</span>
              </label>
            </div>
          </section>

          <section className="sidebar-section stock-section">
            <button className="section-title section-button" onClick={() => setStockExpanded(!stockExpanded)} aria-expanded={stockExpanded} aria-controls="stock-detail">
              <span className="section-icon"><Settings2 size={17} /></span><span className="section-name">Stock panel ({project.stock.thicknessMm}mm thick)</span><ChevronDown size={16} className={stockExpanded ? 'flipped' : ''} />
            </button>
            <div className="field-row">
              <NumberField label="Sheet width" value={project.stock.widthMm} min={46} max={1500} unit="mm" onCommit={value => stockChange('widthMm', value)} />
              <NumberField label="Sheet depth" value={project.stock.depthMm} min={46} max={1500} unit="mm" onCommit={value => stockChange('depthMm', value)} />
            </div>
            {stockExpanded && <div className="field-row stock-detail" id="stock-detail">
              <NumberField label="Thickness" value={project.stock.thicknessMm} min={2} max={6} step={0.1} unit="mm" onCommit={value => stockChange('thicknessMm', value)} />
              <NumberField label="Burn" value={project.stock.burnMm} min={0} max={0.5} step={0.01} unit="mm" onCommit={value => stockChange('burnMm', value)} />
              <NumberField label="Edge clearance" value={project.stock.edgeClearanceMm} min={0} max={50} step={0.1} unit="mm" onCommit={value => stockChange('edgeClearanceMm', value)} />
              <NumberField label="Part spacing" value={project.stock.partSpacingMm} min={0.5} max={30} step={0.1} unit="mm" onCommit={value => stockChange('partSpacingMm', value)} />
            </div>}
          </section>

          <section className="sidebar-section tray-section">
            <div className="section-title"><span className="section-icon"><BoxIcon size={17} /></span><h2>Trays <small>{drawer.trays.length}</small></h2>
              <button className="small-add" disabled={trayCount >= MAX_TRAYS} onClick={() => addTray()}><Plus size={15} /> Add tray</button>
            </div>
            {drawer.trays.length === 0 && <p className="empty-trays">Add a tray to start arranging this drawer.</p>}
            <ul className="tray-list">{drawer.trays.map(entry => <li key={entry.id}>
              <div className="tray-list-row">
                <button className={`tray-list-button ${entry.id === selected ? 'selected' : ''}`} aria-expanded={entry.id === selected}
                  onClick={() => selectTray(entry.id === selected ? null : entry.id)}>
                  <span className="tray-swatch" style={{ '--tray': entry.color } as CSSProperties}><BoxIcon size={15} /></span>
                  <span className="tray-name">{entry.name}<small>{entry.widthCells} × {entry.depthCells} cells · {Number(trayHeightInU(entry, project.stock.thicknessMm).toFixed(2))} U{!entry.position && ' · Unplaced'}</small></span>
                  <ChevronDown size={15} className={entry.id === selected ? 'flipped' : ''} />
                </button>
                <label className="check-setting tray-output">
                  <input type="checkbox" aria-label={`Output tray ${entry.name}`} checked={isOutputEnabled(entry)} onChange={event => {
                    const output = event.target.checked
                    changeDrawer(current => ({
                      ...current, trays: current.trays.map(item => item.id === entry.id ? { ...item, output } : item),
                    }))
                    setNotice('')
                  }} />
                  <span>Output</span>
                </label>
              </div>
              {entry.id === tray?.id && <div className="tray-inspector">
                <label className="number-field name-field"><span>Tray name</span><input value={tray.name} maxLength={40}
                  onChange={event => changeTray({ name: event.target.value })} /></label>
                <div className="field-row three-fields">
                  <NumberField label="Columns" value={tray.widthCells} min={1} max={12} onCommit={value => changeTray({ widthCells: value })} />
                  <NumberField label="Rows" value={tray.depthCells} min={1} max={12} onCommit={value => changeTray({ depthCells: value })} />
                  <NumberField label="Height" value={Number(trayHeightInU(tray, project.stock.thicknessMm).toFixed(2))}
                    min={MIN_HEIGHT_U} max={MAX_HEIGHT_U} unit="U" onCommit={heightU => changeTray({ heightU })} />
                </div>
                <label className="check-setting divider-setting">
                  <input type="checkbox" aria-label="Dividers" checked={tray.dividers === true}
                    aria-describedby={tray.dividers ? `${tray.id}-compartments` : undefined}
                    onChange={event => changeTray({ dividers: event.target.checked })} />
                  <span>Dividers</span>
                  {divider && <small id={`${tray.id}-compartments`}>{compartmentCount} {compartmentCount === 1 ? 'compartment' : 'compartments'}</small>}
                </label>
                {divider && <div className="field-row divider-fields">
                  <NumberField label="Divider columns" value={divider.layout.columns} min={1} max={divider.limits.columns}
                    onCommit={columns => changeTray({ dividerLayout: { ...divider.layout, columns } })} />
                  <NumberField label="Divider rows" value={divider.layout.rows} min={1} max={divider.limits.rows}
                    onCommit={rows => changeTray({ dividerLayout: { ...divider.layout, rows } })} />
                  {!dividerLayoutFits(tray, project.stock) && <p className="divider-limit">
                    This tray and stock support up to {divider.limits.columns} columns and {divider.limits.rows} rows.
                  </p>}
                </div>}
                <div className="tray-tools">
                  <button className="icon-button" aria-label="Rotate tray 90 degrees" title="Rotate 90°" onClick={() => changeTray({ rotation: tray.rotation === 0 ? 90 : 0 })}><RotateCw size={17} /></button>
                  {tray.position ? <div className="nudge" aria-label="Move tray one cell">
                    <button className="icon-button" aria-label="Move tray left" onClick={() => nudge(-1, 0)}><ArrowLeft size={15} /></button>
                    <button className="icon-button" aria-label="Move tray up" onClick={() => nudge(0, -1)}><ArrowUp size={15} /></button>
                    <button className="icon-button" aria-label="Move tray down" onClick={() => nudge(0, 1)}><ArrowDown size={15} /></button>
                    <button className="icon-button" aria-label="Move tray right" onClick={() => nudge(1, 0)}><ArrowRight size={15} /></button>
                  </div> : <button className="text-button" onClick={() => {
                    const position = firstPosition(drawer, tray)
                    if (position) moveTray(tray.id, position)
                    else setNotice('No open area fits this tray.')
                  }}>Find space</button>}
                  <button className="icon-button" aria-label="Duplicate tray" title="Duplicate tray" disabled={trayCount >= MAX_TRAYS} onClick={() => addTray(tray)}><Copy size={16} /></button>
                  <button className="icon-button" aria-label="Remove tray" title="Remove tray" onClick={() => {
                    changeDrawer(current => ({ ...current, trays: current.trays.filter(item => item.id !== tray.id) })); setSelected(null); setNotice('')
                  }}><Trash2 size={16} /></button>
                </div>
              </div>}
            </li>)}</ul>
          </section>
        </aside>

        <section className="view-panel" aria-label="Drawer preview">
          <div className="view-toolbar">
            <div className="view-title"><span className="live-marker" /><h2>Layout preview</h2></div>
            <div className="view-toggle" aria-label="View mode">
              <button aria-pressed={mode === '3d'} disabled={!webgl} onClick={() => setMode('3d')}><BoxIcon size={15} /> 3D view</button>
              <button aria-pressed={mode === 'plan'} onClick={() => setMode('plan')}><Grid2X2 size={15} /> Top view</button>
            </div>
          </div>
          <div className="view-stage" tabIndex={0} onKeyDown={keyboard} aria-label="Layout canvas. Use arrow keys to move the selected tray.">
            <span className="stage-label">{drawer.name} <span>/</span> {cells.width} × {cells.depth} grid</span>
            <Suspense fallback={<div className="view-loading">Loading layout…</div>}>
            {mode === '3d' ? <Viewport drawer={drawer} thickness={project.stock.thicknessMm} selected={selected} reset={reset} zoom={zoom}
              onSelect={selectTray} onMove={moveTray} onUnavailable={() => { setWebgl(false); setMode('plan') }} />
              : <PlanView drawer={drawer} selected={selected} onSelect={selectTray} onMove={moveTray} scale={planScale} />}
            </Suspense>
            <div className="stage-controls">
              <button title="Zoom in" aria-label="Zoom in" onClick={() => {
                setZoom(previous => ({ value: 0.83, sequence: previous.sequence + 1 })); setPlanScale(previous => Math.min(1.8, previous + 0.15))
              }}><Plus size={19} /></button>
              <button title="Zoom out" aria-label="Zoom out" onClick={() => {
                setZoom(previous => ({ value: 1.2, sequence: previous.sequence + 1 })); setPlanScale(previous => Math.max(0.5, previous - 0.15))
              }}><Minus size={19} /></button>
              <button title="Fit drawer" aria-label="Fit drawer" onClick={() => { setReset(reset + 1); setPlanScale(1) }}><Maximize size={16} /></button>
            </div>
            <div className="stage-hint"><MousePointer2 size={14} /> {mode === '3d' ? 'Drag tray to move · Drag background to orbit' : 'Drag a tray to move it on the grid'}</div>
            <div className="stage-axis"><Crosshair size={19} /></div>
          </div>
          <div className="view-meta"><span><strong>{drawer.widthMm} × {drawer.depthMm}</strong> mm base</span>
            <span><strong>{used} / {cells.width * cells.depth}</strong> cells occupied</span>
            <span><strong>{project.stock.thicknessMm} mm</strong> plywood</span></div>
        </section>
      </div>

      <section className="export-bar" aria-label="Cut job">
        <div className="export-title"><span className="section-icon"><Layers3 size={19} /></span><div><h2>Cut job</h2>
          <p aria-live="polite">{outputBases} {outputBases === 1 ? 'baseplate' : 'baseplates'} · {outputTrays} {outputTrays === 1 ? 'tray' : 'trays'}{unplaced ? ` · ${unplaced} unplaced` : ''}</p></div></div>
        <div className="export-actions">
          <button className="secondary" disabled={!ready || !!exportIssue} onClick={() =>
            download(new Blob([jobYaml(project)], { type: 'application/yaml' }), 'plyfinity-cut-job.yaml')}>
            <FileDown size={17} /> Download YAML
          </button>
          {paidEnabled && <button className="secondary" disabled={!ready || busy || accountPending || !!exportIssue} onClick={() => void checkout()}>Buy DXF</button>}
          <button className="primary" disabled={!ready || busy || accountPending || !!exportIssue || !!exportLimit} onClick={() => void createSheets()}>
            {busy ? <LoaderCircle size={18} className="spinner" /> : <ArrowDownToLine size={18} />}
            {busy ? 'Generating sheets…' : 'Generate cut sheets'}
          </button>
        </div>
      </section>
      <p className="notice" role="status">{notice || limitNotice || exportIssue}</p>
      <Advertising />
    </main>

    {result && <ExportDialog result={result} close={() => setResult(null)} />}
    {help && <dialog className="small-dialog" ref={element => { if (element && !element.open) element.showModal() }}
      onCancel={event => { event.preventDefault(); setHelp(false) }}>
      <div className="dialog-top"><h2>Using the planner</h2><button className="icon-button" onClick={() => setHelp(false)} aria-label="Close help"><X size={20} /></button></div>
      <div className="help-copy"><p>Enter your drawer’s inside dimensions and your usable stock panel size. Set material thickness and burn under Stock panel.</p>
        <p>Choose Refined to add a backing layer. Enable Cut pads to cut the drawer’s tray feet from the grid openings.</p>
        <p>Set tray height in Gridfinity units. One U is {HEIGHT_UNIT_MM} mm and includes the tray feet. Select a tray in the list or on the layout, then drag it or use the arrow controls. Focus the preview to use arrow keys and press R to rotate.</p>
        <p>Use Output to choose what goes into the next cut job. Skipped items stay in the layout.</p>
        <p>Generate cut sheets to combine every drawer in this project into one ZIP. SVG sheets use millimetres at 1:1 scale.</p>
        <p>Public beta cut-sheet limits are {EXPORT_LIMITS.guest.minute} export per minute and {EXPORT_LIMITS.guest.hour} per hour for guests and unverified accounts.
          Sign in with a verified Google account for {EXPORT_LIMITS.google.minute} exports per minute and {EXPORT_LIMITS.google.hour} per hour.</p>
        {import.meta.env.VITE_ENGINE_SOURCE_URL && <p><a href={import.meta.env.VITE_ENGINE_SOURCE_URL} target="_blank" rel="noreferrer">Fabrication engine source</a></p>}
      </div>
    </dialog>}
    {purchases && <dialog className="small-dialog" ref={element => { if (element && !element.open) element.showModal() }}
      onCancel={event => { event.preventDefault(); setPurchases(null) }}>
      <div className="dialog-top"><h2>Purchased downloads</h2>
        <button className="icon-button" onClick={() => setPurchases(null)} aria-label="Close purchases"><X size={20} /></button></div>
      <div className="help-copy">{purchases.length ? purchases.map(item => <p key={item.id}>Cut job {item.id.slice(0, 12)} · {item.status}
        {item.status === 'paid' && <button className="secondary" onClick={() => void paidDownload(item.id)}>Download DXF</button>}</p>) : <p>No purchases yet.</p>}
        <button className="secondary" onClick={() => void listPurchases(false)}>Refresh</button></div>
    </dialog>}
  </>
}

createRoot(document.getElementById('root')!).render(<App />)
