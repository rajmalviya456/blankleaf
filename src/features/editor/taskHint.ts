import { createContext } from 'react'

/**
 * The id of a short text saying why a preview's task boxes can't be ticked (a read-only pad
 * copy, say), for the boxes' `aria-describedby`. Null when there's nothing to say.
 */
export const TaskHint = createContext<string | null>(null)
