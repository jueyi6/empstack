import type { Io } from './io.mjs'
import type { Fact, Place } from './memory.mjs'

/** The facts a start note tells whole: all of a small memory, otherwise the rules. */
export declare function toldWhole(facts: Fact[]): Fact[]
/** What a session is told at its start: its rules, and all other facts or their topics. */
export declare function indexNote(facts: Fact[], place: Place, io: Io): Promise<string>
/** What a subagent is told at its start; undefined for an empty memory. */
export declare function agentNote(facts: Fact[], place: Place, io: Io): Promise<string | undefined>
