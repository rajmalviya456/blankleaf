/**
 * What a pad note shows besides its text: its status and people list, the announcer and, on a
 * guest's ended copy, the banner. Their code downloads the first time a pad note shows, so the
 * start-up code holds only these gates (spec §7.6). If it doesn't download, they're left out
 * (the note itself works as before) and the next pad note shown tries again.
 */
import { Component, Suspense, type ComponentProps } from 'react'
import { CodeLoadError, failedTry, lazyCode, type LazyCode } from '../../app/lazyCode'
import { useAppStore } from '../../store/store'
import type { PadAnnouncer, PadBanner, PadStatus } from './padUi'

const Status = lazyCode(() => import('./padUi').then((m) => m.PadStatus))
const Announcer = lazyCode(() => import('./padUi').then((m) => m.PadAnnouncer))
const Banner = lazyCode(() => import('./padUi').then((m) => m.PadBanner))

class Loader<P extends object> extends Component<
  { code: LazyCode<P>; props: P },
  { failed: boolean }
> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown) {
    if (error instanceof CodeLoadError) {
      console.error('Blankleaf: the live pad’s status didn’t download', error.cause)
      failedTry(this.props.code)
    } else console.error('Blankleaf: the live pad’s status stopped working', error)
  }

  render() {
    if (this.state.failed) return null
    const { code, props } = this.props
    return (
      <Suspense fallback={null}>
        <code.Code {...props} />
      </Suspense>
    )
  }
}

/** "Live · 3 here" and the people list, for a pad note. */
export function PadStatusLoader(props: ComponentProps<typeof PadStatus>) {
  const pad = useAppStore((s) => !!s.notes[props.noteId]?.pad)
  return pad ? <Loader code={Status} props={props} /> : null
}

/** The polite live region about a pad note's people and status. */
export function PadAnnouncerLoader(props: ComponentProps<typeof PadAnnouncer>) {
  const pad = useAppStore((s) => !!s.notes[props.noteId]?.pad)
  return pad ? <Loader code={Announcer} props={props} /> : null
}

/** The banner above a guest's copy of a pad that ended. */
export function PadBannerLoader(props: ComponentProps<typeof PadBanner>) {
  const ended = useAppStore((s) => {
    const pad = s.notes[props.noteId]?.pad
    return !!pad && pad.role === 'guest' && pad.state !== 'live'
  })
  return ended ? <Loader code={Banner} props={props} /> : null
}
