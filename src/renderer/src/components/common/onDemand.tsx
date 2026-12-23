import { useEffect, useState, type ComponentType } from 'react'

/**
 * A component whose module loads the first time it is rendered; later mounts are
 * synchronous. Used instead of `React.lazy` because React keeps a `Suspense` fallback
 * on screen for at least 300ms, far longer than reading a local chunk takes. A failed
 * load leaves the body empty and is retried on the next mount.
 */
export function onDemand<P extends object>(load: () => Promise<{ default: ComponentType<P> }>): ComponentType<P> {
  let loaded: ComponentType<P> | null = null
  return function OnDemand(props: P) {
    const [Body, setBody] = useState(() => loaded)
    useEffect(() => {
      if (Body) return
      let mounted = true
      void load().then(module => {
        loaded = module.default
        if (mounted) setBody(() => module.default)
      })
      return () => { mounted = false }
    }, [Body])
    return Body ? <Body {...props} /> : null
  }
}
