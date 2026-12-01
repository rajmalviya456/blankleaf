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

it('draws diagrams the way they always looked, unless a diagram asks for another look', async () => {
  mermaid.render.mockResolvedValue({ svg: '<svg></svg>' })
  await renderDiagram('graph TD; A-->B')
  const config = mermaid.initialize.mock.lastCall?.[0]
  // Mermaid 12 changed its default layout and look; these keep notes' diagrams as they were.
  expect(config).toMatchObject({ look: 'classic', layout: 'dagre' })
  // A diagram's own settings may still pick another look or layout.
  expect(config.secure).not.toContain('look')
  expect(config.secure).not.toContain('layout')
  // Labels are drawn as SVG text, never HTML, set once for every diagram (Mermaid warns about the
  // old flowchart-only setting on every drawing).
  expect(config.htmlLabels).toBe(false)
  expect(config.flowchart?.htmlLabels).toBeUndefined()
})

it('turns down a diagram longer than Mermaid draws, instead of drawing a box saying so', async () => {
  mermaid.render.mockResolvedValue({
    svg: '<svg><text>Maximum text size in diagram exceeded</text></svg>',
  })
  const long = `graph TD\n${'  A --> B\n'.repeat(5_001)}`
  await expect(renderDiagram(long)).rejects.toThrow(/maximum text size/i)
  expect(mermaid.render).not.toHaveBeenCalled()
  // Just under, it's drawn.
  await expect(renderDiagram(long.slice(0, 50_000))).resolves.toContain('<svg')
})
