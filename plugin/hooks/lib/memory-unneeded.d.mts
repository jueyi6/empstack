import type { Io } from './io.mjs'
import type { Files, Place } from './memory.mjs'

/** `beside` names the facts that the look saw and left, one of which may say it better. `judged` holds a mark of what each needed fact said, `looked` what all of them held. */
export type Search = { found: { subject: string; why: string; beside: string[] }[]; judged: Record<string, string>; looked: Map<string, string> }
export declare const PRUNER: { model: string; effort: 'medium' }
/** Whether a search is due, and the file that claims it. */
export declare function dueSearch(place: Place, io: Io, now?: Date, days?: number): Promise<{ marker: string; started: string } | undefined>
/** Notes that a search was made. */
export declare function searched(place: Place, io: Io, now?: Date): Promise<void>
export declare function retrySearch(place: Place, io: Io, now?: Date, days?: number): Promise<void>
/** The facts that hold in every project, as a memory of their own. */
export declare function personPlace(place: Place): Place
/** Which facts nobody needs, of those that are new or changed since they were last judged. A batch that fails goes to `failed` and is asked about at the next check. */
export declare function findUnneeded(place: Place, io: Io, ask: (prompt: string) => Promise<string>, failed?: (error: unknown) => void, now?: Date): Promise<Search>
/** Deletes what was found, unless it or one beside it changed since, with its text kept beside the memory, and notes what was judged to be needed. Resolves the names that went. */
export declare function removed(search: Search, place: Place, io: Files, now?: Date, locked?: <T>(work: () => Promise<T>) => Promise<T>, failed?: (error: unknown) => void): Promise<string[]>
/** For the conversation, which may still hold some of them. */
export declare function goneNote(gone: string[], place: Place): string
