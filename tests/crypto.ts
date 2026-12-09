import { afterAll, beforeAll } from 'vitest'
import { __setLockIterations, LOCK_ITERATIONS } from '../src/features/lock/lockCrypto'
import { __setPbkdf2Iterations, PBKDF2_ITERATIONS } from '../src/features/share/crypto'

/** Note locks and backup passwords derive keys in 1000 rounds in this file or describe, not 600,000. */
export function fastLockKdf(): void {
  beforeAll(() => __setLockIterations(1000))
  afterAll(() => __setLockIterations(LOCK_ITERATIONS))
}

/** Share and pad links derive keys in 1000 PBKDF2 rounds in this file or describe, not 600,000. */
export function fastPbkdf2(): void {
  beforeAll(() => __setPbkdf2Iterations(1000))
  afterAll(() => __setPbkdf2Iterations(PBKDF2_ITERATIONS))
}
