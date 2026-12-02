import type { LockedContent } from '../../domain/types'
/**
 * A locked note. Its text exists only here, in this component's memory, while unlocked: the app's
 * store, storage, search, backups and sync only ever see the encrypted data. Leaving the note
 * locks it again.
 */
import type { EditorState } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import CodeMirror, { type ViewUpdate } from '@uiw/react-codemirror'
import { LockKeyhole, LockKeyholeOpen } from 'lucide-react'
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type SubmitEvent,
} from 'react'
import { editorFontStack } from '../../domain/defaults'
import { textStats, WORD_COUNT_LIMIT, type SelectionStats } from '../../lib/textStats'
import { calmDelay } from '../../lib/useCalmValue'
import { useNoteFont } from '../editor/useNoteFont'
import { useNoteFontSize } from '../editor/useNoteFontSize'
import { displayTitle } from '../../domain/title'
import { flushStorage } from '../../store/dataReset'
import { getStore, useAppStore } from '../../store/store'
import { toast } from '../../ui/toast'
import { calmEditorTheme } from '../editor/theme'
import { useSpellCheck } from '../spell/useSpellCheck'
import { useEditorExtensions } from '../editor/useEditorExtensions'
import { seal, unseal, unsealWith, WrongPasswordError, type LockKey } from './lockCrypto'
import { keptTitle, LOCKED_TITLE, removeLeftovers } from './lockNote'
import { focusPassword, unlockedStore } from './lockStore'
import { languageMeta } from '../../domain/languages'

const SAVE_DELAY = 300

/** Save text typed in one window as a new locked note, when another window changed the note. */
function keepCopy(noteId: string, sealed: LockedContent) {
  const s = getStore().getState()
  const note = s.notes[noteId]
  // Named as locking names a note: another window may have removed the lock, leaving a title
  // made from the text.
  const title = `${(note && keptTitle(note)) ?? LOCKED_TITLE} (conflict copy)`
  s.newNote({ id: crypto.randomUUID(), title, content: '', locked: sealed })
  if (s.notes[noteId]) s.setActive(noteId)
  toast('Edited in another window — your version was saved as a locked copy.', { tone: 'warn' })
}

/** The selection's counts, every range of it (Cmd+D); above the size limit, characters only. */
function selectedOf(state: EditorState): SelectionStats | null {
  const ranges = state.selection.ranges.filter((r) => !r.empty)
  if (!ranges.length) return null
  const length = ranges.reduce((n, r) => n + r.to - r.from, 0)
  if (length > WORD_COUNT_LIMIT) return { words: null, chars: length }
  return ranges.reduce<{ words: number; chars: number }>(
    (sum, r) => {
      const s = textStats(state.sliceDoc(r.from, r.to))
      return { words: sum.words + s.words, chars: sum.chars + s.chars }
    },
    { words: 0, chars: 0 },
  )
}

/**
 * The status bar's counts and cursor for the open note (see unlockedStore), as it opens and as
 * it changes: a long note's words are counted once typing pauses, as for any note.
 */
function useStatusCounts(noteId: string) {
  const view = useRef<EditorView | null>(null)
  const counting = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const report = useCallback(
    (state: EditorState, recount: boolean) => {
      const { head } = state.selection.main
      const line = state.doc.lineAt(head)
      const was = unlockedStore.getState().counts
      const counted = was?.noteId === noteId ? was : null
      unlockedStore.setState({
        counts: {
          noteId,
          line: line.number,
          col: head - line.from + 1,
          selected: selectedOf(state),
          words: counted?.words ?? 0,
          chars: counted?.chars ?? 0,
        },
      })
      if (!recount) return
      clearTimeout(counting.current)
      const count = () => {
        const now = unlockedStore.getState().counts
        if (now?.noteId === noteId)
          unlockedStore.setState({ counts: { ...now, ...textStats(state.doc.toString()) } })
      }
      const delay = counted ? calmDelay(state.doc.length) : 0
      if (delay) counting.current = setTimeout(count, delay)
      else count()
    },
    [noteId],
  )
  useEffect(() => {
    if (view.current) report(view.current.state, true)
    return () => {
      clearTimeout(counting.current)
      // Locked again: no counts, as for any locked note.
      if (unlockedStore.getState().counts?.noteId === noteId)
        unlockedStore.setState({ counts: null })
    }
  }, [noteId, report])
  // The same handlers each time: CodeMirror sets itself up again when they change.
  return useMemo(
    () => ({
      onCreateEditor(v: EditorView) {
        view.current = v
        report(v.state, true)
      },
      onUpdate(u: ViewUpdate) {
        if (u.docChanged || u.selectionSet) report(u.state, u.docChanged)
      },
    }),
    [report],
  )
}

function UnlockedEditor({
  noteId,
  lock,
  initial,
  onLock,
}: {
  noteId: string
  lock: LockKey
  initial: string
  onLock(): void
}) {
  const settings = useAppStore((s) => s.settings)
  const wrap = useAppStore((s) => s.notes[noteId]?.wrap ?? true)
  const spellcheck = useAppStore((s) => s.settings.spellcheck)
  // Prose only, as for any note: code, data and logs are spelled that way on purpose.
  const prose = useAppStore(
    (s) => languageMeta(s.notes[noteId]?.language ?? 'auto').kind === 'text',
  )
  const stored = useAppStore((s) => s.notes[noteId]?.locked)
  const fontSize = useNoteFontSize(noteId)
  const font = useNoteFont(noteId)
  const editorBase = useEditorExtensions({
    wrap,
    settings: { ...settings, editorFontSize: fontSize, editorFont: font },
  })
  const spell = useSpellCheck(spellcheck && prose)
  const extensions = useMemo(
    () => (spell ? [...editorBase, spell] : editorBase),
    [editorBase, spell],
  )
  const counts = useStatusCounts(noteId)
  const [shown, setShown] = useState({ text: initial, version: 0 })
  const latest = useRef(initial)
  /** The encrypted version this window is editing on top of. */
  const base = useRef(getStore().getState().notes[noteId]?.locked)
  const unsaved = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const queue = useRef<Promise<void>>(Promise.resolve())

  // Only the encrypted text ever leaves this component.
  const saveNow = useRef(() => {
    clearTimeout(timer.current)
    if (!unsaved.current) return
    // The text is read when the save's turn comes: an edit from another window still being
    // opened then finds it unsaved and keeps it as a copy, instead of this save landing on it.
    queue.current = queue.current
      .then(async () => {
        if (!unsaved.current) return
        unsaved.current = false
        const text = latest.current
        const sealed = await seal(lock, text)
        const s = getStore().getState()
        const current = s.notes[noteId]
        // Another window removed the lock meanwhile: keep this text as a locked copy, since
        // nothing below will see a newer locked version to compare it with.
        if (current && !current.locked && current.content !== text) {
          keepCopy(noteId, sealed)
          return
        }
        // Another window saved first: `stored` below keeps this text as a copy instead.
        if (current?.locked !== base.current) return void (unsaved.current = true)
        base.current = sealed
        s.updateLocked(noteId, sealed)
      })
      .catch((e) => {
        console.error('Blankleaf: could not save the locked note', e)
        toast('Couldn’t save this locked note. Keep it open and try again.', { tone: 'error' })
      })
  })

  // Another window changed this note: show its text, keeping anything typed here as a copy.
  useEffect(() => {
    if (!stored || stored === base.current) return
    let alive = true
    const incoming = stored
    // In turn with this window's saves, so none lands while the edit is being opened.
    queue.current = queue.current
      .then(async () => {
        if (!alive || incoming === base.current) return
        const text = await unsealWith(lock, incoming).catch(() => null)
        if (text === null || !alive) return
        if (unsaved.current && latest.current !== text)
          keepCopy(noteId, await seal(lock, latest.current))
        clearTimeout(timer.current)
        unsaved.current = false
        base.current = incoming
        latest.current = text
        setShown((v) => ({ text, version: v.version + 1 }))
      })
      .catch((e) => console.error('Blankleaf: could not show the other window’s edit', e))
    return () => {
      alive = false
    }
  }, [stored, lock, noteId])

  useEffect(() => {
    const save = saveNow.current
    // Leaving the page: write the text as soon as it's sealed, as other notes are written on
    // hide, not after the usual save delay. By then the page may be gone.
    const leave = () => {
      save()
      void queue.current.then(flushStorage)
    }
    const onHide = () => document.visibilityState === 'hidden' && leave()
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', leave)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', leave)
      save()
    }
  }, [])

  // After any save or incoming edit in progress, so a newer edit from another window is kept.
  const removeLock = () => {
    clearTimeout(timer.current)
    queue.current = queue.current.then(async () => {
      const now = getStore().getState().notes[noteId]?.locked
      if (!now) return
      let text = latest.current
      if (now !== base.current) {
        const remote = await unsealWith(lock, now).catch(() => null)
        if (remote !== null) {
          // Typed here too: that text is kept as a copy (unlocked, as this note is about to be).
          if (unsaved.current && remote !== latest.current) {
            const s = getStore().getState()
            const title = `${displayTitle(s.notes[noteId] ?? { title: null, content: '' })} (conflict copy)`
            s.newNote({ title, content: latest.current })
            s.setActive(noteId)
          }
          text = remote
        }
      }
      unsaved.current = false
      getStore().getState().removeLock(noteId, text)
      toast('Lock removed. This note is no longer encrypted.')
    })
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-9 shrink-0 flex-wrap items-center gap-2 border-b border-border bg-bg-sunken px-3 py-1 text-ui-12.5 text-fg-muted">
        <LockKeyholeOpen size={14} className="shrink-0" />
        <span className="mr-auto">Unlocked until you leave this note</span>
        <button
          type="button"
          onClick={removeLock}
          className="rounded px-2 py-1 hover:bg-bg-hover hover:text-fg max-sm:min-h-11"
        >
          Remove lock
        </button>
        <button
          type="button"
          onClick={onLock}
          className="rounded bg-accent px-2 py-1 text-accent-fg max-sm:min-h-11 max-sm:px-3"
        >
          Lock now
        </button>
      </div>
      <CodeMirror
        key={shown.version}
        value={shown.text}
        autoFocus
        onCreateEditor={counts.onCreateEditor}
        onUpdate={counts.onUpdate}
        onChange={(text) => {
          latest.current = text
          unsaved.current = true
          clearTimeout(timer.current)
          timer.current = setTimeout(saveNow.current, SAVE_DELAY)
        }}
        extensions={extensions}
        theme={calmEditorTheme}
        basicSetup={false}
        height="100%"
        className="h-full min-h-0 flex-1"
        style={{ '--editor-font': editorFontStack(font) } as CSSProperties}
      />
    </div>
  )
}

export function LockedNote({ noteId }: { noteId: string }) {
  const title = useAppStore((s) => {
    const n = s.notes[noteId]
    return n ? displayTitle(n) : ''
  })
  const [open, setOpen] = useState<{ text: string; lock: LockKey } | null>(null)
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const errorId = useId()

  // Versions a lock couldn't delete (storage was full, then the app closed) go when it's shown.
  useEffect(() => void removeLeftovers([noteId]), [noteId])

  // As an opened note takes the cursor, its Password field takes focus: as the note opens, and
  // after Lock now took away the button that had it.
  useEffect(() => {
    if (!open) focusPassword()
  }, [open])

  if (open)
    return (
      <UnlockedEditor
        noteId={noteId}
        lock={open.lock}
        initial={open.text}
        onLock={() => setOpen(null)}
      />
    )

  const submit = async (e: SubmitEvent) => {
    e.preventDefault()
    const locked = getStore().getState().notes[noteId]?.locked
    if (!locked || !password || busy) return
    setBusy(true)
    setError(null)
    try {
      setOpen(await unseal(password, locked))
      setPassword('')
    } catch (err) {
      setError(
        err instanceof WrongPasswordError
          ? 'That password isn’t right. Try again.'
          : 'This note couldn’t be opened.',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid min-h-0 flex-1 place-items-center overflow-y-auto p-4">
      <form onSubmit={(e) => void submit(e)} className="flex w-full max-w-xs flex-col gap-3">
        <LockKeyhole size={26} className="mx-auto text-fg-muted" />
        <h2 dir="auto" className="truncate text-center text-sm font-medium text-fg">
          {title}
        </h2>
        <p className="text-center text-ui-12.5 text-fg-muted">This note is locked.</p>
        <input
          type="password"
          data-unlock
          aria-label="Password"
          autoComplete="current-password"
          placeholder="Password"
          value={password}
          aria-invalid={!!error}
          aria-describedby={error ? errorId : undefined}
          onChange={(e) => {
            setPassword(e.target.value)
            // Typing again: the last try's error no longer applies.
            setError(null)
          }}
          className="h-10 rounded-md border border-border-field bg-bg px-3 text-ui-14 text-fg outline-none placeholder:text-fg-faint focus:border-accent focus:shadow-[0_0_0_3px_var(--accent-soft)] max-sm:h-11 max-sm:text-ui-16"
        />
        {error && (
          <p id={errorId} role="alert" className="text-center text-ui-12.5 text-danger">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={!password}
          // While it checks it's only marked unavailable: `disabled` would throw focus off it.
          aria-disabled={busy || undefined}
          className="h-10 rounded-md bg-accent text-ui-13 font-medium text-accent-fg disabled:opacity-40 aria-disabled:opacity-40 max-sm:h-11"
        >
          {busy ? 'Unlocking…' : 'Unlock'}
        </button>
      </form>
    </div>
  )
}
