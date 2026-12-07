import { afterEach, describe, expect, it, vi } from 'vitest'
import { copyRoomUrl, getRoomUrl, shareRoomUrl } from './roomLinks'

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('room links', () => {
  it('builds links from the active application origin', () => {
    expect(getRoomUrl('room id', 'https://splitdecision.example')).toBe('https://splitdecision.example/decision/room%20id')
  })

  it('uses the async clipboard on secure contexts', async () => {
    vi.stubGlobal('isSecureContext', true)
    const writeText = vi.fn().mockResolvedValue(undefined)
    await expect(copyRoomUrl('https://example.test/decision/a', { clipboard: { writeText } as unknown as Clipboard })).resolves.toBe(true)
    expect(writeText).toHaveBeenCalledWith('https://example.test/decision/a')
  })

  it('falls back to a selectable manual URL when clipboard copying is unavailable', async () => {
    vi.stubGlobal('isSecureContext', false)
    const result = await shareRoomUrl('http://192.168.1.10:5173/decision/a', {} as Navigator)
    expect(result).toBe('manual')
  })

  it('uses native sharing when available in a secure context', async () => {
    vi.stubGlobal('isSecureContext', true)
    const share = vi.fn().mockResolvedValue(undefined)
    const result = await shareRoomUrl('https://example.test/decision/a', { share: share as Navigator['share'] })
    expect(result).toBe('shared')
    expect(share).toHaveBeenCalledWith({ title: 'Join my SplitDecision room', url: 'https://example.test/decision/a' })
  })
})
