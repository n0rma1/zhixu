/** Viewport size passed to computeMenuPosition (kept as a parameter for tests). */
export interface MenuViewport {
  width: number
  height: number
}

export interface MenuPlacement {
  left: number
  top: number
}

const MARGIN = 8
/** Gap between the trigger edge and the menu. */
const GAP = 6

/**
 * Pure placement for a portal dropdown anchored to its trigger button:
 * right-aligned to the trigger, clamped into the viewport, flipped above the
 * trigger when the space below cannot fit the panel and above has more room.
 * Unit-tested in tests/unit/floating-menu.test.ts.
 */
export function computeMenuPosition(
  anchor: { left: number; top: number; right: number; bottom: number },
  menu: { width: number; height: number },
  viewport: MenuViewport
): MenuPlacement {
  // Right-align to the trigger, then clamp so the panel never leaves the screen.
  let left = anchor.right - menu.width
  left = Math.min(Math.max(MARGIN, left), Math.max(MARGIN, viewport.width - menu.width - MARGIN))
  const spaceBelow = viewport.height - anchor.bottom
  const spaceAbove = anchor.top
  let top = anchor.bottom + GAP
  if (spaceBelow < menu.height + MARGIN * 2 && spaceAbove > spaceBelow) {
    top = anchor.top - menu.height - GAP
  }
  top = Math.min(Math.max(MARGIN, top), Math.max(MARGIN, viewport.height - menu.height - MARGIN))
  return { left: Math.round(left), top: Math.round(top) }
}
