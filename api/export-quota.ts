import type { DecodedIdToken } from 'firebase-admin/auth'
import type { Firestore } from 'firebase-admin/firestore'
import { EXPORT_LIMIT_CODES, EXPORT_LIMITS, type ExportTier } from '../shared/export-limits'
import { ApiError } from './job'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

export function exportTier(user: DecodedIdToken): ExportTier {
  return user.email_verified && user.firebase.sign_in_provider === 'google.com' ? 'google' : 'guest'
}

export function nextExport(history: number[], tier: ExportTier, now: number) {
  const limits = EXPORT_LIMITS[tier]
  const hour = history.filter(time => time > now - HOUR).sort((a, b) => a - b)
  const minute = hour.filter(time => time > now - MINUTE)
  const minuteRetry = minute.length >= limits.minute ? minute[minute.length - limits.minute] + MINUTE : now
  const hourRetry = hour.length >= limits.hour ? hour[hour.length - limits.hour] + HOUR : now
  const retryAfter = Math.max(0, Math.ceil((Math.max(minuteRetry, hourRetry) - now) / 1000))
  return { retryAfter, starts: [...hour, now] }
}

export class ExportRateLimitError extends ApiError {
  constructor(tier: ExportTier, public retryAfter: number) {
    super(429, EXPORT_LIMIT_CODES[tier], tier === 'guest' ? 'You’ve reached the guest export limit.' : 'You’ve reached your export limit.')
  }
}

export async function reserveExport(db: Firestore, user: DecodedIdToken) {
  const tier = exportTier(user)
  const quota = db.collection('exportQuotas').doc(user.uid)
  let retryAfter: number
  try {
    retryAfter = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(quota)
      const now = Date.now()
      const next = nextExport(snapshot.get('starts') ?? [], tier, now)
      if (!next.retryAfter) transaction.set(quota, { starts: next.starts, expiresAt: new Date(now + HOUR) })
      return next.retryAfter
    }, { maxAttempts: 3 })
  } catch (error) {
    console.error('Export quota check failed', error instanceof Error ? error.name : 'unknown error')
    throw new ApiError(503, 'export_quota_unavailable', 'Export limits could not be checked. Try again shortly.')
  }
  if (retryAfter) throw new ExportRateLimitError(tier, retryAfter)
}
