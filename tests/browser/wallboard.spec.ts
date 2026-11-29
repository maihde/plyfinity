import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { strFromU8, unzipSync } from 'fflate'
import { parse } from 'yaml'
import { WALLBOARD_KIND } from '../../shared/wallboard'

test('plans and exports five single-layer parts from 3 mm stock', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/neat-french-cleat')
  const boardHeight = page.getByRole('combobox', { name: 'Board height' })
  const thickness = page.getByRole('combobox', { name: 'Stock thickness' })
  const generate = page.getByRole('button', { name: 'Generate cut sheets' })
  await expect(boardHeight).toHaveValue('282')
  await expect(thickness).toHaveValue('6')
  await expect(page.getByRole('img', { name: /1 hook row/ })).toBeVisible()
  await thickness.selectOption('3')
  await page.getByRole('checkbox', { name: 'Add a second hook row' }).check()
  await expect(page.getByRole('img', { name: /2 hook rows/ })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

  await boardHeight.selectOption('462')
  await expect(page.getByRole('status')).toContainText('157 × 469 mm')
  await expect(generate).toBeDisabled()
  const sheetWidth = page.getByRole('spinbutton', { name: 'Sheet width' })
  await sheetWidth.fill('470')
  await sheetWidth.press('Enter')
  await expect(generate).toBeEnabled()
  await expect(page.getByText('Saved on this device')).toBeVisible()
  await page.reload()
  await expect(boardHeight).toHaveValue('462')
  await expect(thickness).toHaveValue('3')
  await expect(sheetWidth).toHaveValue('470')

  const [yamlDownload] = await Promise.all([
    page.waitForEvent('download'), page.getByRole('button', { name: 'Download YAML' }).click(),
  ])
  const job = parse(await readFile((await yamlDownload.path())!, 'utf8'))
  expect(job).toMatchObject({
    kind: WALLBOARD_KIND, stock: { widthMm: 470, thicknessMm: 3 },
    board: { widthMm: 150, heightMm: 462, cleatCount: 2 },
  })
  const [response] = await Promise.all([
    page.waitForResponse(result => result.url().endsWith('/api/v1/wallboard-cut-jobs')), generate.click(),
  ])
  expect(response.status()).toBe(200)
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('img', { name: 'Cut paths for sheet 1' })).toBeVisible()
  const [zipDownload] = await Promise.all([
    page.waitForEvent('download'), dialog.getByRole('button', { name: 'Download ZIP' }).click(),
  ])
  expect(zipDownload.suggestedFilename()).toBe('plyfinity-wallboard-cut-sheets.zip')
  const bytes = await readFile((await zipDownload.path())!)
  expect(bytes.equals(await response.body())).toBe(true)
  const files = unzipSync(bytes)
  const manifest = JSON.parse(strFromU8(files['manifest.json']))
  expect(manifest.kind).toBe(WALLBOARD_KIND)
  expect(manifest.sheets.flatMap((sheet: { parts: { role: string }[] }) => sheet.parts.map(part => part.role)).sort())
    .toEqual(['back-panel', 'bottom-brace', 'left-side', 'right-side', 'top-brace'])
})
