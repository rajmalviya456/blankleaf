import { Check, Copy } from 'lucide-react'
import { useState } from 'react'
import { copy, ghost } from './copyParts'

/** Copies `text`, telling `onCopied` whether that worked (the dialog's status line says so). */
export function CopyButton({
  text,
  label,
  onCopied,
}: {
  text: string
  label: string
  onCopied(ok: boolean): void
}) {
  const [done, setDone] = useState(false)
  return (
    <button
      type="button"
      className={ghost}
      onClick={async () => {
        const ok = await copy(text)
        onCopied(ok)
        if (ok) {
          setDone(true)
          setTimeout(() => setDone(false), 1500)
        }
      }}
    >
      {done ? <Check size={12} className="text-ok" /> : <Copy size={12} />}
      {label}
    </button>
  )
}
