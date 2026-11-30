/**
 * Tells screen readers about saving only when it matters: when the latest changes couldn't be
 * saved, and why, and when saving works again after that. Saving itself happens after every
 * pause in typing, so announcing it would talk over the writing. The visible state is shown
 * elsewhere.
 */
import { useState } from 'react'
import { useAppStore } from '../store/store'

const notSaved = (reason: string | null) => (reason ? `Not saved: ${reason}` : 'Not saved')

export function SaveAnnouncer() {
  const status = useAppStore((s) => s.ui.saveStatus)
  const error = useAppStore((s) => s.ui.saveError)
  const problem = status === 'error' ? notSaved(error) : null
  const [seen, setSeen] = useState({ status, problem })
  const [hadError, setHadError] = useState(status === 'error')
  const [text, setText] = useState(problem ?? '')
  // React's way to follow a change between renders: adjust state while rendering.
  if (status !== seen.status || problem !== seen.problem) {
    setSeen({ status, problem })
    if (problem) {
      // A new reason is said too; the same one again, at each try, isn't.
      setHadError(true)
      setText(problem)
    } else if (status === 'saved') {
      setText(hadError ? 'Saved' : '')
      setHadError(false)
    } else setText('')
  }
  return (
    <span role="status" aria-label="Save status" className="sr-only">
      {text}
    </span>
  )
}
