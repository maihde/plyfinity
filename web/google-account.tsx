import { useEffect, useRef, useState } from 'react'
import { authEnabled, observeGoogleAccount, signInWithGoogle, signOutOfGoogle, type GoogleAccount } from './cloud'

export function useGoogleAccount(onSignOut?: () => void) {
  const [accountPending, setAccountPending] = useState(false)
  const [account, setAccount] = useState<GoogleAccount | null>()
  const [accountError, setAccountError] = useState('')
  const accountButton = useRef<HTMLButtonElement>(null)
  const focusAfterAccountChange = useRef<'signed-in' | 'signed-out' | null>(null)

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
    const expected = focusAfterAccountChange.current
    if (!expected || accountPending || (expected === 'signed-in') !== Boolean(account)) return
    focusAfterAccountChange.current = null
    accountButton.current?.focus()
  }, [account, accountPending])

  async function changeGoogleAccount() {
    setAccountPending(true)
    setAccountError('')
    try {
      if (account) {
        await signOutOfGoogle()
        onSignOut?.()
      } else await signInWithGoogle()
      focusAfterAccountChange.current = account ? 'signed-out' : 'signed-in'
    } catch (error) {
      const cancelled = typeof error === 'object' && error !== null && 'code' in error && error.code === 'auth/popup-closed-by-user'
      if (account) setAccountError('Could not sign out. Try again.')
      else setAccountError(cancelled ? 'Google sign-in was canceled.' : 'Could not sign in with Google. Try again.')
    } finally { setAccountPending(false) }
  }
  function controls(busy: boolean) {
    return <>
      {authEnabled && account !== undefined && <div className="account-controls" role="group" aria-label="Google account">
        {account && <span className="account-name" title={account.label}>{account.label}</span>}
        <button ref={accountButton} className="secondary" disabled={busy || accountPending} onClick={() => void changeGoogleAccount()}>
          {account ? (accountPending ? 'Signing out…' : 'Sign out') : (accountPending ? 'Signing in…' : 'Sign in with Google')}
        </button>
      </div>}
      {accountError && <p className="account-error" role="alert">{accountError}</p>}
    </>
  }
  return { account, accountPending, controls }
}
