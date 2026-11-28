export const EXPORT_LIMITS = {
  guest: { minute: 1, hour: 5 },
  google: { minute: 3, hour: 20 },
} as const

export type ExportTier = keyof typeof EXPORT_LIMITS

export const EXPORT_LIMIT_CODES = {
  guest: 'guest_export_rate_limited',
  google: 'export_rate_limited',
} as const satisfies Record<ExportTier, string>
