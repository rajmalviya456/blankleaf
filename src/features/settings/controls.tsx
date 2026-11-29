import * as Select from '@radix-ui/react-select'
import * as Switch from '@radix-ui/react-switch'
import { Check, ChevronDown } from 'lucide-react'
import type { KeyboardEvent, ReactNode } from 'react'

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-1">
      <h3 className="pb-1 text-[11px] font-semibold uppercase tracking-wider text-fg-faint">
        {title}
      </h3>
      <div className="divide-y divide-border rounded-lg border border-border bg-bg">{children}</div>
    </section>
  )
}

export function Row({
  label,
  hint,
  children,
  htmlFor,
}: {
  label: string
  hint?: string
  children: ReactNode
  htmlFor?: string
}) {
  return (
    // Phones: when the controls don't fit beside the label, they go on the line below it.
    <div className="flex min-h-11 items-center gap-4 px-3 py-2 max-sm:flex-wrap max-sm:gap-y-1">
      <div className="min-w-0 flex-1 max-sm:min-w-36">
        <label htmlFor={htmlFor} className="text-[12.5px] text-fg">
          {label}
        </label>
        {hint && <p className="text-[11px] leading-snug text-fg-faint">{hint}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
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
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return
    const last = options.length - 1
    const next =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? i + 1
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? i - 1
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? last
              : null
    if (next === null) return
    e.preventDefault()
    // Past either end wraps round to the other.
    const to = next > last ? 0 : next < 0 ? last : next
    onChange(options[to].value)
    ;(e.currentTarget.parentElement?.children[to] as HTMLElement | undefined)?.focus()
  }
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-md bg-bg-sunken p-0.5">
      {options.map((o, i) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          tabIndex={i === chosen ? 0 : -1}
          onClick={() => onChange(o.value)}
          onKeyDown={(e) => onKeyDown(e, i)}
          className={[
            'rounded px-2.5 py-1 text-[12px] outline-none focus-visible:ring-1 focus-visible:ring-accent max-sm:min-h-11 max-sm:px-3',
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
  return (
    <Switch.Root
      aria-label={label}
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
        className="flex h-7 w-36 items-center justify-between gap-2 rounded-md border border-border-field bg-bg-sunken pl-2.5 pr-2 text-[12px] text-fg outline-none max-sm:h-11 transition-colors hover:border-fg-faint focus-visible:border-accent focus-visible:shadow-[0_0_0_3px_var(--accent-soft)] data-[state=open]:border-accent"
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
          className="z-[60] w-[var(--radix-select-trigger-width)] overflow-hidden rounded-md border border-border bg-bg-elev p-1 shadow-lg"
        >
          <Select.Viewport>
            {options.map((o) => (
              <Select.Item
                key={String(o.value)}
                value={String(o.value)}
                className="relative flex h-7 cursor-default select-none items-center rounded pl-7 pr-2 text-[12px] text-fg outline-none data-[highlighted]:bg-accent-soft max-sm:h-11"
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
  'rounded-md border border-border bg-bg-elev px-2.5 py-1 text-[12px] text-fg hover:bg-bg-hover disabled:cursor-not-allowed disabled:opacity-50 max-sm:min-h-11 max-sm:min-w-11 max-sm:px-3'
