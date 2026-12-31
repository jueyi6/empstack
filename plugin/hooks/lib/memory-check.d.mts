import type { Io } from './io.mjs'
import type { Files, Place } from './memory.mjs'

export type Finding = {
  subject: string
  /** Words of the entry that do not hold. */
  says: string
  /** A path, a commit or another entry. */
  source: string
  /** What stands there, null where what shows it is that the path is gone. */
  quote: string | null
  /** What takes the place of `says`, null where nothing shows which holds. */
  now: string | null
  /** Whether they are someone's own words, which only that person changes. */
  person?: boolean
}
export type Outcome = {
  /** `fact` is there where that line changed. */
  corrected: { subject: string; fact?: string }[]
  deleted: string[]
  asks: Finding[]
  failed: { subject: string; error: unknown }[]
}
export declare const CHECKER: { name: string; description: string; prompt: string; tools: string[]; model: string; effort: string; omitClaudeMd: true; background: true }
export declare const WRITER: { model: string; effort: 'medium' }
/** Undefined while none is due. The reviewer looks at the commit `tip` of the checkout at `root`, and `task` is what it is given. */
export declare function dueCheck(place: Place, io: Io, now?: Date, when?: { days?: number; isAsked?: boolean }): Promise<{ root: string; tip: string; task: string; marker: string; started: string } | undefined>
export declare function checkTimes(place: Place, io: Io, days: number): Promise<{ done?: number; next?: number }>
/** Whether a basis may rest on someone's words, which are theirs to change. */
export declare const isTheirs: (basis: string) => boolean
/** What an entry says, as one short mark. */
export declare function printOf(files: { text: string }[]): Promise<string>
/** Keeps the questions about entries whose text changed without changing what they say, by their marks before and after. */
export declare function reprinted(marks: Map<string, string>, place: Place, io: Files): Promise<void>
export declare function reviewed(report: string, place: Place, io: Io, ask: (prompt: string) => Promise<string>): Promise<Finding[]>
/** Writes the corrections and the marker of the check. */
export declare function applied(fixes: Finding[], place: Place, io: Files, now?: Date, locked?: <T>(work: () => Promise<T>) => Promise<T>): Promise<Outcome>
export declare function asksNote(place: Place, io: Io): Promise<string>
export declare function newsNote(outcome: Outcome): string
export declare function toldPerson(outcome: Outcome, place: Place, language?: string): string
