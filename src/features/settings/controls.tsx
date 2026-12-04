import * as Select from '@radix-ui/react-select'
import * as Switch from '@radix-ui/react-switch'
import { Check, ChevronDown } from 'lucide-react'
import { createContext, useContext, useId, type ReactNode } from 'react'
import { onRadioKey } from './radioKeys'

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-1">
      <h3 className="pb-1 text-ui-11 font-semibold uppercase tracking-wider text-fg-faint">
        {title}
      </h3>
      <div className="divide-y divide-border rounded-lg border border-border bg-bg">{children}</div>
    </section>
  )
}

/** The id of the row's hint: a switch, select or set of options in the row is described by it. */
const RowHint = createContext<string | undefined>(undefined)

export function Row({
  label,
  hint,
  hintId,
  children,
  htmlFor,
}: {
  label: string
  hint?: string
  /** A fixed id for the hint, for the row's own buttons and fields to name in aria-describedby. */
  hintId?: string
  children: ReactNode
  htmlFor?: string
}) {
  const ownId = useId()
  const id = hint ? (hintId ?? ownId) : undefined
  return (
    // Phones: when the controls don't fit beside the label, they go on the line below it.
    <div className="flex min-h-11 items-center gap-4 px-3 py-2 max-sm:flex-wrap max-sm:gap-y-1">
      <div className="min-w-0 flex-1 max-sm:min-w-36">
        <label htmlFor={htmlFor} className="text-ui-12.5 text-fg">
          {label}
        </label>
        {hint && (
          <p id={id} className="text-ui-11 leading-snug text-fg-faint">
            {hint}
          </p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <RowHint.Provider value={id}>{children}</RowHint.Provider>
      </div>
    </div>
  )
}

export function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: { value: T; label: string }[]
  onChange(v: T): void
}) {
  // A radio group: one Tab stop (the chosen option), and the arrow keys move and choose.
  const chosen = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  )
  const hint = useContext(RowHint)
  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-describedby={hint}
      className="flex rounded-md bg-bg-sunken p-0.5"
    >
      {options.map((o, i) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          tabIndex={i === chosen ? 0 : -1}
          onClick={() => onChange(o.value)}
          onKeyDown={(e) => onRadioKey(e, i, options.length, (to) => onChange(options[to].value))}
          className={[
            'rounded px-2.5 py-1 text-ui-12 outline-none focus-visible:ring-1 focus-visible:ring-accent max-sm:min-h-11 max-sm:px-3',
            // The chosen option's edge, not only its slightly lighter fill, shows it (3:1).
            o.value === value
              ? 'bg-bg-elev text-fg shadow-sm ring-1 ring-border-field'
              : 'text-fg-muted hover:text-fg',
          ].join(' ')}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string
  checked: boolean
  onChange(v: boolean): void
}) {
  const hint = useContext(RowHint)
  return (
    <Switch.Root
      aria-label={label}
      aria-describedby={hint}
      checked={checked}
      onCheckedChange={onChange}
      // Track and knob both have a 3:1 edge, so an off switch doesn't fade into its row.
      className="relative h-5 w-9 rounded-full border border-border-field bg-bg-hover outline-none transition-colors focus-visible:ring-1 focus-visible:ring-accent data-[state=checked]:border-accent data-[state=checked]:bg-accent max-sm:h-7 max-sm:w-12 max-sm:before:absolute max-sm:before:inset-x-0 max-sm:before:-inset-y-2"
    >
      <Switch.Thumb className="block size-4 translate-x-px rounded-full border border-border-field bg-white shadow transition-transform data-[state=checked]:translate-x-[17px] data-[state=checked]:border-white max-sm:size-6 max-sm:data-[state=checked]:translate-x-[21px]" />
    </Switch.Root>
  )
}

export function SelectBox<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: { value: T; label: string }[]
  onChange(v: T): void
}) {
  const hint = useContext(RowHint)
  return (
    <Select.Root
      value={String(value)}
      onValueChange={(raw) => {
        const match = options.find((o) => String(o.value) === raw)
        if (match) onChange(match.value)
      }}
    >
      <Select.Trigger
        aria-label={label}
        aria-describedby={hint}
        // Wider with a larger interface size, like its text: "English (Australia)" just fits at M.
        className="flex h-7 w-[calc(9rem*var(--ui-scale))] items-center justify-between gap-2 rounded-md border border-border-field bg-bg-sunken pl-2.5 pr-2 text-ui-12 text-fg outline-none max-sm:h-11 transition-colors hover:border-fg-faint focus-visible:border-accent focus-visible:shadow-[0_0_0_3px_var(--accent-soft)] data-[state=open]:border-accent"
      >
        <Select.Value />
        <Select.Icon className="text-fg-faint">
          <ChevronDown size={13} />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content
          position="popper"
          side="bottom"
          align="end"
          sideOffset={4}
          collisionPadding={8}
          // Fits the space it has and scrolls (a zoomed-in screen is short).
          className="z-[60] max-h-[var(--radix-select-content-available-height)] w-[var(--radix-select-trigger-width)] overflow-hidden rounded-md border border-border bg-bg-elev p-1 shadow-lg"
        >
          <Select.Viewport>
            {options.map((o) => (
              <Select.Item
                key={String(o.value)}
                value={String(o.value)}
                className="relative flex h-7 cursor-default select-none items-center rounded pl-7 pr-2 text-ui-12 text-fg outline-none data-[highlighted]:bg-accent-soft max-sm:h-11"
              >
                <Select.ItemIndicator className="absolute left-2 text-accent">
                  <Check size={12} />
                </Select.ItemIndicator>
                <Select.ItemText>{o.label}</Select.ItemText>
              </Select.Item>
            ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  )
}

export const buttonClass =
  'rounded-md border border-border bg-bg-elev px-2.5 py-1 text-ui-12 text-fg hover:bg-bg-hover disabled:cursor-not-allowed disabled:opacity-50 max-sm:min-h-11 max-sm:min-w-11 max-sm:px-3'
