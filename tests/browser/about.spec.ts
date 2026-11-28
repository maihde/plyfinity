import { expect, test } from '@playwright/test'

test('serves the About page and its resource links without JavaScript', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, javaScriptEnabled: false, viewport: { width: 320, height: 720 } })
  try {
    const page = await context.newPage()
    const response = await page.goto('/about')
    expect(response?.ok()).toBe(true)
    await expect(page).toHaveTitle('About PlyFinity')
    await expect(page.getByRole('heading', { name: 'About PlyFinity' })).toBeVisible()
    await expect(page.getByRole('main')).toContainText('300 × 300 mm usable cut area')
    await expect(page.getByRole('heading', { name: 'Gridfinity Refined grids' })).toBeVisible()

    const links = [
      ['Drawerkit', 'https://drawerkit.com/gridfinity'],
      ['Bad Ass Box Maker', 'https://starthere00.com/tools/box-maker'],
      ['Boxes.py online generators', 'https://boxes.hackerspace-bamberg.de/Menu?language=en'],
      ['LaserCut Gridfinity Refined on Printables', 'https://www.printables.com/model/1286133-lasercut-gridfinity-refined'],
    ]
    for (const [name, href] of links) {
      await expect(page.getByRole('link', { name, exact: true })).toHaveAttribute('href', href)
    }
    expect(await page.locator('html').evaluate(element => element.scrollWidth)).toBe(320)
    expect((await page.reload())?.ok()).toBe(true)
    await expect(page.getByRole('heading', { name: 'About PlyFinity' })).toBeVisible()
  } finally {
    await context.close()
  }
})

test('opens About from the planner by keyboard and restores the saved draft on return', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/')
  await expect(page.getByText('Saved on this device')).toBeVisible()
  const header = page.getByRole('banner')
  expect(await header.evaluate(element => element.scrollWidth === element.clientWidth)).toBe(true)

  const drawerName = page.getByRole('textbox', { name: 'Drawer name' })
  await drawerName.fill('Workshop drawer')
  await drawerName.press('Enter')
  await expect(page.getByRole('button', { name: 'Workshop drawer', exact: true })).toBeVisible()

  await page.getByRole('link', { name: 'About', exact: true }).press('Enter')
  await expect(page.getByRole('heading', { name: 'About PlyFinity' })).toBeVisible()
  await page.getByRole('link', { name: 'Open planner' }).press('Enter')
  await expect(drawerName).toHaveValue('Workshop drawer')
})
