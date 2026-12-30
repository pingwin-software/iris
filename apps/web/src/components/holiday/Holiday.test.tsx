// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '@/i18n'
import { IrisMark } from '@/components/brand/IrisMark'
import { setDecorations } from '@/lib/holiday'
import { HolidayLights, HolidaySetting, Snowfall } from './Holiday'

function screen() {
  const { container } = render(
    <>
      <IrisMark festive />
      <HolidayLights />
      <Snowfall />
      <HolidaySetting />
    </>,
  )
  return {
    up: () => ['.santa-hat', '.iris-holiday-lights', '.iris-snow'].map((s) => container.querySelector(s) !== null),
    box: () => container.querySelector('[role=checkbox]'),
  }
}
const UP = [true, true, true]
const DOWN = [false, false, false]

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  cleanup()
  setDecorations(true)
  vi.useRealTimers()
})

describe('the holiday decorations', () => {
  it('go up at midnight on 24 December in an app left open', () => {
    vi.setSystemTime(new Date(2026, 11, 23, 23, 59, 50))
    const s = screen()
    expect(s.up()).toEqual(DOWN)
    expect(s.box()).toBeNull()
    act(() => vi.advanceTimersByTime(10_000))
    expect(s.up()).toEqual(UP)
    expect(s.box()?.getAttribute('aria-checked')).toBe('true')
  })
  it('come down after 14 January, the switch with them', () => {
    vi.setSystemTime(new Date(2027, 0, 14, 23, 59, 50))
    const s = screen()
    expect(s.up()).toEqual(UP)
    act(() => vi.advanceTimersByTime(10_000))
    expect(s.up()).toEqual(DOWN)
    expect(s.box()).toBeNull()
  })
  it('change over when a device that slept through midnight wakes', () => {
    vi.setSystemTime(new Date(2027, 0, 14, 20, 0))
    const s = screen()
    vi.setSystemTime(new Date(2027, 0, 15, 8, 0))
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    expect(s.up()).toEqual(DOWN)
  })
  it('are switched off and stay off in this browser, and can come back', () => {
    vi.setSystemTime(new Date(2026, 11, 25, 12, 0))
    const s = screen()
    fireEvent.click(s.box()!)
    expect(s.up()).toEqual(DOWN)
    expect(s.box()?.getAttribute('aria-checked')).toBe('false')
    expect(localStorage.getItem('iris.holidayDecorations')).toBe('off')
    fireEvent.click(s.box()!)
    expect(s.up()).toEqual(UP)
  })
  it('leave a mark that is not festive alone', () => {
    vi.setSystemTime(new Date(2026, 11, 25, 12, 0))
    const { container } = render(<IrisMark />)
    expect(container.querySelector('.santa-hat')).toBeNull()
  })
})
