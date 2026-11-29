import { strFromU8, unzipSync } from 'fflate'
import { useEffect, useState } from 'react'
import { EXPORT_LIMIT_CODES } from '../shared/export-limits'
import type { Manifest } from '../shared/job'
import { appCheckHeaders, cutSession, type GoogleAccount } from './cloud'
import { getError, type CutSheetExport } from './editor-controls'

type Cooldown = { retryAt: number; guest: boolean; accountUid: string | null }

export function useExportCooldown(account: GoogleAccount | null | undefined) {
  const [cooldown, setCooldown] = useState<Cooldown | null>(null)
  useEffect(() => {
    if (!cooldown) return
    const timer = setTimeout(() => setCooldown(null), Math.max(0, cooldown.retryAt - Date.now()))
    return () => clearTimeout(timer)
  }, [cooldown])
  const limit = cooldown?.accountUid === (account?.uid ?? null) ? cooldown : null
  const retryTime = limit && new Date(limit.retryAt).toLocaleTimeString([], {
    hour: 'numeric', minute: '2-digit', second: '2-digit',
  })
  const upgrade = account ? 'Use a verified Google account' : 'Sign in with Google in the header'
  const limitNotice = limit && (limit.guest
    ? `Guest export limit reached. ${upgrade} to continue, or try again at ${retryTime}.`
    : `Export limit reached. Try again at ${retryTime}.`)
  return { limitNotice, setCooldown }
}

export async function requestCutSheets(endpoint: string, yaml: string): Promise<
  { result: CutSheetExport } | { cooldown: Cooldown }
> {
  const session = await cutSession()
  const response = await fetch(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/yaml', ...session.headers, ...await appCheckHeaders() },
    body: yaml,
  })
  if (!response.ok) {
    const error = await getError(response)
    const guest = error.code === EXPORT_LIMIT_CODES.guest
    if (response.status === 429 && (guest || error.code === EXPORT_LIMIT_CODES.google)) {
      const seconds = Math.max(1, Math.min(3600, Number(response.headers.get('Retry-After')) || 60))
      return { cooldown: { retryAt: Date.now() + seconds * 1000, guest, accountUid: session.accountUid } }
    }
    throw error
  }
  const zip = await response.blob()
  const files = unzipSync(new Uint8Array(await zip.arrayBuffer()))
  const manifest = JSON.parse(strFromU8(files['manifest.json'])) as Manifest<unknown>
  if (!manifest.sheets.length) throw new Error('No cut sheets were generated.')
  return { result: { zip, manifest, files } }
}
