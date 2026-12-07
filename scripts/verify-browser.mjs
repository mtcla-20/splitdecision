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

try {
  await firstPage.goto(`${baseUrl}/create`)
  await firstPage.getByPlaceholder('e.g. Where should we go for dinner?').fill(`Two browser guests ${Date.now()}`)
  await firstPage.getByLabel('Option 1').fill('Option One')
  await firstPage.getByLabel('Option 2').fill('Option Two')
  await firstPage.getByRole('button', { name: '＋ Add another option' }).click()
  await firstPage.getByRole('textbox', { name: 'Option 3' }).fill('Option Three')
  await firstPage.getByRole('button', { name: /Create your decision/ }).click()
  await firstPage.waitForURL(/\/decision\//)
  decisionId = new URL(firstPage.url()).pathname.split('/').at(-1)

  await firstPage.getByLabel('Your display name').fill('Browser Guest One')
  await firstPage.getByRole('button', { name: /Join in/ }).click()
  await firstPage.getByRole('heading', { name: 'What do you think, Browser Guest One?' }).waitFor()
  await firstPage.getByRole('checkbox', { name: 'Option Three' }).check()
  await firstPage.getByRole('button', { name: 'Submit my preferences' }).click()
  await firstPage.getByText('Your preferences are in. You can come back and change them any time.').waitFor()

  const sharedUrl = firstPage.url()
  await secondPage.goto(sharedUrl)
  await secondPage.getByText('Browser Guest One').waitFor()
  await secondPage.getByLabel('Your display name').fill('Browser Guest Two')
  await secondPage.getByRole('button', { name: /Join in/ }).click()
  await secondPage.getByRole('heading', { name: 'What do you think, Browser Guest Two?' }).waitFor()
  await secondPage.getByRole('button', { name: 'Move Option Three up' }).click()
  await secondPage.getByRole('button', { name: 'Move Option Three up' }).click()
  await secondPage.getByRole('button', { name: 'Submit my preferences' }).click()
  await secondPage.getByText('Your preferences are in. You can come back and change them any time.').waitFor()
  await secondPage.locator('#results .winner-card h3').waitFor()

  const secondGuestWinner = await secondPage.locator('#results .winner-card h3').innerText()
  assert.equal(secondGuestWinner, 'Option One')
  assert.match(await secondPage.locator('#results .results-count').innerText(), /2 voices included/)

  await firstPage.waitForFunction(() => document.querySelector('#results .results-count')?.textContent?.includes('2 voices included'), null, { timeout: 16000 })
  assert.equal(await firstPage.locator('#results .winner-card h3').innerText(), 'Option One')

  await secondPage.reload()
  await secondPage.getByRole('heading', { name: 'What do you think, Browser Guest Two?' }).waitFor()
  assert.match(await secondPage.locator('#results .results-count').innerText(), /2 voices included/)
  await secondPage.setViewportSize({ width: 390, height: 844 })
  const mobileWidth = await secondPage.evaluate(() => ({ viewport: document.documentElement.clientWidth, content: document.documentElement.scrollWidth }))
  assert.ok(mobileWidth.content <= mobileWidth.viewport, `Mobile room layout overflows horizontally: ${JSON.stringify(mobileWidth)}`)
  assert.deepEqual(pageErrors, [])

  console.log('PASS: two isolated Chrome browser profiles created/joined the same persistent room, submitted independent preferences, synchronized shared results, retained guest identity after reload, and rendered the room without horizontal overflow at a 390px viewport.')
} finally {
  if (decisionId) {
    try {
      const { accessToken } = await roomAuthSession(firstContext)
      const cleanup = await fetch(`${projectUrl}/rest/v1/rpc/delete_own_decision`, {
        method: 'POST',
        headers: { apikey: apiKey, Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_decision_id: decisionId }),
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
