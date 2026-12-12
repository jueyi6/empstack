import type { Io } from '../io.mjs'

/** Writes what the module holds of the session's document and lets go of it. */
export declare function release(input: unknown, io: Io): Promise<void>
