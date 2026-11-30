import { act, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MarkdownPreview } from './MarkdownPreview'

const network = vi.hoisted(() => ({ online: false }))
vi.mock('./mathPlugins', async (importOriginal) => {
  if (!network.online) throw new Error('offline: the math code was never downloaded')
  return importOriginal()
})

const unhandled = vi.fn()
process.on('unhandledRejection', unhandled)
afterEach(() => void process.off('unhandledRejection', unhandled))

it('shows formulas as written when their code can’t load, says so, and draws them once back online', async () => {
  const { container } = render(<MarkdownPreview source={'Area is $$x^2$$ here'} />)
  expect(await screen.findByRole('status')).toHaveTextContent(/formulas/i)
  expect(screen.getByText('Area is $$x^2$$ here')).toBeInTheDocument()
  // Nothing left unhandled.
  await new Promise((done) => setTimeout(done, 10))
  expect(unhandled).not.toHaveBeenCalled()

  network.online = true
  act(() => void window.dispatchEvent(new Event('online')))
  await waitFor(() => expect(container.querySelector('math')).not.toBeNull())
  expect(screen.queryByRole('status')).toBeNull()
})
