import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { strFromU8, unzipSync } from 'fflate'
import { parse } from 'yaml'
import { WALLBOARD_KIND } from '../../shared/wallboard'

test('configures shelves per board, restores the draft, and exports the shelf joinery', async ({ page }) => {
  await page.goto('/neat-french-cleat')
  const count = page.getByRole('combobox', { name: 'Shelves' })
  const depth = page.getByRole('spinbutton', { name: 'Shelf depth' })
  const supports = page.getByRole('combobox', { name: 'Shelf supports' })
  const first = page.getByRole('button', { name: 'Select Wallboard 1 on wall' })
  await expect(count).toBeEnabled()
  await page.getByRole('combobox', { name: 'Stock thickness' }).selectOption('3')
  await expect(count).toHaveValue('0')
  await count.selectOption('2')
  await expect(supports).toHaveValue('standard')
  await supports.selectOption('slim')
  await count.selectOption('3')
  await count.selectOption('2')
  await expect(depth).toHaveValue('100')
  await depth.fill('140')
  await depth.press('Enter')
  await expect(first.locator('.wallboard-shelf-guide')).toHaveCount(2)
  await page.getByRole('button', { name: 'Add board' }).click()
  await expect(count).toHaveValue('0')
  await expect(page.getByText('Saved on this device')).toBeVisible()
  await page.reload()
  await expect(first.locator('.wallboard-shelf-guide')).toHaveCount(2)
  await expect(count).toHaveValue('2')
  await expect(depth).toHaveValue('140')
  await expect(supports).toHaveValue('slim')

  const [download] = await Promise.all([
    page.waitForEvent('download'), page.getByRole('button', { name: 'Download YAML' }).click(),
  ])
  const job = parse(await readFile((await download.path())!, 'utf8'))
  expect(job.boards[0].shelves).toEqual({ count: 2, depthMm: 140, supportStyle: 'slim' })
  expect(job.boards[1].shelves).toBeUndefined()

  const [response] = await Promise.all([
    page.waitForResponse(result => result.url().endsWith('/api/v1/wallboard-cut-jobs')),
    page.getByRole('button', { name: 'Generate cut sheets' }).click(),
  ])
  expect(response.status()).toBe(200)
  await expect(page.getByRole('img', { name: 'Cut paths for sheet 1' })).toBeVisible()
  const files = unzipSync(await response.body())
  const manifest = JSON.parse(strFromU8(files['manifest.json']))
  expect(manifest.stock.thicknessMm).toBe(3)
  const parts: { boardId: string; role: string }[] = manifest.sheets.flatMap((sheet: { parts: object[] }) => sheet.parts)
  expect(parts.filter(part => part.boardId === job.boards[0].id).map(part => part.role).sort()).toEqual([
    'back-panel', 'bottom-brace', 'bottom-shelf', 'left-side', 'right-side', 'shelf-1',
    'shelf-left-support', 'shelf-right-support', 'top-brace',
  ])
  expect(parts.filter(part => part.boardId === job.boards[1].id)).toHaveLength(5)
  await page.getByRole('button', { name: 'Close preview' }).click()
  await count.selectOption('0')
  page.once('dialog', dialog => dialog.accept())
  await page.getByLabel('Wallboard YAML file').setInputFiles((await download.path())!)
  await expect(count).toHaveValue('2')
  await expect(depth).toHaveValue('140')
  await expect(supports).toHaveValue('slim')
})

test('packs enabled wallboards of different sizes, including an unplaced board', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/neat-french-cleat')
  const boardHeight = page.getByRole('combobox', { name: 'Board height' })
  const thickness = page.getByRole('combobox', { name: 'Stock thickness' })
  const generate = page.getByRole('button', { name: 'Generate cut sheets' })
  await expect(boardHeight).toHaveValue('282')
  await expect(thickness).toHaveValue('6')
  await expect(page.getByRole('spinbutton', { name: 'Cleat rows' })).toHaveValue('4')
  await expect(page.getByRole('spinbutton', { name: 'Rail length' })).toHaveValue('1200')
  await expect(page.getByRole('button', { name: 'Select Wallboard 1 on wall' })).toBeVisible()
  await thickness.selectOption('3')
  const name = page.getByRole('textbox', { name: 'Board name' })
  await page.getByRole('button', { name: 'Add board' }).click()
  await name.fill('Tall storage')
  await name.press('Enter')
  await boardHeight.selectOption('462')
  await page.getByRole('combobox', { name: 'Board width' }).selectOption('222')
  await expect(page.getByRole('status')).toContainText('Tall storage. The back panel needs at least 229 × 469 mm')
  await expect(generate).toBeDisabled()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

  await page.getByRole('button', { name: 'Add board' }).click()
  await name.fill('Later')
  await name.press('Enter')
  await page.getByRole('checkbox', { name: 'Output Later' }).uncheck()
  const railLength = page.getByRole('spinbutton', { name: 'Rail length' })
  await railLength.fill('150')
  await railLength.press('Enter')
  await expect(page.getByRole('button', { name: /Tall storage.*Unplaced/ })).toBeVisible()
  const sheetWidth = page.getByRole('spinbutton', { name: 'Sheet width' })
  await sheetWidth.fill('470')
  await sheetWidth.press('Enter')
  await expect(generate).toBeEnabled()
  await expect(page.getByText('Saved on this device')).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: /Tall storage.*Unplaced/ }).click()
  await expect(boardHeight).toHaveValue('462')
  await expect(thickness).toHaveValue('3')
  await expect(sheetWidth).toHaveValue('470')
  await expect(page.getByRole('checkbox', { name: 'Output Later' })).not.toBeChecked()
  await expect(page.getByText('2 wallboards selected for cutting')).toBeVisible()

  const [yamlDownload] = await Promise.all([
    page.waitForEvent('download'), page.getByRole('button', { name: 'Download YAML' }).click(),
  ])
  const job = parse(await readFile((await yamlDownload.path())!, 'utf8'))
  expect(job).toMatchObject({
    version: 2, kind: WALLBOARD_KIND, stock: { widthMm: 470, thicknessMm: 3 },
    boards: [
      { widthMm: 150, heightMm: 282, cleatCount: 1, name: 'Wallboard 1' },
      { widthMm: 222, heightMm: 462, cleatCount: 2, name: 'Tall storage' },
    ],
  })
  expect(Object.keys(job.boards[0]).sort()).toEqual(['cleatCount', 'heightMm', 'id', 'name', 'widthMm'])
  expect(job.wall).toBeUndefined()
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
  const parts = manifest.sheets.flatMap((sheet: { parts: { boardId: string; boardName: string; role: string }[] }) => sheet.parts)
  expect([...new Set(parts.map((part: { boardId: string }) => part.boardId))].sort())
    .toEqual(job.boards.map((board: { id: string }) => board.id).sort())
  for (const board of job.boards) {
    expect(parts.find((part: { boardId: string; role: string }) => part.boardId === board.id && part.role === 'back-panel')
      .boardName).toBe(board.name)
    expect(parts.filter((part: { boardId: string }) => part.boardId === board.id).map((part: { role: string }) => part.role).sort())
      .toEqual(['back-panel', 'bottom-brace', 'left-side', 'right-side', 'top-brace'])
  }
  expect(manifest.sheets.map((sheet: { file: string }) => strFromU8(files[sheet.file])).join('')
    .match(/data-operation="etch"/g)).toHaveLength(2)
  const preview = await dialog.getByRole('img', { name: 'Cut paths for sheet 1' })
    .evaluate(async image => (await fetch((image as HTMLImageElement).src)).text())
  expect(preview).toBe(strFromU8(files[manifest.sheets[0].file]))
})

test('selects, duplicates, drags, and repositions boards with keyboard controls', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 950 })
  await page.goto('/neat-french-cleat')
  const view = page.getByRole('group', { name: 'Cleat rows and mounted wallboards' })
  const first = view.getByRole('button', { name: 'Select Wallboard 1 on wall' })
  const second = view.getByRole('button', { name: 'Select Wallboard 2 on wall' })
  await page.getByRole('button', { name: 'Add board' }).click()
  await expect(second).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Duplicate board' }).click()
  await expect(view.getByRole('button', { name: 'Select Wallboard 2 copy on wall' })).toBeVisible()
  await page.getByRole('button', { name: 'Remove board' }).click()
  await expect(view.getByRole('button', { name: 'Select Wallboard 2 copy on wall' })).toHaveCount(0)
  await first.press('Enter')
  await expect(page.getByRole('button', { name: /^Wallboard 1\b/ })).toHaveAttribute('aria-pressed', 'true')

  const box = (await second.boundingBox())!
  const scale = await view.evaluate(element => (element as unknown as SVGSVGElement).getScreenCTM()!.a)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 72 * scale, box.y + box.height / 2 + 288 * scale, { steps: 6 })
  await page.mouse.up()
  await expect(second).toHaveAttribute('data-top-row', '3')
  expect(Math.abs(Number(await second.getAttribute('data-left-mm')) - 222)).toBeLessThan(4)
  await expect(page.getByRole('button', { name: /^Wallboard 2\b/ })).toHaveAttribute('aria-pressed', 'true')

  const hookRow = page.getByRole('combobox', { name: 'Top hook row' })
  await hookRow.press('Home')
  await expect(hookRow).toHaveValue('0')
  const left = page.getByRole('spinbutton', { name: 'Left position' })
  const move = page.getByRole('button', { name: 'Move board', exact: true })
  await left.fill('0')
  await left.press('Enter')
  await move.press('Enter')
  await expect(page.getByRole('status')).toContainText('overlaps')
  await expect(second).toHaveAttribute('data-top-row', '3')
  await left.fill('300')
  await left.press('Enter')
  await move.press('Enter')
  await expect(second).toHaveAttribute('data-top-row', '1')
  await expect(second).toHaveAttribute('data-left-mm', '300')

  const length = page.getByRole('spinbutton', { name: 'Rail length' })
  await length.fill('150')
  await length.press('Enter')
  await expect(page.getByRole('button', { name: /^Wallboard 2.*Unplaced/ })).toBeVisible()
  await expect(second).toHaveCount(0)
  await page.getByRole('button', { name: 'Find space' }).press('Enter')
  await expect(second).toHaveAttribute('data-top-row', '3')
  await expect(second).toHaveAttribute('data-left-mm', '0')
  await expect(page.getByText('Saved on this device')).toBeVisible()
  await page.reload()
  await expect(second).toHaveAttribute('data-top-row', '3')
  await expect(length).toHaveValue('150')
})

test('migrates a saved single-board draft and still accepts v1 YAML at the API', async ({ page }) => {
  const yaml = await readFile('engine/fixtures/wallboard.yaml', 'utf8')
  const oldDraft = parse(yaml)
  await page.goto('/about')
  await page.evaluate(draft => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('plyfinity', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('projects')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const transaction = db.transaction('projects', 'readwrite')
      transaction.objectStore('projects').put(draft, 'wallboard-draft')
      transaction.oncomplete = () => { db.close(); resolve() }
      transaction.onabort = () => reject(transaction.error)
    }
  }), oldDraft)
  await page.goto('/neat-french-cleat')
  await expect(page.getByRole('button', { name: 'Select Wallboard 1 on wall' })).toHaveAttribute('data-top-row', '1')
  await expect(page.getByRole('combobox', { name: 'Stock thickness' })).toHaveValue('3')
  await expect(page.getByRole('checkbox', { name: 'Add a second hook row' })).toBeChecked()
  const response = await page.request.post('/api/v1/wallboard-cut-jobs', { data: yaml, headers: { 'Content-Type': 'application/yaml' } })
  expect(response.ok()).toBe(true)
  const manifest = JSON.parse(strFromU8(unzipSync(await response.body())['manifest.json']))
  expect(manifest.sheets.flatMap((sheet: { parts: { boardId: string }[] }) => sheet.parts.map(part => part.boardId)))
    .toEqual(Array(5).fill(oldDraft.board.id))
})

test('imports wallboard YAML locally, preserves the wall, and exports the restored boards', async ({ page }) => {
  await page.goto('/neat-french-cleat')
  const upload = page.getByRole('button', { name: 'Upload YAML', exact: true })
  const name = page.getByRole('textbox', { name: 'Board name' })
  const length = page.getByRole('spinbutton', { name: 'Rail length' })
  await length.fill('150')
  await length.press('Enter')
  await name.fill('Original board')
  await name.press('Enter')
  const file = async (contents: Buffer) => {
    const chooser = page.waitForEvent('filechooser')
    await upload.click()
    await (await chooser).setFiles({ name: 'wallboards.yml', mimeType: 'application/yaml', buffer: contents })
  }

  await file(Buffer.from('stock: &sheet {widthMm: 300}\nboard: *sheet\n'))
  await expect(page.getByRole('status')).toContainText('single YAML document')
  await expect(name).toHaveValue('Original board')

  const fixture = await readFile('engine/fixtures/mixed-wallboards.yaml', 'utf8')
  const imported = Buffer.from(fixture.replace('depthMm: 470', 'depthMm: 300'))
  page.once('dialog', dialog => dialog.dismiss())
  await file(imported)
  await expect(upload).toBeEnabled()
  await expect(name).toHaveValue('Original board')
  page.once('dialog', dialog => dialog.accept())
  await file(imported)

  await expect(name).toHaveValue('Étage & small tools')
  await expect(length).toHaveValue('150')
  await expect(page.getByRole('button', { name: /Sockets.*Unplaced/ })).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Stock thickness' })).toHaveValue('3')
  await expect(page.getByRole('status')).toContainText('Sockets. The back panel needs at least')
  const generate = page.getByRole('button', { name: 'Generate cut sheets' })
  await expect(generate).toBeDisabled()
  const depth = page.getByRole('spinbutton', { name: 'Sheet depth' })
  await depth.fill('470')
  await depth.press('Enter')
  await expect(page.getByText('Saved on this device')).toBeVisible()
  await page.reload()
  await expect(length).toHaveValue('150')
  await expect(name).toHaveValue('Étage & small tools')

  const result = page.waitForResponse(response => response.url().endsWith('/api/v1/wallboard-cut-jobs'))
  await generate.click()
  const response = await result
  expect(response.ok()).toBe(true)
  const manifest = JSON.parse(strFromU8(unzipSync(await response.body())['manifest.json']))
  expect(new Set(manifest.sheets.flatMap((sheet: { parts: { boardId: string }[] }) => sheet.parts.map(part => part.boardId))))
    .toEqual(new Set(['short-board', 'tall-board']))

  await page.getByRole('button', { name: 'Close preview' }).click()
  page.once('dialog', dialog => dialog.accept())
  await file(await readFile('engine/fixtures/wallboard.yaml'))
  await expect(name).toHaveValue('Wallboard 1')
  await expect(page.getByRole('checkbox', { name: 'Add a second hook row' })).toBeChecked()
  await expect(page.getByText('1 wallboard selected for cutting')).toBeVisible()
})
