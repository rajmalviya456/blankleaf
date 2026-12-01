/**
 * Editing a live pad note together in CodeMirror (spec §6.3, §6.7, §7.1). The editor binds to the
 * pad's `Y.Text` through y-codemirror.next: edits go both ways, remote cursors and selections are
 * drawn in each person's color, and Undo takes back only this person's edits. It replaces the
 * editor's own history for a pad note.
 *
 * Part of the pad chunk: the start-up editor reaches it only through padCollab.ts.
 */
import {
  Compartment,
  EditorState,
  type Extension,
  type Range,
  Transaction,
} from '@codemirror/state'
import {
  Decoration,
  type DecorationSet,
  EditorView,
  keymap,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from '@codemirror/view'
import { yCollab, yRemoteSelectionsTheme, yUndoManagerKeymap } from 'y-codemirror.next'
import type { Awareness } from 'y-protocols/awareness'
import * as Y from 'yjs'
import { smallestEdit } from '../editor/smallestEdit'
import { editorUndoFacet } from '../editor/undoCommands'
import { colorFor, PAD_COLORS } from './colors'
import { padText } from './doc'
import type { PadCollab, PadCollabSource } from './padCollab'
import type { PadHost } from './padHost'
import { DEFAULT_PAD_NAME } from './padName'

/** The longest name drawn on a remote cursor (as the host keeps names). */
const MAX_LABEL_CHARS = 64

/** The editing extension for a pad document; see `createPadCollab` for one that can be let go. */
export function padExtension(doc: Y.Doc, awareness: Awareness): Extension {
  return createPadCollab(doc, awareness).extension
}

/** The pad binding for one editor, and a way to let go of its undo manager. */
export function createPadCollab(
  doc: Y.Doc,
  awareness: Awareness,
): Pick<PadCollab, 'extension' | 'destroy'> {
  const text = padText(doc)
  // Tracks only what the editor binding adds (its own origin): updates from other browsers and
  // the app's own changes to the pad aren't this person's to undo.
  const undoManager = new Y.UndoManager(text, { trackedOrigins: new Set() })
  const binding: Extension = [
    // Before the binding, so Mod-z reaches the pad's undo rather than anything else.
    keymap.of(yUndoManagerKeymap),
    // Remote cursors are drawn here, not by yCollab, so they can be hidden from screen readers.
    yCollab(text, null, { undoManager }),
    yRemoteSelectionsTheme,
    remoteCursors(text, awareness),
    // The toolbar's Undo and Redo (editor/undoCommands) use the pad's undo too.
    editorUndoFacet.of({
      undo: () => undoManager.undo() != null,
      redo: () => undoManager.redo() != null,
      undoDepth: () => undoManager.undoStack.length,
      redoDepth: () => undoManager.redoStack.length,
    }),
    undoStateUpdates(undoManager),
  ]
  // Once let go (the pad moved to another document, or stopped here), the editor still showing
  // this binding takes no more edits: they would go to a document nobody reads any more.
  let released = false
  const extension: Extension = [
    EditorState.transactionFilter.of((tr) => (released && tr.docChanged ? [] : tr)),
    bindWhenAligned(text, binding, () => released),
    // Only "\n" breaks a line, so the editor counts the text as Yjs does: a "\r\n" from another
    // browser stays two characters on both sides. Pasted line breaks become "\n".
    EditorState.lineSeparator.of('\n'),
    EditorView.clipboardInputFilter.of((t) => t.replace(/\r\n?/g, '\n')),
  ]
  return {
    extension,
    destroy() {
      released = true
      undoManager.destroy()
    },
  }
}

/**
 * Bindings for the pad notes the host runs in this tab. For padCollab.ts's loader, so the editor
 * never imports the host itself.
 */
export function padCollabSource(host: Pick<PadHost, 'sessionFor' | 'subscribe'>): PadCollabSource {
  return {
    open(noteId) {
      const session = host.sessionFor(noteId)
      if (!session) return null
      const { doc } = session
      return {
        ...createPadCollab(doc, session.awareness),
        current: () => host.sessionFor(noteId)?.doc === doc,
      }
    },
    running: (noteId) => host.sessionFor(noteId) != null,
    subscribe: (cb) => host.subscribe(cb),
  }
}

/**
 * The binding assumes the editor shows exactly the pad's text when it goes in: it maps each pad
 * change onto the editor by position. An editor may still show the note as it was (waiting,
 * read-only, for the pad), so the binding goes in by one transaction of our own that first gives
 * the editor the pad's text (without writing it back into the pad). It can't be dispatched while
 * this extension is being added, so it waits for a microtask: nothing else runs before it, and
 * until then no binding is listening to the pad to apply its changes to the wrong text.
 */
function bindWhenAligned(text: Y.Text, binding: Extension, released: () => boolean): Extension {
  const slot = new Compartment()
  return [
    slot.of([]),
    ViewPlugin.define((view) => {
      let gone = false
      queueMicrotask(() => {
        if (gone || released() || slot.get(view.state) === binding) return
        view.dispatch({
          changes: smallestEdit(view.state.doc.toString(), text.toString()) ?? [],
          effects: slot.reconfigure(binding),
          annotations: Transaction.addToHistory.of(false),
        })
      })
      return {
        destroy() {
          gone = true
        },
      }
    }),
  ]
}

/**
 * Yjs updates the undo stacks after the editor has already shown the change (an undo's own
 * update included), so whatever reads Undo and Redo on each editor update (the toolbar) would
 * see them one step late. A change to the stacks draws the editor again, just after.
 */
function undoStateUpdates(undoManager: Y.UndoManager): Extension {
  return ViewPlugin.define((view) => {
    let gone = false
    let pending = false
    const refresh = () => {
      if (pending) return
      pending = true
      queueMicrotask(() => {
        pending = false
        if (!gone) view.dispatch({})
      })
    }
    undoManager.on('stack-item-added', refresh)
    undoManager.on('stack-item-popped', refresh)
    undoManager.on('stack-cleared', refresh)
    return {
      destroy() {
        gone = true
        undoManager.off('stack-item-added', refresh)
        undoManager.off('stack-item-popped', refresh)
        undoManager.off('stack-cleared', refresh)
      },
    }
  })
}

/** How many editors draw cursors for each awareness: the last one to go clears this cursor. */
const editorsOn = new WeakMap<Awareness, number>()

interface RemoteUser {
  name: string
  color: string
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

/** A remote person's name and color, as sent by their browser: only a palette color is used. */
function remoteUser(state: Record<string, unknown>, clientId: number): RemoteUser {
  const user = isRecord(state.user) ? state.user : {}
  const name =
    typeof user.name === 'string' && user.name.trim()
      ? user.name.trim().slice(0, MAX_LABEL_CHARS)
      : DEFAULT_PAD_NAME
  const color =
    typeof user.color === 'string' && PAD_COLORS.includes(user.color)
      ? user.color
      : colorFor(clientId)
  return { name, color }
}

/** A remote cursor's anchor and head in `text`, or null if it isn't a valid place in it. */
function remoteRange(cursor: unknown, text: Y.Text): { anchor: number; head: number } | null {
  if (!isRecord(cursor) || !isRecord(cursor.anchor) || !isRecord(cursor.head)) return null
  try {
    const doc = text.doc!
    const anchor = Y.createAbsolutePositionFromRelativePosition(
      Y.createRelativePositionFromJSON(cursor.anchor),
      doc,
    )
    const head = Y.createAbsolutePositionFromRelativePosition(
      Y.createRelativePositionFromJSON(cursor.head),
      doc,
    )
    if (!anchor || !head || anchor.type !== text || head.type !== text) return null
    return { anchor: anchor.index, head: head.index }
  } catch {
    return null
  }
}

/** A remote cursor with its name: decorative, the people list says who is here (spec §6.7). */
class RemoteCaret extends WidgetType {
  readonly color: string
  readonly name: string

  constructor(color: string, name: string) {
    super()
    this.color = color
    this.name = name
  }

  eq(other: RemoteCaret) {
    return other.color === this.color && other.name === this.name
  }

  toDOM() {
    const caret = document.createElement('span')
    caret.className = 'cm-ySelectionCaret'
    caret.setAttribute('aria-hidden', 'true')
    caret.style.backgroundColor = this.color
    caret.style.borderColor = this.color
    const dot = document.createElement('div')
    dot.className = 'cm-ySelectionCaretDot'
    const info = document.createElement('div')
    info.className = 'cm-ySelectionInfo'
    info.textContent = this.name
    caret.append('⁠', dot, '⁠', info, '⁠')
    return caret
  }

  ignoreEvent() {
    return true
  }
}

/**
 * Publishes this editor's cursor in the awareness and draws everyone else's (y-codemirror.next's
 * yRemoteSelections, with the caret hidden from screen readers and the user's data checked).
 */
function remoteCursors(text: Y.Text, awareness: Awareness): Extension {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet = Decoration.none
      private readonly onChange: (c: {
        added: number[]
        updated: number[]
        removed: number[]
      }) => void

      constructor(view: EditorView) {
        this.onChange = ({ added, updated, removed }) => {
          const ids = [...added, ...updated, ...removed]
          if (ids.some((id) => id !== awareness.clientID)) view.dispatch({})
        }
        awareness.on('change', this.onChange)
        editorsOn.set(awareness, (editorsOn.get(awareness) ?? 0) + 1)
        this.decorations = this.draw(view.state)
      }

      update(u: ViewUpdate) {
        this.publish(u)
        this.decorations = this.draw(u.state)
      }

      destroy() {
        awareness.off('change', this.onChange)
        const left = (editorsOn.get(awareness) ?? 1) - 1
        editorsOn.set(awareness, left)
        // Nobody here is editing the pad now: the others stop seeing a cursor for this browser.
        const local: unknown = awareness.getLocalState()
        if (left === 0 && isRecord(local) && local.cursor != null)
          awareness.setLocalStateField('cursor', null)
      }

      private publish(u: ViewUpdate) {
        const local: unknown = awareness.getLocalState()
        if (!isRecord(local)) return
        const focused = u.view.hasFocus && u.view.dom.ownerDocument.hasFocus()
        const was = isRecord(local.cursor) ? local.cursor : null
        if (focused) {
          const sel = u.state.selection.main
          const anchor = Y.createRelativePositionFromTypeIndex(text, sel.anchor)
          const head = Y.createRelativePositionFromTypeIndex(text, sel.head)
          const same =
            was &&
            Y.compareRelativePositions(Y.createRelativePositionFromJSON(was.anchor), anchor) &&
            Y.compareRelativePositions(Y.createRelativePositionFromJSON(was.head), head)
          if (!same) awareness.setLocalStateField('cursor', { anchor, head })
        } else if (was && u.view.hasFocus) {
          awareness.setLocalStateField('cursor', null)
        }
      }

      private draw(state: EditorState): DecorationSet {
        const decos: Range<Decoration>[] = []
        const len = state.doc.length
        const clamp = (n: number) => Math.max(0, Math.min(n, len))
        awareness.getStates().forEach((st, clientId) => {
          if (clientId === awareness.clientID) return
          const range = remoteRange(st.cursor, text)
          if (!range) return
          const { color, name } = remoteUser(st, clientId)
          const anchor = clamp(range.anchor)
          const head = clamp(range.head)
          const from = Math.min(anchor, head)
          const to = Math.max(anchor, head)
          const mark = Decoration.mark({
            class: 'cm-ySelection',
            attributes: { style: `background-color: ${color}33` },
          })
          const startLine = state.doc.lineAt(from)
          const endLine = state.doc.lineAt(to)
          if (from < to && startLine.number === endLine.number) decos.push(mark.range(from, to))
          else if (from < to) {
            if (from < startLine.to) decos.push(mark.range(from, startLine.to))
            if (endLine.from < to) decos.push(mark.range(endLine.from, to))
            for (let n = startLine.number + 1; n < endLine.number; n++) {
              const line = state.doc.line(n)
              decos.push(
                Decoration.line({
                  class: 'cm-yLineSelection',
                  attributes: { style: `background-color: ${color}33` },
                }).range(line.from),
              )
            }
          }
          decos.push(
            Decoration.widget({
              // The local cursor is drawn outside the remote selection.
              side: head - anchor > 0 ? -1 : 1,
              widget: new RemoteCaret(color, name),
            }).range(head),
          )
        })
        return Decoration.set(decos, true)
      }
    },
    { decorations: (v) => v.decorations },
  )
}
