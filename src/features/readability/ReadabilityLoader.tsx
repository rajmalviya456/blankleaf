/**
 * The Readability panel, once its code has downloaded (the first time it's opened). If it
 * doesn't download, the panel closes again with a message, and the next open tries again.
 */
import { Component, Suspense } from 'react'
import { useStore } from 'zustand'
import { CodeLoadError, couldntOpen, failedTry, lazyCode } from '../../app/lazyCode'
import { readabilityStore } from './readabilityStore'

const Panel = lazyCode(() => import('./ReadabilityPanel').then((m) => m.ReadabilityPanel))

class Loader extends Component<{ noteId: string }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown) {
    if (!(error instanceof CodeLoadError)) {
      console.error('Blankleaf: the Readability panel stopped working', error)
      readabilityStore.getState().close()
      return
    }
    console.error('Blankleaf: the Readability panel didn’t download', error.cause)
    const reload = failedTry(Panel)
    readabilityStore.getState().close()
    couldntOpen(Panel, 'Readability', reload)
  }

  render() {
    if (this.state.failed) return null
    return (
      <Suspense fallback={null}>
        <Panel.Code noteId={this.props.noteId} />
      </Suspense>
    )
  }
}

/** Readability for this note, while it's open for it. */
export function ReadabilityLoader({ noteId }: { noteId: string }) {
  const open = useStore(readabilityStore, (s) => s.noteId === noteId)
  return open ? <Loader noteId={noteId} /> : null
}
