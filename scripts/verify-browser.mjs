import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const baseUrl = process.env.SPLITDECISION_TEST_URL || 'http://127.0.0.1:5173'
const projectUrl = process.env.VITE_SUPABASE_URL
const apiKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_ANON_KEY
if (!projectUrl || !apiKey) throw new Error('Set VITE_SUPABASE_URL and a publishable/anon key in .env.local first.')

let browser
try {
  browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
      : {}),
    args: ['--no-sandbox'],
  })
} catch (error) {
  throw new Error('Could not launch Chromium. Run `npx playwright install chromium`, or set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH to an installed Chrome/Chromium binary.', { cause: error })
}
const firstContext = await browser.newContext()
const secondContext = await browser.newContext()
const firstPage = await firstContext.newPage()
const secondPage = await secondContext.newPage()
firstPage.setDefaultTimeout(12000)
secondPage.setDefaultTimeout(12000)
firstPage.setDefaultNavigationTimeout(20000)
secondPage.setDefaultNavigationTimeout(20000)
const pageErrors = []
firstPage.on('pageerror', (error) => pageErrors.push(error.message))
secondPage.on('pageerror', (error) => pageErrors.push(error.message))
let decisionId

async function roomAuthSession(context) {
  return context.pages()[0].evaluate(() => {
    const item = Object.entries(localStorage).find(([key]) => key.endsWith('-auth-token'))
    if (!item) throw new Error('Supabase guest session was not persisted in this browser context.')
    const session = JSON.parse(item[1])
    return { accessToken: session.access_token, refreshToken: session.refresh_token }
  })
}

async function verifyFooter(page) {
  const link = page.getByRole('link', { name: 'View source code on GitHub' })
  await link.waitFor()
  assert.equal(await link.getAttribute('href'), 'https://github.com/mtcla-20/splitdecision')
  assert.equal(await link.getAttribute('target'), '_blank')
  assert.equal(await link.getAttribute('rel'), 'noopener noreferrer')
  assert.equal(await page.locator('.site-footer').count(), 1)
}

try {
  await firstPage.goto(`${baseUrl}/`)
  await verifyFooter(firstPage)
  await firstPage.goto(`${baseUrl}/missing-route`)
  await verifyFooter(firstPage)
  await firstPage.goto(`${baseUrl}/create`)
  await verifyFooter(firstPage)
  const roomTitle = `Two browser guests ${Date.now()}`
  await firstPage.getByRole('button', { name: 'Travel' }).click()
  await firstPage.getByText(/Compare destinations, trip styles/).waitFor()
  await firstPage.getByPlaceholder('Where should we go?').fill(roomTitle)
  await firstPage.getByRole('button', { name: /Coastal weekend/ }).click()
  await firstPage.getByLabel('Option 1').fill('Option One')
  await firstPage.getByLabel('Option 2').fill('Option Two')
  await firstPage.getByRole('button', { name: '＋ Add another option' }).click()
  await firstPage.getByRole('textbox', { name: 'Option 3' }).fill('Option Three')
  const today = new Date()
  const localToday = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  await firstPage.getByLabel(/Decision deadline/).fill(localToday)
  await firstPage.getByRole('button', { name: /Create your decision/ }).click()
  await firstPage.waitForURL(/\/decision\//)
  decisionId = new URL(firstPage.url()).pathname.split('/').at(-1)
  await firstPage.getByText(/Voting deadline:/).waitFor()
  await firstPage.getByText('OPEN ROOM').waitFor()

  await firstPage.goto(`${baseUrl}/decisions`)
  await verifyFooter(firstPage)
  const historyRoom = firstPage.locator('.decision-card').filter({ hasText: roomTitle })
  await historyRoom.waitFor()
  await historyRoom.click()

  await firstPage.getByLabel('Your display name').fill('Browser Guest One')
  await firstPage.getByRole('button', { name: /Join in/ }).click()
  await firstPage.getByRole('heading', { name: 'What do you think, Browser Guest One?' }).waitFor()
  await firstPage.getByLabel('How much more do you prefer Option One than Option Two?').selectOption('5')
  await firstPage.getByLabel('How much more do you prefer Option Two than Option Three?').selectOption('1')
  assert.equal(await firstPage.getByLabel('How much more do you prefer Option One than Option Two?').inputValue(), '5')
  assert.equal(await firstPage.getByLabel('How much more do you prefer Option Two than Option Three?').inputValue(), '1')
  await firstPage.getByRole('checkbox', { name: 'Option Three' }).check()
  await firstPage.getByRole('button', { name: 'Submit my preferences' }).click()
  await firstPage.getByText('Your preferences are in. You can come back and change them any time.').waitFor()
  const firstGuestSession = await roomAuthSession(firstContext)
  const savedOwnRoom = await fetch(`${projectUrl}/rest/v1/rpc/get_decision_room`, {
    method: 'POST',
    headers: { apikey: apiKey, Authorization: `Bearer ${firstGuestSession.accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_decision_id: decisionId }),
  })
  assert.ok(savedOwnRoom.ok, `Could not read the just-submitted room through its guest RPC (HTTP ${savedOwnRoom.status}).`)
  assert.deepEqual((await savedOwnRoom.json()).ownPreference.gapStrengths, [5, 1])
  await firstPage.reload()
  await firstPage.getByRole('heading', { name: 'What do you think, Browser Guest One?' }).waitFor()
  await firstPage.waitForFunction(() => document.querySelector('[aria-label="How much more do you prefer Option Two than Option Three?"]')?.value === '1', null, { timeout: 12000 })
  assert.equal(await firstPage.getByLabel('How much more do you prefer Option One than Option Two?').inputValue(), '5')
  assert.equal(await firstPage.getByLabel('How much more do you prefer Option Two than Option Three?').inputValue(), '1')

  const sharedUrl = firstPage.url()
  await secondPage.goto(sharedUrl)
  await verifyFooter(secondPage)
  await secondPage.getByText('Browser Guest One').waitFor()
  await secondPage.getByLabel('Your display name').fill('Browser Guest Two')
  await secondPage.getByRole('button', { name: /Join in/ }).click()
  await secondPage.getByRole('heading', { name: 'What do you think, Browser Guest Two?' }).waitFor()
  await secondPage.getByRole('button', { name: 'Move Option Three up' }).click()
  await secondPage.getByRole('button', { name: 'Move Option Three up' }).click()
  await secondPage.getByRole('button', { name: 'Submit my preferences' }).click()
  await secondPage.getByText('Your preferences are in. You can come back and change them any time.').waitFor()
  await secondPage.waitForFunction(() => Boolean(document.querySelector('#results .winner-card h3, #results .no-feasible')), null, { timeout: 12000 })

  const secondGuestWinner = await secondPage.locator('#results .winner-card h3').innerText()
  assert.equal(secondGuestWinner, 'Option One')
  assert.match(await secondPage.locator('#results .results-count').innerText(), /2 voices included/)

  await firstPage.waitForFunction(() => document.querySelector('#results .results-count')?.textContent?.includes('2 voices included'), null, { timeout: 16000 })
  assert.equal(await firstPage.locator('#results .winner-card h3').innerText(), 'Option One')
  assert.equal(await secondPage.locator('#results .spread-cell').count(), 3)

  await secondPage.reload()
  await secondPage.getByRole('heading', { name: 'What do you think, Browser Guest Two?' }).waitFor()
  assert.match(await secondPage.locator('#results .results-count').innerText(), /2 voices included/)
  await secondPage.setViewportSize({ width: 390, height: 844 })
  await verifyFooter(secondPage)
  const mobileWidth = await secondPage.evaluate(() => ({ viewport: document.documentElement.clientWidth, content: document.documentElement.scrollWidth }))
  assert.ok(mobileWidth.content <= mobileWidth.viewport, `Mobile room layout overflows horizontally: ${JSON.stringify(mobileWidth)}`)
  const footerRect = await secondPage.locator('.site-footer').boundingBox()
  assert.ok(footerRect && footerRect.width <= 390, 'Mobile footer should fit within the viewport.')

  const confirmDialog = firstPage.waitForEvent('dialog').then((dialog) => dialog.accept())
  await Promise.all([firstPage.getByRole('button', { name: 'Finalize voting' }).click(), confirmDialog])
  await secondPage.getByText('The creator finalized this decision.').waitFor()
  assert.equal(await secondPage.getByRole('button', { name: 'Update my preferences' }).count(), 0)
  assert.deepEqual(pageErrors, [])

  console.log('PASS: shared GitHub footer on home/create/history/room/fallback routes, safe link attributes and mobile fit, plus category suggestions, deadlines, weighted preferences, synchronized results/spread, creator finalization, and persistence verified across isolated browser profiles.')
} finally {
  if (decisionId) {
    try {
      const { accessToken } = await roomAuthSession(firstContext)
      const cleanup = await fetch(`${projectUrl}/rest/v1/rpc/delete_own_decision`, {
        method: 'POST',
        headers: { apikey: apiKey, Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_decision_id: decisionId }),
        signal: AbortSignal.timeout(10000),
      })
      if (!cleanup.ok) console.error(`Temporary room cleanup failed (HTTP ${cleanup.status}).`)
    } catch (error) {
      console.error(`Temporary room cleanup failed: ${error instanceof Error ? error.message : 'unknown error'}`)
    }
  }
  await firstContext.close()
  await secondContext.close()
  await browser.close()
}
