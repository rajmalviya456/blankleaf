/**
 * `load`, run the first time it's asked for and shared after that; one that fails isn't kept,
 * so the next call tries again (a download that failed offline, say). The failure still reaches
 * whoever is waiting.
 */
export function retryable<T>(load: () => Promise<T>): () => Promise<T> {
  let loading: Promise<T> | null = null
  return () =>
    (loading ??= load().catch((e: unknown) => {
      loading = null
      throw e
    }))
}
