import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Diagram } from './Diagram'
import { renderDiagram } from './diagramEngine'

const mermaid = vi.hoisted(() => ({ initialize: vi.fn(), render: vi.fn() }))
vi.mock('mermaid', () => ({ default: mermaid }))

beforeEach(() => {
  mermaid.render.mockReset()
  vi.useFakeTimers()
})
afterEach(() => void vi.useRealTimers())

it('while the diagram is edited, never draws a version that’s already out of date', async () => {
  let latest = 'graph TD; A-->B0'
  const stale: string[] = []
  mermaid.render.mockImplementation((_id: string, code: string) => {
    if (code !== latest) stale.push(code)
    // A slow diagram: 400 ms to draw.
    return new Promise((done) =>
      setTimeout(() => done({ svg: `<svg><text>${code}</text></svg>` }), 400),
    )
  })
  const { rerender } = render(<Diagram code={latest} />)
  // Four edits, 250 ms apart: each pause is long enough to start a drawing.
  for (let i = 1; i <= 4; i++) {
    await act(() => vi.advanceTimersByTimeAsync(250))
    latest = `graph TD; A-->B${i}`
    rerender(<Diagram code={latest} />)
  }
  // The last version is drawn once the pause is over and Mermaid is free: 200 ms, then 400 ms.
  await act(() => vi.advanceTimersByTimeAsync(650))
  expect(screen.getByRole('img')).toHaveTextContent('graph TD; A-->B4')
  expect(stale).toEqual([])
})

it('keeps the layout notes’ diagrams always had, unless a diagram asks for another', async () => {
  mermaid.render.mockResolvedValue({ svg: '<svg></svg>' })
  await renderDiagram('graph TD; A-->B')
  const config = mermaid.initialize.mock.lastCall?.[0]
  expect(config).toMatchObject({ layout: 'dagre', securityLevel: 'stricter' })
  expect(config.secure).not.toContain('layout')
})
