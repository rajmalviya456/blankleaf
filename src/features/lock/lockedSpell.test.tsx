import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createAppStore, initStore } from '../../store/store'
import { setSpellServiceForTests, type SpellService } from '../spell/spellService'
import { LOCK_ITERATIONS, __setLockIterations, newLockKey, seal } from './lockCrypto'
import { LockedNote } from './LockedNote'

beforeAll(() => __setLockIterations(1000))
afterAll(() => __setLockIterations(LOCK_ITERATIONS))
afterEach(() => setSpellServiceForTests(null))

/** A dictionary that knows no word at all: anything it's asked about would be marked. */
const service = (): SpellService => ({
  check: async (words) => new Set(words),
  suggest: async () => [],
  add: () => {},
})

async function openLocked(content: string, language: 'python' | 'auto') {
  const store = initStore(createAppStore())
  const s = () => store.getState()
  s().updateSettings({ spellcheck: true })
  const id = s().newNote({ content, language })
  const sealed = await seal(await newLockKey('correct horse', id), content)
  s().applyLock(id, sealed, 'Locked note')
  const { container } = render(<LockedNote noteId={id} />)
  await userEvent.type(screen.getByLabelText('Password'), 'correct horse{Enter}')
  await screen.findByRole('button', { name: 'Lock now' })
  return container
}

describe('spell check in a locked note, while it’s unlocked', () => {
  it('leaves a code note alone, as it does when the note isn’t locked', async () => {
    const svc = service()
    const check = vi.spyOn(svc, 'check')
    setSpellServiceForTests(svc)
    await openLocked('import os\ndef main(*args):\n    return len(args)\n', 'python')
    await new Promise((r) => setTimeout(r, 400))
    expect(check).not.toHaveBeenCalled()
  })
})
