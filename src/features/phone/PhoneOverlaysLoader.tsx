/**
 * The phone's sheets and its Library, once their code has downloaded (it starts with the phone
 * layout). If it doesn't download, the rest of the app carries on: what was opened closes again
 * with a message, and the next one opened downloads it again.
 */
import { Component } from 'react'
import { CodeLoadError, couldntOpen, failedTry, lazyCode } from '../../app/lazyCode'
import { phoneStore, usePhone, type PhoneOverlay } from './phoneStore'

const Overlays = lazyCode(() => import('./PhoneOverlays').then((m) => m.default))

/** Drawn by PhoneOverlays, not an app dialog or another layer on the Back stack. */
const drawnHere = (o: PhoneOverlay) =>
  typeof o === 'string' || o.kind === 'tabActions' || o.kind === 'noteActions'

/** As the person knows it: “Couldn’t open the Library”. */
const NAMES: Record<Extract<PhoneOverlay, string>, string> = {
  library: 'the Library',
  tabs: 'your tabs',
  menu: 'the note menu',
  format: 'Format',
  shares: 'Active shares',
}

interface LoaderProps {
  /** One of them is open, or opening. */
  open: boolean
}
interface LoaderState {
  error: unknown
  open: boolean
}

class OverlaysLoader extends Component<LoaderProps, LoaderState> {
  state: LoaderState = { error: null, open: this.props.open }

  static getDerivedStateFromError(error: unknown) {
    return { error }
  }

  static getDerivedStateFromProps(props: LoaderProps, state: LoaderState) {
    if (props.open === state.open) return null
    // One opened after a failed download: try again.
    return props.open && state.error instanceof CodeLoadError
      ? { open: true, error: null }
      : { open: props.open }
  }

  componentDidCatch(error: unknown) {
    if (!(error instanceof CodeLoadError)) return
    console.error('Blankleaf: the phone’s sheets didn’t download', error.cause)
    const reload = failedTry(Overlays)
    const { stack } = phoneStore.getState()
    const top = stack.filter(drawnHere).at(-1)
    // None opened while it was downloading: nothing to say.
    if (!top) return
    phoneStore.setState({ stack: stack.filter((o) => !drawnHere(o)) })
    couldntOpen(Overlays, typeof top === 'string' ? NAMES[top] : 'the tab’s actions', reload)
  }

  render() {
    const { error } = this.state
    // Something wrong inside a sheet rather than a download: the app's own boundary handles it.
    if (error && !(error instanceof CodeLoadError)) throw error
    if (error) return null
    return <Overlays.Code />
  }
}

export function PhoneOverlaysLoader() {
  const open = usePhone((p) => p.stack.some(drawnHere))
  return <OverlaysLoader open={open} />
}
