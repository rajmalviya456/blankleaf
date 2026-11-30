/** Readability's scoring, downloaded the first time the panel opens: starting the app doesn't need it. */
type Scorer = typeof import('../../domain/readability')

let loaded: Scorer | undefined

/** The scoring, once it has downloaded. */
export const scorer = (): Scorer | undefined => loaded

export const loadScorer = (): Promise<Scorer> =>
  import('../../domain/readability').then((m) => (loaded = m))
