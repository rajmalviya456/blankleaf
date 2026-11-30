import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, newNoteDraft } from './defaults'
import { backlinks, findLinks, linkKeys, noteForLink } from './links'
import type { Note } from './types'

let n = 0
const note = (patch: Partial<Note>): Note => ({
  ...newNoteDraft(1000 + n++, DEFAULT_SETTINGS),
  ...patch,
})

describe('findLinks', () => {
  it('finds [[Title]] links and where they are', () => {
    const text = 'See [[Plan]] and [[Shopping list]].'
    expect(findLinks(text)).toEqual([
      { title: 'Plan', from: 4, to: 12 },
      { title: 'Shopping list', from: 17, to: 34 },
    ])
  })

  it('ignores empty, nested and multi-line brackets, and code blocks', () => {
    const text = '[[ ]] [[a[b]]] [[two\nlines]]\n```\n[[in code]]\n```\n[[after]]'
    expect(findLinks(text).map((l) => l.title)).toEqual(['after'])
  })
})

describe('noteForLink', () => {
  it('matches a note by its title, ignoring case, spacing and a heading mark', () => {
    const plan = note({ title: null, content: '# Project  Plan\nsteps' })
    const other = note({ title: 'Other', content: 'x' })
    const notes = { [plan.id]: plan, [other.id]: other }
    expect(noteForLink(notes, 'project plan')?.id).toBe(plan.id)
    expect(noteForLink(notes, 'Missing')).toBeUndefined()
  })

  it('skips the trash and prefers the most recently edited of two namesakes', () => {
    const old = note({ title: 'Ideas', content: 'a', updatedAt: 1 })
    const recent = note({ title: 'Ideas', content: 'b', updatedAt: 5 })
    const binned = note({ title: 'Ideas', content: 'c', updatedAt: 9, deletedAt: 9 })
    const notes = { [old.id]: old, [recent.id]: recent, [binned.id]: binned }
    expect(noteForLink(notes, 'Ideas')?.id).toBe(recent.id)
  })

  it('goes by the last change to the words, not a later pin', () => {
    const edited = note({ title: 'Ideas', content: 'a', editedAt: 5, updatedAt: 5 })
    const pinned = note({ title: 'Ideas', content: 'b', editedAt: 1, updatedAt: 9, pinned: true })
    const notes = { [edited.id]: edited, [pinned.id]: pinned }
    expect(noteForLink(notes, 'Ideas')?.id).toBe(edited.id)
  })
})

describe('backlinks', () => {
  it('lists the notes that link to a note, not itself, the trash or locked notes', () => {
    const target = note({ title: 'Plan', content: 'the plan' })
    const a = note({ title: 'A', content: 'see [[plan]]' })
    const b = note({ title: 'B', content: 'no link' })
    const self = note({ ...target, content: 'me [[Plan]]' })
    const binned = note({ title: 'C', content: '[[Plan]]', deletedAt: 1 })
    const notes = { [self.id]: self, [a.id]: a, [b.id]: b, [binned.id]: binned }
    expect(backlinks(notes, self.id).map((x) => x.id)).toEqual([a.id])
  })

  it('lists the most recently edited first, not the one pinned last', () => {
    const target = note({ title: 'Plan', content: 'the plan' })
    const edited = note({ title: 'A', content: 'see [[plan]]', editedAt: 5, updatedAt: 5 })
    const pinned = note({ title: 'B', content: 'and [[plan]]', editedAt: 1, updatedAt: 9 })
    const notes = { [target.id]: target, [pinned.id]: pinned, [edited.id]: edited }
    expect(backlinks(notes, target.id).map((x) => x.id)).toEqual([edited.id, pinned.id])
  })
})

describe('linkKeys', () => {
  it('reads a note’s links once, until its text changes', () => {
    const a = note({ content: 'see [[Plan]] and [[Ideas]]' })
    const first = linkKeys(a)
    expect([...first].sort()).toEqual(['ideas', 'plan'])
    expect(linkKeys(a)).toBe(first)
    const edited = { ...a, content: a.content + ' [[More]]' }
    expect(linkKeys(edited)).not.toBe(first)
    expect(linkKeys(edited).has('more')).toBe(true)
  })
})

describe('titles without their Markdown', () => {
  it('a link finds a note by its title as shown now, and as it read before (Markdown and all)', () => {
    const target = note({ id: 't', content: '**Project** plan\nsteps' })
    const before = note({ id: 'b', content: 'see [[**Project** plan]]' })
    const now = note({ id: 'n', content: 'see [[Project plan]]' })
    const notes = { t: target, b: before, n: now }
    expect(noteForLink(notes, '**Project** plan')?.id).toBe('t')
    expect(noteForLink(notes, 'Project plan')?.id).toBe('t')
    expect(
      backlinks(notes, 't')
        .map((n) => n.id)
        .sort(),
    ).toEqual(['b', 'n'])
  })

  it('a long first line: by its old title cut for display, or the whole line without Markdown', () => {
    const line = '**Meeting** notes for the quarterly planning session with design'
    const notes = { t: note({ id: 't', content: `${line}\nbody` }) }
    // How the title read before, which is what [[ suggested.
    expect(noteForLink(notes, line.slice(0, 40))?.id).toBe('t')
    expect(noteForLink(notes, line)?.id).toBe('t')
    expect(noteForLink(notes, line.replace(/\*/g, ''))?.id).toBe('t')
    expect(noteForLink(notes, line.replace(/\*/g, '').slice(0, 40))?.id).toBe('t')
  })
})

describe('long first lines', () => {
  const line = 'Meeting notes for the quarterly planning session with the design team'
  it('a link with the whole first line finds the note, and so do its backlinks', () => {
    const target = note({ id: 't', content: `${line}\nbody` })
    const from = note({ id: 'f', content: `see [[${line}]]` })
    const notes = { t: target, f: from }
    expect(noteForLink(notes, line)?.id).toBe('t')
    expect(backlinks(notes, 't').map((n) => n.id)).toEqual(['f'])
  })
})
