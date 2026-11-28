import type { FirebaseApp } from 'firebase/app'
import type { User } from 'firebase/auth'

const env = import.meta.env
let base: Promise<FirebaseApp> | undefined
function firebase() {
  return base ??= import('firebase/app').then(({ initializeApp }) => initializeApp({
    apiKey: env.VITE_FIREBASE_API_KEY,
    authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: env.VITE_FIREBASE_PROJECT_ID,
    appId: env.VITE_FIREBASE_APP_ID,
  }))
}
let check: Promise<import('firebase/app-check').AppCheck> | undefined

export const paidEnabled = Boolean(env.VITE_FIREBASE_API_KEY && env.VITE_PAID_DXF === 'true')
export const closedBeta = Boolean(env.VITE_FIREBASE_API_KEY && env.VITE_CLOSED_BETA === 'true')
export const publicBeta = Boolean(env.VITE_FIREBASE_API_KEY && !closedBeta)

async function loadAuth() {
  const [app, sdk] = await Promise.all([firebase(), import('firebase/auth')])
  const auth = sdk.getAuth(app)
  await auth.authStateReady()
  return { auth, sdk }
}

function googleAccount(user: User | null): boolean {
  return Boolean(user?.emailVerified && user.providerData.some(provider => provider.providerId === 'google.com'))
}

export async function observeGoogleAccount(listener: (signedIn: boolean) => void) {
  const { auth, sdk } = await loadAuth()
  return sdk.onIdTokenChanged(auth, user => listener(googleAccount(user)))
}

export async function signInWithGoogle() {
  if (!env.VITE_FIREBASE_API_KEY) throw new Error('Google sign-in is unavailable.')
  const { auth, sdk } = await loadAuth()
  const provider = new sdk.GoogleAuthProvider()
  provider.setCustomParameters({ prompt: 'select_account' })
  return (await sdk.signInWithPopup(auth, provider)).user
}

export async function appCheckHeaders(): Promise<Record<string, string>> {
  if (!env.VITE_FIREBASE_API_KEY || !env.VITE_RECAPTCHA_SITE_KEY) return {}
  const [app, sdk] = await Promise.all([firebase(), import('firebase/app-check')])
  check ??= Promise.resolve().then(() => sdk.initializeAppCheck(app, { provider: new sdk.ReCaptchaEnterpriseProvider(env.VITE_RECAPTCHA_SITE_KEY) }))
  const token = await sdk.getLimitedUseToken(await check)
  return { 'X-Firebase-AppCheck': token.token }
}

export async function userHeaders(signIn: boolean): Promise<Record<string, string>> {
  if (!env.VITE_FIREBASE_API_KEY) throw new Error('Account sign-in is unavailable.')
  const { auth } = await loadAuth()
  const user = auth.currentUser && !auth.currentUser.isAnonymous ? auth.currentUser : signIn ? await signInWithGoogle() : null
  if (!user) throw new Error('Sign in to continue.')
  return { Authorization: `Bearer ${await user.getIdToken()}` }
}

export async function cutUserHeaders(): Promise<Record<string, string>> {
  if (closedBeta) return userHeaders(true)
  if (!publicBeta) return {}
  const { auth, sdk } = await loadAuth()
  const user = auth.currentUser ?? (await sdk.signInAnonymously(auth)).user
  return { Authorization: `Bearer ${await user.getIdToken()}` }
}
