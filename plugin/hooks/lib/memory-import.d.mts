import type { Io } from './io.mjs'
import type { Files, Place } from './memory.mjs'

/** A note of Claude Code's memory: `body` holds what its front matter and the index say of it too. */
export type Note = { name: string; type: string; date: string; body: string }
/** What one call of the model gets of its notes, by numbered sentences. */
export type Piece = (Note & { isPart: boolean; sentences: { n: number; text: string }[] })[]
export type Moved = {
  entries: { subject: string; fact: string; basis: string; detail: string; of: Note }[]
  /** The names of the notes that are not wholly in the entries. */
  broken: Set<string>
}
export declare const MOVER: { model: string; effort: 'medium' }
/** Undefined while nothing waits to be taken over, or a run is held off. Writing `started` to `marker` claims the run. */
export declare function dueImport(place: Place, source: string, io: Io, now?: Date): Promise<{ notes: Note[]; marker: string; started: string } | undefined>
/** What is taken over and saved in one go, each with the pieces for its calls. */
export declare function unitsOf(notes: Note[]): Piece[][]
/** The entries that say more than Claude Code's notes did. */
export declare function knownIn(place: Place, io: Io): Promise<{ subject: string; fact: string }[]>
export declare function moved(unit: Piece[], known: { subject: string; fact: string }[], ask: (prompt: string) => Promise<string>): Promise<Moved>
/** A basis without the note it was taken over from. */
export declare function withoutNote(basis: string): string
/** Resolves how many entries it made. */
export declare function keepUnit(read: Moved, unit: Piece[], place: Place, io: Files, now?: Date): Promise<number>
/** Resolves how many notes are left. */
export declare function endRun(place: Place, source: string, io: Files): Promise<number>
/** Runs at most `count` pieces of work at once. */
export declare function atMost(count: number): <T>(work: () => Promise<T>) => Promise<T>
/** What the session-start note says of notes not taken over yet; empty for none. */
export declare function waitingNote(place: Place, source: string, io: Io): Promise<string>
export declare function toldStart(count: number, language?: string): string
export declare function toldEnd(outcome: { made: number; left: number; isOn: boolean }, place: Place, language?: string): string
export declare function newsOf(made: number, place: Place): string
