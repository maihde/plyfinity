export type PurchaseStatus = 'preparing' | 'pending' | 'paid' | 'failed' | 'refunded'
export type PaymentSignal = 'settled' | 'failed' | 'refunded'

export function nextStatus(current: PurchaseStatus, signal: PaymentSignal): PurchaseStatus {
  if (current === 'refunded' || signal === 'refunded') return 'refunded'
  if (current === 'paid' || signal === 'settled') return 'paid'
  return 'failed'
}
