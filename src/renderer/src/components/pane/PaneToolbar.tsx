import { createContext, useContext } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'

export const PaneToolbarContext = createContext<HTMLElement | null>(null)

/** A tab body's toolbar content, rendered into the pane's single toolbar row. */
export default function PaneToolbar({ children }: { children: ReactNode }) {
  const host = useContext(PaneToolbarContext)
  return host ? createPortal(children, host) : null
}
