export function getRoomUrl(roomId: string, origin = window.location.origin): string {
  return new URL(`/decision/${encodeURIComponent(roomId)}`, origin).toString()
}

type BrowserLinkApis = Partial<Pick<Navigator, 'clipboard' | 'share' | 'canShare'>>

function legacyCopy(text: string): boolean {
  if (typeof document === 'undefined') return false
  const input = document.createElement('textarea')
  input.value = text
  input.setAttribute('readonly', '')
  input.style.position = 'fixed'
  input.style.opacity = '0'
  document.body.appendChild(input)
  input.select()
  input.setSelectionRange(0, input.value.length)
  let copied = false
  try { copied = document.execCommand('copy') } catch { copied = false }
  input.remove()
  return copied
}

export async function copyRoomUrl(url: string, apis: BrowserLinkApis = navigator): Promise<boolean> {
  if (globalThis.isSecureContext && apis.clipboard?.writeText) {
    try { await apis.clipboard.writeText(url); return true } catch { /* Use the legacy path below. */ }
  }
  return legacyCopy(url)
}

export async function shareRoomUrl(url: string, apis: BrowserLinkApis = navigator): Promise<'shared' | 'copied' | 'manual'> {
  if (globalThis.isSecureContext && apis.share) {
    try {
      await apis.share({ title: 'Join my SplitDecision room', url })
      return 'shared'
    } catch (error) {
      // A user cancelling the native share sheet is not a failure and should not
      // unexpectedly copy or open a fallback over the dismissed sheet.
      if (error instanceof DOMException && error.name === 'AbortError') return 'shared'
    }
  }
  if (await copyRoomUrl(url, apis)) return 'copied'
  return 'manual'
}
