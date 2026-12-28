import type { Io } from './io.mjs'
import type { Place } from './memory.mjs'

/** What a session is told at its start: its rules, and all facts or their names. Rejects when the folder cannot be read. */
export declare function indexNote(place: Place, io: Io): Promise<string>
/** What a subagent of this type is told at its start; undefined for a type that gets no memory, and for an empty one. */
export declare function agentNote(type: string, place: Place, io: Io): Promise<string | undefined>
