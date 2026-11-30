/**
 * Browsers don't break a formula (MathML) across lines, so one wider than the page would run
 * off its edge. Each display formula's width is recorded here in ems of its own text, and the
 * print styles shrink its text to fit the page they print on (see index.css).
 */
export function measureFormulas(root: HTMLElement): void {
  // Laid out, unseen, at each formula's own width: the print view isn't drawn on screen.
  root.dataset.measuring = ''
  try {
    for (const box of root.querySelectorAll<HTMLElement>('.katex-display')) {
      const size = parseFloat(getComputedStyle(box.querySelector('math') ?? box).fontSize)
      const width = box.getBoundingClientRect().width
      if (!(size > 0 && width > 0)) continue
      // Rounded up: a hair too small is fine, a hair too wide is off the page.
      box.style.setProperty('--formula-width', String(Math.ceil((width / size) * 100) / 100))
    }
  } finally {
    delete root.dataset.measuring
  }
}
