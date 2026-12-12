import type { Io } from './io.mjs'

// `context` is for the model and `notice` for the person; `toolOutput` replaces the call's result.
export type Answer = { context?: string; notice?: string; toolOutput?: unknown }
// `input` is what the event's command hook reads on stdin. A failed check is reported and gives no answer.
export declare function handle(input: unknown, io: Io): Promise<Answer[]>
