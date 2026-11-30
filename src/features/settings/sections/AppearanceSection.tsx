import { Minus, Plus } from 'lucide-react'
import {
  EDITOR_FONT_MAX,
  EDITOR_FONT_MIN,
  PHONE_FONT_MAX,
  PHONE_FONT_MIN,
} from '../../../domain/defaults'
import { useIsPhone } from '../../../lib/media'
import { offeredEditorFonts } from '../../../lib/roundedFont'
import { SizeInput } from '../../../ui/SizeInput'
import type { Settings } from '../../../domain/types'
import { buttonClass, Row, Section, Segmented } from '../controls'
import { onRadioKey } from '../radioKeys'
import { ACCENTS } from '../../../domain/accents'

interface Props {
  settings: Settings
  update(p: Partial<Settings>): void
}

export function AppearanceSection({ settings: s, update }: Props) {
  // Phones edit their own size so the laptop's never changes from a phone.
  const phone = useIsPhone()
  const [min, max] = phone ? [PHONE_FONT_MIN, PHONE_FONT_MAX] : [EDITOR_FONT_MIN, EDITOR_FONT_MAX]
  const size = phone ? Math.max(PHONE_FONT_MIN, s.phoneEditorFontSize) : s.editorFontSize
  // Like the segmented options: one Tab stop (the chosen colour), and the arrow keys choose.
  const accent = Math.max(
    0,
    ACCENTS.findIndex((a) => a.value === s.accent),
  )
  const setFont = (n: number) => {
    const v = Math.min(max, Math.max(min, n))
    update(phone ? { phoneEditorFontSize: v } : { editorFontSize: v })
  }
  const fonts = offeredEditorFonts(s.editorFont)
  const prose = fonts.some((f) => f.value === 'rounded')
    ? 'sans, serif and rounded'
    : 'sans and serif'

  return (
    <Section title="Appearance">
      <Row label="Theme">
        <Segmented
          label="Theme"
          value={s.theme}
          onChange={(theme) => update({ theme })}
          options={[
            { value: 'system', label: 'System' },
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' },
          ]}
        />
      </Row>
      <Row label="Accent colour">
        {/* Spaced for focus's edge, outside the chosen one's ring (index.css), to clear the next. */}
        <div role="radiogroup" aria-label="Accent colour" className="flex gap-2.5">
          {ACCENTS.map((a, i) => (
            <button
              key={a.label}
              type="button"
              role="radio"
              aria-checked={s.accent === a.value}
              aria-label={a.label}
              title={a.label}
              tabIndex={i === accent ? 0 : -1}
              onClick={() => update({ accent: a.value })}
              onKeyDown={(e) =>
                onRadioKey(e, i, ACCENTS.length, (to) => update({ accent: ACCENTS[to].value }))
              }
              className="np-swatch relative size-5 rounded-full ring-offset-2 ring-offset-bg aria-checked:ring-2 aria-checked:ring-fg-muted max-sm:size-8 max-sm:before:absolute max-sm:before:-inset-1.5"
              style={{ background: a.value || '#5b7cff' }}
            />
          ))}
        </div>
      </Row>
      <Row
        label="Editor font"
        hint={`Monospace lines up code and logs; ${prose} read nicer for prose. Each note can pick its own in the toolbar.`}
      >
        <Segmented
          label="Editor font"
          value={s.editorFont}
          onChange={(editorFont) => update({ editorFont })}
          options={fonts.map((f) => ({ value: f.value, label: f.label }))}
        />
      </Row>
      <Row
        label="Editor font size"
        htmlFor="editor-font-size"
        hintId="editor-font-size-hint"
        hint={
          (phone ? 'On this phone. ' : '') +
          'For every note; the toolbar’s text size changes just the note you’re in.'
        }
      >
        <button
          type="button"
          aria-label="Decrease editor font size"
          aria-describedby="editor-font-size-hint"
          onClick={() => setFont(size - 1)}
          className={buttonClass + ' px-1.5'}
        >
          <Minus size={12} />
        </button>
        <input
          id="editor-font-size"
          type="range"
          aria-label="Editor font size"
          aria-describedby="editor-font-size-hint"
          min={min}
          max={max}
          step={1}
          value={size}
          onChange={(e) => setFont(Number(e.target.value))}
          // Phones: − / + and typing are easier than a short slider.
          className="w-28 accent-[var(--accent)] max-sm:hidden"
        />
        <SizeInput
          label="Editor font size in px"
          value={size}
          min={min}
          max={max}
          onCommit={setFont}
          className="h-7 w-11 text-ui-12 max-sm:h-11 max-sm:w-14"
        />
        <span className="text-ui-12 text-fg-muted">px</span>
        {/* − slider size px +, in the order read and tabbed through (no visual reordering). */}
        <button
          type="button"
          aria-label="Increase editor font size"
          aria-describedby="editor-font-size-hint"
          onClick={() => setFont(size + 1)}
          className={buttonClass + ' px-1.5'}
        >
          <Plus size={12} />
        </button>
      </Row>
      <Row label="Line height" htmlFor="line-height">
        <input
          id="line-height"
          type="range"
          aria-label="Line height"
          min={1.2}
          max={2.2}
          step={0.1}
          value={s.lineHeight}
          onChange={(e) => update({ lineHeight: Math.round(Number(e.target.value) * 10) / 10 })}
          className="w-28 accent-[var(--accent)] max-sm:h-11"
        />
        <span className="w-9 text-right text-ui-12 tabular-nums text-fg-muted">
          {s.lineHeight.toFixed(1)}
        </span>
      </Row>
      <Row label="Interface size">
        <Segmented
          label="Interface size"
          value={s.uiFontSize}
          onChange={(uiFontSize) => update({ uiFontSize })}
          options={[
            { value: 12, label: 'S' },
            { value: 13, label: 'M' },
            { value: 14, label: 'L' },
            { value: 15, label: 'XL' },
          ]}
        />
      </Row>
    </Section>
  )
}
