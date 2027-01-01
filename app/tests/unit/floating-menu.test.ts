import { describe, expect, it } from 'vitest'
import { computeMenuPosition } from '../../src/renderer/components/menuPosition'

const viewport = { width: 1280, height: 800 }
const menu = { width: 236, height: 140 }

describe('computeMenuPosition (⋯ portal menu placement)', () => {
  it('opens below the trigger, right-aligned, when there is room', () => {
    const anchor = { left: 900, top: 100, right: 930, bottom: 128 }
    expect(computeMenuPosition(anchor, menu, viewport)).toEqual({
      left: 930 - 236, // right-aligned to the trigger
      top: 128 + 6     // below with the 6px gap
    })
  })

  it('flips above the trigger when the space below cannot fit the panel', () => {
    const anchor = { left: 900, top: 700, right: 930, bottom: 728 }
    const pos = computeMenuPosition(anchor, menu, viewport)
    expect(pos.top).toBe(700 - 140 - 6)
    expect(pos.top + menu.height).toBeLessThanOrEqual(viewport.height - 8)
  })

  it('stays below when below is tight but above has even less room, clamped into the viewport', () => {
    // Trigger near the top edge: flipping would point the menu off-screen.
    const anchor = { left: 640, top: 30, right: 664, bottom: 54 }
    const pos = computeMenuPosition(anchor, { width: 236, height: 700 }, viewport)
    expect(pos.top).toBeGreaterThanOrEqual(54 + 6) // below the trigger when unclamped
    expect(pos.top + 700).toBeLessThanOrEqual(viewport.height - 8) // clamped bottom
  })

  it('clamps the right edge so the menu never overflows the screen', () => {
    // Right-aligned trigger near the edge still fits: menu hugs the trigger.
    const anchor = { left: 1200, top: 100, right: 1260, bottom: 128 }
    const pos = computeMenuPosition(anchor, menu, viewport)
    expect(pos.left).toBe(1260 - 236)
    expect(pos.left + menu.width).toBeLessThanOrEqual(viewport.width - 8)
    // Trigger running off the right edge: the menu clamps into the viewport.
    const off = computeMenuPosition({ left: 1260, top: 100, right: 1320, bottom: 128 }, menu, viewport)
    expect(off.left).toBe(viewport.width - menu.width - 8)
    expect(off.left).toBeGreaterThanOrEqual(8)
  })

  it('clamps the left edge for narrow viewports', () => {
    const narrow = { width: 300, height: 600 }
    const anchor = { left: 10, top: 100, right: 40, bottom: 128 }
    const pos = computeMenuPosition(anchor, { width: 400, height: 100 }, narrow)
    expect(pos.left).toBe(8)
  })

  it('keeps a minimum margin at the viewport top when flipping is clamped', () => {
    const anchor = { left: 100, top: 30, right: 130, bottom: 60 }
    const pos = computeMenuPosition(anchor, { width: 236, height: 700 }, viewport)
    expect(pos.top).toBeGreaterThanOrEqual(8)
    expect(pos.top + 700).toBeLessThanOrEqual(viewport.height - 8)
  })
})
