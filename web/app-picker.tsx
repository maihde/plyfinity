import { ChevronDown, Layers3 } from 'lucide-react'
import { useEffect, useId, useRef, useState, type MouseEvent } from 'react'

export const gridfinityApp = { name: 'Gridfinity Drawers', path: '/' } as const
export const wallboardApp = { name: 'Neat French Cleat', path: '/neat-french-cleat' } as const
const apps = [gridfinityApp, wallboardApp]

function ordinaryClick(event: MouseEvent<HTMLAnchorElement>) {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
}

function useDraftNavigation(beforeNavigate?: () => Promise<void>) {
  const navigating = useRef(false)
  return async (event: MouseEvent<HTMLAnchorElement>) => {
    if (!beforeNavigate || !ordinaryClick(event)) return
    event.preventDefault()
    if (navigating.current) return
    const destination = event.currentTarget.href
    navigating.current = true
    try {
      await beforeNavigate()
      window.location.assign(destination)
    } finally {
      navigating.current = false
    }
  }
}

export function AboutLink({ beforeNavigate }: { beforeNavigate: () => Promise<void> }) {
  const navigate = useDraftNavigation(beforeNavigate)
  return <a className="help-button nav-link" href="/about" onClick={event => void navigate(event)}>About</a>
}

export function AppPicker({ currentPath, beforeNavigate }: {
  currentPath?: string; beforeNavigate?: () => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const wrapper = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const navigate = useDraftNavigation(beforeNavigate)
  const menuId = useId()

  useEffect(() => {
    if (!open) return
    function closeOnOutsideClick(event: PointerEvent) {
      if (event.target instanceof Node && !wrapper.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', closeOnOutsideClick)
    return () => document.removeEventListener('pointerdown', closeOnOutsideClick)
  }, [open])

  function closeAndFocus() {
    setOpen(false)
    button.current?.focus()
  }

  async function selectApp(event: MouseEvent<HTMLAnchorElement>, path: string) {
    if (!ordinaryClick(event)) return
    if (path === currentPath) {
      event.preventDefault()
      closeAndFocus()
      return
    }
    setOpen(false)
    await navigate(event)
  }

  return <div className="app-picker" ref={wrapper} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
  }} onKeyDown={event => {
    if (open && event.key === 'Escape') {
      event.stopPropagation()
      closeAndFocus()
    }
  }}>
    <button type="button" className="wordmark app-picker-button" ref={button} aria-label="PlyFinity apps"
      aria-controls={menuId} aria-expanded={open} onClick={() => setOpen(value => !value)}>
      <span className="brand-icon"><Layers3 size={23} strokeWidth={2.25} aria-hidden="true" /></span>
      <span>PlyFinity<span className="brand-period" aria-hidden="true">.</span></span>
      <ChevronDown size={15} aria-hidden="true" />
    </button>
    <nav id={menuId} className="app-picker-links" aria-label="PlyFinity apps" hidden={!open}>
      {apps.map(app => <a key={app.path} href={app.path} aria-current={app.path === currentPath ? 'page' : undefined}
        onClick={event => void selectApp(event, app.path)}>{app.name}</a>)}
    </nav>
  </div>
}
