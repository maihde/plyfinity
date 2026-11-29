import { expect, test, type Page } from '@playwright/test'
import { EXPORT_LIMIT_CODES } from '../../shared/export-limits'

async function signInUsingEmulator(page: Page, email: string, name?: string) {
  const signIn = page.getByRole('button', { name: 'Sign in with Google', exact: true })
  const [popup] = await Promise.all([page.waitForEvent('popup'), signIn.press('Enter')])
  await popup.waitForURL(/\/emulator\/auth\/handler/)
  expect(new URL(popup.url()).origin).toBe(process.env.PLYFINITY_AUTH_EMULATOR_URL)
  await popup.getByRole('button', { name: 'Add new account' }).click()
  await popup.locator('#email-input').fill(email)
  if (name) await popup.locator('#display-name-input').fill(name)
  await popup.locator('#sign-in').click()
}

function identityFromAuthorization(bearer: string) {
  const claim = JSON.parse(Buffer.from(bearer.split('.')[1], 'base64url').toString())
  return { uid: claim.sub, provider: claim.firebase.sign_in_provider }
}

test('shows the Google account in the header and restores the same guest after sign-out', async ({ page }) => {
  test.skip(!process.env.PLYFINITY_AUTH_EMULATOR_URL, 'Run with the Firebase Auth emulator and a configured Vite server.')
  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/')
  await expect(page.getByText('Saved on this device')).toBeVisible()
  const header = page.getByRole('banner')
  const account = header.getByRole('group', { name: 'Google account' })
  const signIn = account.getByRole('button', { name: 'Sign in with Google', exact: true })
  const signOut = account.getByRole('button', { name: 'Sign out', exact: true })
  await expect(signIn).toBeVisible()
  expect(await account.evaluate(group => group.previousElementSibling?.textContent?.trim())).toBe('New project')
  await expect(page.getByRole('region', { name: 'Cut job' }).getByRole('button', { name: 'Sign in with Google' })).toHaveCount(0)

  const drawerName = page.getByRole('textbox', { name: 'Drawer name' })
  await drawerName.fill('Saved for account switching')
  await drawerName.press('Enter')
  const received: Array<{ uid: string; provider: string }> = []
  await page.route('**/api/v1/cut-jobs', async route => {
    received.push(identityFromAuthorization(route.request().headers().authorization))
    if (received.length === 1) {
      await route.fulfill({ status: 429, headers: { 'Retry-After': '60' }, json: { error: { code: EXPORT_LIMIT_CODES.guest } } })
    } else {
      await route.fulfill({ status: 503, json: { error: { message: 'Test export received.' } } })
    }
  })
  const generate = page.getByRole('button', { name: 'Generate cut sheets' })
  await generate.click()
  await expect(page.getByRole('status')).toContainText('Sign in with Google in the header')
  expect(received[0].provider).toBe('anonymous')

  const name = 'Taylor Workshop With A Long Account Name'
  await signInUsingEmulator(page, `planner-${Date.now()}@example.test`, name)
  const identity = account.getByText(name, { exact: true })
  await expect(identity).toHaveAttribute('title', name)
  await expect(signOut).toBeFocused()
  expect(await header.evaluate(element => element.scrollWidth === element.clientWidth)).toBe(true)
  await generate.click()
  await expect(page.getByRole('status')).toHaveText('Test export received.')
  expect(received[1].provider).toBe('google.com')

  await page.reload()
  await expect(identity).toBeVisible()
  await signOut.press('Enter')
  await expect(signIn).toBeFocused()
  await expect(identity).toBeHidden()
  await expect(drawerName).toHaveValue('Saved for account switching')
  await generate.click()
  await expect(page.getByRole('status')).toHaveText('Test export received.')
  expect(received[2]).toEqual(received[0])
  await page.reload()
  await expect(signIn).toBeVisible()
})

test('preserves a guest from the previous planner when Google sign-in comes first', async ({ page }) => {
  test.skip(!process.env.PLYFINITY_AUTH_EMULATOR_URL, 'Run with the Firebase Auth emulator and a configured Vite server.')
  const [sdkRequest] = await Promise.all([
    page.waitForRequest(request => new URL(request.url()).pathname.endsWith('/firebase_auth.js')),
    page.goto('/'),
  ])
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible()
  const uid = await page.evaluate(async sdkUrl => {
    const sdk = await import(sdkUrl)
    return (await sdk.signInAnonymously(sdk.getAuth())).user.uid as string
  }, sdkRequest.url())

  const email = `workshop-${Date.now()}@example.test`
  await signInUsingEmulator(page, email)
  const account = page.getByRole('group', { name: 'Google account' })
  await expect(account.getByText(email, { exact: true })).toBeVisible()
  await account.getByRole('button', { name: 'Sign out' }).click()

  await page.route('**/api/v1/cut-jobs', route => route.fulfill({ status: 503 }))
  const [request] = await Promise.all([
    page.waitForRequest(request => request.url().endsWith('/api/v1/cut-jobs') && request.method() === 'POST'),
    page.getByRole('button', { name: 'Generate cut sheets' }).click(),
  ])
  expect(identityFromAuthorization((await request.allHeaders()).authorization)).toEqual({ uid, provider: 'anonymous' })
})
