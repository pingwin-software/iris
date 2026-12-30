// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import '@testing-library/jest-dom/vitest'
import { sr } from '@/i18n/locales/sr'
import type { SystemUpdate } from '@/types/system'
import { SystemUpdateSettings } from './SystemUpdateSettings'
import '@/i18n'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const words = sr.settings.update
const say = (text: string, version: string) => text.replace('{{version}}', version)
const idle: SystemUpdate = {
  enabled: true,
  online: true,
  state: 'idle',
  currentVersion: '2.0.0',
  availableVersion: '2.1.0',
  targetVersion: null,
  checkedAt: '2026-12-30T10:00:00Z',
  finishedAt: null,
}

describe('SystemUpdateSettings', () => {
  it('shows nothing on the hosted system', async () => {
    const getSystemUpdate = vi.fn(async () => ({ ...idle, enabled: false }))
    vi.stubGlobal('api', { getSystemUpdate })
    const { container } = render(<SystemUpdateSettings />)
    await waitFor(() => expect(getSystemUpdate).toHaveBeenCalled())
    expect(container).toBeEmptyDOMElement()
  })

  it('asks first, then follows the update while Iris is down', async () => {
    const user = userEvent.setup()
    const requested: SystemUpdate = { ...idle, state: 'requested', targetVersion: '2.1.0' }
    const getSystemUpdate = vi
      .fn<() => Promise<SystemUpdate>>()
      .mockResolvedValueOnce(idle)
      .mockResolvedValueOnce({ ...requested, state: 'installing' })
      .mockRejectedValueOnce(new Error('502'))
      .mockResolvedValue({ ...idle, state: 'succeeded', currentVersion: '2.1.0', availableVersion: null, targetVersion: '2.1.0' })
    const startSystemUpdate = vi.fn(async () => requested)
    vi.stubGlobal('api', { getSystemUpdate, startSystemUpdate })
    render(<SystemUpdateSettings pollMs={20} />)

    await user.click(await screen.findByRole('button', { name: words.button }))
    expect(startSystemUpdate).not.toHaveBeenCalled()
    await user.click(screen.getAllByRole('button', { name: words.button }).at(-1)!)
    expect(startSystemUpdate).toHaveBeenCalledWith('2.1.0')
    expect(await screen.findByText(say(words.state.succeeded, '2.1.0'))).toBeInTheDocument()
    expect(screen.getByRole('button', { name: words.reload })).toBeInTheDocument()
  })

  it('says when the old version was brought back, and when the updater is off', async () => {
    vi.stubGlobal('api', {
      getSystemUpdate: async () => ({ ...idle, state: 'rolled-back', targetVersion: '2.1.0', online: false }),
    })
    render(<SystemUpdateSettings />)
    expect(await screen.findByText(say(words.state['rolled-back'], '2.1.0'))).toBeInTheDocument()
    expect(screen.getByText(words.offline)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: words.button })).not.toBeInTheDocument()
  })
})
