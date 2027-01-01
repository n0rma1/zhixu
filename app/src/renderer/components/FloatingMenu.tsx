import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { computeMenuPosition, type MenuPlacement } from './menuPosition'

/**
 * `⋯` dropdown rendered through createPortal(document.body) with
 * position:fixed — no card/list overflow or stacking context can clip or cover
 * it. Sits above cards, the AI dock (60) and the job pills (70), below modal
 * backdrops (1000). Repositions on scroll/resize, closes on Escape and outside
 * pointer presses, and closes cleanly once the anchor leaves the viewport.
 */
export const FloatingMenu: React.FC<{
  anchorRef: React.RefObject<HTMLElement | null>
  open: boolean
  onClose: () => void
  className?: string
  minWidth?: number
  /** Defaults to 90 (above cards/dock/pills). Modal-hosted menus must raise it above the 1000 backdrop. */
  zIndex?: number
  children: React.ReactNode
}> = ({ anchorRef, open, onClose, className, minWidth = 200, zIndex = 900, children }) => {
  const panelRef = useRef<HTMLDivElement>(null)
  const [placed, setPlaced] = useState<MenuPlacement | null>(null)

  const place = useCallback(() => {
    const anchor = anchorRef.current
    const panel = panelRef.current
    if (!anchor || !panel) return
    const rect = anchor.getBoundingClientRect()
    const pos = computeMenuPosition(
      { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
      { width: panel.offsetWidth, height: panel.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight }
    )
    setPlaced(pos)
  }, [anchorRef])

  useLayoutEffect(() => {
    if (open) place()
    else setPlaced(null)
  }, [open, place, minWidth, children])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (panelRef.current?.contains(target) || anchorRef.current?.contains(target)) return
      onClose()
    }
    // Capture phase: scrolls inside overflow containers never bubble.
    const onReflow = () => {
      const anchor = anchorRef.current
      if (!anchor) {
        onClose()
        return
      }
      const rect = anchor.getBoundingClientRect()
      if (rect.bottom < 0 || rect.top > window.innerHeight || rect.right < 0 || rect.left > window.innerWidth) {
        onClose()
        return
      }
      place()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('mousedown', onPointerDown)
    window.addEventListener('scroll', onReflow, true)
    window.addEventListener('resize', onReflow)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('scroll', onReflow, true)
      window.removeEventListener('resize', onReflow)
    }
  }, [open, onClose, place, anchorRef])

  if (!open) return null
  return createPortal(
    <div
      ref={panelRef}
      role="menu"
      className={className}
      style={{
        position: 'fixed',
        left: placed?.left ?? -10000,
        top: placed?.top ?? -10000,
        minWidth,
        // Hidden until measured so the first paint never flashes off-anchor.
        visibility: placed ? 'visible' : 'hidden',
        zIndex
      }}
    >
      {children}
    </div>,
    document.body
  )
}
