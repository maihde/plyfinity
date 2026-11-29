import { ArrowDownToLine, ArrowLeft, ArrowRight, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Manifest } from '../shared/job'

export type CutSheetExport = { zip: Blob; manifest: Manifest<unknown>; files: Record<string, Uint8Array> }

export function NumberField({ label, value, min, max, step = 1, unit, onCommit }: {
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

export async function getError(response: Response) {
  const data = await response.json().catch(() => null)
  return Object.assign(new Error(data?.error?.message || `Request failed (${response.status}). Try again.`), { code: data?.error?.code })
}

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function ExportDialog({ result, close, filename = 'plyfinity-cut-sheets.zip' }: { result: CutSheetExport; close: () => void; filename?: string }) {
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
      <button className="primary" onClick={() => download(result.zip, filename)}><ArrowDownToLine size={17} /> Download ZIP</button>
    </div>
  </dialog>
}
