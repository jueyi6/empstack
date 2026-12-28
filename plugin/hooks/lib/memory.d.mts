import type { Io } from './io.mjs'

export type Place = {
  /** The folder of the project's entries. */
  folder: string
  /** The folder of what holds in every project; left out, only the project's entries are read. */
  person?: string
  /** Where the values they held before are kept. */
  replaced: string
  /** The checkouts whose paths an entry may name. */
  roots: string[]
  isWindows: boolean
  home?: string
}
export type Files = Io & {
  /** Saves over a file only while it still holds `was`, undefined for none; rejects when it holds something else by now. */
  put(path: string, was: string | undefined, text: string): Promise<void>
}
export declare const MEMORY_TOOL: 'mcp__empstack__memory'
export declare const MEMORY_TOOL_DESCRIPTION: string
export declare const MEMORY_INPUT: Record<string, unknown>
/** Undefined where no config folder is known. */
export declare function projectMemory(cwd: string, io: Io): Promise<Place | undefined>
/** Each entry by its subject. */
export declare function entriesOf(place: Place, io: Io): Promise<Map<string, { name: string; path: string; text?: string }[]>>
export type Fact = {
  subject: string
  name: string
  path: string
  topic: string
  fact: string
  basis: string
  detail: string
  isAlways: boolean
  files: string[]
  commands: string[]
  /** What each file held when the fact was confirmed, in short. */
  prints: Record<string, string>
  confirmed: string
}
export declare function factsIn(place: Place, io: Io): Promise<Fact[]>
/** Whether every session is told all of them at its start. */
export declare function fitsStart(facts: Fact[]): boolean
export declare function slug(raw: unknown): string
/** What a session is told at its start: the rules and one line per entry. Rejects when the folder cannot be read. */
export declare function indexNote(place: Place, io: Io): Promise<string>
/** Whether subagents of this type get nothing of the memory. */
export declare function isToldNothing(type: string): boolean
/** What a subagent of this type is told at its start; undefined for a type that gets no memory, and for an empty one. */
export declare function agentNote(type: string, place: Place, io: Io): Promise<string | undefined>
/** Saves, replaces or deletes one entry. Rejects when a file cannot be read or written. */
export declare function change(input: Record<string, unknown>, place: Place, seen: Map<string, string>, io: Files, now?: Date): Promise<{ result: string; deny?: undefined } | { deny: string; result?: undefined }>
/** The input of a call that reads the memory, as if its folder were in the project; undefined for any other call. */
export declare function asInProject(tool: string, input: Record<string, unknown>, place: Place, cwd: string): Record<string, unknown> | undefined
export declare function writesPast(input: { tool_name: string; tool_input: Record<string, unknown>; cwd: string }, root: string, where: { home?: string; isWindows: boolean }): boolean
