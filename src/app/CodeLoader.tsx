import { Component } from 'react'
import { focusIsFree } from '../ui/focusIsFree'
import { refocus } from '../ui/refocus'
import { CodeLoadError, couldntOpen, failedTry, type LazyCode } from './lazyCode'

interface LoaderProps<P> {
  code: LazyCode<P>
  /** As the person knows it: “Couldn’t open Settings”. */
  name: string
  open: boolean
  close: () => void
  /** Given to the dialog or popup itself. */
  codeProps: P
}
interface LoaderState {
  error: unknown
  open: boolean
}

/**
 * Shows a dialog or popup once its code has downloaded. If the download fails, the rest of the app
 * carries on: a message says so, it closes, and opening it again downloads it again. If that fails
 * too while online, the message offers a reload.
 */
export class CodeLoader<P extends object> extends Component<LoaderProps<P>, LoaderState> {
  state: LoaderState = { error: null, open: this.props.open }

  static getDerivedStateFromError(error: unknown) {
    return { error }
  }

  static getDerivedStateFromProps(props: { open: boolean }, state: LoaderState) {
    if (props.open === state.open) return null
    // Opened again after a failed download: try again.
    return props.open && state.error instanceof CodeLoadError
      ? { open: true, error: null }
      : { open: props.open }
  }

  componentDidCatch(error: unknown) {
    if (!(error instanceof CodeLoadError)) return
    const { code, name, open, close } = this.props
    console.error(`Blankleaf: ${name} didn’t download`, error.cause)
    const reload = failedTry(code)
    // Closed while it was downloading: nothing to say.
    if (!open) return
    close()
    couldntOpen(code, name, reload)
    // A stand-in shown while it loaded (the command palette's) had taken the focus.
    if (focusIsFree()) refocus(error.opener)
  }

  render() {
    const { error } = this.state
    // Something wrong inside the dialog rather than a download: the app's own boundary handles it.
    if (error && !(error instanceof CodeLoadError)) throw error
    if (error) return null
    const { Code } = this.props.code
    return <Code {...this.props.codeProps} />
  }
}
