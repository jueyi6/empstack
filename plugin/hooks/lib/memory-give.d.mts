import type { Io } from './io.mjs'
import type { Fact, Place } from './memory.mjs'

type Call = { tool: string; [input: string]: unknown }
/** The facts tied to a file that the call opens or changes, those tied to the fewest first. */
export declare function fileFacts(call: Call, facts: Fact[], place: Place, cwd: string): Fact[]
/** The facts whose own files the call reads. */
export declare function readFacts(call: Call, facts: Fact[], place: Place, cwd: string): Fact[]
/** The facts tied to a command that the call runs. */
export declare function commandFacts(call: Call, facts: Fact[]): Fact[]
/** The same, each with whether the command it is tied to only reads. */
export declare function tiedFacts(call: Call, facts: Fact[]): { fact: Fact; isRead: boolean }[]
/** The facts as a session is given them: whole up to a size, then their lines. */
export declare function giveNote(facts: Fact[], place: Place, io: Io): Promise<string>
/** What to do about a fact that no longer holds. */
export declare function mend(isAgent: boolean): string
export declare function addedNote(text: string): string
export declare function touchedNote(text: string, isAgent: boolean): string
export declare function heldNote(text: string, isAgent: boolean): string
export declare function heldPick(note: string): string
export declare function heldBeside(names: string[]): string
/** The lines of facts given before, for a change of the file they are tied to. */
export declare function againNote(facts: Fact[]): string
/** Whether the call changes the project, starts work or does what is hard to take back. */
export declare function weighs(call: Call, place: Place, cwd: string): boolean
