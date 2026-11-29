import type { FirebaseApp } from 'firebase/app'
import type { User } from 'firebase/auth'

const env = import.meta.env
let base: Promise<FirebaseApp> | undefined
function openFirebase(name?: string) {
  return import('firebase/app').then(({ initializeApp }) => initializeApp({
    apiKey: env.VITE_FIREBASE_API_KEY,
    authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: env.VITE_FIREBASE_PROJECT_ID,
    appId: env.VITE_FIREBASE_APP_ID,
  }, name))
}
function firebase() {
  return base ??= openFirebase()
}
let check: Promise<import('firebase/app-check').AppCheck> | undefined

export const authEnabled = Boolean(env.VITE_FIREBASE_API_KEY)
export const paidEnabled = authEnabled && env.VITE_PAID_DXF === 'true'
export const closedBeta = authEnabled && env.VITE_CLOSED_BETA === 'true'

async function openAuth(appPromise: Promise<FirebaseApp>) {
  const [app, sdk] = await Promise.all([appPromise, import('firebase/auth')])
  const auth = sdk.getAuth(app)
  if (env.DEV && env.VITE_FIREBASE_AUTH_EMULATOR_URL) {
    sdk.connectAuthEmulator(auth, env.VITE_FIREBASE_AUTH_EMULATOR_URL, { disableWarnings: true })
  }
  await auth.authStateReady()
  return { auth, sdk }
}

let accountAuth: ReturnType<typeof openAuth> | undefined
let guestAuth: ReturnType<typeof openAuth> | undefined
function loadAuth() {
  return accountAuth ??= openAuth(firebase())
}

async function loadGuestAuth(previous: User | null) {
  const guest = await (guestAuth ??= openAuth(openFirebase('plyfinity-guest')))
  if (previous?.isAnonymous && !guest.auth.currentUser) {
    await guest.sdk.updateCurrentUser(guest.auth, previous)
  }
  return guest
}

export type GoogleAccount = { uid: string; label: string }

export async function observeGoogleAccount(listener: (account: GoogleAccount | null) => void) {
  const { auth, sdk } = await loadAuth()
  return sdk.onIdTokenChanged(auth, user => {
    if (user && user.providerData.some(provider => provider.providerId === 'google.com')) {
      listener({ uid: user.uid, label: user.displayName?.trim() || user.email || 'Google account' })
    } else listener(null)
  })
}

export async function signInWithGoogle() {
  if (!env.VITE_FIREBASE_API_KEY) throw new Error('Google sign-in is unavailable.')
  const { auth, sdk } = await loadAuth()
  if (auth.currentUser?.isAnonymous) await loadGuestAuth(auth.currentUser)
  const provider = new sdk.GoogleAuthProvider()
  provider.setCustomParameters({ prompt: 'select_account' })
  return (await sdk.signInWithPopup(auth, provider)).user
}

export async function signOutOfGoogle() {
  const { auth, sdk } = await loadAuth()
  await sdk.signOut(auth)
}

export async function appCheckHeaders(): Promise<Record<string, string>> {
  if (!env.VITE_FIREBASE_API_KEY || !env.VITE_RECAPTCHA_SITE_KEY) return {}
  const [app, sdk] = await Promise.all([firebase(), import('firebase/app-check')])
  check ??= Promise.resolve().then(() => sdk.initializeAppCheck(app, { provider: new sdk.ReCaptchaEnterpriseProvider(env.VITE_RECAPTCHA_SITE_KEY) }))
  const token = await sdk.getLimitedUseToken(await check)
  return { 'X-Firebase-AppCheck': token.token }
}

async function accountUser(signIn: boolean) {
  if (!env.VITE_FIREBASE_API_KEY) throw new Error('Account sign-in is unavailable.')
  const { auth } = await loadAuth()
  const user = auth.currentUser && !auth.currentUser.isAnonymous ? auth.currentUser : signIn ? await signInWithGoogle() : null
  if (!user) throw new Error('Sign in to continue.')
  return user
}

export async function userHeaders(signIn: boolean): Promise<Record<string, string>> {
  const user = await accountUser(signIn)
  return { Authorization: `Bearer ${await user.getIdToken()}` }
}

async function guestUser(previous: User | null) {
  const guest = await loadGuestAuth(previous)
  return guest.auth.currentUser ?? (await guest.sdk.signInAnonymously(guest.auth)).user
}

export async function cutSession(): Promise<{ headers: Record<string, string>; accountUid: string | null }> {
  if (!authEnabled) return { headers: {}, accountUid: null }
  const { auth } = await loadAuth()
  let user = auth.currentUser
  if (closedBeta) user = await accountUser(true)
  else if (!user || user.isAnonymous) user = await guestUser(user)
  return { headers: { Authorization: `Bearer ${await user.getIdToken()}` }, accountUid: user.isAnonymous ? null : user.uid }
}
