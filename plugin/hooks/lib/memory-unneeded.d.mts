import type { Io } from './io.mjs'
import type { Files, Place } from './memory.mjs'

export type Unneeded = { subject: string; why: string }
export type Search = { found: Unneeded[]; judged: Record<string, string> }
export declare const PRUNER: { model: string; effort: 'medium' }
/** Asks about the facts that are new or changed since they were last judged. A batch that fails goes to `failed` and is asked about at the next check. */
export declare function findUnneeded(place: Place, io: Io, ask: (prompt: string) => Promise<string>, language?: string, failed?: (error: unknown) => void): Promise<Search>
/** Puts what was found beside what is still offered. */
export declare function offer(search: Search, place: Place, io: Files): Promise<void>
/** What is offered for deletion and still says what it said when it was judged. */
export declare function offeredNow(place: Place, io: Io): Promise<(Unneeded & { fact: string; path: string })[]>
/** The person's answer: deletes the facts, with their text kept beside the memory, or keeps them for good. Resolves how many it answered. */
export declare function answered(subjects: string[], isDelete: boolean, place: Place, io: Files, now?: Date): Promise<number>
