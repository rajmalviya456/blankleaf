/** Readability's scoring, downloaded the first time the panel opens: starting the app doesn't need it. */
type Scorer = typeof import('../../domain/readability')

/**
 * Scoring a note longer than this after each pause in typing would hold the typing up: it isn't
 * scored, nor are its long sentences marked. (Its words are still counted: that's quicker.)
 */
export const SCORE_LIMIT = 1_000_000

let loaded: Scorer | undefined

/** The scoring, once it has downloaded. */
export const scorer = (): Scorer | undefined => loaded

export const loadScorer = (): Promise<Scorer> =>
  import('../../domain/readability').then((m) => (loaded = m))
