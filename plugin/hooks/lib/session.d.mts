import type { Io } from './io.mjs'

/** True once per session for each `kind` and `id`. */
export declare function claim(input: { session_id: string }, io: Io, kind: string, id: string): Promise<boolean>
