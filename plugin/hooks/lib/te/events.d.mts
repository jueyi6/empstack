import type { Io } from '../io.mjs'
import type { Left } from '../pruning.mjs'

/** What tool pruning leaves out of the session. */
export declare function leftOut(input: { session_id: string; cwd?: string }, io: Io): Promise<Left>
