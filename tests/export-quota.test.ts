import assert from 'node:assert/strict'
import test from 'node:test'
import type { DecodedIdToken } from 'firebase-admin/auth'
import { exportTier, nextExport } from '../api/export-quota'

const minute = 60_000
const now = 100 * minute

test('guest exports wait for both rolling limits and expire at their boundaries', () => {
  assert.equal(nextExport([now - 10_000], 'guest', now).retryAfter, 50)
  assert.equal(nextExport([now - minute], 'guest', now).retryAfter, 0)

  const starts = [56, 45, 30, 15, 0.5].map(minutesAgo => now - minutesAgo * minute)
  assert.equal(nextExport(starts, 'guest', now).retryAfter, 240)
  const afterHourLimit = nextExport(starts, 'guest', now + 4 * minute)
  assert.equal(afterHourLimit.retryAfter, 0)
  assert.equal(afterHourLimit.starts.length, 5)
})

test('a verified Google account can start three exports per minute and twenty per hour', () => {
  const recent = [now - 55_000, now - 20_000, now - 500]
  assert.equal(nextExport(recent.slice(0, 2), 'google', now).retryAfter, 0)
  assert.equal(nextExport(recent, 'google', now).retryAfter, 5)

  const hour = Array.from({ length: 20 }, (_, index) => now - (59 - index * 2) * minute)
  assert.equal(nextExport(hour.slice(0, 19), 'google', now).retryAfter, 0)
  assert.equal(nextExport(hour, 'google', now).retryAfter, 60)
  assert.equal(nextExport(hour, 'google', now + minute).retryAfter, 0)
})

test('the higher quota requires a verified email and a Google sign-in token', () => {
  const tier = (provider: string, verified: boolean) => exportTier({
    email_verified: verified, firebase: { sign_in_provider: provider },
  } as DecodedIdToken)
  assert.equal(tier('google.com', true), 'google')
  assert.equal(tier('google.com', false), 'guest')
  assert.equal(tier('password', true), 'guest')
  assert.equal(tier('anonymous', false), 'guest')
})
